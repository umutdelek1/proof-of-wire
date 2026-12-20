// node --test tools/receipt-orders.test.mjs   (after npm ci --prefix deploy)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { MAX_ORDER_ID, orderKey, readOrderEntries, recordedOrderIds, registryOrderIds } from './receipt-orders.mjs';

const require = createRequire(new URL('../deploy/package.json', import.meta.url));
const { Contract } = require('@stellar/stellar-sdk');
const ESCROW = new Contract('CDNUCETWUFGPLTNVE7T74L322MOI2OMZRKULSHYFKJ5XY2X5W7SRIR3V');

test('recorded flows give unique order IDs and skip flows without an order', () => {
  const flows = [{}, { order_id: 1 }, { order_id: 2 }, { order_id: 1 }, { order_id: MAX_ORDER_ID }];
  assert.deepEqual(recordedOrderIds(flows), ['1', '2', String(MAX_ORDER_ID)]);
  assert.deepEqual(recordedOrderIds([]), []);
});

test('recorded flows with an ID the escrow could not issue are refused', () => {
  for (const order_id of [0, -1, 1.5, MAX_ORDER_ID + 1, '3', null, Number.NaN, 2 ** 64]) {
    assert.throws(() => recordedOrderIds([{ order_id }]), /Invalid recorded order ID/, String(order_id));
  }
  assert.throws(() => recordedOrderIds('1'), /must be a list/);
  assert.throws(() => recordedOrderIds(undefined), /must be a list/);
});

test('a registry entry lists its demo orders, or the settlement keys of an older entry', () => {
  assert.deepEqual(registryOrderIds('old', { orders: ['1', '7'], settlements: { 1: 'aa' } }), ['1', '7']);
  assert.deepEqual(registryOrderIds('old', { settlements: { 1: 'aa', 4: 'bb' } }), ['1', '4']);
  assert.deepEqual(registryOrderIds('old', { orders: [] }), []);
  assert.deepEqual(registryOrderIds('old', {}), []);
});

test('a registry entry with malformed orders is refused rather than skipped', () => {
  for (const orders of ['1', [1], ['0'], ['01'], ['1234567890123456'], ['1', 'x'], null]) {
    assert.throws(() => registryOrderIds('old escrow', { orders }), /old escrow: invalid recorded order IDs/, JSON.stringify(orders));
  }
  assert.throws(() => registryOrderIds('old escrow', { settlements: { abc: 'aa' } }), /invalid recorded order IDs/);
});

/** A fake RPC that holds the given ledger keys live, each with its own TTL. */
function fakeServer(live) {
  const calls = [];
  return {
    calls,
    async getLedgerEntries(...keys) {
      calls.push(keys.length);
      const entries = keys
        .filter((key) => live.has(key.toXDR('base64')))
        .map((key) => ({ key, liveUntilLedgerSeq: live.get(key.toXDR('base64')) }));
      return { entries, latestLedger: 1000 };
    },
  };
}
const b64 = (order, field) => orderKey(ESCROW, order, field).toXDR('base64');

test('a missing order is reported and the other orders are still read', async () => {
  const live = new Map([[b64('1', 'Esc'), 5000], [b64('1', 'Proven'), 6000], [b64('3', 'Esc'), 7000]]);
  const server = fakeServer(live);
  const problems = [];
  const found = await readOrderEntries(server, ESCROW, ['1', '2', '3'], (p) => problems.push(p));
  assert.deepEqual(server.calls, [2, 2, 2]);
  assert.deepEqual(problems, [`${ESCROW.contractId()}: order 2 is unavailable; restoration may be required`]);
  assert.deepEqual(found.map(({ entry }) => entry.liveUntilLedgerSeq - 1000), [4000, 5000, 6000]);
});

test('a proof marker without its order state still counts as missing', async () => {
  const server = fakeServer(new Map([[b64('5', 'Proven'), 9000]]));
  const problems = [];
  const found = await readOrderEntries(server, ESCROW, ['5'], (p) => problems.push(p));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /order 5 is unavailable/);
  assert.equal(found.length, 1); // the live marker is still renewed
});

test('no orders means no RPC calls and no problems', async () => {
  const server = fakeServer(new Map());
  const problems = [];
  assert.deepEqual(await readOrderEntries(server, ESCROW, [], (p) => problems.push(p)), []);
  assert.deepEqual(server.calls, []);
  assert.deepEqual(problems, []);
});

test('order keys differ by order and by field', () => {
  assert.notEqual(b64('1', 'Esc'), b64('2', 'Esc'));
  assert.notEqual(b64('1', 'Esc'), b64('1', 'Proven'));
  assert.equal(b64(String(MAX_ORDER_ID), 'Esc'), orderKey(ESCROW, String(MAX_ORDER_ID), 'Esc').toXDR('base64'));
});
