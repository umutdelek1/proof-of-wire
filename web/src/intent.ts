import { PendingTransactionError, txBoundsOf, txHashOf } from './patient.ts';

const m = <T extends string>(text: T) => text;
export const INTENT_STORAGE = m('Could not save the transaction in this browser. Check that local storage is available.');
export const INTENT_LIMIT = m('Too many transactions are awaiting confirmation. Check them on-chain before continuing.');
export const UNKNOWN_TRANSACTION = m('The previous transaction could not be verified. Check it on-chain before continuing.');
export const MISSING_EXPIRY = m('The transaction needs a finite time limit before it can be sent.');
export const INTENT_PREFIX = 'pow:intent:';
const LIMIT = 64;

type Envelope = { toXDR(): string };
export type SignedIntent = {
  hash: string; xdr?: string; maxTime?: number; maxLedger?: number; sentAfter?: number;
  cpu?: number; candidate?: string;
};
export type Receipt = { valueXdr?: string; resolvedId?: string; ledger?: number; inferred?: boolean };
export type IntentInput = { kind: string };
export type Intent<I extends IntentInput = IntentInput> = {
  intentId: string; action: string; input: I; signed?: SignedIntent; receipt?: Receipt;
};
export type Lookup = { status: string; oldestLedgerCloseTime?: number | string; latestLedgerCloseTime?: number | string; receipt?: Receipt };
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
type Lock = <T>(key: string, task: () => Promise<T>) => Promise<T>;
type Prepared = { tx: Envelope; sentAfter: number; cpu?: number; candidate?: string };

function storageOp<T>(run: () => T): T {
  try { return run(); } catch (cause) { throw new Error(INTENT_STORAGE, { cause }); }
}

