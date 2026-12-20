// The visitor's own PoW Mint: same WASM as the recorded deployment, but this browser holds
// the issuer's admin key. That is the point of the demo: the key cannot print money.
import { Asset, Contract, Keypair, Operation, nativeToScVal } from '@stellar/stellar-sdk';
import { cep, commit, sha256, signCep } from './bank.ts';
import { ContractError, Mint, NAMES, addr, b64, balance, buf, documentUsed, ensureSession, exists, fromB64, fromHex, hex, isWallet, equipWallet, logTransaction, mint, now, randomSalt, read, readNew, registerIntent, send, sendOps, server, simulate, syncClock, units, usdcAsset } from './chain.ts';
import { PASSPHRASE, RAILS, RPC_URL, bankKeys, deployment } from './config.ts';
import type { Account, Redemption as ChainRedemption, Stats } from './contracts/mint/index.ts';
import { browserLock, commitState, refreshSavedState, save, state, type Deposit, type Lab } from './store.ts';
import { UNKNOWN_TRANSACTION } from './intent.ts';
import { wallet } from './wallet.ts';
import { m, t } from './i18n.ts';

const M = NAMES.mint;
export const DEPOSITOR = '012180000000000002';
const BOND = 1000n * 10_000_000n; // 1,000.00 USDC
const CFG = deployment.mint_config;
const RESERVE = new TextDecoder().decode(fromHex(CFG.reserve_clabe));
const LEGACY_RESERVE = '646180000000000100';
export const reserveAccount = (lab: Lab) => lab.reserve ?? LEGACY_RESERVE;
export const RATE = BigInt(CFG.rate);
export const coverFor = (centavos: bigint) => (centavos * RATE * 120n) / 100n;

export const LAUNCH_STEPS = [m('Prepare the demo accounts'), m('Create issuer, admin and depositor'), m('Create the wMXN token contract'), m('Deploy PoW Mint from the same WASM'),
  m('Make the contract the only minter'), m('Lock the issuer account for good'), m('Post a 1,000.00 USDC redemption bond'), m('Open the depositor’s account')] as const;

const wmxn = (l: Lab) => new Asset('WMXN', addr(l.issuer));
type LabStep = { kind: 'lab.step'; fn: string; admin: string; stage?: number; sac?: string; contract?: string; amount?: string };
type Deploy = { kind: 'lab.deploy'; fn: string; admin: string; sac: string; bondToken: string; engine: string;
  issuer: string; reserve: string; sla: string; rate: string; dailyCap: string; wasmHash: string; salt: string };
type OpenAccount = { kind: 'lab.open'; fn: string; admin: string; contract: string; user: string; payer: string; salt: string };
type Redeem = { kind: 'lab.redeem'; fn: string; admin: string; contract: string; user: string; account: string; amount: string; after?: string };
type MintDeposit = { kind: 'lab.mint'; fn: string; admin: string; contract: string; account: string; keyId: string; salt: string; deposit: Deposit };
type Payout = { kind: 'lab.payout'; fn: string; admin: string; contract: string; rid: string; keyId: string; salt: string; doc: string; sig: string };
export type LabIntent = LabStep | Deploy | OpenAccount | Redeem | MintDeposit | Payout;

const matchingLab = (l: Lab | undefined, admin: string) => l && addr(l.admin) === admin ? l : undefined;
function updateLab(input: LabIntent, tx: Lab['txs'][number], apply: (l: Lab) => void) {
  return commitState((current) => {
    const l = matchingLab(current.lab, input.admin);
    if (!l) throw new Error(UNKNOWN_TRANSACTION);
    if (l.txs.some((record) => record.hash === tx.hash)) return;
    apply(l);
    logTransaction(l.txs, tx);
  });
}
function idOf(value: unknown) {
  if (typeof value === 'bigint' || typeof value === 'string') return String(value);
  throw new Error(UNKNOWN_TRANSACTION);
}

