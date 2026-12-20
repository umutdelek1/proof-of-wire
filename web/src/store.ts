// Demo state lives in this browser only (localStorage): throwaway testnet accounts, the
// orders opened here and the receipts the demo bank signed for them.
import type { Rail } from './config.ts';
import { INTENT_STORAGE, type SignedIntent } from './intent.ts';

export type TxRecord = { fn: string; hash: string; cpu?: number; action?: string; ledger?: number; inferred?: boolean };
export type Scenario = 'exact' | 'short' | 'third' | 'double' | 'pending';
export type Payment = {
  scenario: Scenario; time: number; to: string; from: string; amount: string; reference: string; status?: string;
  doc: string; sig: string; hash: string; // base64, base64, hex
};
export type Verdict = { ok: boolean; forged: boolean; code?: number; name?: string };
export type ChainOrder = {
  status: string; taken_at: number; claimed_at: number; reveal_by: number; deadline: number; claim_hash?: string; challenged: boolean;
};
export type Order = {
  draftId?: string;
  id: string; reference: string; escrow: string; token?: string; rail: Rail; usdc: string; fiat: string; seller: string; buyer: string; salt: string; created: number;
  txs: TxRecord[]; payment?: Payment; verdicts: Verdict[]; chain: ChainOrder;
  asked?: { account: string; ok: boolean }; // the contract's answer to "does this order pay out for a transfer to this account?"
};
export type Session = { stage: 0 | 1 | 2 | 3; issuer: string; seller: string; buyer: string; usdc?: string }; // secrets: test accounts
export type Deposit = { amount: string; doc: string; sig: string; time: number; minted: boolean };
export type Attempt = { label: string; ok: boolean; code?: number; name?: string };
export type Redemption = { rid: string; reference: string; amount: string; paid: boolean };
export type Lab = {
  stage: number; admin: string; issuer: string; depositor: string; depositorSecret?: string; salt: string; sac?: string; mint?: string;
  reserve?: string; account?: string; reference?: string; deposit?: Deposit; lastMinted?: Deposit; attempts: Attempt[]; redemption?: Redemption; txs: TxRecord[];
};
export type State = { session?: Session; orders: Order[]; lab?: Lab; funding?: Record<string, TxRecord>; theme: 'light' | 'dark'; lang?: 'en' | 'es' };
type SavedState = State & { pending?: Record<string, SignedIntent> }; // pre-journal format

const KEY = 'proof-of-wire/v2'; // v2: references carry the contract's tag
export const LANGUAGE_KEY = `${KEY}:lang`;
export const state: State = load();
let baseline = structuredClone(state);

function readState(): SavedState {
  const s: SavedState | null = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  const current: SavedState = s && Array.isArray(s.orders) ? s : { orders: [], theme: 'light' };
  const language = localStorage.getItem(LANGUAGE_KEY);
  if (language === 'en' || language === 'es') current.lang = language;
  return current;
}
function load(): State {
  try {
    return readState();
  } catch { /* storage blocked or corrupt: start fresh */ }
  return { orders: [], theme: 'light' };
}

let draw = () => {};
let queued = false;
export const onChange = (f: () => void) => { draw = f; };
/** Redraw on the next frame. */
export function refresh() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); });
}

/** The language choice must survive an immediate reload, even while a transaction holds the state lock. */
export function setLanguage(language: NonNullable<State['lang']>) {
  state.lang = language;
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
    baseline.lang = language;
  } catch { /* storage disabled: keep the language for this page */ }
  refresh();
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const orderKey = (o: Order) => `${o.escrow}:${o.id}`;

export function browserLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request(key, () => task()) : task();
}

/** Replay this tab's edits on the latest saved state, including independent orders and tx logs. */
function merge(base: unknown, local: unknown, disk: unknown, key = ''): unknown {
  if (same(base, local)) return disk;
  if (same(base, disk)) return local;
  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(disk) && (key === 'orders' || key === 'txs')) {
    const id: (item: never) => string = key === 'orders' ? orderKey : (tx: TxRecord) => tx.hash;
    const entries = (list: never[]) => new Map(list.map((item) => [id(item), item]));
    const [before, changed, saved] = [base, local, disk].map((list) => entries(list as never[]));
    return [...new Set([...changed.keys(), ...saved.keys()])].map((id) => merge(before.get(id), changed.get(id), saved.get(id))).filter(Boolean);
  }
  if (object(local) && object(disk) && (base === undefined || object(base))) {
    return Object.fromEntries([...new Set([...Object.keys(local), ...Object.keys(disk)])].map((k) => [k,
      merge(object(base) && Object.hasOwn(base, k) ? base[k] : undefined,
        Object.hasOwn(local, k) ? local[k] : undefined, Object.hasOwn(disk, k) ? disk[k] : undefined, k),
    ]));
  }
  return local;
}

function adopt(next: State) {
  const orders = new Map(state.orders.map((o) => [orderKey(o), o]));
  const reuse = <T extends object>(old: T | undefined, value: T) => {
    if (!old) return value;
    for (const key of Object.keys(old) as (keyof T)[]) if (!Object.hasOwn(value, key)) delete old[key];
    return Object.assign(old, value);
  };
  reuse(state, {
    ...next,
    orders: next.orders.map((o) => reuse(orders.get(orderKey(o)), o)),
    session: next.session && reuse(state.session?.issuer === next.session.issuer ? state.session : undefined, next.session),
    lab: next.lab && reuse(state.lab?.admin === next.lab.admin ? state.lab : undefined, next.lab),
  });
}

/** Apply a recovered application result atomically. The in-memory state changes only after persistence. */
export function commitState<T>(update: (current: SavedState) => T): Promise<T> {
  return browserLock(`${KEY}:write`, async () => {
    let result: T, next: SavedState;
    try {
      const disk = readState();
      next = structuredClone(merge(baseline, state, disk) as SavedState);
      result = update(next);
      localStorage.setItem(KEY, JSON.stringify(next));
      baseline = structuredClone(next);
    } catch (cause) { throw new Error(INTENT_STORAGE, { cause }); }
    adopt(next);
    refresh();
    return result;
  });
}

/** Save ordinary UI edits. Transaction results use commitState and surface storage errors. */
export async function save(required = false) {
  if (required) return commitState(() => {});
  try { await commitState(() => {}); } catch { refresh(); }
}

export function refreshSavedState() {
  const disk = readState();
  const next = merge(baseline, state, disk) as State;
  baseline = structuredClone(disk);
  adopt(next);
  refresh();
}

export async function migratePending(importEntry: (action: string, tx: SignedIntent) => void) {
  if (!readState().pending) return;
  await commitState((current) => {
    for (const [action, tx] of Object.entries(current.pending ?? {})) if (tx?.hash) importEntry(action, tx);
    delete current.pending;
  });
}

export function reset() {
  return commitState((current) => { delete current.session; current.orders = []; delete current.lab; delete current.funding; });
}
