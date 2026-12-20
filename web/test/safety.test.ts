// Prototype-safety for URL parameters & order lookup cache, plus unknown-token issuer warning.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { es } from '../src/es.ts';
import { ISSUER_TRUST_WARNING, UNVERIFIED_TOKEN_WARNING, createOrderCache, createOrderSyncPolicy, isKnownToken, issuerTrustWarning, parseQueryParams, parseReceiptPath, parseRoute, type SyncableOrder } from '../src/safety.ts';

test('URL query parsing ignores __proto__, constructor, prototype and does not pollute Object.prototype', () => {
  const before = Object.getOwnPropertyNames(Object.prototype);
  const params = parseQueryParams('?__proto__=bad&__proto__[polluted]=yes&constructor=evil&prototype=nope&lang=es');
  assert.equal(params.get('lang'), 'es');
  assert.equal(params.get('__proto__'), undefined);
  assert.equal(params.get('constructor'), undefined);
  assert.equal(params.get('prototype'), undefined);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), before);
});

test('URL query parsing handles empty parameters and repeated keys', () => {
  assert.equal(parseQueryParams('').size, 0);
  const empty = parseQueryParams('?lang=&theme=');
  assert.equal(empty.get('lang'), undefined);
  assert.equal(empty.get('theme'), undefined);

  const repeated = parseQueryParams('?lang=es&lang=en&theme=&theme=dark');
  assert.equal(repeated.get('lang'), 'es');
  assert.equal(repeated.get('theme'), 'dark');
});

test('order lookup cache handles __proto__, constructor, prototype and empty IDs without crashing or polluting', async () => {
  type FakeOrder = { status: string };
  const cache = createOrderCache<FakeOrder>((o) => o.status === 'Released');
  let fetched = 0, updates = 0;
  const fetchOrder = async () => { fetched++; return { status: 'Released' }; };

  for (const key of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', '', undefined]) {
    assert.equal(cache.get(key), 'missing');
    await cache.load(key, fetchOrder, () => false, () => { updates++; });
    assert.equal(cache.get(key), 'missing');
  }
  assert.equal(fetched, 0);
  assert.ok(updates > 0);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  // Valid numeric order ID still loads and caches normally
  await cache.load('42', fetchOrder, () => false, () => {});
  assert.deepEqual(cache.get('42'), { status: 'Released' });
  assert.equal(fetched, 1);
});

test('parseRoute strips query strings and handles malformed hashes safely', () => {
  assert.deepEqual(parseRoute('#/order/__proto__'), ['order', '__proto__']);
  assert.deepEqual(parseRoute('#/order/12?__proto__=polluted'), ['order', '12']);
  assert.deepEqual(parseRoute('#/order/'), ['order', '']);
  assert.deepEqual(parseRoute(''), ['', undefined]);
});

test('a receipt link preserves its testnet deployment and numeric order ID', () => {
  const escrow = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
  const path = `#/receipt/testnet/${escrow}/2`;
  assert.deepEqual(parseReceiptPath(`${path}?tx=ignored`), { network: 'testnet', escrow, id: '2' });
  assert.equal(parseReceiptPath(path.replace('testnet', 'mainnet')), undefined);
  assert.equal(parseReceiptPath(path.replace(escrow, 'unknown')), undefined);
  assert.equal(parseReceiptPath(`${path}/extra`), undefined);
  assert.equal(parseReceiptPath(path.replace('/2', '/__proto__')), undefined);
  assert.equal(parseReceiptPath(path.replace('/2', '/02')), undefined);
  assert.equal(parseReceiptPath(path.replace('/2', '/0')), undefined);
});

test('issuer trust warning triggers for unknown tokens and stays silent for known deployment USDC', () => {
  const deployment = JSON.parse(fs.readFileSync(new URL('../../deploy/testnet.json', import.meta.url), 'utf8'));
  const knownUsdc: string = deployment.contracts.usdc_sac;
  assert.ok(knownUsdc.startsWith('C'));

  assert.equal(isKnownToken(knownUsdc, knownUsdc), true);
  assert.equal(issuerTrustWarning(knownUsdc, knownUsdc), undefined);

  const unknown = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
  assert.equal(isKnownToken(unknown, knownUsdc), false);
  const warning = issuerTrustWarning(unknown, knownUsdc);
  assert.equal(warning, ISSUER_TRUST_WARNING);
  assert.match(warning!, /freeze|claw back/i);
  assert.ok(es[ISSUER_TRUST_WARNING], 'Spanish translation exists for issuer trust warning');
  assert.match(es[ISSUER_TRUST_WARNING], /congelar|clawback/i);

  // Empty token string is treated as unknown; undefined (legacy saved order) shows unverified warning until backfilled
  assert.equal(issuerTrustWarning('', knownUsdc), ISSUER_TRUST_WARNING);
  assert.equal(issuerTrustWarning(undefined, knownUsdc), UNVERIFIED_TOKEN_WARNING);
  assert.match(UNVERIFIED_TOKEN_WARNING, /not verified/i);
  assert.ok(es[UNVERIFIED_TOKEN_WARNING], 'Spanish translation exists for unverified token warning');
});

