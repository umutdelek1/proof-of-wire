// Testnet drops a request now and then, or is too busy for one. Asking again is safe for everything
// the site sends: reads change nothing, and the network never applies one signed transaction twice.
// Kept free of other imports so test/patient.test.ts can run it.

const m = <T extends string>(text: T) => text;
const WAITS = [300, 900, 2000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const SEND_FAILED = /Sending the transaction to the network failed/;
export const STILL_PENDING = /Waited \d+ seconds for transaction to complete/;
export const PENDING_TX_MESSAGE = m('The previous transaction has not been confirmed yet. Nothing new was sent; try again shortly.');

/** Thrown when an earlier signed transaction could not be confirmed yet; no new transaction is sent. */
export class PendingTransactionError extends Error {
  hash: string;
  cause?: unknown;
  constructor(hash: string, cause?: unknown) {
    super(PENDING_TX_MESSAGE);
    this.name = 'PendingTransactionError';
    this.hash = hash;
    this.cause = cause;
  }
}

/** Did the request get lost on the way? An answer, even a refusal, is not lost. */
export function lost(e: unknown): boolean {
  const any = e as { message?: string; response?: { status?: number } };
  const http = any?.response?.status;
  if (http) return http === 429 || http >= 500;
  return /Failed to fetch|fetch failed|NetworkError|Network Error|Load failed|timeout|timed out|ECONN|status code (429|5\d\d)/i.test(String(any?.message ?? e));
}

export function isUncertainSendError(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? e);
  return SEND_FAILED.test(msg) || STILL_PENDING.test(msg) || lost(e);
}

export async function again<T>(f: () => Promise<T>, waits = WAITS, retry = lost): Promise<T> {
  for (const ms of waits) {
    try { return await f(); } catch (e) { if (!retry(e)) throw e; }
    await sleep(ms);
  }
  return f();
}

/** One server behind the RPC address can be a ledger late: it has not seen the step just before. */
export const late = (e: unknown) => ['NotFound', 'WrongState'].includes((e as { contractName?: string })?.contractName ?? '');
export const LEDGER_WAITS = [1000, 2000, 3000, 4000];
/** Without a limit, a connection that dies halfway would leave the page waiting for ever. */
export const RPC_TIMEOUT = 12_000;

export type PendingTx = {
  hash: string;
  /** Transaction `timeBounds.maxTime` in unix seconds (> 0). */
  maxTime?: number;
  /** Transaction `ledgerBounds.maxLedger` (> 0). */
  maxLedger?: number;
};

export type PendingTxStore = {
  get: () => PendingTx | undefined;
  set: (tx: PendingTx) => void;
  clear: () => void;
};

