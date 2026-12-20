import { createHash } from 'node:crypto';

export type Terms = {
  network: Uint8Array; adapter: Uint8Array; escrow: Uint8Array; token: Uint8Array; platform: Uint8Array;
  seller: Uint8Array; buyer: Uint8Array; feeRecipient: Uint8Array;
  payeeCommit: Uint8Array; payerCommit: Uint8Array;
  gross: bigint; net: bigint; fiatMinor: bigint; feeBps: number;
  acceptBy: bigint; payFrom: bigint; payBy: bigint; proveBy: bigint;
  proofPolicy: number; mode: number;
};

const domain = Buffer.from('proof-of-wire:tw-terms\0\0\x02', 'ascii');
const bytes = (value: Uint8Array, length: number) => {
  if (value.length !== length) throw new RangeError('Unexpected field width');
  return Buffer.from(value);
};
const party = (value: Uint8Array) => {
  if (value[0] !== 0 && value[0] !== 1) throw new RangeError('Unexpected address kind');
  return bytes(value, 33);
};

export function canonicalBytes(t: Terms): Buffer {
  if (![t.feeBps, t.proofPolicy, t.mode].every(Number.isInteger)) throw new RangeError('Expected integer field');
  const numbers = Buffer.alloc(63);
  numbers.writeBigUInt64BE(t.gross, 0);
  numbers.writeBigUInt64BE(t.net, 8);
  numbers.writeBigUInt64BE(t.fiatMinor, 16);
  numbers.writeUInt16BE(t.feeBps, 24);
  numbers.writeBigUInt64BE(t.acceptBy, 26);
  numbers.writeBigUInt64BE(t.payFrom, 34);
  numbers.writeBigUInt64BE(t.payBy, 42);
  numbers.writeBigUInt64BE(t.proveBy, 50);
  numbers.writeUInt32BE(t.proofPolicy, 58);
  numbers.writeUInt8(t.mode, 62);
  return Buffer.concat([
    domain, ...[t.network, t.adapter, t.escrow, t.token, t.platform].map((v) => bytes(v, 32)),
    party(t.seller), party(t.buyer), party(t.feeRecipient),
    bytes(t.payeeCommit, 32), bytes(t.payerCommit, 32), Buffer.from('MXN', 'ascii'), numbers,
  ]);
}

export const termsDigest = (t: Terms): Buffer => createHash('sha256').update(canonicalBytes(t)).digest();
