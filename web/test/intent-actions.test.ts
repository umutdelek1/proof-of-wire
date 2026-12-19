import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { Account, Keypair, SorobanDataBuilder, StrKey, nativeToScVal, rpc, scValToNative, xdr, type Transaction } from '@stellar/stellar-sdk';
import ts from 'typescript';
import { memoryStorage } from './memory-storage.ts';
import { INTENT_PREFIX, INTENT_STORAGE } from '../src/intent.ts';
import { commit } from '../src/bank.ts';

const stateKey = 'proof-of-wire/v2';
const storage = memoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'requestAnimationFrame', { value: () => 0, configurable: true });

// Run the browser's action modules with real Stellar assembly and a local RPC double. Supply
// Vite's raw/JSON imports and stand in for the wallet UI, since this fixture uses demo signers.
const hooks = registerHooks({
  load(url, context, next) {
    const file = new URL(url);
    if (file.pathname.endsWith('/src/wallet.ts')) {
      return { format: 'module', shortCircuit: true, source: 'export const wallet = {}; export const signWithWallet = () => { throw new Error("unexpected wallet"); };' };
    }
    if (file.search === '?raw' || file.pathname.endsWith('/deploy/testnet.json')) {
      const json = file.pathname.endsWith('.json'), source = readFileSync(file, 'utf8');
      return { format: 'module', shortCircuit: true, source: `export default ${json ? source : JSON.stringify(source)};` };
    }
    if (file.pathname.includes('/src/contracts/') && file.pathname.endsWith('.ts')) {
      return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText };
    }
    return next(url, context);
  },
});

const invoke = (op: Transaction['operations'][number]) => {
  assert.equal(op.type, 'invokeHostFunction');
  assert.equal(op.func.type, 'hostFunctionTypeInvokeContract');
  return op.func.invokeContract;
};
function simulation(value: ReturnType<typeof nativeToScVal>, writes: boolean) {
  const footprint = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.random().xdrAccountId() }));
  const data = new SorobanDataBuilder().setReadWrite(writes ? [footprint] : []).build();
  return rpc.parseRawSimulation({ id: 'sim', latestLedger: 100, minResourceFee: '100', transactionData: data.toXDR('base64'), results: [{ xdr: value.toXDR('base64'), auth: [] }] });
}

