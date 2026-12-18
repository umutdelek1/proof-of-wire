// The browser bank must produce the very bytes deploy/bank.mjs produces (the ones already
// accepted by the deployed contracts), and signatures that verify under the same keys.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
// @ts-ignore plain JS module without types
import * as ref from '../../deploy/bank.mjs';
import * as web from '../src/bank.ts';

const T = 1_797_400_000;
const mx = { time: T, beneficiary: '012180000000000111', payer: '646180000000000222', concepto: 'PAGO BYB7', monto: '1500.00' };
const uk = { time: T, creditor: ['UK.OBIE.SortCodeAccountNumber', '40400411223344'] as web.UkAccount,
  debtor: ['UK.OBIE.SortCodeAccountNumber', '20203099887766'] as web.UkAccount, amount: '250.00', reference: 'BYB7' };
const pem = (n: string) => fs.readFileSync(new URL(`../../deploy/demo-bank/${n}.pem`, import.meta.url), 'utf8');
const eq = (a: Uint8Array, b: Uint8Array) => assert.equal(Buffer.from(a).toString('hex'), Buffer.from(b).toString('hex'));

test('documents are byte-identical to deploy/bank.mjs', () => {
  eq(web.cep(mx), ref.cep(mx));
  eq(web.ukPayment(uk), ref.ukPayment(uk));
  eq(web.ukPayment({ ...uk, status: 'AcceptedSettlementInProcess' }), ref.ukPayment({ ...uk, status: 'AcceptedSettlementInProcess' }));
});

test('CEP signature (RS512) equals the reference, which is deterministic', async () => {
  const doc = web.cep(mx);
  eq(await web.signCep(await web.importBankKey(pem('mx-demo-banxico')), doc), ref.signCep(ref.bankKey('mx-demo-banxico'), doc));
});

test('UK signature (PS256, 32-byte salt) verifies; the rogue key does not', async () => {
  const doc = web.ukPayment(uk);
  const pub = crypto.createPublicKey(pem('gb-demo-bank'));
  const ok = (sig: Uint8Array) => crypto.verify('sha256', doc, { key: pub, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, sig);
  assert.ok(ok(await web.signPs256(await web.importBankKey(pem('gb-demo-bank')), doc)));
  assert.ok(!ok(await web.signPs256(await web.importBankKey(pem('rogue-unregistered')), doc)));
});

test('commitments match', async () => {
  const salt = crypto.randomBytes(32);
  eq(await web.commit(salt, mx.payer), ref.commit(salt, mx.payer));
});

test('keyId gives the ids PoW Engine derived on testnet', async () => {
  const d = JSON.parse(fs.readFileSync(new URL('../../deploy/testnet.json', import.meta.url), 'utf8'));
  for (const [file, k] of [['mx-demo-banxico', d.keys.mx_demo_banxico], ['gb-demo-bank', d.keys.gb_demo_bank]] as const)
    assert.equal(Buffer.from(await web.keyId(pem(file), k.scheme)).toString('hex'), k.key_id);
});
