// Everything that touches Stellar testnet: accounts, the demo USDC, contract calls.
import { Buffer } from 'buffer';
import { Account, Asset, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, scValToNative, rpc } from '@stellar/stellar-sdk';
import { basicNodeSigner, type AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { FRIENDBOT_URL, PASSPHRASE, RPC_URL, deployment } from './config.ts';
import { Client as Engine, Errors as EngineErrors } from './contracts/engine/index.ts';
import { Client as Escrow, Errors as EscrowErrors } from './contracts/escrow/index.ts';
import { Client as Mint, Errors as MintErrors } from './contracts/mint/index.ts';
import { pendingSlot, save, state, type Session, type TxRecord } from './store.ts';
import { LEDGER_WAITS, PENDING_TX_MESSAGE, PendingTransactionError, RPC_TIMEOUT, again, isUncertainSendError, late, patient, pendingTxOf, sendWithRecovery, txBoundsOf } from './patient.ts';
import { signWithWallet, wallet } from './wallet.ts';
import { m, t } from './i18n.ts';

export { Mint };
export const server = patient(new rpc.Server(RPC_URL, { timeout: RPC_TIMEOUT }));
const FEE = String(Number(BASE_FEE) * 1000); // inclusion bid; testnet lumens
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- bytes
export const buf = (b: Uint8Array) => Buffer.from(b);
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
export const fromHex = (s: string) => Buffer.from(s, 'hex');
export const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
export const fromB64 = (s: string) => Buffer.from(s, 'base64');
export const randomSalt = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
/** "300.00" to 7-decimal token units; "1500.00" to minor units with decimals = 2. */
export function units(amount: string, decimals = 7): bigint {
  const [a, b = ''] = amount.split('.');
  return BigInt(a + b.padEnd(decimals, '0'));
}

// ----------------------------------------------------------------- time
let skew = 0;
/** Ledger time as this browser sees it: the local clock, corrected if it is clearly wrong. */
export const now = () => Math.floor(Date.now() / 1000) + skew;
export async function syncClock() {
  const close = Number((await server.getLatestLedger()).closeTime);
  const d = close - Math.floor(Date.now() / 1000);
  skew = Math.abs(d) > 20 ? d : 0;
}

// --------------------------------------------------------------- errors
export class ContractError extends Error {
  code: number;
  contractName: string;
  constructor(code: number, name: string) {
    super(name);
    this.code = code;
    this.contractName = name;
  }
}
const toError = (text: string, names: Record<number, { message: string }>) => {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1]);
  return code ? new ContractError(code, names[code]?.message ?? `Error ${code}`) : undefined;
};
/** One plain sentence for a failure that is not a contract verdict. */
export function explain(e: unknown): string {
  if (e instanceof PendingTransactionError) return t(PENDING_TX_MESSAGE);
  const any = e as { message?: string; code?: number };
  const m = String(any?.message ?? e);
  if (/declin|reject|denied|cancel|closed the modal/i.test(m)) return t('You declined it in your wallet. Nothing was sent.');
  if (/Failed to fetch|NetworkError|Load failed|timeout|timed out|ECONN/i.test(m)) return t('Stellar testnet did not answer. Check your connection and try again.');
  if (/Account not found/i.test(m)) return t('That account does not exist on testnet. Reset the demo accounts at the bottom of the page.');
  return m.split('\n')[0].slice(0, 220);
}

// -------------------------------------------------------------- signing
const secrets = () => {
  const s = state.session, l = state.lab;
  return [s?.issuer, s?.seller, s?.buyer, l?.admin, l?.issuer, l?.depositorSecret].filter((x): x is string => !!x);
};
export const addr = (secret: string) => Keypair.fromSecret(secret).publicKey();
const localKey = (address: string) => secrets().map((s) => Keypair.fromSecret(s)).find((k) => k.publicKey() === address);
export const isWallet = (address: string) => !localKey(address);

