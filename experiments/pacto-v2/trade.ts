/** View model for PoW escrows only. Load economic terms from the authenticated activation record. */
export type EconomicTerms = {
  buyer: string; seller: string; adapter: string; platform: string;
  acceptBy: bigint; payFrom: bigint; payBy: bigint; proveBy: bigint;
  mode: 'confirm-or-prove' | 'proof-required';
};

export type EscrowRoles = {
  serviceProvider: string; receiver: string; approver: string;
  releaseSigner: string; disputeResolver: string; platform: string;
};

type TradeState = { phase: 'unfunded' | 'open'; ready: boolean } |
  { phase: 'decided'; decision: 'proof-accepted' | 'seller-confirmed' | 'refund-awarded'; delivery: 'pending' | 'blocked' | 'delivered' };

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
    pay: participant === 'buyer' && open && state.ready && maySettle && now <= terms.payBy,
    // From the start of the payment window and while the order is open, including after the proof
    // cutoff. It only gives up the seller's own tokens, so a late bank transfer can still settle.
    confirm: participant === 'seller' && open && terms.mode === 'confirm-or-prove' && now >= terms.payFrom,
    discloseProof: participant === 'buyer' && maySettle,
    refund: open && now > terms.proveBy,
    retryDelivery: state.phase === 'decided' && state.delivery !== 'delivered',
  };
}

// Fetch the matching classic asset trustline from a current ledger snapshot. This is a
// preflight only: authorization, liabilities and balance can still change before delivery.
export type ClassicTrustline = { authorized: boolean; limit: bigint; balance: bigint; buyingLiabilities: bigint };

/** Calculate commitments locally. Only the hashes go to the RPC readiness simulation. */
export async function accountCommitments(payerClabe: string, payeeClabe: string, salt: Uint8Array) {
  if (salt.length !== 32 || !/^\d{18}$/.test(payerClabe) || !/^\d{18}$/.test(payeeClabe)) {
    throw new Error('Expected two CLABEs and a 32-byte salt');
  }
  const commit = async (account: string) => {
    const message = new Uint8Array(50);
    message.set(salt);
    message.set(new TextEncoder().encode(account), 32);
    return new Uint8Array(await crypto.subtle.digest('SHA-256', message));
  };
  const [payerCommit, payeeCommit] = await Promise.all([commit(payerClabe), commit(payeeClabe)]);
  return { payerCommit, payeeCommit };
}

export function hasPayoutHeadroom(ready: { escrow_balance: bigint }, terms: Pick<EconomicTerms, 'buyer' | 'seller'>, feeRecipient: string,
  trustline: (account: string) => ClassicTrustline | undefined): boolean {
  const balance = ready.escrow_balance;
  if (balance <= 0n) return false;
  const fee = balance * 30n / 10_000n;
  const hasRoom = (account: string, amount: bigint) => {
    const line = trustline(account);
    return !!line && line.authorized && line.balance >= 0n && line.buyingLiabilities >= 0n &&
      line.limit - line.balance - line.buyingLiabilities >= amount;
  };
  return [terms.buyer, terms.seller].every((to) => hasRoom(to, to === feeRecipient ? balance : balance - fee)) &&
    (fee === 0n || hasRoom(feeRecipient, fee));
}
