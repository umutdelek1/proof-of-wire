// Demo state lives in this browser only (localStorage): throwaway testnet accounts, the
// orders opened here and the receipts the demo bank signed for them.
import type { Rail } from './config.ts';
import type { PendingTx, PendingTxStore } from './patient.ts';

export type TxRecord = { fn: string; hash: string; cpu?: number };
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
  account?: string; reference?: string; deposit?: Deposit; lastMinted?: Deposit; attempts: Attempt[]; redemption?: Redemption; txs: TxRecord[];
};
export type State = { session?: Session; orders: Order[]; lab?: Lab; pending?: Record<string, PendingTx>; theme: 'light' | 'dark'; lang?: 'en' | 'es' };

const KEY = 'proof-of-wire/v2'; // v2: references carry the contract's tag
export const state: State = load();

function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && Array.isArray(s.orders)) return s;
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
/** Persist and redraw. */
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: keep going in memory */ }
  refresh();
}
export function pendingSlot(key: string): PendingTxStore {
  return {
    get: () => {
      const p = state.pending;
      return p && typeof p === 'object' && Object.hasOwn(p, key) ? p[key] : undefined;
    },
    set: (tx) => {
      if (!state.pending || typeof state.pending !== 'object') state.pending = {};
      state.pending[key] = tx;
      save();
    },
    clear: () => {
      if (state.pending && typeof state.pending === 'object' && Object.hasOwn(state.pending, key)) {
        delete state.pending[key];
        if (!Object.keys(state.pending).length) state.pending = undefined;
        save();
      }
    },
  };
}
export function reset() {
  state.session = undefined; state.orders = []; state.lab = undefined; state.pending = undefined;
  save();
}