async function signXdr(xdr: string, address: string): Promise<string> {
  const kp = localKey(address);
  if (kp) {
    const tx = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
    tx.sign(kp);
    return tx.toXDR();
  }
  if (wallet.address !== address) throw new Error(t('Connect the wallet that holds {who} to continue.', { who: `${address.slice(0, 4)}…${address.slice(-4)}` }));
  return signWithWallet(xdr, address);
}
const options = (contractId: string, who?: string) => ({
  contractId, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, server,
  ...(who ? { publicKey: who, signTransaction: async (x: string) => ({ signedTxXdr: await signXdr(x, who), signerAddress: who }) } : {}),
});
export const engine = () => new Engine(options(deployment.contracts.engine));
export const escrow = (id: string, who?: string) => new Escrow(options(id, who));
export const mint = (id: string, who?: string) => new Mint(options(id, who));
export const NAMES = { engine: EngineErrors, escrow: EscrowErrors, mint: MintErrors } as const;
const callOptions = { fee: FEE, timeoutInSeconds: 90 };

const unwrap = <T>(r: unknown): T => (r && typeof (r as { unwrap?: unknown }).unwrap === 'function' ? (r as { unwrap(): T }).unwrap() : r as T);
const cpuOf = (tx: AssembledTransaction<unknown>) => {
  try { return Number(tx.simulationData.transactionData.resources.instructions) || undefined; } catch { return undefined; }
};

/** Simulate; throws ContractError when the contract refuses. Nothing is sent. */
export async function simulate<T>(make: (o: typeof callOptions) => Promise<AssembledTransaction<unknown>>, names: Record<number, { message: string }>) {
  const tx = await make(callOptions);
  const failed = (tx.simulation as { error?: string } | undefined)?.error;
  if (failed) throw toError(failed, names) ?? new Error(failed);
  return { tx, value: unwrap<T>(tx.result), cpu: cpuOf(tx) };
}

/** Read what the transaction just before this one made. A late server answers NotFound: ask again. */
export const readNew = async <T>(...a: Parameters<typeof simulate>) => (await again(() => simulate<T>(...a), LEDGER_WAITS, late)).value;

/** A read-only call by name, for contract functions newer than the generated clients. */
export async function read<T>(contractId: string, fn: string, names: Record<number, { message: string }>, ...args: ReturnType<typeof nativeToScVal>[]): Promise<T> {
  const nobody = new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0');
  const tx = new TransactionBuilder(nobody, { fee: FEE, networkPassphrase: PASSPHRASE }).addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(30).build();
  const r = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw toError(r.error, names) ?? new Error(r.error);
  return scValToNative(r.result!.retval) as T;
}
/** Has `app` settled something with this document? Only a proof the engine accepted marks it. */
export const documentUsed = (app: string, docHash: string) => read<boolean>(deployment.contracts.engine, 'used', NAMES.engine,
  nativeToScVal(app, { type: 'address' }), nativeToScVal(fromHex(docHash)));

/** The key registry of PoW Engine: who may change it, and one key. */
export type Registry = { admin: string; guardian: string; verifier: string; key_delay: bigint };
export const registryConfig = () => read<Registry>(deployment.contracts.engine, 'config', NAMES.engine);
export const registeredKey = (id: string) => read<{ issuer: string; scheme: number; active_from: bigint } | null | undefined>(
  deployment.contracts.engine, 'key', NAMES.engine, nativeToScVal(fromHex(id)));

/** Does this order pay out for a transfer to `account`? */
export const paysTo = (contractId: string, id: string, account: string, salt: string) => read<boolean>(contractId, 'pays_to', NAMES.escrow,
  nativeToScVal(BigInt(id), { type: 'u64' }), nativeToScVal(Buffer.from(account)), nativeToScVal(fromHex(salt)));

