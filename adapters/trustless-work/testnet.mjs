// Runs the adapter on Stellar testnet, on Trustless Work's own contract and our deployed PoW
// Engine, and records the transactions in testnet.json and TESTNET.md (public data only).
// Used by .github/workflows/trustless-work.yml. Needs stellar-cli 30+, `npm ci --prefix deploy`,
// the built adapter, and TW_WASM / TW_COMMIT: a build of Trustless Work's contract and its commit.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bankKey, cep, signCep, commit } from '../../deploy/bank.mjs';
import { sendWithProgress } from './testnet-progress.mjs';

const sdk = createRequire(new URL('../../deploy/', import.meta.url)).resolve('@stellar/stellar-sdk');
const { Keypair, Networks, contract, rpc } = await import(pathToFileURL(sdk));
const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const argv = process.argv.slice(2);
if (argv.length && (argv.length !== 2 || argv[0] !== '--v2-report' || path.extname(argv[1]) !== '.json')) {
  throw new Error('Usage: node adapters/trustless-work/testnet.mjs [--v2-report <new JSON file>]');
}
const v2Report = argv.length ? path.resolve(argv[1]) : undefined;
const progressFile = v2Report && `${v2Report}.progress.jsonl`;
if (v2Report && fs.existsSync(v2Report)) throw new Error('Choose a new file for the V2 report');
if (progressFile && fs.existsSync(progressFile)) {
  throw new Error(`Partial record already exists at ${progressFile}. Choose a new V2 report path.`);
}
if (v2Report && !fs.statSync(path.dirname(v2Report), { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error('The report directory must exist before starting the canary');
}
if (!process.env.TW_WASM || !/^[a-f0-9]{40}$/.test(process.env.TW_COMMIT ?? '')) throw new Error('Set TW_WASM and the pinned TW_COMMIT');
const TW = path.resolve(process.env.TW_WASM);
const adapterWasm = path.resolve(process.env.POW_ADAPTER_TEST_WASM || at('../../target/wasm32v1-none/release/pow_trustless_work.wasm'));
const wasmHash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const code = wasmHash(TW);
const adapterHash = wasmHash(adapterWasm);
const RPC = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const PASS = Networks.TESTNET;
const EXPLORER = 'https://stellar.expert/explorer/testnet';
const NET = ['--network', 'testnet'];
const server = new rpc.Server(RPC);
const checkpoint = (entry) => {
  if (progressFile) fs.appendFileSync(progressFile, JSON.stringify(entry) + '\n');
};
let scratch;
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
const invokeCli = (args) => execFileSync(process.env.STELLAR_BIN || 'stellar', [...(scratch ? ['--config-dir', scratch] : []), ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...(scratch ? { cwd: scratch } : {}) }).trim();
const cli = async (args) => v2Report ? invokeCli(args) : again(args.slice(0, 2).join(' '), async () => invokeCli(args));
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
  const sent = progressFile ? await sendWithProgress(tx, fn, checkpoint) : await tx.signAndSend();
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

async function recordTestnet() {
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
  checkpoint({ stage: 'token-created', token: USDC });
  for (const n of ['tw-seller', 'tw-buyer', 'tw-fee']) await cli(['tx', 'new', 'change-trust', '--source', n, '--line', asset, ...NET]);
  await cli(['contract', 'invoke', '--id', USDC, '--source', 'tw-issuer', ...NET, '--', 'mint', '--to', pub('tw-seller'), '--amount', '20000000000']);

  const ADAPTER = contractId(await cli(['contract', 'deploy', '--wasm', adapterWasm, '--source', 'tw-anyone', ...NET,
    '--', '--config', JSON.stringify({ engine: ours.contracts.engine, issuer: 'MX_BANXICO', code, fee_to: pub('tw-fee') })]));
  const out = {
    generated_at: new Date().toISOString(), engine: ours.contracts.engine, adapter: ADAPTER, usdc_sac: USDC,
    trustless_work: { repo: 'https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar', commit: process.env.TW_COMMIT, wasm_sha256: code }, flows: [],
  };
  checkpoint({ stage: 'deployed', engine: out.engine, adapter: ADAPTER, token: USDC });

  const salt = crypto.randomBytes(32);
  const SELLER_MX = '012180000000000111', BUYER_MX = '646180000000000222';
  const bank = bankKey('mx-demo-banxico'), forger = bankKey('rogue-unregistered');
  const AMOUNT = 3000000000n; // 300.00 USDC
  const as = { seller: await client(ADAPTER, 'tw-seller'), buyer: await client(ADAPTER, 'tw-buyer'), anyone: await client(ADAPTER, 'tw-anyone') };
  const balance = async (who) => Number(await cli(['contract', 'invoke', '--id', USDC, '--source', 'tw-anyone', ...NET, '--', 'balance', '--id', who]).then((s) => s.replace(/"/g, ''))) / 1e7;

  /** A funded Trustless Work escrow whose three deciding roles are the adapter's. */
  async function open(name, minutes, funded = false) {
    const f = { name, steps: [] };
    out.flows.push(f);
    console.log(name);
    const escrow = contractId(await cli(['contract', 'deploy', '--wasm', TW, '--source', 'tw-platform', ...NET]));
    checkpoint({ stage: 'escrow-created', escrow });
    const t = BigInt(now());
    const from = t + (funded ? 120n : -30n);
    const until = t + BigInt(minutes * 60);
    const terms = { seller: pub('tw-seller'), buyer: pub('tw-buyer'), payee_commit: commit(salt, SELLER_MX), payer_commit: commit(salt, BUYER_MX), minor: 150000n,
      from, until, prove_by: until + (minutes > 5 ? 3600n : 0n) };
    const fundingTerms = { payment: terms, token: USDC, gross: AMOUNT, accept_by: from, mode: 1 };
    const termsHash = funded ? await read(as.anyone, 'funded_terms_hash', { escrow, terms: fundingTerms }) : await read(as.anyone, 'terms_hash', { terms });
    const properties = {
      engagement_id: `pow-${t}`, title: '300 USDC for 1,500.00 MXN', description: 'Paid by SPEI, decided by the bank’s signature', amount: AMOUNT, platform_fee: 0,
      roles: { approver: ADAPTER, release_signer: ADAPTER, dispute_resolver: ADAPTER, service_provider: pub('tw-seller'), platform: funded ? ADAPTER : pub('tw-platform'), receiver: pub('tw-buyer') },
      milestones: [{ description: termsHash, status: 'waiting for the pesos', evidence: '', approved: false }],
      flags: { disputed: false, released: false, resolved: false }, trustline: { address: USDC }, receiver_memo: 0,
    };
    f.escrow = escrow;
    await call(f.steps, await client(escrow, 'tw-platform'), 'initialize_escrow', { escrow_properties: properties }, { who: 'platform, on Trustless Work' });
    if (funded) {
      await call(f.steps, as.seller, 'fund_and_activate', { escrow, terms: fundingTerms }, { who: 'seller, on the adapter' });
    } else {
      await call(f.steps, as.anyone, 'accept', { escrow }, { who: 'anyone, on the adapter' });
      await call(f.steps, await client(escrow, 'tw-seller'), 'fund_escrow', { signer: pub('tw-seller'), expected_escrow: properties, amount: AMOUNT }, { who: 'seller, on Trustless Work' });
    }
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

  async function v2Canary() {
    const order = await open('V2: prove with surplus, record a pending award, then retry delivery', 30, true);
    const { escrow, terms, f } = order;
    const args = { escrow, terms };
    const extra = 10_000_000n;
    await cli(['contract', 'invoke', '--id', USDC, '--source', 'tw-issuer', ...NET, '--', 'mint', '--to', escrow, '--amount', String(extra)]);
    await cli(['tx', 'new', 'change-trust', '--source', 'tw-buyer', '--line', asset, '--limit', '2991000000', ...NET]);
    await sleep(Math.max(0, Number(terms.from) - now() + 12));
    const r = await read(as.buyer, 'ready_funded', { escrow, payee_commit: terms.payee_commit, payer_commit: terms.payer_commit });
    if (r.token !== USDC || r.receives !== 2_991_000_000n || r.escrow_balance !== AMOUNT + extra) throw new Error('Unexpected funded readiness');
    f.reference = r.reference;
    f.escrow_balance = String(r.escrow_balance);
    const msg = receipt(r.reference);
    await call(f.steps, as.buyer, 'record_proof', { ...args, key_id, msg, sig: signCep(bank, msg), salt }, { who: 'buyer' });
    const award = await read(as.anyone, 'award', { escrow });
    if (award?.decision.tag !== 'ProofAccepted' || award.to !== pub('tw-buyer') || await read(as.anyone, 'settlement', { escrow }) != null) {
      throw new Error('Expected a buyer award awaiting delivery');
    }
    await call(f.steps, as.anyone, 'retry_payout', args, { who: 'unrelated wallet', refused: 'PayoutPending' });
    await cli(['tx', 'new', 'change-trust', '--source', 'tw-buyer', '--line', asset, '--limit', '10000000000', ...NET]);
    await call(f.steps, as.anyone, 'retry_payout', args, { who: 'unrelated wallet' });
    const settled = await read(as.anyone, 'settlement', { escrow });
    const expected = r.escrow_balance - r.escrow_balance * 30n / 10_000n;
    if (!settled?.proven || settled.to !== award.to || settled.token !== USDC || settled.received !== expected ||
        !Buffer.from(settled.doc_hash).equals(Buffer.from(award.doc_hash))) {
      throw new Error('Expected full net balance delivered for the recorded proof');
    }
    await call(f.steps, as.anyone, 'retry_payout', args, { who: 'unrelated wallet', refused: 'Closed' });
    await end(order, 'resolved');
    const expectedTokens = Number(expected) / 1e7;
    if (f.buyer_usdc !== expectedTokens || await balance(escrow) !== 0) throw new Error('Unexpected balances after delivery');
    f.award = { decision: award.decision.tag, to: award.to, ledger: award.ledger };
    f.settlement = { received: String(settled.received), token: settled.token, ledger: settled.ledger };
    fs.writeFileSync(v2Report, JSON.stringify({ ...out, mode: 'funded-v2', adapter_wasm_sha256: adapterHash }, null, 2) + '\n', { flag: 'wx' });
    fs.unlinkSync(progressFile);
  }

  // ------------------------------------------------------------------------------- flows
  async function legacyRecording() {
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
  }

  if (v2Report) await v2Canary();
  else await legacyRecording();
}

try {
  if ((await server.getNetwork()).passphrase !== PASS) throw new Error('This recorder requires Stellar testnet');
  if (progressFile) {
    fs.writeFileSync(progressFile, JSON.stringify({ stage: 'started', adapter_wasm_sha256: adapterHash, upstream_wasm_sha256: code }) + '\n', { flag: 'wx' });
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pow-v2-testnet-'));
    process.once('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));
    fs.writeFileSync(path.join(scratch, 'config.toml'), '[settings]\ndotenv_parent_resolution = false\n');
  }
  await recordTestnet();
} catch (error) {
  console.error('Testnet recording stopped.', error);
  if (progressFile && fs.existsSync(progressFile)) console.error(`Partial record: ${progressFile}`);
  process.exitCode = 1;
}
