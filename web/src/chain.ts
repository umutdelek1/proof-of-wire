// Everything that touches Stellar testnet: accounts, the demo USDC, contract calls.
import { Buffer } from 'buffer';
import { Account, Asset, BASE_FEE, Contract, Keypair, Operation, StrKey, TransactionBuilder, nativeToScVal, scValToNative, rpc, xdr } from '@stellar/stellar-sdk';
import { basicNodeSigner, type AssembledTransaction } from '@stellar/stellar-sdk/contract';
import { ERROR_TEXT, FRIENDBOT_URL, PASSPHRASE, RPC_URL, deployment } from './config.ts';
import { Client as Engine, Errors as EngineErrors } from './contracts/engine/index.ts';
import { Client as Escrow, Errors as EscrowErrors } from './contracts/escrow/index.ts';
import { Client as Mint, Errors as MintErrors } from './contracts/mint/index.ts';
import { browserLock, commitState, migratePending, refreshSavedState, save, state, type Session, type TxRecord } from './store.ts';
import { LEDGER_WAITS, PENDING_TX_MESSAGE, PendingTransactionError, RPC_TIMEOUT, again, late, patient } from './patient.ts';
import { INTENT_LIMIT, INTENT_STORAGE, MISSING_EXPIRY, UNKNOWN_TRANSACTION, createIntentJournal, type Receipt } from './intent.ts';
import type { OrderIntent } from './orders.ts';
import type { LabIntent } from './lab.ts';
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
function simulationError(result: rpc.Api.SimulateTransactionErrorResponse, names: Record<number, { message: string }>, contractId?: string) {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(result.error)?.[1]);
  if (!code) return new Error(result.error);
  const named = names[code]?.message;
  if (named) return new ContractError(code, named);

  // Old escrow and mint deployments used the same codes as the Stellar Asset
  // Contract. The first matching diagnostic identifies where the error began.
  if (code < 100 && (names === NAMES.escrow || names === NAMES.mint)) {
    const origin = result.events.find(({ event }) => {
      const [kind, sc] = event.body.v0.topics;
      return event.contractId && kind?.type === 'scvSymbol' && kind.value === 'error' &&
        sc?.type === 'scvError' && sc.error.type === 'sceContract' && sc.error.contractCode === code;
    })?.event.contractId;
    if (origin && contractId) {
      if (StrKey.encodeContract(origin.value) === contractId) {
        const legacy = names[code + 100]?.message;
        if (legacy) return new ContractError(code, legacy);
      } else if (code === 10 || code === 11) {
        return new ContractError(code, code === 10 ? 'TokenInsufficientBalance' : 'TokenNotAuthorized');
      }
    }
  }
  return new ContractError(code, `Error ${code}`);
}
/** One plain sentence for a failure that is not a contract verdict. */
export function explain(e: unknown): string {
  if (e instanceof PendingTransactionError) return t(PENDING_TX_MESSAGE);
  if (e instanceof ContractError && Object.hasOwn(ERROR_TEXT, e.contractName)) return t(ERROR_TEXT[e.contractName]);
  const any = e as { message?: string; code?: number };
  const m = String(any?.message ?? e);
  if ([INTENT_LIMIT, INTENT_STORAGE, MISSING_EXPIRY, UNKNOWN_TRANSACTION].some((message) => message === m)) return t(m);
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
  const signed = await signWithWallet(xdr, address);
  const expected = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
  const actual = TransactionBuilder.fromXDR(signed, PASSPHRASE);
  const inner = 'innerTransaction' in actual ? actual.innerTransaction : actual;
  if (hex(inner.hash()) !== hex(expected.hash())) throw new Error(t('The wallet changed the transaction before signing.'));
  return signed;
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
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    const op = tx.built?.operations[0];
    const call = op?.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract' ? op.func.invokeContract : undefined;
    const address = call?.contractAddress;
    const contractId = address?.type === 'scAddressTypeContract' ? StrKey.encodeContract(address.contractId.value) : undefined;
    throw simulationError(tx.simulation, names, contractId);
  }
  return { tx, value: unwrap<T>(tx.result), cpu: cpuOf(tx) };
}

