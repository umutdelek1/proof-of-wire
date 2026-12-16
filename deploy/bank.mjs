// Synthetic "demo bank" for the testnet demo. It signs documents in the exact formats the
// contracts check. It is NOT a real bank: the keys in demo-bank/ are throwaway test keys,
// registered only in this project's testnet PoW Engine, under the same issuer labels the
// apps expect.
//
//  - Mexico: a Banxico CEP "cadena" (pipe-separated, 45 fields), signed RSA-2048 PKCS#1 v1.5 SHA-512
//  - UK: an Open Banking domestic-payment response as a JWS signing input, signed PS256
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DIR = new URL('./demo-bank/', import.meta.url).pathname;

/** Load the demo key `name` from demo-bank/<name>.pem, creating it the first time. */
export function bankKey(name) {
  const file = path.join(DIR, `${name}.pem`);
  let privateKey;
  if (fs.existsSync(file)) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(file));
  } else {
    fs.mkdirSync(DIR, { recursive: true });
    ({ privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 65537 }));
    fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  }
  const n = BigInt('0x' + Buffer.from(privateKey.export({ format: 'jwk' }).n, 'base64url').toString('hex'));
  const r2 = (1n << 4096n) % n;
  return { privateKey, n: be256(n), r2: be256(r2) };
}

function be256(x) {
  return Buffer.from(x.toString(16).padStart(512, '0'), 'hex');
}

// ------------------------------------------------------------------ Mexico (SPEI CEP)

const pad = (x, w = 2) => String(x).padStart(w, '0');

/** Mexico City wall-clock (UTC-6, no DST since 2022) for a unix time. */
function mxLocal(unix) {
  const d = new Date((unix - 6 * 3600) * 1000);
  return {
    fecha: pad(d.getUTCDate()) + pad(d.getUTCMonth() + 1) + d.getUTCFullYear(),
    hora: pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()),
  };
}

/** The CEP signed string, field layout as in vectors/gen/make_opt_cases.py. */
export function cep({ time, beneficiary, payer, concepto, monto, cert = '00000100000100099999' }) {
  const { fecha, hora } = mxLocal(time);
  const f = new Array(45).fill('');
  f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012';
  f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = payer;
  f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40';
  f[15] = beneficiary; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto;
  for (let i = 20; i < 44; i++) f[i] = 'NA';
  f[44] = cert;
  return Buffer.from(f.join('|') + '||', 'ascii');
}

export function signCep(key, doc) {
  return crypto.sign('sha512', doc, key.privateKey); // RSASSA-PKCS1-v1_5
}

// ------------------------------------------------------------- UK (Open Banking JWS)

const b64u = (buf) => Buffer.from(buf).toString('base64url');

/** JWS signing input `b64url(header).b64url(body)` of a settled domestic payment (OB v3.1 shape). */
export function ukPayment({ time, creditor, debtor, amount, reference, status = 'AcceptedSettlementCompleted' }) {
  const iso = new Date(time * 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const acct = ([scheme, id], name) => ({ SchemeName: scheme, Identification: id, Name: name });
  const header = {
    alg: 'PS256', kid: 'pow-demo-gb-bank', typ: 'JOSE', cty: 'application/json',
    'http://openbanking.org.uk/iat': time, 'http://openbanking.org.uk/iss': 'demo-bank',
    'http://openbanking.org.uk/tan': 'openbanking.org.uk',
    crit: ['http://openbanking.org.uk/iat', 'http://openbanking.org.uk/iss', 'http://openbanking.org.uk/tan'],
  };
  const body = {
    Data: {
      DomesticPaymentId: `demo-${time}`, ConsentId: `demo-consent-${time}`, Status: status,
      CreationDateTime: iso, StatusUpdateDateTime: iso,
      Initiation: {
        InstructionIdentification: `POW${time}`, EndToEndIdentification: `POW.${time}`,
        InstructedAmount: { Amount: amount, Currency: 'GBP' },
        DebtorAccount: acct(debtor, 'Buyer Synthetic'),
        CreditorAccount: acct(creditor, 'Seller Synthetic'),
        RemittanceInformation: { Reference: reference, Unstructured: 'Proof of Wire demo' },
      },
    },
    Links: { Self: 'https://demo-bank.invalid/open-banking/v3.1/pisp/domestic-payments' },
    Meta: {},
  };
  return Buffer.from(b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(body)), 'ascii');
}

export function signPs256(key, signingInput) {
  return crypto.sign('sha256', signingInput, {
    key: key.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32,
  });
}

/** sha256(salt || account): the commitment the contracts store for an account. */
export function commit(salt, account) {
  return crypto.createHash('sha256').update(Buffer.concat([salt, Buffer.from(account, 'ascii')])).digest();
}

export const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