test('open recovers the original draft and signed commitment after reference and application-save failures', async () => {
  const [{ open }, { server, hex }, { state, save }, { deployment, RAILS }] = await Promise.all([
    import('../src/orders.ts'), import('../src/chain.ts'), import('../src/store.ts'), import('../src/config.ts'),
  ]);
  const keys = Array.from({ length: 3 }, () => Keypair.random());
  state.session = { seller: keys[0].secret(), buyer: keys[1].secret(), issuer: keys[2].secret(), usdc: deployment.contracts.usdc_sac, stage: 3 };
  await save(true);
  const txValues = new Map<string, ReturnType<typeof nativeToScVal>>();
  const commitments: Uint8Array[] = [];
  let opens = 0, referralFailures = 1;
  const now = Math.floor(Date.now() / 1000);
  server.getAccount = async (address) => new Account(address, '10');
  server.getLatestLedger = async () => ({ closeTime: String(now) }) as Awaited<ReturnType<typeof server.getLatestLedger>>;
  server.simulateTransaction = async (tx) => {
    assert.ok('operations' in tx);
    const method = invoke(tx.operations[0]).functionName.toString();
    if (method === 'reference' && referralFailures-- > 0) throw new Error('reference service failed');
    const value = method === 'reference' ? nativeToScVal('POW TEST') : nativeToScVal(BigInt(opens + 1), { type: 'u64' });
    return simulation(value, method === 'open');
  };
  server.sendTransaction = async (tx) => {
    const signed = 'innerTransaction' in tx ? tx.innerTransaction : tx;
    const args = invoke(signed.operations[0]).args;
    assert.equal(scValToNative(args[2]), 3_000_000_000n);
    assert.equal(scValToNative(args[3]), 150_000n);
    commitments.push(scValToNative(args[5]) as Uint8Array);
    const hash = hex(tx.hash());
    txValues.set(hash, nativeToScVal(BigInt(++opens), { type: 'u64' }));
    return { hash, status: 'PENDING' } as Awaited<ReturnType<typeof server.sendTransaction>>;
  };
  server.getTransaction = async (hash) => {
    assert.ok(txValues.has(hash));
    return { status: 'SUCCESS', returnValue: txValues.get(hash) } as rpc.Api.GetSuccessfulTransactionResponse;
  };
  const draft = { id: 'draft-a', rail: 0 as const, usdc: '300.00', fiat: '1500.00', walletRole: 'buyer' as const };
  const key = `${INTENT_PREFIX}order:open:${deployment.contracts.escrow}:draft:${draft.id}`;
  await assert.rejects(open(draft), /reference service failed/);
  assert.equal(state.orders.length, 0);
  const saved = JSON.parse(storage.getItem(key)!);
  assert.ok(saved.receipt.valueXdr);
  const setItem = storage.setItem;
  storage.setItem = (key, value) => { if (key === stateKey) throw new Error('quota'); setItem(key, value); };
  await assert.rejects(open({ ...draft, usdc: '600.00' }), { message: INTENT_STORAGE });
  assert.ok(storage.getItem(key));
  assert.equal(state.orders.length, 0);
  storage.setItem = setItem;
  server.getTransaction = async () => assert.fail('recovery should have a durable receipt');
  const result = await open({ ...draft, rail: 1, usdc: '600.00', fiat: '250.00' });
  assert.equal(result.salt, saved.input.salt);
  assert.equal(result.rail, draft.rail);
  assert.equal(result.usdc, draft.usdc);
  assert.equal(result.fiat, draft.fiat);
  assert.equal(hex(await commit(Buffer.from(result.salt, 'hex'), RAILS[0].seller)), hex(commitments[0]));
  assert.equal(JSON.parse(storage.getItem(stateKey)!).orders[0].salt, result.salt);
  assert.equal(storage.getItem(key), null);
  assert.equal((await open(draft)).id, result.id);
  assert.equal(opens, 1);

  server.getTransaction = async (hash) => ({ status: 'SUCCESS', returnValue: txValues.get(hash) }) as rpc.Api.GetSuccessfulTransactionResponse;
  const other = await open({ ...draft, id: 'draft-b' });
  assert.notEqual(other.id, result.id);
  assert.notEqual(other.salt, result.salt);
  assert.equal(opens, 2);
});

test('redeem keeps the signed amount on retry and a later redemption gets a different action', async () => {
  const [{ redeem }, { server }, { state, save }, { deployment }] = await Promise.all([
    import('../src/lab.ts'), import('../src/chain.ts'), import('../src/store.ts'), import('../src/config.ts'),
  ]);
  const depositor = Keypair.random();
  state.lab = { stage: 8, mint: deployment.contracts.mint, admin: Keypair.random().secret(), issuer: Keypair.random().secret(),
    depositor: depositor.publicKey(), depositorSecret: depositor.secret(), salt: '11'.repeat(32), account: '3', attempts: [], txs: [] };
  await save(true);
  const amounts: bigint[] = [];
  let rejectReference = true;
  server.getAccount = async (address) => new Account(address, String(10 + amounts.length));
  server.getLatestLedger = async () => ({ closeTime: String(Math.floor(Date.now() / 1000)) }) as Awaited<ReturnType<typeof server.getLatestLedger>>;
  server.simulateTransaction = async (tx) => {
    assert.ok('operations' in tx);
    const method = invoke(tx.operations[0]).functionName.toString();
    if (method === 'payout_reference' && rejectReference) throw new Error('payout reference offline');
    return simulation(method === 'payout_reference' ? nativeToScVal('RET 1') : nativeToScVal(BigInt(amounts.length + 1), { type: 'u64' }), method === 'redeem');
  };
  server.sendTransaction = async (tx) => {
    assert.ok('operations' in tx);
    amounts.push(scValToNative(invoke(tx.operations[0]).args[1]) as bigint);
    return { status: 'PENDING' } as Awaited<ReturnType<typeof server.sendTransaction>>;
  };
  server.getTransaction = async () => ({ status: 'SUCCESS', returnValue: nativeToScVal(BigInt(amounts.length), { type: 'u64' }) }) as rpc.Api.GetSuccessfulTransactionResponse;

  await assert.rejects(redeem('50.00'), /reference offline/);
  rejectReference = false;
  await redeem('75.00');
  assert.deepEqual(state.lab.redemption, { rid: '1', reference: 'RET 1', amount: '50.00', paid: false });
  assert.deepEqual(amounts, [500_000_000n]);

  state.lab.redemption!.paid = true;
  await save(true);
  await redeem('75.00');
  assert.equal(state.lab.redemption!.amount, '75.00');
  assert.deepEqual(amounts, [500_000_000n, 750_000_000n]);
});

