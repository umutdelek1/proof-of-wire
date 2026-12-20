// Order logic: what the buyer's bank signs, which contract rule each error belongs to, and
// the actions on PoW Escrow. No DOM here.
import { cep, commit, sha256, signCep, signPs256, ukPayment, type UkAccount } from './bank.ts';
import { ContractError, NAMES, addr, b64, buf, ensureSession, equipWallet, escrow, fromB64, fromHex, hex, logTransaction, now, paysTo, randomSalt, readNew, registerIntent, send, simulate, sleep, syncClock, units } from './chain.ts';
import { BUYER_BOND_BPS, CHALLENGE_BOND_BPS, ERROR_TEXT, RAILS, bankKeys, deployment, type Rail } from './config.ts';
import type { Escrow as ChainEscrow } from './contracts/escrow/index.ts';
import { commitState, save, state, type ChainOrder, type Order, type Payment, type Scenario } from './store.ts';
import { UNKNOWN_TRANSACTION } from './intent.ts';
import { clock, mask, money, type Check, type Row, type Stamp } from './ui.ts';
import { LEDGER_WAITS, again, late } from './patient.ts';
import { wallet } from './wallet.ts';
import { m, t } from './i18n.ts';

const E = NAMES.escrow;
export const terminal = (o: Order) => o.chain.status === 'Released' || o.chain.status === 'Refunded';
export const bond = (usdc: string, bps: bigint) => (units(usdc) * bps) / 10_000n;
export const buyerBond = (usdc: string) => bond(usdc, BUYER_BOND_BPS);
export const challengeBond = (usdc: string) => bond(usdc, CHALLENGE_BOND_BPS);

/** Read an order from the contract (a simulation, no signature). */
export const readOrder = async (contract: string, id: string) => facts(await raw(contract, id));
const raw = async (contract: string, id: string) => (await simulate<ChainEscrow>((o) => escrow(contract).get({ id: BigInt(id) }, o), E)).value;
function facts(e: ChainEscrow): ChainOrder {
  return {
    status: e.status.tag, taken_at: Number(e.taken_at), claimed_at: Number(e.claimed_at), reveal_by: Number(e.reveal_by),
    deadline: Number(e.deadline), claim_hash: e.claim_hash ? hex(e.claim_hash) : undefined, challenged: Number(e.reveal_by) > 0,
  };
}
/** Everything the contracts know about an order, for somebody who did not open it. */
export type Looked = { chain: ChainOrder; token: string; rail: Rail; usdc: string; fiat: string; seller: string; buyer?: string; reference: string; proven?: boolean };

async function proofStatus(contract: string, id: string): Promise<boolean | undefined> {
  try {
    return (await simulate<boolean>((o) => escrow(contract).proven({ id: BigInt(id) }, o), E)).value;
  } catch (e) {
    // This read has no external calls. The original deployment lacks the entry point.
    if (e instanceof Error && e.message === 'HostError: Error(WasmVm, MissingValue)') return undefined;
    throw e;
  }
}

export async function lookUp(id: string, contract = deployment.contracts.escrow): Promise<Looked> {
  const e = await raw(contract, id), chain = facts(e);
  const [{ value: reference }, proven] = await Promise.all([
    simulate<string>((o) => escrow(contract).reference({ id: BigInt(id) }, o), E),
    chain.status === 'Released' && chain.claim_hash ? proofStatus(contract, id) : false,
  ]);
  const plain = (v: bigint, d: number) => { const s = v.toString().padStart(d + 1, '0'); return `${s.slice(0, -d)}.${s.slice(-d)}`; };
  return { chain, token: e.token, rail: e.rail as Rail, usdc: plain(BigInt(e.amount), 7), fiat: plain(BigInt(e.minor), 2), seller: e.seller, buyer: e.buyer, reference, proven };
}
export async function sync(o: Order) {
  const e = await readNew<ChainEscrow>((opt) => escrow(o.escrow).get({ id: BigInt(o.id) }, opt), E);
  const next = facts(e);
  if (JSON.stringify(next) !== JSON.stringify(o.chain) || o.token !== e.token) {
    await commitState((current) => {
      const saved = current.orders.find((x) => x.id === o.id && x.escrow === o.escrow);
      if (saved) { saved.chain = next; saved.token = e.token; }
    });
  }
}