export function createIntentJournal<I extends IntentInput>({ storage, lock, check, submit, finish, verify, waits = [0, 1000, 2000, 3000, 4000, 5000, 5000, 5000] }: {
  storage: () => Storage;
  lock?: Lock;
  check(hash: string): Promise<Lookup>;
  submit(xdr: string): Promise<void>;
  finish(intent: Intent<I>, receipt: Receipt): Promise<unknown>;
  verify?(intent: Intent<I>): Promise<Receipt | undefined>;
  waits?: number[];
}) {
  const keyOf = (action: string) => INTENT_PREFIX + action;
  const localLocks = new Map<string, Promise<unknown>>();
  const locked: Lock = lock ?? (async (key, task) => {
    const running = localLocks.get(key);
    const next = (running ?? Promise.resolve()).catch(() => {}).then(task);
    localLocks.set(key, next);
    try { return await next; } finally { if (localLocks.get(key) === next) localLocks.delete(key); }
  });
  const get = (key: string): Intent<I> | undefined => storageOp(() => {
    const raw = storage().getItem(key);
    if (!raw) return;
    const intent: Intent<I> = JSON.parse(raw);
    if (!intent.intentId || !intent.input?.kind || keyOf(intent.action) !== key) throw new Error('Invalid intent');
    return intent;
  });
  const put = (key: string, intent: Intent<I>) => storageOp(() => storage().setItem(key, JSON.stringify(intent)));
  const remove = (key: string, intent: Intent<I>) => {
    if (get(key)?.intentId === intent.intentId) storageOp(() => storage().removeItem(key));
  };
  const keys = () => storageOp(() => {
    const items = storage();
    return Array.from({ length: items.length }, (_, i) => items.key(i)).filter((k): k is string => !!k?.startsWith(INTENT_PREFIX));
  });

  async function resolve(key: string, intent: Intent<I>, wait: number[], cause?: unknown): Promise<{ value: unknown } | undefined> {
    const done = async (receipt: Receipt) => {
      if (!intent.receipt) put(key, { ...intent, receipt });
      const value = await finish(intent, receipt);
      remove(key, intent);
      return { value };
    };
    if (intent.receipt) return done(intent.receipt);
    const tx = intent.signed;
    if (!tx) { remove(key, intent); return; }

    for (const ms of wait) {
      if (ms) await new Promise((r) => setTimeout(r, ms));
      let lookup: Lookup;
      try { lookup = await check(tx.hash); } catch (e) { throw new PendingTransactionError(tx.hash, e); }
      if (lookup.status === 'SUCCESS') return done(lookup.receipt ?? {});
      if (lookup.status === 'FAILED') { remove(key, intent); return; }
      if (lookup.status !== 'NOT_FOUND') continue;
      const latest = Number(lookup.latestLedgerCloseTime);
      if (tx.maxTime && (!Number.isFinite(latest) || latest <= tx.maxTime)) continue;
      const oldest = Number(lookup.oldestLedgerCloseTime);
      if (tx.maxTime && tx.sentAfter && oldest > 0 && oldest <= tx.sentAfter) { remove(key, intent); return; }
      const receipt = await verify?.(intent).catch(() => undefined);
      if (receipt) return done({ ...receipt, inferred: true });
      throw new Error(UNKNOWN_TRANSACTION);
    }
    throw new PendingTransactionError(tx.hash, cause);
  }

  return {
    async run<T>(action: string, input: () => I | Promise<I>, prepare: (input: I) => Promise<Prepared>, options: {
      completed?: () => { value: T } | undefined;
      legacyAction?: string;
      failed: () => Error;
    }): Promise<T> {
      const key = keyOf(action);
      return locked(key, async () => {
        const previous = get(key);
        if (previous) {
          const settled = await resolve(key, previous, waits);
          if (settled) return settled.value as T;
        }
        if (options.legacyAction && options.legacyAction !== action) {
          const legacyKey = keyOf(options.legacyAction);
          await locked(legacyKey, async () => {
            const legacy = get(legacyKey);
            if (legacy) await resolve(legacyKey, legacy, waits);
          });
        }
        const completed = options.completed?.();
        if (completed) return completed.value;
        const intent: Intent<I> = { intentId: crypto.randomUUID(), action, input: await input() };
        await locked(INTENT_PREFIX, async () => {
          if (get(key)) throw new Error(INTENT_STORAGE);
          if (keys().length >= LIMIT) throw new Error(INTENT_LIMIT);
          put(key, intent);
        });
        let prepared: Prepared;
        try { prepared = await prepare(intent.input); } catch (e) { remove(key, intent); throw e; }
        const { tx, sentAfter, cpu, candidate } = prepared;
        const bounds = txBoundsOf(tx), hash = txHashOf(tx);
        if (!bounds.maxTime || !hash || !Number.isFinite(sentAfter) || sentAfter <= 0) {
          remove(key, intent);
          throw new Error(MISSING_EXPIRY);
        }
        if (get(key)?.intentId !== intent.intentId) throw new Error(INTENT_STORAGE);
        intent.signed = { ...bounds, hash, xdr: tx.toXDR(), sentAfter, cpu, candidate };
        put(key, intent);
        let cause: unknown;
        try { await submit(intent.signed.xdr!); } catch (e) { cause = e; }
        const settled = await resolve(key, intent, waits, cause);
        if (settled) return settled.value as T;
        throw options.failed();
      });
    },

    // Previous versions only stored a hash and optional bounds. No input or submission anchor can be recovered.
    importLegacy(action: string, signed: SignedIntent, input: I) {
      const key = keyOf(action);
      if (!get(key)) put(key, { action, intentId: crypto.randomUUID(), input, signed });
    },

    async reconcile(onError: (error: unknown) => void, skip: () => boolean = () => false) {
      let completed = false;
      await Promise.all(keys().map(async (key) => {
        if (skip() || localLocks.has(key)) return;
        try {
          await locked(key, async () => {
            if (skip()) return;
            const intent = get(key);
            if (intent && await resolve(key, intent, [0])) completed = true;
          });
        } catch (e) { onError(e); }
      }));
      return completed;
    },
  };
}
