import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { accountCommitments, hasPayoutHeadroom, powTradeView } from './trade.ts';

const terms = { buyer: 'BUYER', seller: 'SELLER', adapter: 'ADAPTER', platform: 'ADAPTER', acceptBy: 10n, payFrom: 11n, payBy: 20n, proveBy: 30n, mode: 'confirm-or-prove' as const };
const roles = { serviceProvider: terms.seller, receiver: terms.buyer, platform: terms.platform,
  approver: terms.adapter, releaseSigner: terms.adapter, disputeResolver: terms.adapter };
const open = { phase: 'open' as const, ready: true };

test('seller remains the economic seller despite serviceProvider mapping', () => {
  const unfunded = { ...open, phase: 'unfunded' as const };
  assert.equal(powTradeView(terms, roles, unfunded, terms.seller, 10n).fund, true);
  assert.equal(powTradeView(terms, roles, unfunded, terms.seller, 11n).fund, false);
  assert.equal(powTradeView(terms, roles, unfunded, terms.buyer, 10n).fund, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 15n).counterpart, terms.seller);
  assert.equal(powTradeView(terms, roles, open, terms.adapter, 15n).participant, 'viewer');
  assert.throws(() => powTradeView(terms, { ...roles, serviceProvider: terms.buyer }, open, terms.buyer, 15n));
});

test('confirmation and proof are separate paths with a common deadline', () => {
  assert.equal(powTradeView(terms, roles, open, terms.seller, 30n).confirm, true);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 30n).discloseProof, false);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 10n).confirm, false);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 11n).confirm, true);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 31n).confirm, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 31n).confirm, false);
  const delivered = { phase: 'decided', decision: 'seller-confirmed', delivery: 'delivered' } as const;
  assert.equal(powTradeView(terms, roles, delivered, terms.seller, 31n).confirm, false);
  assert.equal(powTradeView(terms, roles, delivered, 'OUTSIDE', 31n).retryDelivery, false);
  const buyer = powTradeView(terms, roles, open, terms.buyer, 30n);
  assert.equal(buyer.pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 10n).pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 15n).pay, true);
  assert.equal(powTradeView(terms, roles, { ...open, ready: false }, terms.buyer, 15n).pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 20n).pay, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 21n).pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 15n).pay, false);
  assert.equal(buyer.discloseProof, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 31n).discloseProof, false);
  assert.equal(powTradeView(terms, roles, open, 'OUTSIDE', 30n).refund, false);
  assert.equal(powTradeView(terms, roles, open, 'OUTSIDE', 31n).refund, true);
  const pending = { phase: 'decided', decision: 'proof-accepted', delivery: 'blocked' } as const;
  assert.equal(powTradeView(terms, roles, pending, 'OUTSIDE', 31n).retryDelivery, true);
  assert.equal(powTradeView(terms, roles, pending, 'OUTSIDE', 31n).refund, false);
  assert.equal(powTradeView({ ...terms, mode: 'proof-required' }, roles, open, terms.seller, 15n).confirm, false);
});

test('payout capacity accounts for liabilities and combines amounts for fee-recipient aliases', () => {
  const line = { authorized: true, limit: 1_000n, balance: 0n, buyingLiabilities: 0n };
  const funded = { escrow_balance: 1_000n };
  assert.equal(hasPayoutHeadroom(funded, terms, terms.buyer, () => line), true);
  const liabilities = (account: string) => account === terms.buyer ? { ...line, buyingLiabilities: 1n } : line;
  assert.equal(hasPayoutHeadroom(funded, terms, terms.buyer, liabilities), false);
  assert.equal(hasPayoutHeadroom(funded, terms, 'FEE', liabilities), true);
  assert.equal(hasPayoutHeadroom(funded, terms, 'FEE', (account) => account === 'FEE' ? undefined : line), false);
  assert.equal(hasPayoutHeadroom(funded, terms, 'FEE', (account) => account === 'SELLER' ? { ...line, authorized: false } : line), false);
  assert.equal(hasPayoutHeadroom({ escrow_balance: 1n }, terms, 'FEE', (account) => account === 'FEE' ? undefined : line), true);
});

test('surplus consumes headroom beyond the committed payout', () => {
  const line = { authorized: true, limit: 997n, balance: 0n, buyingLiabilities: 0n };
  assert.equal(hasPayoutHeadroom({ escrow_balance: 1_000n }, terms, 'FEE', () => line), true);
  assert.equal(hasPayoutHeadroom({ escrow_balance: 1_001n }, terms, 'FEE', () => line), false);
  assert.equal(hasPayoutHeadroom({ escrow_balance: 1_001n }, terms, 'FEE', () => ({ ...line, limit: 998n })), true);
});

test('ready commitments match the adapter format and distinguish the two bank accounts', async () => {
  const payer = '012000000000000001', payee = '012000000000000002';
  const salt = new Uint8Array(32).fill(9);
  const { payerCommit, payeeCommit } = await accountCommitments(payer, payee, salt);
  assert.equal(Buffer.from(payerCommit).toString('hex'), createHash('sha256').update(salt).update(payer).digest('hex'));
  assert.equal(Buffer.from(payeeCommit).toString('hex'), createHash('sha256').update(salt).update(payee).digest('hex'));
  assert.notDeepEqual(payerCommit, payeeCommit);
  await assert.rejects(accountCommitments('bad', payee, salt), /Expected two CLABEs/);
});
