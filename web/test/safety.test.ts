// Prototype-safety for URL parameters & order lookup cache, plus unknown-token issuer warning.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { es } from '../src/es.ts';
import { ISSUER_TRUST_WARNING, createOrderCache, isKnownToken, issuerTrustWarning, parseQueryParams, parseRoute } from '../src/safety.ts';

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

  // Empty token string is treated as unknown; undefined (legacy localStorage order) returns undefined
  assert.equal(issuerTrustWarning('', knownUsdc), ISSUER_TRUST_WARNING);
  assert.equal(issuerTrustWarning(undefined, knownUsdc), undefined);
});
