// A bank-key registry run by three people instead of one. Deploys a second copy of the engine that
// is already on testnet (the same WASM, fetched from the network), with an admin account that needs
// two of three signatures and a waiting time for new keys. Records testnet.json and TESTNET.md
// (public data only). Used by .github/workflows/shared-registry.yml; needs stellar-cli 30+ and
// `npm ci --prefix deploy`. The live demo's contracts are not touched.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bankKey, cep, signCep } from '../../deploy/bank.mjs';

const sdk = createRequire(new URL('../../deploy/', import.meta.url)).resolve('@stellar/stellar-sdk');
const { Keypair, Networks, Operation, TransactionBuilder, contract, rpc } = await import(pathToFileURL(sdk));
const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const RPC = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const PASS = Networks.TESTNET;
const EXPLORER = 'https://stellar.expert/explorer/testnet';
const DELAY = 120; // seconds here, so that it fits in a test; days with real banks
const live = JSON.parse(fs.readFileSync(at('../../deploy/testnet.json'))).contracts;
const server = new rpc.Server(RPC);
const now = () => Math.floor(Date.now() / 1000);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const ERRORS = Object.fromEntries([...fs.readFileSync(at('../../contracts/engine/src/lib.rs'), 'utf8').matchAll(/^ {4}(\w+) = (\d+),/gm)].map((m) => [m[2], m[1]]));

async function again(what, f) { // testnet drops a request now and then
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) {
      if (i === 3) throw e;
      console.log(`  ${what}: ${String(e.message || e).slice(0, 120)}; trying again`);
      await sleep(5 * (i + 1));
    }
  }
}
const cli = (args) => again(args.slice(0, 2).join(' '), async () => execFileSync('stellar', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim());

// ------------------------------------------------------------------------------ people
const people = {};
for (const n of ['admin', 'ana', 'bruno', 'carla', 'dario', 'guardian']) people[n] = Keypair.random();
const pub = (n) => people[n].publicKey();
for (const n of ['admin', 'guardian']) await again('friendbot', async () => {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pub(n)}`);
  if (!r.ok && !/already/i.test(await r.text())) throw new Error(`friendbot ${r.status}`);
});

/** A signer for the SDK's contract client that adds one signature for each of `names`. */
const signers = (names) => async (xdr) => {
  const tx = TransactionBuilder.fromXDR(xdr, PASS);
  for (const n of names) tx.sign(people[n]);
  return { signedTxXdr: tx.toXDR() };
};
async function classic(account, names, operations) {
  const b = new TransactionBuilder(await again('account', () => server.getAccount(pub(account))), { fee: '10000', networkPassphrase: PASS });
  for (const o of operations) b.addOperation(Operation.setOptions(o));
  const tx = b.setTimeout(120).build();
  for (const n of names) tx.sign(people[n]);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`setOptions: ${sent.errorResult?.result?.type}`);
  const end = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (end.status !== 'SUCCESS') throw new Error(`setOptions: ${end.status}`);
  return sent.hash;
}
const signer = (n, weight = 1) => ({ signer: { ed25519PublicKey: pub(n), weight } });
/** The account as the network has it: who can sign, with what weight, and how much is needed. */
async function account() {
  const a = await again('horizon', async () => {
    const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${pub('admin')}`);
    if (!r.ok) throw new Error(`horizon ${r.status}`);
    return r.json();
  });
  return { needs: a.thresholds.med_threshold, signers: a.signers.filter((s) => s.weight > 0).map((s) => Object.keys(people).find((n) => pub(n) === s.key)).sort() };
}

// --------------------------------------------------------------------- the second engine
const out = { generated_at: new Date().toISOString(), copy_of: live.engine, key_delay: DELAY, admin: pub('admin'), guardian: pub('guardian'), steps: [] };
const step = (what, who, result) => { out.steps.push({ what, who, ...result }); console.log(`${what} [${who}]`, JSON.stringify(result)); };

step('Give the admin account three signers and switch its own key off', 'admin', { tx: await classic('admin', ['admin'],
  [signer('ana'), signer('bruno'), signer('carla'), { masterWeight: 0, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }]) });
