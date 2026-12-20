import { scValToNative, StrKey, type xdr } from '@stellar/stellar-sdk';

export const isTransactionHash = (hash: string | undefined): hash is string =>
  typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

type Delivery = { escrow: string; order: bigint; decision: 'released' | 'refunded'; recipient: string; token: string; principal: bigint };

/** A transfer only counts when the same operation closes this exact order in the expected direction. */
export function delivered(operations: xdr.ContractEvent[][], expected: Delivery): boolean {
  return operations.some((operation) => {
    const events = operation.filter((event) => event.type.name === 'contract' && event.contractId).map((event) => ({
      contract: StrKey.encodeContract(event.contractId!.value),
      topics: event.body.v0.topics.map((topic) => scValToNative(topic)),
      data: event.body.v0.data,
    }));
    const decisions = events.filter(({ contract, topics: [kind] }) =>
      contract === expected.escrow && (kind === 'released' || kind === 'refunded'));
    if (decisions.length !== 1) return false;
    // V1 debt and withdrawal events carry no order ID. Neither can be attributed to this closure.
    if (events.some(({ contract, topics: [kind] }) =>
      contract === expected.escrow && (kind === 'owed' || kind === 'withdrawn'))) return false;
    const [decision, order, recipient] = decisions[0].topics;
    if (decision !== expected.decision || order !== expected.order || recipient !== expected.recipient) return false;

    const transfers = events.filter(({ contract, topics: [kind, source] }) =>
      contract === expected.token && kind === 'transfer' && source === expected.escrow);
    if (transfers.length !== 1) return false;
    const [transfer] = transfers;
    if (transfer.topics[2] !== expected.recipient || events.indexOf(transfer) >= events.indexOf(decisions[0])) return false;
    const value: unknown = scValToNative(transfer.data);
    const amount = typeof value === 'object' && value !== null && 'amount' in value ? value.amount : value;
    return typeof amount === 'bigint' && amount >= expected.principal;
  });
}