test('released orders look up proof by order ID, including when two orders share a receipt hash', async () => {
  const [{ lookUp }, { server }, { deployment }] = await Promise.all([
    import('../src/orders.ts'), import('../src/chain.ts'), import('../src/config.ts'),
  ]);
  const user = Keypair.random().publicKey();
  const fields = {
    amount: nativeToScVal(3_000_000_000n, { type: 'i128' }),
    buyer: nativeToScVal(user, { type: 'address' }),
    cbond: nativeToScVal(0n, { type: 'i128' }),
    claim_hash: nativeToScVal(Buffer.alloc(32, 42)),
    claimed_at: nativeToScVal(20n, { type: 'u64' }),
    deadline: nativeToScVal(80n, { type: 'u64' }),
    minor: nativeToScVal(150_000n, { type: 'i128' }),
    payee_commit: nativeToScVal(Buffer.alloc(32)),
    payer_commit: nativeToScVal(Buffer.alloc(32)),
    rail: nativeToScVal(0, { type: 'u32' }),
    reveal_by: nativeToScVal(0n, { type: 'u64' }),
    seller: nativeToScVal(user, { type: 'address' }),
    status: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Released')]),
    strict: nativeToScVal(false),
    taken_at: nativeToScVal(10n, { type: 'u64' }),
    token: nativeToScVal(deployment.contracts.usdc_sac, { type: 'address' }),
  };
  const escrowResult = xdr.ScVal.scvMap(Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })));
  server.simulateTransaction = async (tx) => {
    assert.ok('operations' in tx);
    const call = invoke(tx.operations[0]);
    const id = scValToNative(call.args[0]);
    switch (call.functionName.toString()) {
      case 'get': return simulation(escrowResult, false);
      case 'reference': return simulation(nativeToScVal(`ORDER ${id}`), false);
      case 'proven':
        if (id === 3n) return rpc.parseRawSimulation({ id: 'sim', latestLedger: 100, error: 'HostError: Error(WasmVm, MissingValue)' });
        if (id === 4n) throw new Error('RPC unavailable');
        return simulation(nativeToScVal(id === 1n), false);
      default: return assert.fail('Lookup must not ask whether the engine has seen the hash');
    }
  };
  const [proved, confirmed, legacy] = await Promise.all([lookUp('1'), lookUp('2'), lookUp('3')]);
  assert.equal(proved.chain.claim_hash, confirmed.chain.claim_hash);
  assert.equal(proved.proven, true);
  assert.equal(confirmed.proven, false);
  assert.equal(legacy.proven, undefined);
  await assert.rejects(lookUp('4'), /RPC unavailable/);
});