export type Draft = { id: string; rail: Rail; usdc: string; fiat: string; walletRole: 'buyer' | 'seller'; demo?: boolean };
type OpenIntent = {
  kind: 'order.open'; fn: 'open'; draft: Draft; escrow: string; buyer: string; seller: string;
  token: string; salt: string; payee: string; deadline: number; created: number; strict: boolean;
};
type OrderAction = {
  kind: 'order.action'; fn: 'take' | 'claim' | 'confirm' | 'challenge' | 'finalize' | 'prove'; escrow: string; id: string; who: string;
  payer?: string; salt?: string; docHash?: string; keyId?: string; doc?: string; sig?: string; forged?: boolean;
};
export type OrderIntent = OpenIntent | OrderAction;

registerIntent('order.open', async (input, { tx, value }) => {
  const { draft, escrow: contract, token, seller, buyer, salt, created, deadline } = input;
  if (typeof value !== 'bigint' && typeof value !== 'string') throw new Error(UNKNOWN_TRANSACTION);
  const id = String(value);
  const reference = await readNew<string>((o) => escrow(contract).reference({ id: BigInt(id) }, o), E);
  const order: Order = {
    id, draftId: draft.id, reference, escrow: contract, token, rail: draft.rail, usdc: draft.usdc, fiat: draft.fiat,
    seller, buyer, salt, created, txs: [tx], verdicts: [],
    chain: { status: 'Open', taken_at: 0, claimed_at: 0, reveal_by: 0, deadline, challenged: false },
  };
  return commitState((current) => {
    const existing = current.orders.find((o) => o.escrow === contract && o.id === id);
    if (existing) return existing;
    current.orders.unshift(order);
    return order;
  });
}, async (input, candidate) => {
  if (!candidate) return;
  const e = await raw(input.escrow, candidate);
  if (e.seller === input.seller && e.token === input.token && Number(e.rail) === input.draft.rail &&
      BigInt(e.amount) === units(input.draft.usdc) && BigInt(e.minor) === units(input.draft.fiat, 2) &&
      Number(e.deadline) === input.deadline && await paysTo(input.escrow, candidate, input.payee, input.salt)) return { resolvedId: candidate };
});

export async function open(d: Draft): Promise<Order> {
  const mine = d.demo ? undefined : wallet.address;
  const contract = deployment.contracts.escrow, draft = { ...d };
  const legacySeller = mine && d.walletRole === 'seller' ? mine : state.session && addr(state.session.seller);
  return send<Order, OpenIntent>('open', {
    action: `order:open:${contract}:draft:${d.id}`, legacyAction: legacySeller ? `order:open:${contract}:${legacySeller}` : undefined,
    completed: () => {
      const order = state.orders.find((o) => o.draftId === draft.id && o.escrow === contract);
      return order && { value: order };
    },
  }, async () => {
    const s = await ensureSession();
    const seller = mine && draft.walletRole === 'seller' ? mine : addr(s.seller);
    const buyer = mine && draft.walletRole === 'buyer' ? mine : addr(s.buyer);
    if (mine) await equipWallet(mine, units(draft.usdc) * 2n);
    const created = now();
    return { kind: 'order.open', fn: 'open', draft, escrow: contract, buyer, seller, token: s.usdc!,
      salt: hex(randomSalt()), payee: RAILS[draft.rail].seller, deadline: created + 3600, created, strict: false };
  }, async (input, o) => escrow(input.escrow, input.seller).open({
    seller: input.seller, token: input.token, amount: units(input.draft.usdc), minor: units(input.draft.fiat, 2), rail: input.draft.rail,
    payee_commit: buf(await commit(fromHex(input.salt), input.payee)), deadline: BigInt(input.deadline), strict: input.strict,
  }, o), E);
}

registerIntent('order.action', async (input, { tx }) => {
  const e = await readNew<ChainEscrow>((opt) => escrow(input.escrow).get({ id: BigInt(input.id) }, opt), E);
  return commitState((current) => {
    const order = current.orders.find((o) => o.escrow === input.escrow && o.id === input.id);
    if (!order || order.txs.some((x) => x.hash === tx.hash)) return;
    order.chain = facts(e);
    order.token = e.token;
    if (input.fn === 'prove') order.verdicts.push({ ok: true, forged: !!input.forged });
    logTransaction(order.txs, tx);
  });
}, async (input) => {
  const e = await raw(input.escrow, input.id);
  const chain = facts(e);
  if (input.fn === 'take' && e.buyer === input.who && e.payer_commit &&
      hex(e.payer_commit) === hex(await commit(fromHex(input.salt!), input.payer!))) return {};
  if (input.fn === 'claim' && chain.claim_hash === input.docHash) return {};
  if (input.fn === 'challenge' && chain.challenged) return {};
  if ((input.fn === 'confirm' || input.fn === 'finalize') && (chain.status === 'Released' || chain.status === 'Refunded')) return {};
  if (input.fn === 'prove' && chain.status === 'Released' && chain.claim_hash === input.docHash &&
      await proofStatus(input.escrow, input.id)) return {};
});

