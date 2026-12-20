import { scValToNative, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

export const isTransactionHash = (hash: string | undefined): hash is string =>
  typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

/** A transaction as an explorer archive serves it: base64 envelope, result and meta. */
export type ArchivedTransaction = { body?: unknown; result?: unknown; meta?: unknown };

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Contract events per operation from an archived copy of `tx`. Returns nothing unless the envelope
 * hashes to `tx` on this network and the transaction succeeded. The archive is trusted for the meta
 * it returns, as an RPC is.
 */
export function archivedEvents(tx: string, archived: ArchivedTransaction, passphrase: string): xdr.ContractEvent[][] | undefined {
  const { body, result, meta } = archived;
  if (typeof body !== 'string' || typeof result !== 'string' || typeof meta !== 'string') return undefined;
  try {
    if (hex(TransactionBuilder.fromXDR(body, passphrase).hash()) !== tx) return undefined;
    const outcome = xdr.TransactionResult.fromXdr(result, 'base64').result.type;
    if (outcome !== 'txSuccess' && outcome !== 'txFeeBumpInnerSuccess') return undefined;
    const parsed = xdr.TransactionMeta.fromXdr(meta, 'base64');
    if (parsed.type === 'v4') return parsed.value.operations.map((operation) => operation.events);
    if (parsed.type === 'v3') return parsed.value.sorobanMeta ? [parsed.value.sorobanMeta.events] : [];
    return undefined;
  } catch {
    return undefined;
  }
}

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
