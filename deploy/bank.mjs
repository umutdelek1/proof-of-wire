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
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./demo-bank/', import.meta.url));
export const DEMO_KEYS = ['mx-demo-banxico', 'gb-demo-bank', 'rogue-unregistered'];

/** Load the demo key `name` from `dir/<name>.pem`. Refuses to generate unless `{ generate: true }`. */
export function bankKey(name, { generate = false, dir = DIR } = {}) {
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name) || name.includes('..')) {
    throw new Error(`Invalid demo bank key name: ${String(name)}`);
  }
  const file = path.join(dir, `${name}.pem`);
  let privateKey;
  if (fs.existsSync(file)) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(file));
  } else if (generate) {
    fs.mkdirSync(dir, { recursive: true });
    ({ privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 65537 }));
    fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  } else {
    throw new Error(
      `Demo bank key not found: ${file}. Refusing to silently generate a new key. ` +
      `Run "node deploy/bank.mjs --generate ${name}" to create one explicitly.`
    );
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

// ------------------------------------------------------------------ CLI entrypoint

function sameFile(a, b) {
  const ra = path.resolve(a), rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function runCli(argv) {
  let generate = false;
  let dir = process.env.DEMO_BANK_DIR || DIR;
  const names = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--generate') {
      generate = true;
    } else if (arg === '--dir') {
      if (i + 1 >= argv.length) throw new Error('Missing path after --dir');
      dir = path.resolve(argv[++i]);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}. Usage: node deploy/bank.mjs [--generate] [--dir <path>] [key-names...]`);
    } else {
      names.push(arg);
    }
  }
  const targets = names.length ? names : DEMO_KEYS;
  for (const name of targets) {
    bankKey(name, { generate, dir });
    console.log(`${generate ? 'ready' : 'ok'}: ${path.join(dir, `${name}.pem`)}`);
  }
}

if (process.argv[1] && sameFile(process.argv[1], fileURLToPath(import.meta.url))) {
  try {
    runCli(process.argv.slice(2));
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(1);
  }
}