/** Extract the hex transaction hash from a signed Stellar transaction, if available. */
export function txHashOf(tx: unknown): string | undefined {
  const h = (tx as { hash?: () => Uint8Array | string } | null | undefined)?.hash;
  if (typeof h !== 'function') return undefined;
  try {
    const raw = h.call(tx);
    if (typeof raw === 'string') return raw || undefined;
    if (raw instanceof Uint8Array) return Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch { /* unsigned or non-transaction input */ }
  return undefined;
}

/** Extract validity upper bounds (`timeBounds.maxTime`, `ledgerBounds.maxLedger`) from a Stellar transaction. */
export function txBoundsOf(tx: unknown): { maxTime?: number; maxLedger?: number } {
  const any = tx as {
    timeBounds?: { maxTime?: string | number };
    ledgerBounds?: { maxLedger?: string | number };
    innerTransaction?: {
      timeBounds?: { maxTime?: string | number };
      ledgerBounds?: { maxLedger?: string | number };
    };
  } | null | undefined;
  const tb = any?.timeBounds ?? any?.innerTransaction?.timeBounds;
  const lb = any?.ledgerBounds ?? any?.innerTransaction?.ledgerBounds;
  const maxTime = tb?.maxTime !== undefined ? Number(tb.maxTime) : undefined;
  const maxLedger = lb?.maxLedger !== undefined ? Number(lb.maxLedger) : undefined;
  return {
    ...(maxTime && Number.isFinite(maxTime) && maxTime > 0 ? { maxTime } : {}),
    ...(maxLedger && Number.isFinite(maxLedger) && maxLedger > 0 ? { maxLedger } : {}),
  };
}

/** Build a `PendingTx` record (hash + validity bounds) from a signed Stellar transaction. */
export function pendingTxOf(tx: unknown): PendingTx | undefined {
  const hash = txHashOf(tx);
  if (!hash) return undefined;
  return { hash, ...txBoundsOf(tx) };
}

export type TxStatus = 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'PENDING' | (string & {});
export type TxLookup<R = unknown> = {
  status: TxStatus;
  result?: R;
  latestLedger?: number;
  latestLedgerCloseTime?: number | string;
};

/**
 * True only when the RPC's own `getTransaction` ledger state proves a `NOT_FOUND` transaction's
 * validity bound (`timeBounds.maxTime` or `ledgerBounds.maxLedger`) has already passed.
 */
export function txExpired(
  pending: PendingTx,
  lookup: Pick<TxLookup, 'latestLedger' | 'latestLedgerCloseTime'>,
): boolean {
  const closeTime = Number(lookup.latestLedgerCloseTime);
  if (pending.maxTime && pending.maxTime > 0 && Number.isFinite(closeTime) && closeTime > pending.maxTime) {
    return true;
  }
  const ledger = Number(lookup.latestLedger);
  if (pending.maxLedger && pending.maxLedger > 0 && Number.isFinite(ledger) && ledger >= pending.maxLedger) {
    return true;
  }
  return false;
}

export type SendWithRecoveryOptions<T, R = T> = {
  /** Build/sign/send a transaction. Call `recordPending(tx)` as soon as a signed tx is built (before sending). */
  submit: (recordPending: (tx: string | PendingTx) => void) => Promise<T>;
  /** Query the network for a previously submitted tx hash. */
  check: (hash: string) => Promise<TxLookup<R>>;
  /** Build a `T` from a recovered `SUCCESS` lookup (defaults to `lookup.result as T`). */
  onRecovered?: (hash: string, lookup: TxLookup<R>) => T;
  /** Persistent per-action pending tx slot so retries and page reloads resolve the previous hash first. */
  pending?: PendingTxStore;
  /** Whether an error from `submit` may trigger a new submission once no prior tx is live (defaults to `lost`). */
  retry?: (e: unknown) => boolean;
  /** Wait intervals (ms) between retries and transient status-check retries. */
  waits?: number[];
  /** Wait intervals (ms) while polling a pending/unresolved tx. Defaults to `waits`. */
  pollWaits?: number[];
};

function normalizePending(input: string | PendingTx | undefined): PendingTx | undefined {
  if (!input) return undefined;
  if (typeof input === 'string') return { hash: input };
  return input.hash ? input : undefined;
}

/**
 * Submit a transaction without double-sending on uncertain failures, retries, or page reloads.
 * When a previous tx hash is known (from `pending` or the current attempt), its status is resolved first:
 * - SUCCESS: clears `pending` and returns the recovered result without sending a second tx.
 * - FAILED: clears `pending`; safe to create/submit a new tx.
 * - NOT_FOUND after `maxTime`/`maxLedger` expiry: clears `pending`; safe to create/submit a new tx.
 * - PENDING / unexpired NOT_FOUND: polls until resolved; if still unresolved, keeps `pending` and throws `PendingTransactionError`.
 * - Network error during status check: retries the check, then keeps `pending` and throws `PendingTransactionError`.
 */
export async function sendWithRecovery<T, R = T>(opts: SendWithRecoveryOptions<T, R>): Promise<T> {
  const {
    submit, check, onRecovered, pending,
    retry = lost,
    waits = WAITS,
    pollWaits = waits,
  } = opts;

  const recover = (hash: string, lookup: TxLookup<R>): T =>
    onRecovered ? onRecovered(hash, lookup) : (lookup.result as unknown as T);
  const query = (hash: string) => again(() => check(hash), waits);

  let current: PendingTx | undefined = pending?.get();
  const clearPending = () => {
    current = undefined;
    pending?.clear();
  };
  const recordPending = (input: string | PendingTx) => {
    const next = normalizePending(input);
    if (!next) return;
    if (current && current.hash === next.hash && current.maxTime === next.maxTime && current.maxLedger === next.maxLedger) return;
    current = next;
    pending?.set(next);
  };

  type ResolveResult = { outcome: 'recovered'; value: T } | { outcome: 'cleared' };
  const resolvePending = async (tx: PendingTx, cause?: unknown): Promise<ResolveResult> => {
    const lookupOnce = async (): Promise<TxLookup<R>> => {
      try {
        return await query(tx.hash);
      } catch (err) {
        throw new PendingTransactionError(tx.hash, err);
      }
    };

    let status = await lookupOnce();
    if (status.status === 'SUCCESS') {
      clearPending();
      return { outcome: 'recovered', value: recover(tx.hash, status) };
    }
    if (status.status === 'FAILED' || (status.status === 'NOT_FOUND' && txExpired(tx, status))) {
      clearPending();
      return { outcome: 'cleared' };
    }

    for (const ms of pollWaits) {
      await sleep(ms);
      status = await lookupOnce();
      if (status.status === 'SUCCESS') {
        clearPending();
        return { outcome: 'recovered', value: recover(tx.hash, status) };
      }
      if (status.status === 'FAILED' || (status.status === 'NOT_FOUND' && txExpired(tx, status))) {
        clearPending();
        return { outcome: 'cleared' };
      }
    }

    throw new PendingTransactionError(tx.hash, cause);
  };

  if (current) {
    const resolved = await resolvePending(current);
    if (resolved.outcome === 'recovered') return resolved.value;
  }

  let attempt = 0;
  for (;;) {
    try {
      const out = await submit(recordPending);
      clearPending();
      return out;
    } catch (e) {
      if (current) {
        const resolved = await resolvePending(current, e);
        if (resolved.outcome === 'recovered') return resolved.value;
      }

      if (!retry(e) || attempt >= waits.length) throw e;
      await sleep(waits[attempt++]);
    }
  }
}

type Sent = { status: string; hash?: string };
type TxResp = { status: string };
/** Give the RPC client patience, in place. `sendTransaction` preserves uncertainty after a lost response. */
export function patient<S extends object>(server: S, waits = WAITS): S {
  const s = server as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const name of ['getAccount', 'getLatestLedger', 'getLedgerEntries', 'getTransaction', 'simulateTransaction']) {
    const real = s[name].bind(server);
    s[name] = (...a) => again(() => real(...a), waits);
  }
  const realSend = s.sendTransaction.bind(server);
  const getTx = s.getTransaction;
  const checkExisting = async (hash: string): Promise<Sent | undefined> => {
    const seen = await getTx(hash) as TxResp | undefined;
    if (seen && (seen.status === 'SUCCESS' || seen.status === 'FAILED' || seen.status === 'PENDING')) {
      return { status: 'PENDING', hash };
    }
    return undefined;
  };
  s.sendTransaction = async (...a) => {
    const hash = txHashOf(a[0]);
    let uncertain = false;
    let lastLost: unknown;
    const sendOnce = async (): Promise<Sent> => {
      for (let i = 0; ; i++) {
        try {
          const r = await realSend(...a) as Sent;
          // Sent twice because the first answer was lost: it is on its way, like any other.
          if (r.status === 'DUPLICATE') return { ...r, status: 'PENDING', ...(hash && !r.hash ? { hash } : {}) };
          // After a lost response, an ERROR on retry (e.g. txBadSeq because the first send landed)
          // does NOT prove the first send was rejected: keep checking by hash instead of treating as reject.
          if (uncertain && r.status === 'ERROR') {
            if (hash) return { status: 'PENDING', hash };
            throw lastLost;
          }
          return r;
        } catch (e) {
          if (!lost(e)) throw e;
          uncertain = true;
          lastLost = e;
          if (i >= waits.length) throw e;
          await sleep(waits[i]);
          if (hash) {
            const existing = await checkExisting(hash);
            if (existing) return existing;
          }
        }
      }
    };
    let r = await sendOnce();
    for (const ms of waits) {
      if (r.status !== 'TRY_AGAIN_LATER') break;
      await sleep(ms);
      if (hash) {
        const existing = await checkExisting(hash);
        if (existing) return existing;
      }
      r = await sendOnce();
    }
    if (uncertain && r.status !== 'PENDING') {
      if (hash) return { status: 'PENDING', hash };
      throw lastLost;
    }
    return r;
  };
  return server;
}