registerIntent('lab.step', (input, { tx }) => updateLab(input, tx, (l) => {
  if (input.sac) l.sac = input.sac;
  if (input.stage) l.stage = Math.max(l.stage, input.stage);
}), async (input) => {
  if (input.fn === 'deploy wMXN contract' && input.sac && await server.getContractInstance(input.sac)) return {};
  if (input.fn === 'create mint accounts' && await exists(input.admin)) return {};
});
registerIntent('lab.deploy', (input, { tx, value }) => updateLab(input, tx, (l) => {
  l.mint = idOf(value); l.reserve = input.reserve; l.stage = Math.max(l.stage, 4);
}), async (input, candidate) => {
  if (!candidate) return;
  const { executable } = await server.getContractInstance(candidate);
  if (executable.type === 'contractExecutableWasm' && hex(executable.value.value) === input.wasmHash) return { resolvedId: candidate };
});
registerIntent('lab.open', async (input, { tx, value }) => {
  const id = idOf(value);
  const reference = await readNew<string>((o) => mint(input.contract).deposit_reference({ account: BigInt(id) }, o), M);
  return updateLab(input, tx, (l) => {
    l.reference = reference; l.account = id; l.salt = input.salt; l.stage = Math.max(l.stage, 8);
  });
}, async (input, candidate) => {
  if (!candidate) return;
  const account = await read<Account>(input.contract, 'account', M, nativeToScVal(BigInt(candidate), { type: 'u64' }));
  if (account.user === input.user && hex(account.payer_commit) === hex(await commit(fromHex(input.salt), input.payer))) return { resolvedId: candidate };
});
registerIntent('lab.redeem', async (input, { tx, value }) => {
  const rid = idOf(value);
  const reference = await readNew<string>((o) => mint(input.contract).payout_reference({ rid: BigInt(rid) }, o), M);
  return updateLab(input, tx, (l) => {
    if (l.redemption?.rid === input.after) l.redemption = { rid, reference, amount: input.amount, paid: false };
  });
});
registerIntent('lab.mint', (input, { tx }) => updateLab(input, tx, (l) => {
  const minted = { ...input.deposit, minted: true };
  if (l.deposit?.doc === minted.doc) l.deposit = minted;
  l.lastMinted = minted;
}), async (input) => {
  if (await documentUsed(input.contract, hex(await sha256(fromB64(input.deposit.doc))))) return {};
});
registerIntent('lab.payout', (input, { tx }) => updateLab(input, tx, (l) => {
  if (l.redemption?.rid === input.rid) l.redemption.paid = true;
}), async (input) => {
  const r = await read<ChainRedemption>(input.contract, 'redemption', M, nativeToScVal(BigInt(input.rid), { type: 'u64' }));
  if (r.settled) return {};
});

function labOptions(action: string, admin: string, legacyAction?: string) {
  return { action, legacyAction, completed: () => matchingLab(state.lab, admin)?.txs.some((tx) => tx.action === action) ? { value: undefined } : undefined };
}