/** Read what the transaction just before this one made. A late server answers NotFound: ask again. */
export const readNew = async <T>(...a: Parameters<typeof simulate>) => (await again(() => simulate<T>(...a), LEDGER_WAITS, late)).value;

/** A read-only call by name, for contract functions newer than the generated clients. */
export async function read<T>(contractId: string, fn: string, names: Record<number, { message: string }>, ...args: ReturnType<typeof nativeToScVal>[]): Promise<T> {
  const nobody = new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0');
  const tx = new TransactionBuilder(nobody, { fee: FEE, networkPassphrase: PASSPHRASE }).addOperation(new Contract(contractId).call(fn, ...args)).setTimeout(30).build();
  const r = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw simulationError(r, names, contractId);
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

type SessionIntent =
  | { kind: 'legacy' }
  | { kind: 'session'; fn: string; seller: string; buyer: string; stage: 2 | 3; token?: string }
  | { kind: 'funding'; fn: string; wallet: string; token: string; fundingKey: string };
type Action = (SessionIntent | OrderIntent | LabIntent) & {
  operations?: { source: string; xdr: string[]; signers: string[]; soroban: boolean };
};
type Recorded = { tx: TxRecord; value: unknown; candidate?: string };
type Handler = {
  finish(input: Action, result: Recorded): Promise<unknown> | unknown;
  verify?(input: Action, candidate?: string): Promise<Receipt | undefined>;
};
const handlers = new Map<Action['kind'], Handler>();
export function registerIntent<K extends Action['kind']>(kind: K,
  finish: (input: Extract<Action, { kind: K }>, result: Recorded) => Promise<unknown> | unknown,
  verify?: (input: Extract<Action, { kind: K }>, candidate?: string) => Promise<Receipt | undefined>) {
  handlers.set(kind, { finish: finish as Handler['finish'], verify: verify as Handler['verify'] });
}

const journal = createIntentJournal<Action>({
  storage: () => localStorage,
  lock: typeof navigator !== 'undefined' && navigator.locks
    ? browserLock : undefined,
  check: async (hash) => {
    const response = await server.getTransaction(hash);
    return { ...response, receipt: response.status === 'SUCCESS' ? { valueXdr: response.returnValue?.toXDR('base64'), ledger: response.ledger } : undefined };
  },
  submit: async (envelope) => { await server.sendTransaction(TransactionBuilder.fromXDR(envelope, PASSPHRASE)); },
  finish: async (intent, receipt) => {
    const handler = handlers.get(intent.input.kind);
    if (!handler || !intent.signed || !('fn' in intent.input)) throw new Error(UNKNOWN_TRANSACTION);
    const { fn } = intent.input;
    const { hash, cpu, candidate } = intent.signed;
    const recovered = !receipt.valueXdr && !receipt.resolvedId && candidate ? await handler.verify?.(intent.input, candidate) : undefined;
    const value = receipt.valueXdr ? scValToNative(xdr.ScVal.fromXDR(receipt.valueXdr, 'base64')) : receipt.resolvedId ?? recovered?.resolvedId;
    return handler.finish(intent.input, { tx: { fn, hash, cpu, action: intent.action, inferred: receipt.inferred, ledger: receipt.ledger }, value, candidate });
  },
  verify: (intent) => handlers.get(intent.input.kind)?.verify?.(intent.input, intent.signed?.candidate) ?? Promise.resolve(undefined),
});

const importLegacy = () => migratePending((action, tx) => journal.importLegacy(action, tx, { kind: 'legacy' }));
let reconciling: Promise<boolean> | undefined;
export function reconcileIntents(onError: (e: unknown) => void, skip: () => boolean) {
  return (reconciling ??= (async () => {
    await importLegacy();
    return journal.reconcile(onError, skip);
  })().catch((e) => { onError(e); return false; }).finally(() => { reconciling = undefined; }));
}

type SendOptions<T> = {
  action: string; legacyAction?: string; cosigner?: string;
  completed?: () => { value: T } | undefined;
};
async function runIntent<T, I extends Exclude<Action, { kind: 'legacy' }>>(fn: string, options: SendOptions<T>, input: () => I | Promise<I>,
  prepare: (input: I) => Promise<{ tx: ReturnType<typeof TransactionBuilder.fromXDR>; cpu?: number; candidate?: string }>) {
  await importLegacy();
  return journal.run<T>(options.action, input, async (record) => {
    const prepared = await prepare(record as I);
    const sentAfter = Number((await server.getLatestLedger()).closeTime);
    return { ...prepared, sentAfter };
  }, {
    legacyAction: options.legacyAction,
    completed: () => { refreshSavedState(); return options.completed?.(); },
    failed: () => new Error(t('The {fn} transaction failed on the ledger.', { fn })),
  });
}

/** Prepare and sign from the intent's saved inputs. The journal handles submission and finalization. */
export function send<T, I extends Exclude<Action, { kind: 'legacy' }>>(fn: string, options: SendOptions<T>, input: () => I | Promise<I>,
  make: (input: I, o: typeof callOptions) => Promise<AssembledTransaction<unknown>>, names: Record<number, { message: string }>) {
  return runIntent(fn, options, input, async (params) => {
    const { tx, cpu } = await simulate((o) => make(params, o), names);
    if (options.cosigner) {
      const kp = localKey(options.cosigner);
      if (!kp) throw new Error(t('Connect the wallet that holds {who} to continue.', { who: options.cosigner }));
      await tx.signAuthEntries({ address: options.cosigner, signAuthEntry: basicNodeSigner(kp, PASSPHRASE).signAuthEntry });
    }
    await tx.sign();
    const needsCandidate = params.kind === 'order.open' || params.kind === 'lab.open' || params.kind === 'lab.deploy';
    const simulation = tx.simulation;
    const result = needsCandidate && simulation && rpc.Api.isSimulationSuccess(simulation) && simulation.result
      ? scValToNative(simulation.result.retval) : undefined;
    const candidate = typeof result === 'bigint' || typeof result === 'string' ? String(result) : undefined;
    return { tx: tx.signed!, cpu, candidate };
  });
}

export function sendOps<I extends Exclude<Action, { kind: 'legacy' }>>(input: I, source: string,
  ops: ReturnType<typeof Operation.payment>[], signers: string[], options: SendOptions<void>, soroban = false) {
  return runIntent(input.fn, options, () => ({
    ...input, operations: { source, signers, soroban, xdr: ops.map((op) => op.toXDR('base64')) },
  }), async ({ operations: saved }) => {
    const account = await server.getAccount(saved.source);
    const b = new TransactionBuilder(account, { fee: FEE, networkPassphrase: PASSPHRASE }).setTimeout(90);
    for (const op of saved.xdr) b.addOperation(xdr.Operation.fromXDR(op, 'base64'));
    const raw = b.build();
    const tx = saved.soroban ? await server.prepareTransaction(raw) : raw;
    let envelope = tx.toXDR();
    // The wallet sees the complete transaction after all the local signatures.
    for (const a of [...saved.signers].sort((x, y) => Number(isWallet(x)) - Number(isWallet(y)))) envelope = await signXdr(envelope, a);
    return { tx: TransactionBuilder.fromXDR(envelope, PASSPHRASE) };
  });
}

export function logTransaction(log: TxRecord[], tx: TxRecord) {
  if (!log.some((x) => x.hash === tx.hash)) log.push(tx);
}

async function tokenBalance(token: string, who: string, allowMissingTrustline = false) {
  const source = deployment.accounts['pow-deployer'];
  const tx = new TransactionBuilder(await server.getAccount(source), { fee: FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(token).call('balance', nativeToScVal(who, { type: 'address' }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  // A wallet getting its first demo USDC has no trustline yet. Preserve the
  // observed ledger for the pending-funding check, and propagate other errors.
  if (allowMissingTrustline && rpc.Api.isSimulationError(sim) && sim.error === 'HostError: Error(Contract, #13)') {
    return { value: 0n, ledger: sim.latestLedger };
  }
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(t('Could not read the token balance.'));
  return { value: scValToNative(sim.result.retval) as bigint, ledger: sim.latestLedger };
}
export const balance = async (token: string, who: string) => (await tokenBalance(token, who)).value;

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
registerIntent('session', (input) => commitState((current) => {
  const s = current.session;
  if (s && addr(s.seller) === input.seller && s.stage < input.stage) {
    s.stage = input.stage;
    if (input.token) s.usdc = input.token;
  }
}), async ({ stage, buyer, token }) => {
  if (stage === 2 && await exists(buyer)) return {};
  if (stage === 3 && token && await server.getContractInstance(token)) return {};
});
registerIntent('funding', (input, { tx }) => commitState((current) => {
  (current.funding ??= {})[input.fundingKey] = tx;
}));
let running: Promise<Session> | undefined;

/**
 * A private playground for this browser: a seller, a buyer, and a "USDC" test asset issued
 * here (not Circle's). Three transactions, resumable after a reload.
 */
export function ensureSession(): Promise<Session> {
  return (running ??= browserLock('pow:demo-session', build).finally(() => { running = undefined; }));
}
async function build(): Promise<Session> {
  refreshSavedState();
  let s = state.session;
  if (s && s.stage === 3 && await exists(addr(s.seller))) return s;
  if (!s || s.stage === 3) { // first visit, or testnet was reset since the last one
    s = state.session = { stage: 0, issuer: Keypair.random().secret(), seller: Keypair.random().secret(), buyer: Keypair.random().secret() };
    await save(true);
  }
  const [I, S, B] = [addr(s.issuer), addr(s.seller), addr(s.buyer)];
  const usdc = usdcAsset();
  await syncClock();
  if (s.stage === 0) {
    if (!await exists(S)) await fund(S);
    s.stage = 1;
    await save(true);
  }
  if (s.stage === 1) {
    if (!await exists(B)) {
      const fn = 'create demo accounts';
      await sendOps({ kind: 'session', fn, seller: S, buyer: B, stage: 2 }, S, [
        Operation.createAccount({ destination: I, startingBalance: '50' }),
        Operation.createAccount({ destination: B, startingBalance: '3000' }),
        Operation.changeTrust({ asset: usdc }),
        Operation.changeTrust({ asset: usdc, source: B }),
        Operation.payment({ source: I, destination: S, asset: usdc, amount: '50000' }),
        Operation.payment({ source: I, destination: B, asset: usdc, amount: '50000' }),
      ], [S, I, B], { action: `ops:${S}:${fn}`, completed: () => state.session!.stage >= 2 ? { value: undefined } : undefined });
    } else {
      s.stage = 2;
      await save(true);
    }
  }
  if (s.stage === 2) {
    const token = usdc.contractId(PASSPHRASE);
    if (!await contractExists(token)) {
      const fn = 'deploy USDC contract';
      await sendOps({ kind: 'session', fn, seller: S, buyer: B, stage: 3, token }, S,
        [Operation.createStellarAssetContract({ asset: usdc })], [S], {
          action: `ops:${S}:${fn}`, completed: () => state.session!.stage >= 3 ? { value: undefined } : undefined,
        }, true);
    } else {
      s.usdc = token; s.stage = 3;
      await save(true);
    }
  }
  return s;
}

/** Give a connected wallet test lumens and this browser's demo USDC (one signature). */
export async function equipWallet(address: string, need: bigint) {
  if (!isWallet(address)) return;
  if (!await exists(address)) await fund(address);
  const usdc = usdcAsset(), issuer = addr(state.session!.issuer);
  const token = usdc.contractId(PASSPHRASE), fundingKey = `${token}:${address}`;
  const previous = state.funding?.[fundingKey], fn = 'receive demo USDC';
  const observed = await tokenBalance(token, address, true);
  if (observed.value >= need) return;
  if (previous?.ledger && observed.ledger <= previous.ledger) throw new PendingTransactionError(previous.hash);
  await sendOps({ kind: 'funding', fn, wallet: address, token, fundingKey }, address, [
    Operation.changeTrust({ asset: usdc }),
    Operation.payment({ source: issuer, destination: address, asset: usdc, amount: '50000' }),
  ], [issuer, address], {
    action: `funding:${fundingKey}:${previous?.hash ?? 'first'}`, legacyAction: `ops:${address}:${fn}`,
    completed: () => state.funding?.[fundingKey]?.hash !== previous?.hash ? { value: undefined } : undefined,
  });
}
export { exists, sleep };

async function contractExists(id: string) {
  try { return !!await server.getContractInstance(id); }
  catch (e) { if ((e as { code?: number })?.code === 404) return false; throw e; }
}
