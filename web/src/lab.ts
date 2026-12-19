// The visitor's own PoW Mint: same WASM as the recorded deployment, but this browser holds
// the issuer's admin key. That is the point of the demo: the key cannot print money.
import { Asset, Contract, Keypair, Operation, nativeToScVal } from '@stellar/stellar-sdk';
import { cep, commit, signCep } from './bank.ts';
import { ContractError, Mint, NAMES, addr, b64, balance, buf, ensureSession, exists, fromB64, fromHex, hex, isWallet, equipWallet, mint, now, randomSalt, readNew, send, sendOps, server, simulate, syncClock, units, usdcAsset } from './chain.ts';
import { PASSPHRASE, RAILS, RPC_URL, bankKeys, deployment } from './config.ts';
import type { Stats } from './contracts/mint/index.ts';
import { save, state, type Lab } from './store.ts';
import { wallet } from './wallet.ts';
import { m, t } from './i18n.ts';

const M = NAMES.mint;
export const RESERVE = '646180000000000100', DEPOSITOR = '012180000000000002';
const BOND = 1000n * 10_000_000n; // 1,000.00 USDC
const CFG = deployment.mint_config;
export const RATE = BigInt(CFG.rate);
export const coverFor = (centavos: bigint) => (centavos * RATE * 120n) / 100n;

export const LAUNCH_STEPS = [m('Prepare the demo accounts'), m('Create issuer, admin and depositor'), m('Create the wMXN token contract'), m('Deploy PoW Mint from the same WASM'),
  m('Make the contract the only minter'), m('Lock the issuer account for good'), m('Post a 1,000.00 USDC redemption bond'), m('Open the depositor’s account')] as const;

const wmxn = (l: Lab) => new Asset('WMXN', addr(l.issuer));

/** Eight resumable steps; each one is a real testnet transaction (or a few). */
export async function launch() {
  if (state.lab?.account) return;
  const s = await ensureSession();
  if (!state.lab || state.lab.stage === 0) {
    const demo = Keypair.random();
    state.lab = { stage: 1, admin: Keypair.random().secret(), issuer: Keypair.random().secret(), salt: hex(randomSalt()), attempts: [], txs: [],
      ...(wallet.address ? { depositor: wallet.address } : { depositor: demo.publicKey(), depositorSecret: demo.secret() }) };
    save();
  }
  const l = state.lab, S = addr(s.seller), A = addr(l.admin), W = addr(l.issuer), D = l.depositor;
  const next = () => { l.stage++; save(); };
  if (l.stage === 1) {
    if (!await exists(A)) {
      const demo = !isWallet(D);
      await sendOps('create mint accounts', S, [
        Operation.createAccount({ destination: A, startingBalance: '500' }),
        Operation.createAccount({ destination: W, startingBalance: '50' }),
        ...(demo ? [Operation.createAccount({ destination: D, startingBalance: '200' })] : []),
        Operation.changeTrust({ asset: usdcAsset(), source: A }),
        Operation.payment({ source: addr(s.issuer), destination: A, asset: usdcAsset(), amount: '1000' }),
        ...(demo ? [Operation.changeTrust({ asset: wmxn(l), source: D })] : []),
      ], [S, A, addr(s.issuer), ...(demo ? [D] : [])], l.txs);
    }
    if (isWallet(D)) {
      await equipWallet(D, 1n);
      await sendOps('trust wMXN', D, [Operation.changeTrust({ asset: wmxn(l) })], [D], l.txs);
    }
    next();
  }
  if (l.stage === 2) {
    l.sac = wmxn(l).contractId(PASSPHRASE);
    await sendOps('deploy wMXN contract', A, [Operation.createStellarAssetContract({ asset: wmxn(l) })], [A], l.txs, true);
    next();
  }
  if (l.stage === 3) {
    const instance = await server.getContractInstance(deployment.contracts.mint);
    if (instance.executable.type !== 'contractExecutableWasm') throw new Error(t('The recorded PoW Mint is missing on testnet.'));
    const wasmHash = buf(instance.executable.value.value);
    const client = mint(deployment.contracts.mint, A); // only to reuse its signer
    const deployed = await send<string | { options?: { contractId?: string } }>('deploy PoW Mint', () => Mint.deploy({
      admin: A,
      cfg: { sac: l.sac!, bond_token: s.usdc!, engine: deployment.contracts.engine, issuer: CFG.issuer, reserve_clabe: buf(new TextEncoder().encode(RESERVE)),
        sla: BigInt(CFG.sla), rate: RATE, daily_cap: BigInt(CFG.daily_cap) },
    }, { wasmHash, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, publicKey: A, server,
      signTransaction: client.options.signTransaction, fee: '100000', timeoutInSeconds: 90 }), M, l.txs, undefined, `lab:${A}:deploy-mint`);
    l.mint = typeof deployed === 'string' ? deployed : deployed.options!.contractId!;
    next();
  }
  if (l.stage === 4) {
    await sendOps('set_admin', W, [new Contract(l.sac!).call('set_admin', nativeToScVal(l.mint!, { type: 'address' })) as never], [W], l.txs, true);
    next();
  }
  if (l.stage === 5) {
    await sendOps('lock issuer', W, [Operation.setOptions({ masterWeight: 0 })], [W], l.txs);
    next();
  }
  if (l.stage === 6) {
    await send('post_bond', (o) => mint(l.mint!, A).post_bond({ from: A, amount: BOND }, o), M, l.txs, undefined, `lab:${l.mint}:post_bond`);
    next();
  }
  if (l.stage === 7) {
    const payer_commit = buf(await commit(fromHex(l.salt), DEPOSITOR));
    const id = await send<bigint>('open_account', (o) => mint(l.mint!, D).open_account({ user: D, payer_commit }, o), M, l.txs, A, `lab:${l.mint}:open_account`);
    l.reference = await readNew<string>((o) => mint(l.mint!).deposit_reference({ account: id }, o), M);
    l.account = String(id);
    next();
  }
}

