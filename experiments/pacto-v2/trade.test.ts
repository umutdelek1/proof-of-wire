import assert from 'node:assert/strict';
import test from 'node:test';
import { powTradeView } from './trade.ts';

const terms = { buyer: 'BUYER', seller: 'SELLER', adapter: 'ADAPTER', platform: 'FROZEN', acceptBy: 10n, payFrom: 11n, payBy: 20n, proveBy: 30n };
const roles = { serviceProvider: terms.seller, receiver: terms.buyer, platform: terms.platform,
  approver: terms.adapter, releaseSigner: terms.adapter, disputeResolver: terms.adapter };
const open = { phase: 'open' as const, disputed: false };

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
  assert.equal(powTradeView(terms, roles, { ...open, phase: 'terminal' }, terms.seller, 31n).confirm, false);
  const buyer = powTradeView(terms, roles, open, terms.buyer, 30n);
  assert.equal(buyer.pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 10n).pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 15n).pay, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 20n).pay, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 21n).pay, false);
  assert.equal(powTradeView(terms, roles, { ...open, disputed: true }, terms.buyer, 15n).pay, false);
  assert.equal(powTradeView(terms, roles, open, terms.seller, 15n).pay, false);
  assert.equal(buyer.discloseProof, true);
  assert.equal(buyer.openDispute, true);
  assert.equal(powTradeView(terms, roles, open, terms.buyer, 31n).discloseProof, false);
  const disputed = { ...open, disputed: true };
  assert.equal(powTradeView(terms, roles, disputed, 'OUTSIDE', 30n).refund, false);
  assert.equal(powTradeView(terms, roles, disputed, 'OUTSIDE', 31n).refund, true);
  assert.equal(powTradeView(terms, roles, { ...disputed, phase: 'proof-accepted' }, 'OUTSIDE', 31n).retryDelivery, true);
  assert.equal(powTradeView(terms, roles, { ...disputed, phase: 'proof-accepted' }, 'OUTSIDE', 31n).refund, false);
});