const act = (o: Order, fn: OrderAction['fn'], who: string, extra: Partial<OrderAction> = {}) => {
  const action = `order:${o.escrow}:${o.id}:${fn}`;
  return again(() => send<void, OrderAction>(fn, {
    action,
    completed: () => state.orders.find((x) => x.id === o.id && x.escrow === o.escrow)?.txs.some((tx) => tx.action === action) ? { value: undefined } : undefined,
  }, () => ({ ...extra, kind: 'order.action', fn, escrow: o.escrow, id: o.id, who }), async (i, opt) => {
    const c = escrow(i.escrow, i.who), id = BigInt(i.id);
    switch (i.fn) {
      case 'take': return c.take({ id, buyer: i.who, payer_commit: buf(await commit(fromHex(i.salt!), i.payer!)) }, opt);
      case 'claim': return c.claim({ id, cep_hash: fromHex(i.docHash!) }, opt);
      case 'prove': return c.prove({ id, key_id: fromHex(i.keyId!), msg: fromB64(i.doc!), sig: fromB64(i.sig!), salt: fromHex(i.salt!) }, opt);
      default: return c[i.fn]({ id }, opt);
    }
  }, E), LEDGER_WAITS.slice(1, 3), late);
};

export async function take(o: Order) {
  await act(o, 'take', o.buyer, { salt: o.salt, payer: RAILS[o.rail].buyer });
  await askAccount(o, RAILS[o.rail].seller).catch(() => {}); // only advice; the order goes on without it
}
/** The order holds only a hash of the seller's account, so a careful buyer asks before paying. */
export async function askAccount(o: Order, account: string) {
  o.asked = { account, ok: await paysTo(o.escrow, o.id, account, o.salt) };
  await save();
}
export const claim = (o: Order) => act(o, 'claim', o.buyer, { docHash: o.payment?.hash });
export const confirm = (o: Order) => act(o, 'confirm', o.seller);
export const challenge = (o: Order) => act(o, 'challenge', o.seller);

/** Anyone may finalize; the demo seller's account pays the fee. Ledger time trails a few seconds. */
export async function finalize(o: Order) {
  const who = addr((await ensureSession()).seller);
  for (let i = 0; ; i++) {
    try {
      return await act(o, 'finalize', who);
    } catch (e) {
      if (!(e instanceof ContractError && e.contractName === 'TooEarly') || i >= 5) throw e;
      await sleep(3000);
    }
  }
}

/** The demo bank moves the (pretend) money and signs a record of what really happened. */
export async function pay(o: Order, scenario: Scenario) {
  await syncClock().catch(() => {});
  const R = RAILS[o.rail], keys = await bankKeys(), time = now();
  const amount = scenario === 'short' ? (Number(o.fiat) / 2).toFixed(2) : o.fiat;
  const from = scenario === 'third' ? R.third : R.buyer;
  const status = o.rail === 1 ? (scenario === 'pending' ? 'AcceptedSettlementInProcess' : 'AcceptedSettlementCompleted') : undefined;
  // One transfer that names two orders: the contract must accept it for neither.
  const ref = scenario === 'double' ? `${o.reference} ${o.reference.replace(/\d+$/, String(Number(o.id) + 1))}` : o.reference;
  const doc = o.rail === 0
    ? cep({ time, beneficiary: R.seller, payer: from, concepto: `PAGO ${ref}`, monto: amount })
    : ukPayment({ time, creditor: R.seller.split(':') as UkAccount, debtor: from.split(':') as UkAccount, amount, reference: ref, status });
  const sig = o.rail === 0 ? await signCep(keys.mx, doc) : await signPs256(keys.uk, doc);
  o.payment = { scenario, time, to: R.seller, from, amount, reference: ref, status, doc: b64(doc), sig: b64(sig), hash: hex(await sha256(doc)) };
  await save();
}

