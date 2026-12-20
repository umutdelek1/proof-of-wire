// Demo order IDs behind recorded receipts, shared by deploy/remember-receipts.mjs (which writes the
// registry) and tools/keep-alive.mjs (which renews the order state). One definition keeps the
// recorder from writing a list the rent job would refuse.
import { createRequire } from 'node:module';

const require = createRequire(new URL('../deploy/package.json', import.meta.url));
const { xdr } = require('@stellar/stellar-sdk');

export const MAX_ORDER_ID = 999_999_999_999_999;
const ORDER_TEXT = /^[1-9]\d{0,14}$/;

/** Order IDs of a deployment's recorded flows, as unique strings. Flows without an order are skipped. */
export function recordedOrderIds(flows) {
  if (!Array.isArray(flows)) throw new Error('Recorded flows must be a list');
  const ids = flows.filter((flow) => flow.order_id !== undefined).map((flow) => flow.order_id);
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1 || id > MAX_ORDER_ID)) {
    throw new Error('Invalid recorded order ID');
  }
  return [...new Set(ids.map(String))];
}

/** A registry entry's demo orders: `orders` when present, else the keys of older `settlements`. */
export function registryOrderIds(name, entry) {
  const orders = 'orders' in entry ? entry.orders : Object.keys(entry.settlements ?? {});
  if (!Array.isArray(orders) || orders.some((order) => typeof order !== 'string' || !ORDER_TEXT.test(order))) {
    throw new Error(`${name}: invalid recorded order IDs`);
  }
  return orders;
}

/** The persistent key of an escrow's per-order entry, e.g. `Esc` (order state) or `Proven`. */
export function orderKey(contract, order, field) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: contract.address().toScAddress(), durability: xdr.ContractDataDurability.persistent,
    key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(field), xdr.ScVal.scvU64(xdr.Uint64.fromString(order))]),
  }));
}

/**
 * Reads each order's state and optional proof marker. Missing order state is passed to `report`
 * and the remaining orders are still read, so one archived order cannot hide the others.
 * Returns the live entries with the ledger they were read at.
 */
export async function readOrderEntries(server, contract, orders, report) {
  const result = [];
  for (const order of orders) {
    const stateKey = orderKey(contract, order, 'Esc');
    const state = await server.getLedgerEntries(stateKey, orderKey(contract, order, 'Proven'));
    if (!state.entries.some((entry) => entry.key.toXDR('base64') === stateKey.toXDR('base64'))) {
      report(`${contract.contractId()}: order ${order} is unavailable; restoration may be required`);
    }
    // Proof markers are optional. Only live entries returned by RPC can be extended.
    result.push(...state.entries.map((entry) => ({ entry, latestLedger: state.latestLedger })));
  }
  return result;
}
