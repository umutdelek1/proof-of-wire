// The receipt falls back to an explorer archive once Stellar RPC drops a transaction. The archive copy
// must be the referenced transaction on this network, must have succeeded, and must pass the same
// delivery check as an RPC answer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Networks, xdr } from '@stellar/stellar-sdk';
import { archivedEvents, delivered } from '../src/delivery.ts';

// Release of recorded order 2 on testnet, as api.stellar.expert served it on 2026-12-20.
// It ran on the 2026-12-20T10:46Z deployment; later deployments get new contract IDs.
const archived = JSON.parse(fs.readFileSync(new URL('./fixtures/archived-release.json', import.meta.url), 'utf8'));
const tx = 'b6c04fad2559379d940977ff6f05593d9349dfd085bcbd6fc5b6a850c5dc206c';
const expected = {
  escrow: 'CDNUCETWUFGPLTNVE7T74L322MOI2OMZRKULSHYFKJ5XY2X5W7SRIR3V',
  token: 'CB4VADRHZIQJJP4BTC45JJE7VYEXICC3YMNL4OYVZD5E4DJ7I2M5ZBN6',
  recipient: 'GACQJL5LNN5ZZEOM5AVRUDIITTLLDT3NV3BCHR5SM4WPCD5PE5UFOVIG',
  order: 2n, decision: 'released' as const, principal: 3_660_000_000n,
};

test('an archived release passes the same delivery check as an RPC answer', () => {
  const operations = archivedEvents(tx, archived, Networks.TESTNET);
  assert.ok(operations);
  assert.equal(operations.length, 1);
  assert.equal(delivered(operations, expected), true);
  assert.equal(delivered(operations, { ...expected, order: 3n }), false);
  assert.equal(delivered(operations, { ...expected, decision: 'refunded' }), false);
  assert.equal(delivered(operations, { ...expected, principal: expected.principal + 1n }), false);
});

test('the archive copy must be the referenced transaction on this network', () => {
  assert.equal(archivedEvents('0'.repeat(64), archived, Networks.TESTNET), undefined);
  assert.equal(archivedEvents(tx, archived, Networks.PUBLIC), undefined);
});

test('a failed, malformed or incomplete archive copy establishes nothing', () => {
  const original = xdr.TransactionResult.fromXdr(archived.result, 'base64');
  const failed = new xdr.TransactionResult({ feeCharged: original.feeCharged, result: xdr.TransactionResultResult.txFailed([]), ext: original.ext });
  assert.equal(archivedEvents(tx, { ...archived, result: failed.toXdr('base64') }, Networks.TESTNET), undefined);
  assert.equal(archivedEvents(tx, { ...archived, meta: 'AAAA' }, Networks.TESTNET), undefined);
  assert.equal(archivedEvents(tx, { ...archived, body: 'not xdr' }, Networks.TESTNET), undefined);
  assert.equal(archivedEvents(tx, { body: archived.body, result: archived.result }, Networks.TESTNET), undefined);
  assert.equal(archivedEvents(tx, {}, Networks.TESTNET), undefined);
});