export async function deposit(amount: string) {
  const l = state.lab!;
  await syncClock().catch(() => {});
  const time = now();
  const doc = cep({ time, beneficiary: RESERVE, payer: DEPOSITOR, concepto: `DEPOSITO ${l.reference}`, monto: amount });
  l.deposit = { amount, time, doc: b64(doc), sig: b64(await signCep((await bankKeys()).mx, doc)), minted: false };
  l.attempts = [];
  save();
}

const args = (l: Lab, doc: Uint8Array, sig: Uint8Array) =>
  ({ account: BigInt(l.account!), key_id: fromHex(RAILS[0].keyId), msg: buf(doc), sig: buf(sig), salt: fromHex(l.salt) });

export async function mintDeposit() {
  const l = state.lab!, d = l.deposit!, A = addr(l.admin);
  await send('mint', (o) => mint(l.mint!, A).mint(args(l, fromB64(d.doc), fromB64(d.sig)), o), M, l.txs, undefined, `lab:${l.mint}:mint:${d.time}`);
  d.minted = true;
  l.lastMinted = d;
  save();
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
  const make = (amount: string) => cep({ time: now(), beneficiary: RESERVE, payer: DEPOSITOR, concepto: `DEPOSITO ${l.reference}`, monto: amount });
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
  save();
}

export async function redeem(amount: string) {
  const l = state.lab!;
  const rid = await send<bigint>('redeem', (o) => mint(l.mint!, l.depositor).redeem({ account: BigInt(l.account!), units: units(amount) }, o), M, l.txs, undefined, `lab:${l.mint}:redeem`);
  const reference = await readNew<string>((o) => mint(l.mint!).payout_reference({ rid }, o), M);
  l.redemption = { rid: String(rid), reference, amount, paid: false };
  save();
}
export async function payout() {
  const l = state.lab!, r = l.redemption!, A = addr(l.admin);
  await syncClock().catch(() => {});
  const doc = cep({ time: now(), beneficiary: DEPOSITOR, payer: RESERVE, concepto: `RETIRO ${r.reference}`, monto: r.amount });
  const sig = await signCep((await bankKeys()).mx, doc);
  await send('prove_payout', (o) => mint(l.mint!, A).prove_payout({ rid: BigInt(r.rid), key_id: fromHex(RAILS[0].keyId), msg: buf(doc), sig: buf(sig), salt: fromHex(l.salt) }, o), M, l.txs, undefined, `lab:${l.mint}:prove_payout:${r.rid}`);
  r.paid = true;
  save();
}

export type Books = { minted: bigint; paid_out: bigint; open: bigint; defaulted: bigint; held: bigint; bond: bigint };
/** The mint's own counters, next to the real token balances on testnet. */
export async function books(contract: string, sac: string, holder: string, bondToken: string): Promise<Books> {
  const [{ value }, held, bond] = await Promise.all([
    simulate<Stats>((o) => mint(contract).stats(o), M), balance(sac, holder), balance(bondToken, contract),
  ]);
  return { minted: BigInt(value.minted), paid_out: BigInt(value.paid_out), open: BigInt(value.open), defaulted: BigInt(value.defaulted), held, bond };
}
