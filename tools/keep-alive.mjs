// Keep the testnet deployment readable: extend the rent of every recorded contract instance and
// WASM code entry whose TTL fell below a threshold, plus the state behind recorded V1 receipts.
// Extending rent is permissionless, so a throwaway
// friendbot account pays and no project key is involved. Nothing else on chain changes.
//
//   npm ci --prefix deploy && node tools/keep-alive.mjs [--dry-run] [--min-left=LEDGERS]
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(new URL('../deploy/package.json', import.meta.url));
const { BASE_FEE, Contract, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } = require('@stellar/stellar-sdk');

export const TARGET_LEDGERS = 500_000; // about 29 days
export const THRESHOLD_LEDGERS = 250_000; // about 14 days, leaving room for missed scheduled runs

const deployment = JSON.parse(fs.readFileSync(new URL('../deploy/testnet.json', import.meta.url), 'utf8'));
const registry = JSON.parse(fs.readFileSync(new URL('../deploy/receipt-deployments.json', import.meta.url), 'utf8'));
const adapter = JSON.parse(fs.readFileSync(new URL('../adapters/trustless-work/testnet.json', import.meta.url), 'utf8'));
const dryRun = process.argv.includes('--dry-run');
// --min-left=N overrides the threshold, for example to exercise the write path once by hand.
const override = process.argv.find((arg) => arg.startsWith('--min-left='));
const threshold = override ? Number(override.split('=')[1]) : THRESHOLD_LEDGERS;
if (!Number.isInteger(threshold) || threshold <= 0 || threshold > TARGET_LEDGERS) throw new Error(`Invalid threshold ${threshold}`);
const server = new rpc.Server(deployment.rpc);
const failures = new Set();
const contracts = new Map(Object.entries(deployment.contracts ?? {}).map(([name, id]) => [id, { name, orders: [] }]));
const add = (name, id, orders = []) => {
  if (!Array.isArray(orders) || orders.some((order) => typeof order !== 'string' || !/^[1-9]\d{0,14}$/.test(order))) {
    throw new Error(`${name}: invalid recorded order IDs`);
  }
  const current = contracts.get(id);
  if (current) current.orders = [...new Set([...current.orders, ...orders])];
  else contracts.set(id, { name, orders });
};
if (registry.version !== 1 || registry.network !== deployment.network) throw new Error('Invalid receipt deployment registry');
add('escrow', deployment.contracts.escrow, deployment.flows.filter((flow) => flow.order_id !== undefined).map((flow) => String(flow.order_id)));
for (const receipt of registry.deployments) {
  add('old escrow', receipt.escrow, 'orders' in receipt ? receipt.orders : Object.keys(receipt.settlements));
  add('old usdc', receipt.token);
}
add('TW adapter', adapter.adapter);
add('TW engine', adapter.engine);
add('TW usdc', adapter.usdc_sac);
for (const flow of adapter.flows) add('TW escrow', flow.escrow);
// A malformed record must fail loudly rather than drop a contract from the rent check.
if ([...contracts.keys()].some((id) => typeof id !== 'string' || !/^C[A-Z2-7]{55}$/.test(id))) {
  throw new Error('Invalid testnet contract ID');
}

function orderKey(contract, order, field) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: contract.address().toScAddress(), durability: xdr.ContractDataDurability.persistent,
    key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(field), xdr.ScVal.scvU64(xdr.Uint64.fromString(order))]),
  }));
}

async function rentKeys(id, orders) {
  const { executable } = await server.getContractInstance(id);
  const contract = new Contract(id);
  const keys = [contract.getFootprint()];
  if (executable.type === 'contractExecutableWasm') {
    keys.push(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.value })));
  }
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  if (entries.length !== keys.length) throw new Error(`${id}: expected ${keys.length} live entries, found ${entries.length}`);
  // Without a TTL the subtraction is NaN, which compares false and would pass silently.
  const result = entries.map((entry) => ({ entry, latestLedger }));
  for (const order of orders) {
    const stateKey = orderKey(contract, order, 'Esc');
    const state = await server.getLedgerEntries(stateKey, orderKey(contract, order, 'Proven'));
    if (!state.entries.some((entry) => entry.key.toXDR('base64') === stateKey.toXDR('base64'))) {
      failures.add(`${id}: order ${order} is unavailable; restoration may be required`);
    }
    // Proof markers are optional. Only live entries returned by RPC can be extended.
    result.push(...state.entries.map((entry) => ({ entry, latestLedger: state.latestLedger })));
  }
  if (result.some(({ entry }) => !Number.isInteger(entry.liveUntilLedgerSeq))) throw new Error(`${id}: RPC returned no TTL`);
  return result.map(({ entry, latestLedger }) => ({ key: entry.key, left: entry.liveUntilLedgerSeq - latestLedger }));
}

const { passphrase } = await server.getNetwork();
if (passphrase !== Networks.TESTNET) throw new Error(`Not testnet: ${passphrase}`);

// One unreadable or failing contract must not stop the others from being extended. Every failure is
// reported and makes the run exit non-zero at the end.
const plan = [];
for (const [id, { name, orders }] of contracts) {
  try {
    const entries = await rentKeys(id, orders);
    const low = entries.filter((entry) => entry.left < threshold);
    console.log(`${name.padEnd(9)} ${id.slice(0, 8)} ledgers left: ${entries.map((e) => e.left).join(', ')}${low.length ? '  -> extend' : ''}`);
    if (low.length) plan.push({ name, id, orders });
  } catch (error) {
    failures.add(`${name}: ${error.message}`);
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
  for (const { name, id, orders } of plan) {
    try {
      // Some escrows share the same WASM entry. An earlier extension may already have covered it.
      const keys = (await rentKeys(id, orders)).filter((entry) => entry.left < threshold).map((entry) => entry.key);
      if (!keys.length) continue;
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
      const after = await rentKeys(id, orders);
      if (after.some((entry) => entry.left < threshold)) throw new Error(`TTL still below threshold after ${sent.hash}`);
      console.log(`${name.padEnd(9)} extended to ${TARGET_LEDGERS} ledgers, fee ${tx.fee} stroops, tx ${sent.hash}`);
    } catch (error) {
      failures.add(`${name}: ${error.message}`);
      console.error(`${name.padEnd(9)} extension failed: ${error.message}`);
    }
  }
}

if (failures.size) {
  console.error(`${failures.size} rent check failure(s):\n${[...failures].join('\n')}`);
  process.exitCode = 1;
}