test('legacy terminal orders deduplicate in-flight token reads and retry after a network error', async () => {
  const deployment = JSON.parse(fs.readFileSync(new URL('../../deploy/testnet.json', import.meta.url), 'utf8'));
  const knownUsdc: string = deployment.contracts.usdc_sac;
  const unknownToken = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
  const isTerminal = (o: SyncableOrder) => o.chain.status === 'Released' || o.chain.status === 'Refunded';
  const policy = createOrderSyncPolicy(isTerminal);

  // 1) Legacy Released order missing token -> shows unverified warning -> backfills once -> shows issuer trust warning
  const legacyUnknown: SyncableOrder = { id: '1', escrow: 'CESCROW', chain: { status: 'Released' } };
  assert.equal(issuerTrustWarning(legacyUnknown.token, knownUsdc), UNVERIFIED_TOKEN_WARNING);
  let calls = 0;
  assert.equal(await policy.syncIfNeeded(legacyUnknown, async (o) => { calls++; o.token = unknownToken; }), true);
  assert.equal(calls, 1);
  assert.equal(issuerTrustWarning(legacyUnknown.token, knownUsdc), ISSUER_TRUST_WARNING);
  assert.equal(await policy.syncIfNeeded(legacyUnknown, async () => { calls++; }), false);
  assert.equal(calls, 1);

  // 2) Legacy Refunded order missing token -> backfills known USDC once -> warning clears, no further polls
  const legacyKnown: SyncableOrder = { id: '2', escrow: 'CESCROW', chain: { status: 'Refunded' } };
  assert.equal(issuerTrustWarning(legacyKnown.token, knownUsdc), UNVERIFIED_TOKEN_WARNING);
  assert.equal(await policy.syncIfNeeded(legacyKnown, async (o) => { calls++; o.token = knownUsdc; }), true);
  assert.equal(calls, 2);
  assert.equal(issuerTrustWarning(legacyKnown.token, knownUsdc), undefined);
  assert.equal(await policy.syncIfNeeded(legacyKnown, async () => { calls++; }), false);
  assert.equal(calls, 2);

  // A failed query releases the in-flight guard and keeps the warning visible.
  const legacyOffline: SyncableOrder = { id: '3', escrow: 'CESCROW', chain: { status: 'Released' } };
  let reject!: (reason: Error) => void;
  const waiting = policy.syncIfNeeded(legacyOffline, () => new Promise<void>((_, fail) => { calls++; reject = fail; }));
  assert.equal(await policy.syncIfNeeded(legacyOffline, async () => { calls++; }), false);
  reject(new Error('offline'));
  await assert.rejects(waiting, /offline/);
  assert.equal(calls, 3);
  assert.equal(issuerTrustWarning(legacyOffline.token, knownUsdc), UNVERIFIED_TOKEN_WARNING);
  assert.equal(await policy.syncIfNeeded(legacyOffline, async (o) => { calls++; o.token = unknownToken; }), true);
  assert.equal(issuerTrustWarning(legacyOffline.token, knownUsdc), ISSUER_TRUST_WARNING);

  // 4) Terminal order that already has a token skips sync; non-terminal order always syncs
  const modernDone: SyncableOrder = { id: '4', escrow: 'CESCROW', token: knownUsdc, chain: { status: 'Released' } };
  assert.equal(await policy.syncIfNeeded(modernDone, async () => { calls++; }), false);
  const active: SyncableOrder = { id: '5', escrow: 'CESCROW', token: knownUsdc, chain: { status: 'Open' } };
  assert.equal(await policy.syncIfNeeded(active, async () => { calls++; }), true);
  assert.equal(await policy.syncIfNeeded(active, async () => { calls++; }), true);
  assert.equal(calls, 6);
});
