import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { Account, Keypair, SorobanDataBuilder, nativeToScVal, rpc, scValToNative, xdr, type Transaction } from '@stellar/stellar-sdk';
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
  save(true);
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
  save(true);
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
  save(true);
  await redeem('75.00');
  assert.equal(state.lab.redemption!.amount, '75.00');
  assert.deepEqual(amounts, [500_000_000n, 750_000_000n]);
});

test.after(() => hooks.deregister());
