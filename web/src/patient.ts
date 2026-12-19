// Testnet drops a request now and then, or is too busy for one. Asking again is safe for everything
// the site sends: reads change nothing, and the network never applies one signed transaction twice.
// Kept free of other imports so test/patient.test.ts can run it.

const m = <T extends string>(text: T) => text;
const WAITS = [300, 900, 2000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
    ...(maxTime && Number.isSafeInteger(maxTime) && maxTime > 0 ? { maxTime } : {}),
    ...(maxLedger && Number.isSafeInteger(maxLedger) && maxLedger > 0 ? { maxLedger } : {}),
  };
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
