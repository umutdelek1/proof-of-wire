// Pure URL, cache and token-safety helpers.
// Kept free of Vite-only imports and DOM globals so node:test unit tests can import them directly.

const m = <T extends string>(text: T) => text;

export const ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set(['lang', 'theme']);
export const ORDER_ID_RE = /^\d{1,15}$/;

export const isOrderId = (id: string | undefined): id is string =>
  typeof id === 'string' && ORDER_ID_RE.test(id);

/**
 * Parse URL search parameters into a Map containing only allowlisted keys.
 * Prototype-related keys (`__proto__`, `constructor`, `prototype`), unknown keys, and empty
 * values are ignored. Repeated keys keep the first non-empty value.
 */
export function parseQueryParams(search: string, allowed: ReadonlySet<string> = ALLOWED_QUERY_KEYS): Map<string, string> {
  const out = new Map<string, string>();
  if (!search) return out;
  for (const [key, value] of new URLSearchParams(search)) {
    if (!allowed.has(key)) continue;
    if (!value || out.has(key)) continue;
    out.set(key, value);
  }
  return out;
}

/** Parse `location.hash` (`#/order/123` or `#/order/123?foo=bar`) into `[page, id]`. */
export function parseRoute(hash: string | undefined): [page: string, id: string | undefined] {
  const clean = (hash ?? '').replace(/^#\/?/, '').split('?')[0];
  const [page = '', id] = clean.split('/');
  return [page, id];
}

export type LookEntry<T> = T | 'missing' | 'unavailable' | 'reading';

/**
 * Map-backed cache for orders looked up from URL hash IDs.
 * Rejects non-numeric IDs (including `__proto__`, `constructor`, `prototype`, empty strings)
 * without touching `Object.prototype` or mutating the cache.
 */
export function createOrderCache<T>(ended: (o: T) => boolean) {
  const entries = new Map<string, LookEntry<T>>();
  return {
    get(id: string | undefined): LookEntry<T> | undefined {
      if (!isOrderId(id)) return 'missing';
      return entries.get(id);
    },
    async load(
      id: string | undefined,
      fetchOrder: (id: string) => Promise<T>,
      isNotFound: (e: unknown) => boolean,
      onUpdate: () => void,
    ): Promise<void> {
      if (!isOrderId(id)) {
        onUpdate();
        return;
      }
      const had = entries.get(id);
      if (had === 'reading' || had === 'missing' || (typeof had === 'object' && ended(had))) return;
      if (typeof had !== 'object') {
        entries.set(id, 'reading');
        onUpdate();
      }
      try {
        entries.set(id, await fetchOrder(id));
      } catch (e) {
        if (typeof had !== 'object') entries.set(id, isNotFound(e) ? 'missing' : 'unavailable');
      }
      onUpdate();
    },
    clear() {
      entries.clear();
    },
  };
}

export const ISSUER_TRUST_WARNING = m('Unrecognized token. Its issuer can freeze or claw back balances, and the contract cannot prevent it.');
export const UNVERIFIED_TOKEN_WARNING = m('Token not verified yet. Checking this order’s token on-chain.');

/** True only when `token` matches the deployment's known test USDC contract ID. */
export function isKnownToken(token: string | undefined, knownToken: string): boolean {
  return Boolean(token) && Boolean(knownToken) && token === knownToken;
}

/**
 * Returns the issuer trust warning key:
 * - `undefined` only when `token` is verified to match `knownToken`
 * - `UNVERIFIED_TOKEN_WARNING` when `token` is missing (`undefined`) on a legacy saved order
 * - `ISSUER_TRUST_WARNING` when `token` is empty or does not match `knownToken`
 */
export function issuerTrustWarning(token: string | undefined, knownToken: string): string | undefined {
  if (token === undefined) return UNVERIFIED_TOKEN_WARNING;
  return isKnownToken(token, knownToken) ? undefined : ISSUER_TRUST_WARNING;
}

export type SyncableOrder = { id: string; escrow: string; token?: string; chain: { status: string } };

/**
 * Decides whether a saved order needs a chain sync, and performs a one-time chain backfill
 * for legacy terminal (`Released`/`Refunded`) orders that lack a stored `token`.
 */
export function createOrderSyncPolicy<O extends SyncableOrder>(isTerminal: (o: O) => boolean) {
  const backfilled = new Set<string>();
  const keyOf = (o: O) => `${o.escrow}:${o.id}`;
  return {
    shouldSync(o: O): boolean {
      if (!isTerminal(o)) return true;
      return o.token === undefined && !backfilled.has(keyOf(o));
    },
    async syncIfNeeded(o: O, runSync: (order: O) => Promise<void>): Promise<boolean> {
      if (!this.shouldSync(o)) return false;
      if (isTerminal(o) && o.token === undefined) backfilled.add(keyOf(o));
      await runSync(o);
      return true;
    },
  };
}
