/** View model for PoW escrows only. Load economic terms from the authenticated activation record. */
export type EconomicTerms = {
  buyer: string; seller: string; adapter: string; platform: string;
  acceptBy: bigint; payFrom: bigint; payBy: bigint; proveBy: bigint;
};

export type EscrowRoles = {
  serviceProvider: string; receiver: string; approver: string;
  releaseSigner: string; disputeResolver: string; platform: string;
};

type TradeState = {
  phase: 'unfunded' | 'open' | 'proof-accepted' | 'terminal';
  disputed: boolean;
};

export function powTradeView(terms: EconomicTerms, roles: EscrowRoles, state: TradeState, wallet: string, now: bigint) {
  if (terms.buyer === terms.seller || roles.receiver !== terms.buyer || roles.serviceProvider !== terms.seller ||
      roles.platform !== terms.platform || [roles.approver, roles.releaseSigner, roles.disputeResolver].some((role) => role !== terms.adapter)) {
    throw new Error('Unexpected PoW escrow roles');
  }
  const participant = wallet === terms.buyer ? 'buyer' : wallet === terms.seller ? 'seller' : 'viewer';
  const open = state.phase === 'open';
  const maySettle = open && now >= terms.payFrom && now <= terms.proveBy;
  const counterpart = participant === 'buyer' ? terms.seller : participant === 'seller' ? terms.buyer : undefined;
  return {
    participant,
    counterpart,
    fund: participant === 'seller' && state.phase === 'unfunded' && now <= terms.acceptBy,
    pay: participant === 'buyer' && maySettle && !state.disputed && now <= terms.payBy,
    // From the start of the payment window and while the order is open, including after the proof
    // cutoff. It only gives up the seller's own tokens, so a late bank transfer can still settle.
    confirm: participant === 'seller' && open && now >= terms.payFrom,
    discloseProof: participant === 'buyer' && maySettle,
    openDispute: open && !state.disputed && participant !== 'viewer',
    refund: open && state.disputed && now > terms.proveBy,
    retryDelivery: state.phase === 'proof-accepted',
  };
}