test('escrow and mint errors keep their meaning across deployments and token failures', async () => {
  const [{ ContractError, NAMES, escrow, mint, explain, server, simulate }, { checklist }, { deployment }] = await Promise.all([
    import('../src/chain.ts'), import('../src/orders.ts'), import('../src/config.ts'),
  ]);
  const { escrow: escrowId, mint: mintId, usdc_sac: tokenId } = deployment.contracts;
  const failure = (code: number, origin?: string) => {
    const events = origin ? [new xdr.DiagnosticEvent({
      inSuccessfulContractCall: false,
      event: new xdr.ContractEvent({
        ext: xdr.ExtensionPoint.v0(),
        contractId: new xdr.ContractId(StrKey.decodeContract(origin)),
        type: xdr.ContractEventType.diagnostic,
        body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({
          topics: [xdr.ScVal.scvSymbol('error'), xdr.ScVal.scvError(xdr.ScError.sceContract(code))],
          data: xdr.ScVal.scvVoid(),
        })),
      }),
    }).toXDR('base64')] : [];
    return rpc.parseRawSimulation({ id: 'sim', latestLedger: 100, error: `HostError: Error(Contract, #${code})`, events });
  };
  const callOrder = () => simulate((o) => escrow(escrowId).get({ id: 1n }, o), NAMES.escrow);
  const callMint = () => simulate((o) => mint(mintId).stats(o), NAMES.mint);
  const facts = { to: '', from: '', amount: '1500.00', reference: 'ORDER 1', hash: '' };
  const expectError = async (call: () => Promise<unknown>, code: number, name: string, origin?: string) => {
    server.simulateTransaction = async () => failure(code, origin);
    await assert.rejects(call, (error) => {
      assert.ok(error instanceof ContractError, String(error));
      assert.equal(error.code, code);
      assert.equal(error.contractName, name);
      return true;
    });
  };
  await expectError(callOrder, 110, 'PaymentBeforeTake');
  await expectError(callOrder, 10, 'PaymentBeforeTake', escrowId);
  await expectError(callOrder, 10, 'TokenInsufficientBalance', tokenId);
  await expectError(callOrder, 11, 'Error 11');
  await expectError(callMint, 118, 'BondTooSmall');
  await expectError(callMint, 18, 'BondTooSmall', mintId);
  await expectError(callMint, 11, 'TokenNotAuthorized', tokenId);
  assert.equal(explain(new ContractError(10, 'TokenInsufficientBalance')), 'The token balance or account limit does not allow this transfer');
  for (const code of [10, 110]) {
    assert.equal(checklist(0, facts, { ok: false, code, name: 'PaymentBeforeTake' }).at(-1)?.text, 'Paid in time');
  }
  assert.equal(checklist(0, facts, { ok: false, code: 10, name: 'TokenInsufficientBalance' }).at(-1)?.text, 'The contract refused this call');
  assert.equal(checklist(0, facts, { ok: false, code: 102, name: 'WrongState' }).at(-1)?.text, 'The contract refused this call');
});

test('ordinary saves and transaction result writes wait on the same cross-tab state lock', async () => {
  const { commitState, save, state } = await import('../src/store.ts');
  const callbacks: (() => Promise<unknown>)[] = [];
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (key: string, callback: () => Promise<unknown>) => {
      assert.equal(key, `${stateKey}:write`);
      return new Promise((resolve, reject) => callbacks.push(() => callback().then(resolve, reject)));
    },
  } });
  try {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    const theme = state.theme;
    const ordinary = save(true);
    const confirmation = commitState((next) => {
      (next.funding ??= {}).confirmed = { fn: 'fund', hash: 'confirmed' };
    });
    assert.equal(callbacks.length, 2);
    const disk = JSON.parse(storage.getItem(stateKey)!);
    assert.notEqual(disk.theme, theme);
    disk.funding = { otherTab: { fn: 'fund', hash: 'other' } };
    storage.setItem(stateKey, JSON.stringify(disk));
    for (const callback of callbacks) await callback();
    await Promise.all([ordinary, confirmation]);
    const saved = JSON.parse(storage.getItem(stateKey)!);
    assert.equal(saved.theme, theme);
    assert.deepEqual(Object.keys(saved.funding).sort(), ['confirmed', 'otherTab']);
  } finally {
    if (previous) Object.defineProperty(navigator, 'locks', previous);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});

test.after(() => hooks.deregister());
