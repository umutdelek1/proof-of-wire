// Runs the adapter on Stellar testnet, on Trustless Work's own contract and our deployed PoW
// Engine, and records the transactions in testnet.json and TESTNET.md (public data only).
// Used by .github/workflows/trustless-work.yml. Needs stellar-cli 30+, `npm ci --prefix deploy`,
// the built adapter, and TW_WASM / TW_COMMIT: a build of Trustless Work's contract and its commit.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { bankKey, cep, signCep, commit } from '../../deploy/bank.mjs';

const sdk = createRequire(new URL('../../deploy/', import.meta.url)).resolve('@stellar/stellar-sdk');
const { Keypair, Networks, contract } = await import(pathToFileURL(sdk));
const at = (f) => new URL(f, import.meta.url).pathname;
const RPC = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const PASS = Networks.TESTNET;
const EXPLORER = 'https://stellar.expert/explorer/testnet';
const NET = ['--network', 'testnet'];
const ours = JSON.parse(fs.readFileSync(at('../../deploy/testnet.json')));
const now = () => Math.floor(Date.now() / 1000);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function again(what, f) { // testnet drops a request now and then
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) {
      if (i === 3 || /Error\(Contract|expected/.test(String(e.message || e))) throw e;
      console.log(`  ${what}: ${String(e.message || e).slice(0, 120)}; trying again`);
      await sleep(5 * (i + 1));
    }
  }
}
const cli = (args) => again(args.slice(0, 2).join(' '), async () => execFileSync('stellar', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim());
const contractId = (s) => { const id = s.split('\n').filter(Boolean).pop(); if (!/^C[A-Z2-7]{55}$/.test(id)) throw new Error('no contract id in: ' + s); return id; };
const ids = {};
async function identity(name) {
  await cli(['keys', 'generate', name, ...NET, '--fund', '--overwrite']);
  const kp = Keypair.fromSecret(await cli(['keys', 'secret', name]));
  ids[name] = { pub: kp.publicKey(), kp };
  return kp.publicKey();
}
const client = (id, who) => again('client', () => contract.Client.from({ contractId: id, rpcUrl: RPC, networkPassphrase: PASS, publicKey: ids[who].pub, ...contract.basicNodeSigner(ids[who].kp, PASS) }));
const bad = (r) => r && typeof r.isErr === 'function' && r.isErr();
const unwrap = (r) => (r && typeof r.unwrap === 'function' ? r.unwrap() : r);
const ERRORS = Object.fromEntries([...fs.readFileSync(at('src/lib.rs'), 'utf8').matchAll(/^ {4}(\w+) = (1\d\d),/gm)].map((m) => [m[2], m[1]]));
const codeOf = (tx) => (String(tx.simulation?.error ?? '').match(/Error\(Contract, #(\d+)\)/) || [])[1] ?? (bad(tx.result) ? Object.keys(ERRORS).find((c) => ERRORS[c] === tx.result.unwrapErr().message) : undefined);

/** Send a call. With `refused`, the simulation must fail with that error, and nothing is sent. */
async function call(steps, c, fn, args, { who, refused } = {}) {
  const tx = await again(fn, () => c[fn](args));
  const code = codeOf(tx);
  if (refused) {
    if (ERRORS[code] !== refused) throw new Error(`${fn}: expected ${refused}, got ${ERRORS[code] ?? code ?? 'success'}`);
    console.log(`  ${fn}: refused, ${refused}`);
    return void steps.push({ fn, who, refused });
  }
  if (code) throw new Error(`${fn}: Error(Contract, #${code}) ${ERRORS[code] ?? ''}`);
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash;
  unwrap(sent.result);
  const cpu = Number(tx.simulationData.transactionData.resources?.instructions ?? 0) || null;
  console.log(`  ${fn}: ok cpu=${cpu} ${hash}`);
  steps.push({ fn, who, cpu, tx: hash });
}
const read = async (c, fn, args) => {
  const tx = await again(fn, () => c[fn](args));
  const code = codeOf(tx);
  if (code) throw new Error(`${fn}: Error(Contract, #${code}) ${ERRORS[code] ?? ''}`);
  return unwrap(tx.result);
};

// ------------------------------------------------------------------------------ set up
for (const n of ['tw-seller', 'tw-buyer', 'tw-platform', 'tw-fee', 'tw-issuer', 'tw-anyone']) await identity(n);
const pub = (n) => ids[n].pub;
const key_id = Buffer.from(ours.keys.mx_demo_banxico.key_id, 'hex');
const engine = await client(ours.contracts.engine, 'tw-anyone');
if (!engine.spei_scope) throw new Error('The recorded Engine deployment must support scoped SPEI keys.');
const scope = await read(engine, 'spei_scope', { key_id });
if (scope?.bank_code !== 12 || BigInt(now()) < scope.valid_from || BigInt(now()) >= scope.valid_until) {
  throw new Error('The recorded testnet key needs an active SPEI scope for institution 012.');
}
const asset = `USDC:${pub('tw-issuer')}`;
const USDC = contractId(await cli(['contract', 'asset', 'deploy', '--asset', asset, '--source', 'tw-issuer', ...NET]));
for (const n of ['tw-seller', 'tw-buyer', 'tw-fee']) await cli(['tx', 'new', 'change-trust', '--source', n, '--line', asset, ...NET]);
await cli(['contract', 'invoke', '--id', USDC, '--source', 'tw-issuer', ...NET, '--', 'mint', '--to', pub('tw-seller'), '--amount', '20000000000']);

const TW = process.env.TW_WASM;
const code = crypto.createHash('sha256').update(fs.readFileSync(TW)).digest('hex');
const ADAPTER = contractId(await cli(['contract', 'deploy', '--wasm', at('../../target/wasm32v1-none/release/pow_trustless_work.wasm'), '--source', 'tw-anyone', ...NET,
  '--', '--config', JSON.stringify({ engine: ours.contracts.engine, issuer: 'MX_BANXICO', code, fee_to: pub('tw-fee') })]));
const out = {
  generated_at: new Date().toISOString(), engine: ours.contracts.engine, adapter: ADAPTER, usdc_sac: USDC,
  trustless_work: { repo: 'https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar', commit: process.env.TW_COMMIT, wasm_sha256: code }, flows: [],
};

const salt = crypto.randomBytes(32);
const SELLER_MX = '012180000000000111', BUYER_MX = '646180000000000222';
const bank = bankKey('mx-demo-banxico'), forger = bankKey('rogue-unregistered');
const AMOUNT = 3000000000n; // 300.00 USDC
const as = { seller: await client(ADAPTER, 'tw-seller'), buyer: await client(ADAPTER, 'tw-buyer'), anyone: await client(ADAPTER, 'tw-anyone') };
const balance = async (who) => Number(await cli(['contract', 'invoke', '--id', USDC, '--source', 'tw-anyone', ...NET, '--', 'balance', '--id', who]).then((s) => s.replace(/"/g, ''))) / 1e7;

/** A funded Trustless Work escrow whose three deciding roles are the adapter's. */
async function open(name, minutes) {
  const f = { name, steps: [] };
  out.flows.push(f);
  console.log(name);
  const t = BigInt(now());
  const terms = { seller: pub('tw-seller'), buyer: pub('tw-buyer'), payee_commit: commit(salt, SELLER_MX), payer_commit: commit(salt, BUYER_MX), minor: 150000n,
    from: t - 30n, until: t + BigInt(minutes * 60), prove_by: t + BigInt(minutes * 60 + (minutes > 5 ? 3600 : 0)) };
  const escrow = contractId(await cli(['contract', 'deploy', '--wasm', TW, '--source', 'tw-platform', ...NET]));
  const properties = {
    engagement_id: `pow-${t}`, title: '300 USDC for 1,500.00 MXN', description: 'Paid by SPEI, decided by the bank’s signature', amount: AMOUNT, platform_fee: 0,
    roles: { approver: ADAPTER, release_signer: ADAPTER, dispute_resolver: ADAPTER, service_provider: pub('tw-seller'), platform: pub('tw-platform'), receiver: pub('tw-buyer') },
    milestones: [{ description: await read(as.anyone, 'terms_hash', { terms }), status: 'waiting for the pesos', evidence: '', approved: false }],
    flags: { disputed: false, released: false, resolved: false }, trustline: { address: USDC }, receiver_memo: 0,
  };
  f.escrow = escrow;
  await call(f.steps, await client(escrow, 'tw-platform'), 'initialize_escrow', { escrow_properties: properties }, { who: 'platform, on Trustless Work' });
  await call(f.steps, as.anyone, 'accept', { escrow }, { who: 'anyone, on the adapter' });
  await call(f.steps, await client(escrow, 'tw-seller'), 'fund_escrow', { signer: pub('tw-seller'), expected_escrow: properties, amount: AMOUNT }, { who: 'seller, on Trustless Work' });
  return { f, escrow, terms };
}
const receipt = (reference) => cep({ time: now(), beneficiary: SELLER_MX, payer: BUYER_MX, concepto: `PAGO ${reference}`, monto: '1500.00' });
const ready = async ({ escrow, terms, f }) => {
  const r = await read(as.buyer, 'ready', { escrow, terms, account: Buffer.from(SELLER_MX), salt });
  if (r.token !== USDC || r.receives !== 2991000000n) throw new Error('ready: ' + String(r.receives));
  f.reference = r.reference;
  return r.reference;
};
async function end(o, want) {
  const e = await read(await client(o.escrow, 'tw-anyone'), 'get_escrow', {});
  o.f.final = e.flags.released ? 'released' : e.flags.resolved ? 'resolved' : 'open';
  o.f.buyer_usdc = await balance(pub('tw-buyer'));
  o.f.seller_usdc = await balance(pub('tw-seller'));
  console.log(`  ${o.f.final}: buyer ${o.f.buyer_usdc}, seller ${o.f.seller_usdc}`);
  if (o.f.final !== want) throw new Error(`expected ${want}`);
}

// ------------------------------------------------------------------------------- flows
const a = await open('A forged receipt is refused, then the bank’s own releases the escrow', 30);
const docA = receipt(await ready(a));
await call(a.f.steps, as.anyone, 'prove', { escrow: a.escrow, terms: a.terms, key_id, msg: docA, sig: signCep(forger, docA), salt }, { who: 'anyone, on the adapter', refused: 'BadSignature' });
await call(a.f.steps, as.anyone, 'prove', { escrow: a.escrow, terms: a.terms, key_id, msg: docA, sig: signCep(bank, docA), salt }, { who: 'anyone, on the adapter' });
await end(a, 'released');

const b = await open('The seller disputes although the pesos came: the receipt resolves it for the buyer', 30);
const docB = receipt(await ready(b));
await call(b.f.steps, await client(b.escrow, 'tw-seller'), 'dispute_escrow', { signer: pub('tw-seller') }, { who: 'seller, on Trustless Work' });
await call(b.f.steps, as.anyone, 'prove', { escrow: b.escrow, terms: b.terms, key_id, msg: docB, sig: signCep(bank, docB), salt }, { who: 'anyone, on the adapter' });
await end(b, 'resolved');

const c = await open('Nobody pays: the seller gets the USDC back (two minutes here, so that it fits in a test)', 2);
await call(c.f.steps, await client(c.escrow, 'tw-seller'), 'dispute_escrow', { signer: pub('tw-seller') }, { who: 'seller, on Trustless Work' });
await call(c.f.steps, as.anyone, 'expire', { escrow: c.escrow, terms: c.terms }, { who: 'anyone, on the adapter', refused: 'TooEarly' });
await sleep(Math.max(0, Number(c.terms.prove_by) - now() + 15));
await call(c.f.steps, as.anyone, 'expire', { escrow: c.escrow, terms: c.terms }, { who: 'anyone, on the adapter' });
await end(c, 'resolved');

// ------------------------------------------------------------------------------ record
fs.writeFileSync(at('testnet.json'), JSON.stringify(out, null, 2) + '\n');
const link = (id, kind = 'contract') => `[\`${id.slice(0, 8)}…\`](${EXPLORER}/${kind}/${id})`;
const L = ['# The adapter on Stellar testnet', '',
  `Recorded by \`.github/workflows/trustless-work.yml\` at **${out.generated_at}**. Trustless Work's contract was built from`,
  `[their code at ${out.trustless_work.commit.slice(0, 7)}](${out.trustless_work.repo}/tree/${out.trustless_work.commit}) and not changed. The bank and the USDC are synthetic, and the fee address is ours, not theirs.`, '',
  '| Contract | Address |', '|---|---|', `| Adapter | [\`${ADAPTER}\`](${EXPLORER}/contract/${ADAPTER}) |`, `| PoW Engine | [\`${out.engine}\`](${EXPLORER}/contract/${out.engine}) |`];
for (const f of out.flows) {
  L.push('', `## ${f.name}`, '', `Trustless Work escrow ${link(f.escrow)}, ends **${f.final}**. Afterwards the buyer has ${f.buyer_usdc.toFixed(2)} USDC and the seller ${f.seller_usdc.toFixed(2)}.`, '',
    '| Call | Who | Result | CPU |', '|---|---|---|---|', ...f.steps.map((s) => `| \`${s.fn}\` | ${s.who} | ${s.refused ? `refused: \`${s.refused}\`` : link(s.tx, 'tx')} | ${s.cpu?.toLocaleString('en-US') ?? ''} |`));
}
fs.writeFileSync(at('TESTNET.md'), L.join('\n') + '\n');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, L.join('\n') + '\n');
