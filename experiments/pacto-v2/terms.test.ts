import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canonicalBytes, termsDigest, type Terms } from './terms.ts';

const bytes = (value: number) => new Uint8Array(32).fill(value);
const party = (kind: number, value: number) => Uint8Array.of(kind, ...bytes(value));
const terms: Terms = {
  network: bytes(1), adapter: bytes(2), escrow: bytes(3), token: bytes(4), platform: bytes(5),
  seller: party(0, 6), buyer: party(1, 7), feeRecipient: party(0, 8),
  payeeCommit: bytes(9), payerCommit: bytes(10), gross: 100_000_000n, net: 99_700_000n,
  fiatMinor: 150_000n, feeBps: 30, acceptBy: 100n, payFrom: 101n, payBy: 200n,
  proveBy: 3_800n, proofPolicy: 16, mode: 1,
};

test('TypeScript matches the reference bytes and digest also checked by Rust', () => {
  const [encoded, digest] = readFileSync(new URL('./terms-vector.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
  assert.equal(canonicalBytes(terms).toString('hex'), encoded);
  assert.equal(termsDigest(terms).toString('hex'), digest);
});

test('funded adapter digest uses the fixed platform and scoped proof policy', () => {
  const expected = readFileSync(new URL('./terms-funded-digest.txt', import.meta.url), 'utf8').trim();
  assert.equal(termsDigest({ ...terms, platform: terms.adapter, proofPolicy: 1 }).toString('hex'), expected);
});

test('changing any field changes the digest', () => {
  const digest = termsDigest(terms).toString('hex');
  for (const [field, value] of Object.entries(terms)) {
    const changed = typeof value === 'bigint' ? value + 1n : typeof value === 'number' ? value + 1 : value.map((byte, i) => i === 1 ? byte + 1 : byte);
    assert.notEqual(termsDigest({ ...terms, [field]: changed }).toString('hex'), digest, field);
  }
});

test('invalid field widths, address tags and numeric values cannot be serialized', () => {
  assert.throws(() => canonicalBytes({ ...terms, token: new Uint8Array(31) }), RangeError);
  assert.throws(() => canonicalBytes({ ...terms, buyer: party(2, 7) }), RangeError);
  assert.throws(() => canonicalBytes({ ...terms, feeBps: 30.5 }), RangeError);
  assert.throws(() => canonicalBytes({ ...terms, gross: -1n }), RangeError);
});