/** Simulate, sign with the caller's key or wallet, send, and wait for the ledger. */
export async function send<T>(fn: string, make: (o: typeof callOptions) => Promise<AssembledTransaction<unknown>>,
  names: Record<number, { message: string }>, log: TxRecord[], cosigner?: string, actionKey = fn): Promise<T> {
  // Persist the signed tx hash + validity bounds before sending so a timeout, dropped response,
  // retry or page reload always resolves the previous tx first and never submits the same action twice.
  let cpu: number | undefined, wallets = false;
  let lastTx: AssembledTransaction<unknown> | undefined;
  const sent = await sendWithRecovery({
    pending: pendingSlot(actionKey),
    submit: async (recordPending) => {
      const s = await simulate<T>(make, names), tx = s.tx;
      cpu = s.cpu;
      lastTx = tx;
      wallets = isWallet(tx.options.publicKey ?? '');
      if (cosigner) {
        const kp = localKey(cosigner)!;
        await tx.signAuthEntries({ address: cosigner, signAuthEntry: basicNodeSigner(kp, PASSPHRASE).signAuthEntry });
      }
      await tx.sign();
      const pending = pendingTxOf(tx.signed);
      if (pending) recordPending(pending);
      try {
        return await tx.send({
          onSubmitted: (r) => {
            if (r?.hash) recordPending({ ...txBoundsOf(tx.signed), hash: r.hash });
          },
        });
      } catch (e) {
        const fallback = pendingTxOf(tx.signed);
        if (fallback) recordPending(fallback);
        throw e;
      }
    },
    check: (hash) => server.getTransaction(hash),
    onRecovered: (hash, resp) => {
      const r = resp as rpc.Api.GetSuccessfulTransactionResponse;
      const result = r.returnValue
        ? (lastTx ? lastTx.options.parseResultXdr(r.returnValue) : scValToNative(r.returnValue))
        : undefined;
      return {
        sendTransactionResponse: { hash },
        getTransactionResponse: r,
        result,
      } as Awaited<ReturnType<AssembledTransaction<unknown>['signAndSend']>>;
    },
    retry: (e) => !wallets && isUncertainSendError(e),
    waits: [2000, 4000],
    pollWaits: [2000, 3000, 4000, 5000],
  });
  const status = sent.getTransactionResponse?.status;
  if (status === 'FAILED') throw new Error(t('The {fn} transaction failed on the ledger.', { fn }));
  const hash = sent.sendTransactionResponse!.hash;
  if (!log.some((x) => x.hash === hash)) log.push({ fn, hash, cpu });
  save();
  return unwrap<T>(sent.result);
}

/** Build, (for Soroban) simulate, sign with every listed account and send plain operations. */
export async function sendOps(fn: string, source: string, ops: ReturnType<typeof Operation.payment>[], signers: string[], log?: TxRecord[], soroban = false, actionKey = `ops:${source}:${fn}`) {
  const wallets = signers.some(isWallet);
  const outcome = await sendWithRecovery<{ hash: string; done: rpc.Api.GetTransactionResponse }>({
    pending: pendingSlot(actionKey),
    submit: async (recordPending) => {
      const account = await server.getAccount(source);
      const b = new TransactionBuilder(account, { fee: FEE, networkPassphrase: PASSPHRASE }).setTimeout(90);
      for (const op of ops) b.addOperation(op);
      let tx = b.build();
      if (soroban) tx = await server.prepareTransaction(tx) as typeof tx;
      let xdr = tx.toXDR();
      // Local keys first, so a wallet always sees the final transaction.
      for (const a of [...signers].sort((x, y) => Number(isWallet(x)) - Number(isWallet(y)))) xdr = await signXdr(xdr, a);
      const signed = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
      const pending = pendingTxOf(signed);
      const hash = pending?.hash ?? hex(signed.hash());
      recordPending(pending ?? { hash });
      const res = await server.sendTransaction(signed);
      if (res.status !== 'PENDING') {
        throw new Error(t('Testnet refused the {fn} transaction.', { fn }));
      }
      const txHash = res.hash || hash;
      recordPending({ ...txBoundsOf(signed), hash: txHash });
      const done = await server.pollTransaction(txHash, { attempts: 40, sleepStrategy: () => 1000 });
      if (done.status !== 'SUCCESS' && done.status !== 'FAILED') {
        throw new Error(`Waited 40 seconds for transaction to complete (${done.status}).`);
      }
      return { hash: txHash, done };
    },
    check: (hash) => server.getTransaction(hash),
    onRecovered: (hash, resp) => ({ hash, done: resp as rpc.Api.GetTransactionResponse }),
    retry: (e) => !wallets && isUncertainSendError(e),
    waits: [2000, 4000],
    pollWaits: [2000, 3000, 4000, 5000],
  });
  if (outcome.done.status !== 'SUCCESS') {
    throw new Error(t('The {fn} transaction did not succeed ({status}).', { fn, status: outcome.done.status }));
  }
  if (log && !log.some((x) => x.hash === outcome.hash)) log.push({ fn, hash: outcome.hash });
  save();
  return outcome.done;
}