/** Eight resumable steps; each one is a real testnet transaction (or a few). */
export async function launch() {
  await browserLock('pow:launch-mint', launchSteps);
}
async function launchSteps() {
  refreshSavedState();
  if (state.lab?.account) return;
  const s = await ensureSession();
  if (!state.lab || state.lab.stage === 0) {
    const demo = Keypair.random();
    state.lab = { stage: 1, admin: Keypair.random().secret(), issuer: Keypair.random().secret(), salt: hex(randomSalt()), attempts: [], txs: [],
      ...(wallet.address ? { depositor: wallet.address } : { depositor: demo.publicKey(), depositorSecret: demo.secret() }) };
    await save(true);
  }
  const l = state.lab, S = addr(s.seller), A = addr(l.admin), W = addr(l.issuer), D = l.depositor;
  const step = (fn: string, from: string, stage?: number, sac?: string) => ({
    input: { kind: 'lab.step' as const, fn, admin: A, stage, sac },
    options: labOptions(`lab:${A}:step:${fn}`, A, `ops:${from}:${fn}`),
  });
  if (l.stage === 1) {
    if (!await exists(A)) {
      const demo = !isWallet(D);
      const { input, options } = step('create mint accounts', S);
      await sendOps(input, S, [
        Operation.createAccount({ destination: A, startingBalance: '500' }),
        Operation.createAccount({ destination: W, startingBalance: '50' }),
        ...(demo ? [Operation.createAccount({ destination: D, startingBalance: '200' })] : []),
        Operation.changeTrust({ asset: usdcAsset(), source: A }),
        Operation.payment({ source: addr(s.issuer), destination: A, asset: usdcAsset(), amount: '1000' }),
        ...(demo ? [Operation.changeTrust({ asset: wmxn(l), source: D })] : []),
      ], [S, A, addr(s.issuer), ...(demo ? [D] : [])], options);
    }
    if (isWallet(D)) {
      await equipWallet(D, 1n);
      const { input, options } = step('trust wMXN', D, 2);
      await sendOps(input, D, [Operation.changeTrust({ asset: wmxn(l) })], [D], options);
    } else {
      l.stage = 2;
      await save(true);
    }
  }
  if (l.stage === 2) {
    const { input, options } = step('deploy wMXN contract', A, 3, wmxn(l).contractId(PASSPHRASE));
    await sendOps(input, A, [Operation.createStellarAssetContract({ asset: wmxn(l) })], [A], options, true);
  }
  if (l.stage === 3) {
    const fn = 'deploy PoW Mint';
    await send<void, Deploy>(fn, labOptions(`lab:${A}:deploy-mint`, A), async () => {
      const instance = await server.getContractInstance(deployment.contracts.mint);
      if (instance.executable.type !== 'contractExecutableWasm') throw new Error(t('The recorded PoW Mint is missing on testnet.'));
      return { kind: 'lab.deploy', fn, admin: A, sac: l.sac!, bondToken: s.usdc!, engine: deployment.contracts.engine,
        issuer: CFG.issuer, reserve: RESERVE, sla: String(CFG.sla), rate: String(RATE), dailyCap: String(CFG.daily_cap),
        wasmHash: hex(instance.executable.value.value), salt: hex(randomSalt()) };
    }, (i) => Mint.deploy({
      admin: i.admin,
      cfg: { sac: i.sac, bond_token: i.bondToken, engine: i.engine, issuer: i.issuer, reserve_clabe: buf(new TextEncoder().encode(i.reserve)),
        sla: BigInt(i.sla), rate: BigInt(i.rate), daily_cap: BigInt(i.dailyCap) },
    }, { wasmHash: fromHex(i.wasmHash), salt: fromHex(i.salt), rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, publicKey: i.admin, server,
      signTransaction: mint(deployment.contracts.mint, i.admin).options.signTransaction, fee: '100000', timeoutInSeconds: 90 }), M);
  }
  if (l.stage === 4) {
    const { input, options } = step('set_admin', W, 5);
    await sendOps(input, W, [new Contract(l.sac!).call('set_admin', nativeToScVal(l.mint!, { type: 'address' }))], [W], options, true);
  }
  if (l.stage === 5) {
    const { input, options } = step('lock issuer', W, 6);
    await sendOps(input, W, [Operation.setOptions({ masterWeight: 0 })], [W], options);
  }
  if (l.stage === 6) {
    const fn = 'post_bond';
    await send<void, LabStep>(fn, labOptions(`lab:${l.mint}:post_bond`, A),
      () => ({ kind: 'lab.step', fn, admin: A, contract: l.mint!, amount: String(BOND), stage: 7 }),
      (i, o) => mint(i.contract!, i.admin).post_bond({ from: i.admin, amount: BigInt(i.amount!) }, o), M);
  }
  if (l.stage === 7) {
    const fn = 'open_account';
    await send<void, OpenAccount>(fn, { ...labOptions(`lab:${l.mint}:open_account`, A), cosigner: A },
      () => ({ kind: 'lab.open', fn, admin: A, contract: l.mint!, user: D, salt: l.salt, payer: DEPOSITOR }),
      async (i, o) => mint(i.contract, i.user).open_account({ user: i.user, payer_commit: buf(await commit(fromHex(i.salt), i.payer)) }, o), M);
  }
}

export async function deposit(amount: string) {
  const l = state.lab!;
  await syncClock().catch(() => {});
  const time = now();
  const doc = cep({ time, beneficiary: reserveAccount(l), payer: DEPOSITOR, concepto: `DEPOSITO ${l.reference}`, monto: amount });
  l.deposit = { amount, time, doc: b64(doc), sig: b64(await signCep((await bankKeys()).mx, doc)), minted: false };
  l.attempts = [];
  await save();
}

const args = (l: Lab, doc: Uint8Array, sig: Uint8Array) =>
  ({ account: BigInt(l.account!), key_id: fromHex(RAILS[0].keyId), msg: buf(doc), sig: buf(sig), salt: fromHex(l.salt) });

export async function mintDeposit() {
  const l = state.lab!, d = l.deposit!, A = addr(l.admin);
  const fn = 'mint';
  await send<void, MintDeposit>(fn, labOptions(`lab:${l.mint}:mint:${await sha256(fromB64(d.doc)).then(hex)}`, A, `lab:${l.mint}:mint:${d.time}`),
    () => ({ kind: 'lab.mint', fn, admin: A, contract: l.mint!, account: l.account!, keyId: RAILS[0].keyId, salt: l.salt, deposit: d }),
    (i, o) => mint(i.contract, i.admin).mint({ account: BigInt(i.account), key_id: fromHex(i.keyId), msg: fromB64(i.deposit.doc), sig: fromB64(i.deposit.sig), salt: fromHex(i.salt) }, o), M);
}