/** Reveal the document. `forged`: same bytes, but signed by a key the engine does not know. */
export async function prove(o: Order, forged: boolean) {
  const p = o.payment!, R = RAILS[o.rail], keys = await bankKeys(), doc = fromB64(p.doc);
  const sig = !forged ? fromB64(p.sig) : buf(o.rail === 0 ? await signCep(keys.rogue, new Uint8Array(doc)) : await signPs256(keys.rogue, new Uint8Array(doc)));
  try {
    await act(o, 'prove', o.buyer, { keyId: R.keyId, doc: p.doc, sig: b64(sig), salt: o.salt, forged, docHash: p.hash });
  } catch (e) {
    if (!(e instanceof ContractError)) throw e;
    o.verdicts.push({ ok: false, forged, code: e.code, name: e.contractName });
    await save();
  }
}

// ------------------------------------------------------------ what the contract checked
export const SCENARIOS: Record<Scenario, { title: string; text: string; rails: Rail[] }> = {
  exact: { title: m('Pays correctly'), text: m('Exact amount, own account, right reference'), rails: [0, 1] },
  short: { title: m('Pays half'), text: m('The bank signs a smaller amount'), rails: [0, 1] },
  third: { title: m('Someone else pays'), text: m('A third party’s account, the triangulation scam'), rails: [0, 1] },
  double: { title: m('Names two orders'), text: m('One transfer, two order references'), rails: [0, 1] },
  pending: { title: m('Payment still pending'), text: m('The bank signs it as not settled'), rails: [1] },
};

type Facts = Pick<Payment, 'to' | 'from' | 'amount' | 'reference' | 'hash' | 'status'> & { time?: number };
const SHORT_STATUS: Record<string, string> = { AcceptedSettlementCompleted: m('Settlement completed'), AcceptedSettlementInProcess: m('Settlement in process') };

/** The contract's own order of checks (contracts/escrow/src/lib.rs), with the errors each can raise. */
export function rules(rail: Rail, p: Facts, opt: { secret?: boolean } = {}): { text: string; why: string; errors: string[] }[] {
  const R = RAILS[rail];
  return [
    { text: t('Same document as claimed'), why: p.hash ? `sha256 ${p.hash.slice(0, 6)}…` : 'sha256', errors: ['HashMismatch'] },
    ...(rail === 1 ? [{ text: t('Settled by the bank'), why: t(SHORT_STATUS[p.status ?? 'AcceptedSettlementCompleted']), errors: ['NotSettled', 'Malformed'] }] : []),
    { text: t('Paid to the seller'), why: opt.secret ? '' : mask(p.to), errors: ['WrongBeneficiary'] },
    { text: t('Paid from the buyer'), why: opt.secret ? '' : mask(p.from), errors: ['WrongPayer'] },
    { text: t('Exact amount'), why: `${money(p.amount)} ${R.fiat}`, errors: ['WrongAmount'] },
    { text: t('Names only this order'), why: p.reference, errors: ['MissingReference'] },
    { text: t('Paid in time'), why: p.time ? clock(p.time) : t('in window'), errors: ['PaymentBeforeTake', 'PaymentTooLate'] },
    { text: t('Signed by the bank'), why: R.scheme, errors: ['UnknownBankKey', 'BankKeyNotActive', 'BadSignature'] },
    { text: t('Not used before'), why: t('one use'), errors: [] },
  ];
}
export function checklist(rail: Rail, p: Facts, verdict: { ok: boolean; code?: number; name?: string }): Check[] {
  const list = rules(rail, p);
  const name = verdict.name ?? (verdict.code === undefined ? undefined : E[verdict.code as keyof typeof E]?.message);
  const at = verdict.ok ? list.length : list.findIndex((r) => name && r.errors.includes(name));
  const plain = name && Object.hasOwn(ERROR_TEXT, name) ? t(ERROR_TEXT[name]) : '';
  if (at < 0) return [{ text: t('The contract refused this call'), why: '', ok: false, error: name, plain }];
  return list.slice(0, verdict.ok ? undefined : at + 1).map((r, i) => (verdict.ok || i < at ? { ...r, ok: true }
    : { ...r, ok: false, error: name, plain }));
}
const STAMPS: Record<string, string> = { BadSignature: m('Forged'), WrongPayer: m('Wrong payer'), WrongAmount: m('Wrong amount'), NotSettled: m('Not settled'), MissingReference: m('Wrong reference'), TooLate: m('Too late') };
export const stamp = (v?: { ok: boolean; name?: string }): Stamp | undefined =>
  v && (v.ok ? { tone: 'verified', text: t('Verified') } : { tone: 'refused', text: t(v.name && Object.hasOwn(STAMPS, v.name) ? STAMPS[v.name] : 'Refused') });
