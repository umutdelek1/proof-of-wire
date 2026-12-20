import assert from 'node:assert/strict';
import test from 'node:test';
import { Address, nativeToScVal, StrKey, xdr } from '@stellar/stellar-sdk';
import { delivered } from '../src/delivery.ts';

const escrow = StrKey.encodeContract(new Uint8Array(32).fill(1));
const token = StrKey.encodeContract(new Uint8Array(32).fill(2));
const buyer = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(3));
const expected = { escrow, order: 5n, decision: 'released' as const, recipient: buyer, token, principal: 300n };
const symbol = (text: string) => nativeToScVal(text, { type: 'symbol' });
const address = (id: string) => Address.fromString(id).toScVal();
const event = (contract: string, topics: xdr.ScVal[], data: xdr.ScVal) => new xdr.ContractEvent({
  ext: xdr.ExtensionPoint.v0(),
  contractId: xdr.ContractId.fromXdrObject(StrKey.decodeContract(contract)),
  type: xdr.ContractEventType.contract,
  body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
});
const release = event(escrow, [symbol('released'), nativeToScVal(5n, { type: 'u64' }), address(buyer)], nativeToScVal({ proven: true }));
const transfer = (amount: bigint) => event(token, [symbol('transfer'), address(escrow), address(buyer)], nativeToScVal(amount, { type: 'i128' }));

test('release verifies delivery only with a matching token transfer in the same operation', () => {
  assert.equal(delivered([[transfer(312n), release]], expected), true);
  assert.equal(delivered([[release]], expected), false);
  assert.equal(delivered([[release], [transfer(312n)]], expected), false);
  assert.equal(delivered([[transfer(299n), release]], expected), false);
});

test('another order, asset or decision cannot verify delivery', () => {
  const operation = [[transfer(312n), release]];
  assert.equal(delivered(operation, { ...expected, order: 6n }), false);
  assert.equal(delivered(operation, { ...expected, token: escrow }), false);
  assert.equal(delivered(operation, { ...expected, decision: 'refunded' }), false);
});

test('same-operation closures and V1 debt events never establish an order-specific transfer', () => {
  const other = event(escrow, [symbol('released'), nativeToScVal(6n, { type: 'u64' }), address(buyer)], nativeToScVal({ proven: true }));
  const owed = event(escrow, [symbol('owed'), address(buyer), address(token)], nativeToScVal({ amount: 300n }));
  const withdraw = event(escrow, [symbol('withdrawn'), address(buyer), address(token)], nativeToScVal({ amount: 312n }));
  assert.equal(delivered([[transfer(312n), other, owed, release]], expected), false);
  assert.equal(delivered([[owed, release, transfer(312n), withdraw]], expected), false);
  assert.equal(delivered([[transfer(312n), owed, release]], expected), false);
  assert.equal(delivered([[transfer(312n), withdraw]], expected), false);
  assert.equal(delivered([[release], [transfer(312n), withdraw]], expected), false);
  assert.equal(delivered([], expected), false);
});

test('ambiguous, late and unrelated transfers cannot establish delivery', () => {
  const wrongSource = event(token, [symbol('transfer'), address(token), address(buyer)], nativeToScVal(312n));
  const wrongTarget = event(token, [symbol('transfer'), address(escrow), address(token)], nativeToScVal(312n));
  assert.equal(delivered([[transfer(312n), transfer(312n), release]], expected), false);
  assert.equal(delivered([[release, transfer(312n)]], expected), false);
  assert.equal(delivered([[transfer(200n), transfer(100n), release]], expected), false);
  assert.equal(delivered([[wrongSource, release]], expected), false);
  assert.equal(delivered([[wrongTarget, release]], expected), false);
});