export const ATTACKS = {
  self: { title: m('Sign a deposit yourself'), text: m('A perfect receipt for 100,000.00 MXN, signed with a key you made') },
  edit: { title: m('Edit the amount'), text: m('The bank’s real receipt, changed to 100,000.00 MXN') },
  reuse: { title: m('Use a receipt twice'), text: m('The receipt that already minted once') },
  bond: { title: m('Take the bond'), text: m('Withdraw the whole 1,000.00 USDC bond right now') },
} as const;

/** Try to mint with the issuer's own admin key and no new deposit. Simulated: a refusal costs nothing. */
export async function attack(kind: keyof typeof ATTACKS) {
  const l = state.lab!, A = addr(l.admin), keys = await bankKeys();
  const make = (amount: string) => cep({ time: now(), beneficiary: reserveAccount(l), payer: DEPOSITOR, concepto: `DEPOSITO ${l.reference}`, monto: amount });
  let doc: Uint8Array = make('100000.00'), sig: Uint8Array = new Uint8Array(256);
  if (kind === 'self') sig = await signCep(keys.rogue, make('100000.00'));
  else if (kind === 'edit') sig = fromB64((l.deposit ?? l.lastMinted)?.sig ?? b64(await signCep(keys.mx, make('1.00'))));
  else if (kind === 'reuse') { doc = fromB64(l.lastMinted!.doc); sig = fromB64(l.lastMinted!.sig); }
  const call = kind === 'bond' ? (o: { fee: string; timeoutInSeconds: number }) => mint(l.mint!, A).withdraw_bond({ to: A, amount: BOND }, o)
    : (o: { fee: string; timeoutInSeconds: number }) => mint(l.mint!, A).mint(args(l, doc, sig), o);
  const label = ATTACKS[kind].title;
  l.attempts = l.attempts.filter((a) => a.label !== label);
  try {
    await simulate(call, M);
    l.attempts.push({ label, ok: true });
  } catch (e) {
    if (!(e instanceof ContractError)) throw e;
    l.attempts.push({ label, ok: false, code: e.code, name: e.contractName });
  }
  await save();
}

export async function redeem(amount: string) {
  const l = state.lab!;
  const after = l.redemption?.rid, A = addr(l.admin), fn = 'redeem';
  if (l.redemption && !l.redemption.paid) return;
  await send<void, Redeem>(fn, labOptions(`lab:${l.mint}:redeem:${after ?? 'first'}`, A, `lab:${l.mint}:redeem`),
    () => ({ kind: 'lab.redeem', fn, admin: A, contract: l.mint!, user: l.depositor, account: l.account!, amount, after }),
    (i, o) => mint(i.contract, i.user).redeem({ account: BigInt(i.account), units: units(i.amount) }, o), M);
}
export async function payout() {
  const l = state.lab!, r = l.redemption!, A = addr(l.admin);
  const fn = 'prove_payout';
  await send<void, Payout>(fn, labOptions(`lab:${l.mint}:prove_payout:${r.rid}`, A), async () => {
    await syncClock().catch(() => {});
    const doc = cep({ time: now(), beneficiary: DEPOSITOR, payer: reserveAccount(l), concepto: `RETIRO ${r.reference}`, monto: r.amount });
    const sig = await signCep((await bankKeys()).mx, doc);
    return { kind: 'lab.payout', fn, admin: A, contract: l.mint!, rid: r.rid, keyId: RAILS[0].keyId, salt: l.salt, doc: b64(doc), sig: b64(sig) };
  }, (i, o) => mint(i.contract, i.admin).prove_payout({ rid: BigInt(i.rid), key_id: fromHex(i.keyId), msg: fromB64(i.doc), sig: fromB64(i.sig), salt: fromHex(i.salt) }, o), M);
}

export type Books = { minted: bigint; paid_out: bigint; open: bigint; defaulted: bigint; held: bigint; bond: bigint };
/** The mint's own counters, next to the real token balances on testnet. */
export async function books(contract: string, sac: string, holder: string, bondToken: string): Promise<Books> {
  const [{ value }, held, bond] = await Promise.all([
    simulate<Stats>((o) => mint(contract).stats(o), M), balance(sac, holder), balance(bondToken, contract),
  ]);
  return { minted: BigInt(value.minted), paid_out: BigInt(value.paid_out), open: BigInt(value.open), defaulted: BigInt(value.defaulted), held, bond };
}
