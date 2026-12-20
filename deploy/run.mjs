// Deploys Proof of Wire to Stellar testnet and runs the end-to-end demo flows.
// Used by .github/workflows/testnet.yml; needs stellar-cli 30+, the built WASM files and
// `npm ci` in this folder. Writes deploy/testnet.json: public data only (addresses,
// contract IDs, key IDs, transaction hashes). Account secrets live only in the CI run.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Keypair, Networks, contract, rpc } from '@stellar/stellar-sdk';
import { bankKey, cep, signCep, ukPayment, signPs256, commit, sha256 } from './bank.mjs';
import { RENT_TARGET_LEDGERS, prepareContractRent } from './rent.mjs';

const NET = 'testnet';
const PASS = Networks.TESTNET;
const RPC = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const ROOT = new URL('../', import.meta.url).pathname;
const WASM = {
  verifier: ROOT + 'verifier/cepverify256.wasm',
  engine: ROOT + 'target/wasm32v1-none/release/pow_engine.wasm',
  escrow: ROOT + 'target/wasm32v1-none/release/pow_escrow.wasm',
  mint: ROOT + 'target/wasm32v1-none/release/pow_mint.wasm',
};
const EXPLORER = 'https://stellar.expert/explorer/testnet';
const out = { network: 'testnet', rpc: RPC, generated_at: new Date().toISOString(),
  // Which contract sources are deployed: the web build refuses to publish against another version.
  contracts_tree: execFileSync('git', ['rev-parse', 'HEAD:contracts'], { cwd: ROOT, encoding: 'utf8' }).trim(), note:
  'Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.',
  accounts: {}, contracts: {}, keys: {}, engine_showcase: [], flows: [] };
