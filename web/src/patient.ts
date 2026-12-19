// Testnet drops a request now and then, or is too busy for one. Asking again is safe for everything
// the site sends: reads change nothing, and the network never applies one signed transaction twice.
// Kept free of other imports so test/patient.test.ts can run it.

const WAITS = [300, 900, 2000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Did the request get lost on the way? An answer, even a refusal, is not lost. */
export function lost(e: unknown): boolean {
  const any = e as { message?: string; response?: { status?: number } };
  const http = any?.response?.status;
  if (http) return http === 429 || http >= 500;
  return /Failed to fetch|fetch failed|NetworkError|Network Error|Load failed|timeout|timed out|ECONN|status code (429|5\d\d)/i.test(String(any?.message ?? e));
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

export type TxStatus = 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'PENDING' | (string & {});
export type TxLookup<R = unknown> = { status: TxStatus; result?: R };

export type SendWithRecoveryOptions<T, R = T> = {
  /** Build/sign/send a transaction. Call `recordHash(hash)` as soon as a signed tx hash is known. */
  submit: (recordHash: (hash: string) => void) => Promise<T>;
  /** Query the network for a previously submitted tx hash. */
  check: (hash: string) => Promise<TxLookup<R>>;
  /** Build a `T` from a recovered `SUCCESS` lookup (defaults to `lookup.result as T`). */
  onRecovered?: (hash: string, lookup: TxLookup<R>) => T;
  /** Whether an error from `submit` may trigger a new submission (defaults to `lost`). */
  retry?: (e: unknown) => boolean;
  /** Whether an error leaves a recorded tx hash in an uncertain state worth checking. */
  uncertain?: (e: unknown) => boolean;
  /**
   * When true for `e`, `NOT_FOUND` means the RPC explicitly rejected the tx before inclusion
   * (e.g. bad sequence on a lagging node), so re-submitting is safe without waiting out the mempool.
   */
  notFoundMeansDropped?: (e: unknown) => boolean;
  /** Wait intervals (ms) between retries and transient status-check retries. */
  waits?: number[];
  /** Wait intervals (ms) while polling a pending/unresolved tx. Defaults to `waits`. */
  pollWaits?: number[];
};

/**
 * Submit a transaction without double-sending on uncertain failures (timeouts, dropped responses).
 * When a previous tx hash is known, its on-chain status is queried first:
 * - SUCCESS: returns the recovered result without sending a second tx.
 * - PENDING / NOT_FOUND: polls until resolved; never double-sends while unresolved.
 * - FAILED: safe to submit again if `retry(e)` allows it.
 * - Network error during status check: retries the check, then fails without sending a second tx.
 */
export async function sendWithRecovery<T, R = T>(opts: SendWithRecoveryOptions<T, R>): Promise<T> {
  const {
    submit, check, onRecovered,
    retry = lost,
    uncertain = () => true,
    notFoundMeansDropped = () => false,
    waits = WAITS,
    pollWaits = waits,
  } = opts;

  const recover = (hash: string, lookup: TxLookup<R>): T =>
    onRecovered ? onRecovered(hash, lookup) : (lookup.result as unknown as T);
  const query = (hash: string) => again(() => check(hash), waits);

  let lastHash: string | undefined;
  let attempt = 0;

  for (;;) {
    try {
      return await submit((h) => { if (h) lastHash = h; });
    } catch (e) {
      if (lastHash && (uncertain(e) || retry(e))) {
        const hash = lastHash;
        let status = await query(hash);
        if (status.status === 'SUCCESS') return recover(hash, status);

        const dropped = notFoundMeansDropped(e);
        if (status.status === 'PENDING' || (status.status === 'NOT_FOUND' && !dropped)) {
          for (const ms of pollWaits) {
            await sleep(ms);
            status = await query(hash);
            if (status.status === 'SUCCESS') return recover(hash, status);
            if (status.status === 'FAILED') break;
          }
        }

        if (status.status === 'SUCCESS') return recover(hash, status);
        if (status.status !== 'FAILED' && !(status.status === 'NOT_FOUND' && dropped)) throw e;
        lastHash = undefined;
      }

      if (!retry(e) || attempt >= waits.length) throw e;
      await sleep(waits[attempt++]);
    }
  }
}

type Sent = { status: string; hash?: string };
type TxResp = { status: string };
/** Give the RPC client patience, in place. `sendTransaction` checks tx status before re-sending. */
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
    if (seen && (seen.status === 'SUCCESS' || seen.status === 'FAILED')) {
      return { status: 'PENDING', hash };
    }
    return undefined;
  };
  const sendOnce = async (...a: unknown[]): Promise<Sent> => {
    const hash = txHashOf(a[0]);
    for (let i = 0; ; i++) {
      try {
        return await realSend(...a) as Sent;
      } catch (e) {
        if (!lost(e) || i >= waits.length) throw e;
        await sleep(waits[i]);
        if (hash) {
          const existing = await checkExisting(hash);
          if (existing) return existing;
        }
      }
    }
  };
  s.sendTransaction = async (...a) => {
    const hash = txHashOf(a[0]);
    let r = await sendOnce(...a);
    for (const ms of waits) {
      if (r.status !== 'TRY_AGAIN_LATER') break;
      await sleep(ms);
      if (hash) {
        const existing = await checkExisting(hash);
        if (existing) return existing;
      }
      r = await sendOnce(...a);
    }
    // Sent twice because the first answer was lost: it is on its way, like any other.
    return r.status === 'DUPLICATE' ? { ...r, status: 'PENDING' } : r;
  };
  return server;
}
