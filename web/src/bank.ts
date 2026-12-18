// The synthetic demo bank of deploy/bank.mjs, ported to WebCrypto so receipts can be signed
// in the browser. Same formats, same throwaway test keys. It is NOT a real bank.
// Kept free of Vite-only imports so test/bank.test.ts can compare it with bank.mjs byte for byte.

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export type BankKey = { rs512: CryptoKey; ps256: CryptoKey };

/** Import a PKCS#8 PEM for both RSA paddings the contracts check. */
export async function importBankKey(pem: string): Promise<BankKey> {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const load = (name: string, hash: string) => crypto.subtle.importKey('pkcs8', der, { name, hash }, false, ['sign']);
  return { rs512: await load('RSASSA-PKCS1-v1_5', 'SHA-512'), ps256: await load('RSA-PSS', 'SHA-256') };
}

/** The id PoW Engine gives a key: sha256(scheme || modulus). `pem` is a private test key. */
export async function keyId(pem: string, scheme: number): Promise<Bytes> {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const { n } = await crypto.subtle.exportKey('jwk', await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' }, true, ['sign']));
  const modulus = Uint8Array.from(atob(n!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const pre = new Uint8Array(4 + modulus.length);
  new DataView(pre.buffer).setUint32(0, scheme);
  pre.set(modulus, 4);
  return sha256(pre);
}

export const signCep = async (key: BankKey, doc: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.rs512, doc));

export const signPs256 = async (key: BankKey, doc: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, key.ps256, doc));

export const sha256 = async (b: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

/** sha256(salt || account): the commitment the contracts store for an account. */
export async function commit(salt: Uint8Array, account: string): Promise<Bytes> {
  const a = enc.encode(account);
  const pre = new Uint8Array(salt.length + a.length);
  pre.set(salt);
  pre.set(a, salt.length);
  return sha256(pre);
}

// ------------------------------------------------------------------ Mexico (SPEI CEP)
const pad = (x: number) => String(x).padStart(2, '0');

/** Mexico City wall-clock (UTC-6, no DST since 2022) for a unix time. */
export function mxLocal(unix: number) {
  const d = new Date((unix - 6 * 3600) * 1000);
  return {
    fecha: pad(d.getUTCDate()) + pad(d.getUTCMonth() + 1) + d.getUTCFullYear(),
    hora: pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()),
  };
}

export type CepFields = { time: number; beneficiary: string; payer: string; concepto: string; monto: string };

/** The CEP signed string: 45 pipe-separated fields, layout as in deploy/bank.mjs. */
export function cep({ time, beneficiary, payer, concepto, monto }: CepFields): Bytes {
  const { fecha, hora } = mxLocal(time);
  const f: string[] = new Array(45).fill('');
  f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012';
  f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = payer;
  f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40';
  f[15] = beneficiary; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto;
  for (let i = 20; i < 44; i++) f[i] = 'NA';
  f[44] = '00000100000100099999';
  return enc.encode(f.join('|') + '||');
}

// ------------------------------------------------------------- UK (Open Banking JWS)
const b64u = (s: string) => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export type UkAccount = [scheme: string, id: string];
export type UkFields = { time: number; creditor: UkAccount; debtor: UkAccount; amount: string; reference: string; status?: string };

/** JWS signing input of an Open Banking v3.1 domestic-payment response, as in deploy/bank.mjs. */
export function ukPayment({ time, creditor, debtor, amount, reference, status = 'AcceptedSettlementCompleted' }: UkFields): Bytes {
  const iso = new Date(time * 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const acct = ([scheme, id]: UkAccount, name: string) => ({ SchemeName: scheme, Identification: id, Name: name });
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
  return enc.encode(b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(body)));
}