const save = () => fs.writeFileSync(new URL('./testnet.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
const log = (...a) => console.log(...a);
const now = () => Math.floor(Date.now() / 1000);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

// ----------------------------------------------------------------------- stellar-cli
function cli(args) {
  log('$ stellar ' + args.map((a) => (a.length > 80 ? a.slice(0, 77) + '...' : a)).join(' '));
  return execFileSync('stellar', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}
const lastLine = (s) => s.split('\n').filter(Boolean).pop();
function contractId(s) {
  const id = lastLine(s);
  if (!/^C[A-Z2-7]{55}$/.test(id)) throw new Error('no contract id in: ' + s);
  return id;
}
const ids = {};
function identity(name) {
  cli(['keys', 'generate', name, '--network', NET, '--fund', '--overwrite']);
  const pub = cli(['keys', 'address', name]);
  ids[name] = { pub, kp: Keypair.fromSecret(cli(['keys', 'secret', name])) };
  out.accounts[name] = pub;
  return pub;
}

// -------------------------------------------------------------- contract clients (SDK)
async function client(contractId, who) {
  const { kp } = ids[who];
  return contract.Client.from({
    contractId, rpcUrl: RPC, networkPassphrase: PASS, publicKey: kp.publicKey(),
    ...contract.basicNodeSigner(kp, PASS),
  });
}
const isErr = (r) => r && typeof r.isErr === 'function' && r.isErr();
const unwrap = (r) => (r && typeof r.unwrap === 'function' ? r.unwrap() : r);
const show = (v) => JSON.parse(JSON.stringify(v, (_, x) => {
  if (typeof x === 'bigint') return x.toString();
  if (ArrayBuffer.isView(x)) return Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('hex');
  if (x && x.type === 'Buffer' && Array.isArray(x.data)) return Buffer.from(x.data).toString('hex');
  return x;
}) ?? null);
/** CPU instructions the simulation reserved for this call. */
function cpuOf(tx) {
  try {
    let td = tx.simulationData.transactionData;
    if (typeof td.build === 'function') td = td.build();
    const res = typeof td.resources === 'function' ? td.resources() : td.resources; // SDK 17: plain fields
    const ins = typeof res.instructions === 'function' ? res.instructions() : res.instructions;
    return ins == null ? null : Number(ins);
  } catch { return null; }
}

/** Call `fn` on a client and send it; `cosigners` sign their auth entries first. */
async function call(step, c, fn, args, { cosigners = [], expectError = false } = {}) {
  let tx;
  try {
    tx = await c[fn](args);
    if (isErr(tx.result)) throw new Error(String(tx.simulation?.error ?? JSON.stringify(show(tx.result))));
    for (const who of cosigners) {
      const { kp } = ids[who];
      await tx.signAuthEntries({ address: kp.publicKey(), signAuthEntry: contract.basicNodeSigner(kp, PASS).signAuthEntry });
    }
    const sent = await tx.signAndSend();
    const hash = sent.sendTransactionResponse?.hash;
    const result = show(unwrap(sent.result));
    const cpu = cpuOf(tx);
    log(`  ok   ${fn} -> ${JSON.stringify(result)} cpu=${cpu} ${hash ?? ''}`);
    step.push({ fn, ok: true, result, cpu_instructions: cpu, tx: hash, link: hash ? `${EXPLORER}/tx/${hash}` : undefined });
    if (expectError) throw new Error(`${fn} was expected to fail but succeeded`);
    return unwrap(sent.result);
  } catch (e) {
    if (!expectError || /expected to fail/.test(e.message)) throw e;
    const msg = String(e.message || e);
    const code = (msg.match(/Error\(Contract, #(\d+)\)/) || [])[1];
    const NAMES = { 3: 'UnknownBankKey', 4: 'BankKeyNotActive', 5: 'BadSignature', 6: 'Malformed', 7: 'WrongBeneficiary', 8: 'WrongAmount',
      9: 'MissingReference', 14: 'HashMismatch', 16: 'WrongPayer', 18: 'NotSettled' };
    const name = code ? NAMES[Number(code)] : undefined;
    log(`  fail ${fn} (expected) -> ${name ?? ''} #${code ?? '?'}`);
    step.push({ fn, ok: false, expected: true, contract_error: code ? Number(code) : null, error_name: name ?? null, detail: msg.slice(0, 300) });
    return null;
  }
}

async function readCall(c, fn, args) {
  const tx = await c[fn](args);
  return unwrap(tx.result);
}

// =================================================================================
async function main() {
  // 1. Accounts (funded by friendbot)
  for (const n of ['pow-deployer', 'pow-guardian', 'pow-seller', 'pow-buyer', 'pow-user', 'pow-usdc-issuer', 'pow-wmxn-issuer']) identity(n);
  const D = ids['pow-deployer'].pub, S = ids['pow-seller'].pub, B = ids['pow-buyer'].pub, U = ids['pow-user'].pub;
  save();

  // 2. Demo "USDC" (a test asset issued here, not Circle's) as a Stellar Asset Contract
  const usdcAsset = `USDC:${ids['pow-usdc-issuer'].pub}`;
  const USDC = contractId(cli(['contract', 'asset', 'deploy', '--asset', usdcAsset, '--source', 'pow-usdc-issuer', '--network', NET]));
  out.contracts.usdc_sac = USDC;
  for (const [who, amt] of [['pow-seller', '20000000000'], ['pow-buyer', '5000000000'], ['pow-deployer', '2000000000']]) {
    cli(['tx', 'new', 'change-trust', '--source', who, '--line', usdcAsset, '--network', NET]);
    cli(['contract', 'invoke', '--id', USDC, '--source', 'pow-usdc-issuer', '--network', NET, '--', 'mint', '--to', ids[who].pub, '--amount', amt]);
  }

  // 3. Verifier (raw C WASM) + PoW Engine + PoW Escrow
  const VERIFIER = contractId(cli(['contract', 'deploy', '--wasm', WASM.verifier, '--source', 'pow-deployer', '--network', NET]));
  const ENGINE = contractId(cli(['contract', 'deploy', '--wasm', WASM.engine, '--source', 'pow-deployer', '--network', NET, '--',
    '--admin', D, '--guardian', ids['pow-guardian'].pub, '--verifier', VERIFIER, '--key_delay', '0']));
  const params = { engine: ENGINE, issuer: 'MX_BANXICO', uk_issuer: 'GB_OB', window: 60, reveal: 90, buyer_bond_bps: '2000', challenge_bond_bps: '200' };
  const ESCROW = contractId(cli(['contract', 'deploy', '--wasm', WASM.escrow, '--source', 'pow-deployer', '--network', NET, '--',
    '--params', JSON.stringify(params)]));
  Object.assign(out.contracts, { verifier: VERIFIER, engine: ENGINE, escrow: ESCROW });
  out.escrow_params = params;
  save();

  // 4. Register the demo bank keys (and the three showcase schemes) in the engine
  const engineD = await client(ENGINE, 'pow-deployer');
  const mxBank = bankKey('mx-demo-banxico'), ukBank = bankKey('gb-demo-bank'), rogue = bankKey('rogue-unregistered');
  const reg = [];
  const register = async (name, scheme, label, material, r2) => {
    const id = await call(reg, engineD, 'propose_key', { scheme, issuer: label, material, r2 });
    out.keys[name] = { scheme, issuer: label, key_id: Buffer.from(id).toString('hex') };
    return id;
  };
  const scope = { bank_code: 12, valid_from: 0n, valid_until: BigInt(now() + 365 * 86_400) };
  const MXKEY = await call(reg, engineD, 'propose_spei_key', { issuer: 'MX_BANXICO', material: mxBank.n, r2: mxBank.r2, scope });
  out.keys.mx_demo_banxico = { scheme: 0, issuer: 'MX_BANXICO', key_id: Buffer.from(MXKEY).toString('hex') };
  const UKKEY = await register('gb_demo_bank', 2, 'GB_OB', ukBank.n, ukBank.r2);
  const vec = Object.fromEntries(fs.readFileSync(ROOT + 'vectors/engine_vectors.txt', 'utf8').trim().split('\n')
    .map((l) => l.split(' ')).map(([name, scheme, m, r2, sig, msg]) => [name, { scheme: Number(scheme), m, r2, sig, msg }]));
  const hx = (s) => (s === '-' ? Buffer.alloc(0) : Buffer.from(s, 'hex'));
  const showcase = [['in_irp', 'IN_NIC_IRP'], ['sa_zatca', 'SA_ZATCA'], ['es256', 'FAPI_ES256']];
  for (const [name, label] of showcase) await register(name, vec[name].scheme, label, hx(vec[name].m), hx(vec[name].r2));
  out.flows.unshift({ name: 'Register issuer keys in PoW Engine', steps: reg });
  save();

  // 5. Engine showcase: read-only verify of one document per scheme (simulated on testnet)
  const t0 = now();
  const mxDoc = cep({ time: t0, beneficiary: '012180000000000111', payer: '646180000000000222', concepto: 'SHOWCASE', monto: '1.00' });
  const ukDoc = ukPayment({ time: t0, creditor: ['UK.OBIE.SortCodeAccountNumber', '40400411223344'], debtor: ['UK.OBIE.SortCodeAccountNumber', '20203099887766'], amount: '1.00', reference: 'SHOWCASE' });
  const cases = [['MX · SPEI CEP (RS512)', MXKEY, mxDoc, signCep(mxBank, mxDoc)], ['UK · Open Banking (PS256)', UKKEY, ukDoc, signPs256(ukBank, ukDoc)],
    ...showcase.map(([name, label]) => [`${label} (${['RS512', 'RS256', 'PS256', 'ES256K', 'ES256'][vec[name].scheme]})`,
      Buffer.from(out.keys[name].key_id, 'hex'), hx(vec[name].msg), hx(vec[name].sig)])];
  for (const [label, key_id, signed, sig] of cases) {
    const verify = key_id === MXKEY ? 'verify_spei' : 'verify';
    const tx = await engineD[verify]({ key_id, signed, sig });
    const ok = !isErr(tx.result);
    const cpu = cpuOf(tx);
    out.engine_showcase.push({ document: label, verified: ok, cpu_instructions: cpu, issuer: ok ? show(unwrap(tx.result)).issuer : null });
    log(`  verify ${label}: ${ok} cpu=${cpu}`);
  }
  save();

  // 6. PoW Escrow flows
  const esS = await client(ESCROW, 'pow-seller'), esB = await client(ESCROW, 'pow-buyer'), esD = await client(ESCROW, 'pow-deployer');
  const salt = crypto.randomBytes(32);
  const AMT = 3000000000n; // 300.00 USDC
  const SELLER_MX = '012180000000000111', BUYER_MX = '646180000000000222';
  const SELLER_UK = ['UK.OBIE.SortCodeAccountNumber', '40400411223344'], BUYER_UK = ['UK.OBIE.SortCodeAccountNumber', '20203099887766'];
  const order = async (steps, rail, minor, payee, payer) => {
    const id = await call(steps, esS, 'open', { seller: S, token: USDC, amount: AMT, minor, rail, payee_commit: commit(salt, payee), deadline: BigInt(now() + 3600), strict: false });
    await call(steps, esB, 'take', { id, buyer: B, payer_commit: commit(salt, payer) });
    return id;
  };
  // The contract says what to write in the transfer: prefix + its own tag + order number.
  const orderRef = (id) => readCall(esD, 'reference', { id });
  const status = async (id) => { const st = show(await readCall(esD, 'get', { id })).status; return st?.tag ?? st; };
  const flow = (name) => { const f = { name, steps: [] }; out.flows.push(f); return f; };

  // 6a. SPEI, optimistic: claim with the receipt's hash only; nobody challenges; released.
  const fA = flow('Escrow · MX SPEI · optimistic release (receipt never revealed)');
  const idA = await order(fA.steps, 0, 150000n, SELLER_MX, BUYER_MX);
  const docA = cep({ time: now(), beneficiary: SELLER_MX, payer: BUYER_MX, concepto: `PAGO ${await orderRef(idA)}`, monto: '1500.00' });
  await call(fA.steps, esB, 'claim', { id: idA, cep_hash: sha256(docA) });

  // 6b. SPEI, disputed, valid bank-signed receipt revealed: released to the buyer.
  const fB = flow('Escrow · MX SPEI · seller disputes, valid receipt revealed, released');
  const idB = await order(fB.steps, 0, 150000n, SELLER_MX, BUYER_MX);
  const docB = cep({ time: now(), beneficiary: SELLER_MX, payer: BUYER_MX, concepto: `PAGO ${await orderRef(idB)}`, monto: '1500.00' });
  await call(fB.steps, esB, 'claim', { id: idB, cep_hash: sha256(docB) });
  await call(fB.steps, esS, 'challenge', { id: idB });
  await call(fB.steps, esB, 'prove', { id: idB, key_id: MXKEY, msg: docB, sig: signCep(mxBank, docB), salt });

  // 6c. SPEI, disputed, receipt signed by an unregistered key: refused, then refunded to the seller.
  const fC = flow('Escrow · MX SPEI · forged receipt refused, refunded to seller');
  const idC = await order(fC.steps, 0, 150000n, SELLER_MX, BUYER_MX);
  const docC = cep({ time: now(), beneficiary: SELLER_MX, payer: BUYER_MX, concepto: `PAGO ${await orderRef(idC)}`, monto: '1500.00' });
  await call(fC.steps, esB, 'claim', { id: idC, cep_hash: sha256(docC) });
  await call(fC.steps, esS, 'challenge', { id: idC });
  await call(fC.steps, esB, 'prove', { id: idC, key_id: MXKEY, msg: docC, sig: signCep(rogue, docC), salt }, { expectError: true });

  // 6d. UK Faster Payments, disputed, bank-signed Open Banking response revealed: released.
  const fD = flow('Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released');
  const idD = await order(fD.steps, 1, 25000n, SELLER_UK.join(':'), BUYER_UK.join(':'));
  const docD = ukPayment({ time: now(), creditor: SELLER_UK, debtor: BUYER_UK, amount: '250.00', reference: await orderRef(idD) });
  await call(fD.steps, esB, 'claim', { id: idD, cep_hash: sha256(docD) });
  await call(fD.steps, esS, 'challenge', { id: idD });
  await call(fD.steps, esB, 'prove', { id: idD, key_id: UKKEY, msg: docD, sig: signPs256(ukBank, docD), salt });
  save();

  // 7. PoW Mint: a peso stablecoin minted only against a bank-signed deposit receipt
  const fM = flow('Mint · deposit proven, wMXN minted, redeemed, payout proven');
  const wmxnAsset = `WMXN:${ids['pow-wmxn-issuer'].pub}`;
  const WMXN = contractId(cli(['contract', 'asset', 'deploy', '--asset', wmxnAsset, '--source', 'pow-wmxn-issuer', '--network', NET]));
  cli(['tx', 'new', 'change-trust', '--source', 'pow-user', '--line', wmxnAsset, '--network', NET]);
  const RESERVE = '012180000000000100', USER_MX = '012180000000000002';
  const cfg = { sac: WMXN, bond_token: USDC, engine: ENGINE, issuer: 'MX_BANXICO', reserve_clabe: Buffer.from(RESERVE).toString('hex'),
    sla: 600, rate: '6000', daily_cap: '10000000' };
  const MINT = contractId(cli(['contract', 'deploy', '--wasm', WASM.mint, '--source', 'pow-deployer', '--network', NET, '--',
    '--admin', D, '--cfg', JSON.stringify(cfg)]));
  Object.assign(out.contracts, { mint: MINT, wmxn_sac: WMXN });
  out.mint_config = cfg;
  // The contract becomes the only minter, then the issuer account is locked for good.
  cli(['contract', 'invoke', '--id', WMXN, '--source', 'pow-wmxn-issuer', '--network', NET, '--', 'set_admin', '--new_admin', MINT]);
  cli(['tx', 'new', 'set-options', '--source', 'pow-wmxn-issuer', '--master-weight', '0', '--network', NET]);
  out.wmxn_issuer_locked = true;
  save();
  const mD = await client(MINT, 'pow-deployer'), mU = await client(MINT, 'pow-user');
  await call(fM.steps, mD, 'post_bond', { from: D, amount: 1000000000n }); // 100.00 USDC
  const acc = await call(fM.steps, mD, 'open_account', { user: U, payer_commit: commit(salt, USER_MX) }, { cosigners: ['pow-user'] });
  const dep = cep({ time: now(), beneficiary: RESERVE, payer: USER_MX, concepto: `DEPOSITO ${await readCall(mD, 'deposit_reference', { account: acc })}`, monto: '1500.00' });
  await call(fM.steps, mD, 'mint', { account: acc, key_id: MXKEY, msg: dep, sig: signCep(mxBank, dep), salt });
  const rid = await call(fM.steps, mU, 'redeem', { account: acc, units: 5000000000n }); // 500.00 wMXN
  const pay = cep({ time: now(), beneficiary: USER_MX, payer: RESERVE, concepto: `RETIRO ${await readCall(mD, 'payout_reference', { rid })}`, monto: '500.00' });
  await call(fM.steps, mD, 'prove_payout', { rid, key_id: MXKEY, msg: pay, sig: signCep(mxBank, pay), salt });
  out.mint_stats = show(await readCall(mD, 'stats', {}));
  save();

  // Extend rent per contract so a large combined footprint cannot exceed the transaction fee limit.
  const rent = flow('Rent paid ahead for the engine, its verifier, the escrow and the mint');
  const rpcServer = new rpc.Server(RPC);
  for (const [name, id] of Object.entries({ engine: ENGINE, verifier: VERIFIER, escrow: ESCROW, mint: MINT })) {
    const fn = `extend_${name}_ttl`;
    const tx = await prepareContractRent(rpcServer, PASS, D, id);
    if (!tx) {
      rent.steps.push({ fn, ok: true, result: `TTL already at least ${RENT_TARGET_LEDGERS}` });
      continue;
    }
    tx.sign(ids['pow-deployer'].kp);
    const sent = await rpcServer.sendTransaction(tx);
    if (!sent.hash || !['PENDING', 'DUPLICATE'].includes(sent.status)) {
      throw new Error(`${fn}: submission ${sent.status}`);
    }
    const confirmed = await rpcServer.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 1000 });
    if (confirmed.status !== 'SUCCESS') throw new Error(`${fn}: ${confirmed.status} (${sent.hash})`);
    log(`  ok   ${fn} -> ${RENT_TARGET_LEDGERS} ledgers, fee=${tx.fee} ${sent.hash}`);
    rent.steps.push({ fn, ok: true, result: RENT_TARGET_LEDGERS, tx: sent.hash, link: `${EXPLORER}/tx/${sent.hash}` });
  }

  // 8. Wait out the windows, then settle 6a (optimistic) and 6c (refund)
  log('waiting for the claim window (60 s) and the reveal window (90 s)...');
  await sleep(100);
  await call(fA.steps, esD, 'finalize', { id: idA });
  await call(fC.steps, esD, 'finalize', { id: idC });
  for (const [f, id] of [[fA, idA], [fB, idB], [fC, idC], [fD, idD]]) {
    f.order_id = Number(id);
    f.reference = await orderRef(id);
    f.final_status = await status(id);
  }
  save();
  log(JSON.stringify(out.flows.map((f) => [f.name, f.final_status ?? '']), null, 1));
}

main().catch((e) => {
  out.error = String(e.stack || e);
  save();
  console.error(e);
  process.exit(1);
});
