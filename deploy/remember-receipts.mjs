// Save the current public receipt pointers before a new testnet deployment replaces them.
import fs from 'node:fs';

const current = JSON.parse(fs.readFileSync(new URL('./testnet.json', import.meta.url), 'utf8'));
const file = new URL('./receipt-deployments.json', import.meta.url);
const registry = JSON.parse(fs.readFileSync(file, 'utf8'));
if (registry.version !== 1 || current.network !== registry.network || current.error) {
  throw new Error('Unexpected receipt registry or incomplete deployment');
}
const { escrow, usdc_sac: token } = current.contracts;
if (![escrow, token].every((id) => /^C[A-Z2-7]{55}$/.test(id))) throw new Error('Invalid receipt deployment addresses');

const recorded = current.flows.filter((flow) => Number.isSafeInteger(flow.order_id) && flow.order_id > 0);
const orders = [...new Set(recorded.map((flow) => String(flow.order_id)))];
const settlements = Object.fromEntries(recorded.map((flow) => [
  flow.order_id,
  flow.steps.findLast((step) => step.ok && ['prove', 'confirm', 'finalize', 'refund'].includes(step.fn))?.tx,
]).filter(([, tx]) => /^[a-f0-9]{64}$/.test(tx)));
if (!registry.deployments.some((entry) => entry.escrow === escrow)) {
  registry.deployments.push({ escrow, token, orders, settlements });
  fs.writeFileSync(file, JSON.stringify(registry, null, 2) + '\n');
}