const first = await account();
if (first.needs !== 2 || String(first.signers) !== 'ana,bruno,carla') throw new Error('signers: ' + JSON.stringify(first));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pow-shared-registry-'));
const wasmFile = path.join(tmpDir, 'engine.wasm');
try {
  await cli(['contract', 'fetch', '--id', live.engine, '--network', 'testnet', '--out-file', wasmFile]);
  out.wasm_sha256 = crypto.createHash('sha256').update(fs.readFileSync(wasmFile)).digest('hex');
  await cli(['keys', 'generate', 'registry-deployer', '--network', 'testnet', '--fund', '--overwrite']);
  out.engine = (await cli(['contract', 'deploy', '--wasm', wasmFile, '--source', 'registry-deployer', '--network', 'testnet', '--',
    '--admin', pub('admin'), '--guardian', pub('guardian'), '--verifier', live.verifier, '--key_delay', String(DELAY)])).split('\n').filter(Boolean).pop();
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
if (!/^C[A-Z2-7]{55}$/.test(out.engine)) throw new Error('no contract id: ' + out.engine);

const client = (who, names) => again('client', () => contract.Client.from({ contractId: out.engine, rpcUrl: RPC, networkPassphrase: PASS, publicKey: pub(who), signTransaction: signers(names) }));
const codeOf = (tx) => (String(tx.simulation?.error ?? '').match(/Error\(Contract, #(\d+)\)/) || [])[1];
const unwrap = (r) => (r && typeof r.unwrap === 'function' ? r.unwrap() : r);

async function send(what, fn, args, account, names, refused) {
  const tx = await again(fn, async () => (await client(account, names))[fn](args));
  if (codeOf(tx)) throw new Error(`${fn}: ${ERRORS[codeOf(tx)]}`);
  const who = names.join(' and ');
  if (refused) { // enough for the contract, not for the account: the network itself says no
    await tx.sign();
    const r = await server.sendTransaction(tx.signed);
    const why = r.errorResult?.result?.type;
    if (r.status !== 'ERROR' || why !== refused) throw new Error(`${fn}: expected ${refused}, got ${r.status} ${why}`);
    return step(what, who, { refused: why });
  }
  const sent = await tx.signAndSend();
  step(what, who, { tx: sent.sendTransactionResponse.hash });
  return unwrap(sent.result);
}
async function verify(what, key_id, doc, sig, refused) {
  const tx = await again('verify', async () => (await client('guardian', [])).verify({ key_id, signed: doc, sig }));
  const error = ERRORS[codeOf(tx)] ?? (tx.result?.isErr?.() ? tx.result.unwrapErr().message : undefined);
  if (error !== refused) throw new Error(`verify: expected ${refused ?? 'ok'}, got ${error ?? 'ok'}`);
  step(what, 'anyone', error ? { refused: error } : { ok: unwrap(tx.result).issuer });
}

// ------------------------------------------------------------------------------- the story
const bank = bankKey('mx-demo-banxico'), forger = bankKey('rogue-unregistered');
const key = (k) => ({ scheme: 0, issuer: 'MX_BANXICO', material: k.n, r2: k.r2 });
const doc = cep({ time: now(), beneficiary: '012180000000000111', payer: '646180000000000222', concepto: 'SHARED REGISTRY', monto: '1.00' });

await send('One person tries to add a bank key', 'propose_key', key(bank), 'admin', ['ana'], 'txBadAuth');
const bankId = Buffer.from(await send('Two people add it', 'propose_key', key(bank), 'admin', ['ana', 'bruno']));
const added = now();
await verify('A receipt signed with that key, during the waiting time', bankId, doc, signCep(bank, doc), 'KeyNotActive');

const falseId = Buffer.from(await send('Two people are fooled into adding the forger’s key', 'propose_key', key(forger), 'admin', ['bruno', 'carla']));
await send('The guardian sees it waiting and revokes it, alone', 'revoke_key', { by: pub('guardian'), key_id: falseId }, 'guardian', ['guardian']);

await sleep(Math.max(0, added + DELAY + 15 - now()));
await verify('The bank’s receipt, after the waiting time', bankId, doc, signCep(bank, doc));
await verify('The forger’s receipt', falseId, doc, signCep(forger, doc), 'UnknownKey');

step('Carla loses her key. The other two put Dario in her place', 'ana and bruno', { tx: await classic('admin', ['ana', 'bruno'], [signer('carla', 0), signer('dario')]) });
const last = await account();
if (last.needs !== 2 || String(last.signers) !== 'ana,bruno,dario') throw new Error('signers: ' + JSON.stringify(last));
await send('Carla’s old key, together with a good one', 'revoke_key', { by: pub('admin'), key_id: bankId }, 'admin', ['ana', 'carla'], 'txBadAuth');
Object.assign(out, { signers_before: first, signers_after: last });

// -------------------------------------------------------------------------------- record
fs.writeFileSync(at('testnet.json'), JSON.stringify(out, null, 2) + '\n');
const c = (id, kind = 'contract') => `[\`${id}\`](${EXPLORER}/${kind}/${id})`;
const L = ['# Three people behind the registry, on Stellar testnet', '',
  `Recorded by \`.github/workflows/shared-registry.yml\` at **${out.generated_at}**. The people and the bank are invented.`, '',
  '| | |', '|---|---|', `| This engine | ${c(out.engine)} |`, `| Its code | the same WASM as the live demo's engine, ${c(out.copy_of)}, SHA-256 \`${out.wasm_sha256}\` |`,
  `| Its admin | ${c(out.admin, 'account')}: needs ${first.needs} of ${first.signers.length} signatures, and its own key is off |`, `| Its guardian | ${c(out.guardian, 'account')} |`, `| Waiting time for a new key | ${DELAY} seconds here, so that it fits in a test. Days with real banks |`, '',
  '| Step | Signed by | Result |', '|---|---|---|',
  ...out.steps.map((s) => `| ${s.what} | ${s.who} | ${s.tx ? `done, [\`${s.tx.slice(0, 8)}…\`](${EXPLORER}/tx/${s.tx})` : s.refused ? `refused: \`${s.refused}\`` : `verified, \`${s.ok}\``} |`), '',
  '`txBadAuth` is the network\'s own answer: the transaction never reached the contract, so it has no link.'];
fs.writeFileSync(at('TESTNET.md'), L.join('\n') + '\n');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, L.join('\n') + '\n');