export async function balance(token: string, who: string): Promise<bigint> {
  const source = deployment.accounts['pow-deployer'];
  const tx = new TransactionBuilder(await server.getAccount(source), { fee: FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(token).call('balance', nativeToScVal(who, { type: 'address' }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(t('Could not read the token balance.'));
  return scValToNative(sim.result.retval) as bigint;
}

// -------------------------------------------------- demo accounts and USDC
export const usdcAsset = () => new Asset('USDC', addr(state.session!.issuer));
const exists = (a: string) => server.getAccount(a).then(() => true, (e) => { if (/not found/i.test(String(e?.message))) return false; throw e; });

/** Friendbot, then wait until RPC sees the account. */
async function fund(address: string) {
  const r = await again(() => fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(30_000) }));
  if (!r.ok && r.status !== 400) throw new Error(t('Friendbot could not fund the account (HTTP {code}). Try again in a minute.', { code: r.status }));
  for (let i = 0; i < 20; i++) {
    if (await exists(address)) return;
    await sleep(1000);
  }
  throw new Error(t('Friendbot did not fund the account in time. Try again.'));
}

export const SESSION_STEPS = [m('Fund a testnet account'), m('Create the seller, the buyer and demo USDC'), m('Deploy the USDC contract')];
let running: Promise<Session> | undefined;

/**
 * A private playground for this browser: a seller, a buyer, and a "USDC" test asset issued
 * here (not Circle's). Three transactions, resumable after a reload.
 */
export function ensureSession(): Promise<Session> {
  return (running ??= build().finally(() => { running = undefined; }));
}
async function build(): Promise<Session> {
  let s = state.session;
  if (s && s.stage === 3 && await exists(addr(s.seller))) return s;
  if (!s || s.stage === 3) { // first visit, or testnet was reset since the last one
    s = state.session = { stage: 0, issuer: Keypair.random().secret(), seller: Keypair.random().secret(), buyer: Keypair.random().secret() };
    save();
  }
  const [I, S, B] = [addr(s.issuer), addr(s.seller), addr(s.buyer)];
  const usdc = usdcAsset();
  await syncClock();
  if (s.stage === 0) {
    if (!await exists(S)) await fund(S);
    s.stage = 1; save();
  }
  if (s.stage === 1) {
    if (!await exists(B)) {
      await sendOps('create demo accounts', S, [
        Operation.createAccount({ destination: I, startingBalance: '50' }),
        Operation.createAccount({ destination: B, startingBalance: '3000' }),
        Operation.changeTrust({ asset: usdc }),
        Operation.changeTrust({ asset: usdc, source: B }),
        Operation.payment({ source: I, destination: S, asset: usdc, amount: '50000' }),
        Operation.payment({ source: I, destination: B, asset: usdc, amount: '50000' }),
      ], [S, I, B]);
    }
    s.stage = 2; save();
  }
  if (s.stage === 2) {
    s.usdc = usdc.contractId(PASSPHRASE);
    if (!await server.getContractInstance(s.usdc).then(() => true, () => false)) {
      await sendOps('deploy USDC contract', S, [Operation.createStellarAssetContract({ asset: usdc })], [S], undefined, true);
    }
    s.stage = 3; save();
  }
  return s;
}

/** Give a connected wallet test lumens and this browser's demo USDC (one signature). */
export async function equipWallet(address: string, need: bigint) {
  if (!isWallet(address)) return;
  if (!await exists(address)) await fund(address);
  const has = await balance(state.session!.usdc!, address).catch(() => 0n);
  if (has >= need) return;
  const usdc = usdcAsset(), issuer = addr(state.session!.issuer);
  await sendOps('receive demo USDC', address, [
    Operation.changeTrust({ asset: usdc }),
    Operation.payment({ source: issuer, destination: address, asset: usdc, amount: '50000' }),
  ], [issuer, address]);
}
export { exists, sleep };
