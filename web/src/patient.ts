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

type Sent = { status: string };
/** Give the RPC client patience, in place. `sendTransaction` also waits out a busy network. */
export function patient<S extends object>(server: S, waits = WAITS): S {
  const s = server as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const name of ['getAccount', 'getLatestLedger', 'getLedgerEntries', 'getTransaction', 'simulateTransaction', 'sendTransaction']) {
    const real = s[name].bind(server);
    s[name] = (...a) => again(() => real(...a), waits);
  }
  const send = s.sendTransaction;
  s.sendTransaction = async (...a) => {
    let r = await send(...a) as Sent;
    for (const ms of waits) {
      if (r.status !== 'TRY_AGAIN_LATER') break;
      await sleep(ms);
      r = await send(...a) as Sent;
    }
    // Sent twice because the first answer was lost: it is on its way, like any other.
    return r.status === 'DUPLICATE' ? { ...r, status: 'PENDING' } : r;
  };
  return server;
}
