// Keep the testnet deployment readable: extend the rent of every recorded contract instance and
// WASM code entry whose TTL fell below a threshold. Extending rent is permissionless, so a throwaway
// friendbot account pays and no project key is involved. Nothing else on chain changes.
//
//   npm ci --prefix deploy && node tools/keep-alive.mjs [--dry-run] [--min-left=LEDGERS]
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(new URL('../deploy/package.json', import.meta.url));
const { BASE_FEE, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } = require('@stellar/stellar-sdk');

export const TARGET_LEDGERS = 500_000; // about 29 days
export const THRESHOLD_LEDGERS = 250_000; // about 14 days, so a weekly run never lets an entry lapse

const deployment = JSON.parse(fs.readFileSync(new URL('../deploy/testnet.json', import.meta.url), 'utf8'));
const dryRun = process.argv.includes('--dry-run');
// --min-left=N overrides the threshold, for example to exercise the write path once by hand.
const override = process.argv.find((arg) => arg.startsWith('--min-left='));
const threshold = override ? Number(override.split('=')[1]) : THRESHOLD_LEDGERS;
if (!Number.isInteger(threshold) || threshold <= 0 || threshold > TARGET_LEDGERS) throw new Error(`Invalid threshold ${threshold}`);
const server = new rpc.Server(deployment.rpc);
const contracts = Object.entries(deployment.contracts ?? {});
// A malformed record must fail loudly rather than drop a contract from the rent check.
if (contracts.length === 0 || contracts.some(([, id]) => typeof id !== 'string' || !/^C[A-Z2-7]{55}$/.test(id))) {
  throw new Error('deploy/testnet.json must list contract IDs');
}

async function rentKeys(id) {
  const { executable } = await server.getContractInstance(id);
  const keys = [new Contract(id).getFootprint()];
  if (executable.type === 'contractExecutableWasm') {
    keys.push(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.value })));
  }
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  if (entries.length !== keys.length) throw new Error(`${id}: expected ${keys.length} live entries, found ${entries.length}`);
  // Without a TTL the subtraction is NaN, which compares false and would pass silently.
  if (entries.some((entry) => !Number.isInteger(entry.liveUntilLedgerSeq))) throw new Error(`${id}: RPC returned no TTL`);
  return entries.map((entry) => ({ key: entry.key, left: entry.liveUntilLedgerSeq - latestLedger }));
}

const { passphrase } = await server.getNetwork();
if (passphrase !== Networks.TESTNET) throw new Error(`Not testnet: ${passphrase}`);

// One unreadable or failing contract must not stop the others from being extended. Every failure is
// reported and makes the run exit non-zero at the end.
const failures = [];
const plan = [];
for (const [name, id] of contracts) {
  try {
    const entries = await rentKeys(id);
    const low = entries.filter((entry) => entry.left < threshold);
    console.log(`${name.padEnd(9)} ${id.slice(0, 8)} ledgers left: ${entries.map((e) => e.left).join(', ')}${low.length ? '  -> extend' : ''}`);
    if (low.length) plan.push({ name, id, keys: low.map((entry) => entry.key) });
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.error(`${name.padEnd(9)} ${id.slice(0, 8)} cannot read: ${error.message}`);
  }
}

if (plan.length === 0 || dryRun) {
  console.log(plan.length === 0 ? 'Every readable entry has at least the threshold left.' : `Dry run: ${plan.length} contract(s) would be extended.`);
} else {
  const payer = Keypair.random();
  const funded = await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
  if (!funded.ok) throw new Error(`friendbot ${funded.status}`);
  // One transaction per contract keeps each footprint under the transaction fee limit.
  for (const { name, id, keys } of plan) {
    try {
      let tx = new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: BASE_FEE, networkPassphrase: passphrase })
        .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
        .addOperation(Operation.extendFootprintTtl({ extendTo: TARGET_LEDGERS }))
        .setTimeout(90)
        .build();
      tx = await server.prepareTransaction(tx);
      tx.sign(payer);
      const sent = await server.sendTransaction(tx);
      if (!['PENDING', 'DUPLICATE'].includes(sent.status)) throw new Error(`submission ${sent.status}`);
      const done = await server.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 1000 });
      if (done.status !== 'SUCCESS') throw new Error(`${done.status} (${sent.hash})`);
      const after = await rentKeys(id);
      if (after.some((entry) => entry.left < threshold)) throw new Error(`TTL still below threshold after ${sent.hash}`);
      console.log(`${name.padEnd(9)} extended to ${TARGET_LEDGERS} ledgers, fee ${tx.fee} stroops, tx ${sent.hash}`);
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
      console.error(`${name.padEnd(9)} extension failed: ${error.message}`);
    }
  }
}

if (failures.length) {
  console.error(`${failures.length} contract(s) need attention:\n${failures.join('\n')}`);
  process.exitCode = 1;
}
