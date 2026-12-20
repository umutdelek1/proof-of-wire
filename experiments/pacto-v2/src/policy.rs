//! Admission and settlement policy model. The host authenticates signals and updates state atomically.

use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    ConfirmOrProve,
    ProofRequired,
}

#[derive(Clone, Copy)]
pub enum Signal {
    SellerConfirmed,
    ProofAccepted,
    Timeout,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    SellerConfirmed,
    ProofAccepted,
    RefundAwarded,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Payout {
    pub decision: Decision,
    pub buyer_principal: u64,
    pub seller_principal: u64,
    pub buyer_bond_returned: u64,
}

pub fn decide(mode: Mode, signal: Signal, now: u64, prove_by: u64, principal: u64, buyer_bond: u64) -> Option<Payout> {
    // A seller may still confirm a late transfer while the order is open: it only gives up the seller's
    // own principal. Proof stays bounded by the cutoff, and silence never pays the buyer.
    let decision = match (signal, now <= prove_by) {
        (Signal::SellerConfirmed, _) if matches!(mode, Mode::ConfirmOrProve) => Decision::SellerConfirmed,
        (Signal::ProofAccepted, true) => Decision::ProofAccepted,
        (Signal::Timeout, false) => Decision::RefundAwarded,
        _ => return None,
    };
    let (buyer_principal, seller_principal) = if decision == Decision::RefundAwarded { (0, principal) } else { (principal, 0) };
    Some(Payout { decision, buyer_principal, seller_principal, buyer_bond_returned: buyer_bond })
}

pub struct ReservationLimit {
    pub max_active: u16,
    pub max_principal: u64,
}

impl ReservationLimit {
    /// Counts and balances come from the seller's current authenticated ledger state.
    pub fn admits(&self, active: u16, committed: u64, buyer_already_active: bool, requested: u64) -> bool {
        !buyer_already_active && active < self.max_active && requested > 0 &&
            committed.checked_add(requested).is_some_and(|next| next <= self.max_principal)
    }
}

struct Reservation {
    mode: Mode,
    buyer: u64,
    principal: u64,
    bond: u64,
    accept_by: u64,
    pay_from: u64,
    prove_by: u64,
    active: bool,
}

/// A bounded book for one seller. Wallet and quote IDs stand in for authenticated identities.
pub struct SellerBook {
    limit: ReservationLimit,
    orders: BTreeMap<u64, Reservation>,
    // Decided order IDs are never reusable, so a later reservation cannot reopen a settled payout.
    closed: BTreeSet<u64>,
}

impl SellerBook {
    pub fn new(limit: ReservationLimit) -> Self {
        Self { limit, orders: BTreeMap::new(), closed: BTreeSet::new() }
    }

    /// `amounts` is (principal, buyer bond). `principal` is the net amount the escrow can pay out after the
    /// platform fee (`Terms.net`), not the gross deposit. The bond is fixed here and later returned unchanged.
    /// The mode is fixed per order, so a proof-only order can never settle from a seller confirmation.
    pub fn reserve(&mut self, id: u64, buyer: u64, mode: Mode, amounts: (u64, u64), times: [u64; 3], now: u64) -> bool {
        let (principal, bond) = amounts;
        let [accept_by, pay_from, prove_by] = times;
        if now > accept_by || accept_by >= pay_from || pay_from > prove_by {
            return false;
        }
        self.orders.retain(|_, order| order.active || now <= order.accept_by);
        let active = u16::try_from(self.orders.len()).unwrap_or(u16::MAX);
        let Some(committed) = self.orders.values().try_fold(0_u64, |sum, order| sum.checked_add(order.principal)) else {
            return false;
        };
        let already_active = self.orders.values().any(|order| order.buyer == buyer);
        if self.orders.contains_key(&id) || self.closed.contains(&id) || !self.limit.admits(active, committed, already_active, principal) {
            return false;
        }
        self.orders.insert(id, Reservation { mode, buyer, principal, bond, accept_by, pay_from, prove_by, active: false });
        true
    }

    /// The host calls this after checking the funding receipt and the expected buyer binding.
    pub fn activate(&mut self, id: u64, buyer: u64, now: u64) -> bool {
        let Some(order) = self.orders.get_mut(&id) else { return false; };
        if order.active || order.buyer != buyer || now > order.accept_by {
            return false;
        }
        order.active = true;
        true
    }

    /// Consume the decision once. The caller must atomically record the resulting delivery obligation.
    pub fn resolve(&mut self, id: u64, signal: Signal, now: u64) -> Option<Payout> {
        let order = self.orders.get(&id)?;
        if !order.active || now < order.pay_from {
            return None;
        }
        let payout = decide(order.mode, signal, now, order.prove_by, order.principal, order.bond)?;
        self.orders.remove(&id);
        self.closed.insert(id);
        Some(payout)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_keeps_proof_available_until_the_exact_cutoff() {
        let h = Mode::ConfirmOrProve;
        assert!(decide(h, Signal::Timeout, 10, 10, 100, 2).is_none());
        assert_eq!(decide(h, Signal::ProofAccepted, 10, 10, 100, 2).unwrap(),
            Payout { decision: Decision::ProofAccepted, buyer_principal: 100, seller_principal: 0, buyer_bond_returned: 2 });
        assert!(decide(h, Signal::ProofAccepted, 11, 10, 100, 2).is_none());
        assert_eq!(decide(h, Signal::Timeout, 11, 10, 100, 2).unwrap(),
            Payout { decision: Decision::RefundAwarded, buyer_principal: 0, seller_principal: 100, buyer_bond_returned: 2 });
    }

    #[test]
    fn only_the_hybrid_mode_can_settle_from_seller_confirmation() {
        assert_eq!(decide(Mode::ConfirmOrProve, Signal::SellerConfirmed, 10, 10, 100, 2).unwrap().decision, Decision::SellerConfirmed);
        assert!(decide(Mode::ProofRequired, Signal::SellerConfirmed, 10, 10, 100, 2).is_none());
    }

    #[test]
    fn late_seller_confirmation_is_a_voluntary_recovery_path() {
        // Pesos arrived after the cutoff and no refund has executed yet: the seller may still settle.
        assert_eq!(decide(Mode::ConfirmOrProve, Signal::SellerConfirmed, 11, 10, 100, 2).unwrap().buyer_principal, 100);
        assert!(decide(Mode::ProofRequired, Signal::SellerConfirmed, 11, 10, 100, 2).is_none());
        let mut book = SellerBook::new(ReservationLimit { max_active: 1, max_principal: 100 });
        assert!(book.reserve(1, 10, Mode::ConfirmOrProve, (100, 2), [10, 11, 40], 1));
        assert!(book.activate(1, 10, 10));
        assert_eq!(book.resolve(1, Signal::Timeout, 41).unwrap().decision, Decision::RefundAwarded);
        // The first decision is final: a later confirmation cannot reopen or double-pay the order.
        assert!(book.resolve(1, Signal::SellerConfirmed, 42).is_none());
        // Nor can the same order ID be reserved and decided a second time.
        assert!(!book.reserve(1, 20, Mode::ConfirmOrProve, (100, 2), [50, 51, 80], 43));
        assert!(book.resolve(1, Signal::ProofAccepted, 60).is_none());
    }

    #[test]
    fn admission_caps_count_buyers_orders_and_principal() {
        let limit = ReservationLimit { max_active: 4, max_principal: 500 };
        assert!(limit.admits(3, 400, false, 100));
        assert!(!limit.admits(3, 400, true, 100));
        assert!(!limit.admits(3, 400, false, 101));
        assert!(!limit.admits(4, 100, false, 100));
        assert!(!limit.admits(0, u64::MAX, false, 100));
    }

    #[test]
    fn separate_wallets_share_the_same_seller_limits() {
        let mut book = SellerBook::new(ReservationLimit { max_active: 3, max_principal: 100 });
        assert!(book.reserve(1, 10, Mode::ConfirmOrProve, (65, 2), [10, 11, 40], 3));
        assert!(book.reserve(2, 20, Mode::ConfirmOrProve, (35, 2), [10, 11, 40], 3));
        assert!(!book.reserve(3, 30, Mode::ConfirmOrProve, (1, 2), [10, 11, 40], 3));
        assert!(!book.reserve(4, 20, Mode::ConfirmOrProve, (1, 2), [15, 16, 45], 3));
        assert!(book.activate(1, 10, 10));
        assert!(!book.activate(2, 20, 11));
        // The unfunded buyer can disappear. Only that reservation expires automatically.
        assert!(book.reserve(3, 30, Mode::ConfirmOrProve, (35, 2), [12, 13, 50], 11));
        assert!(!book.reserve(4, 40, Mode::ConfirmOrProve, (36, 2), [60, 61, 90], 55));
    }

    #[test]
    fn a_proof_required_reservation_ignores_seller_confirmation() {
        let mut book = SellerBook::new(ReservationLimit { max_active: 1, max_principal: 100 });
        assert!(book.reserve(1, 10, Mode::ProofRequired, (100, 2), [10, 11, 40], 1));
        assert!(book.activate(1, 10, 10));
        assert!(book.resolve(1, Signal::SellerConfirmed, 20).is_none());
        assert_eq!(book.resolve(1, Signal::ProofAccepted, 20).unwrap().decision, Decision::ProofAccepted);
    }

    #[test]
    fn offline_participants_do_not_prevent_proof_or_timeout() {
        let mut book = SellerBook::new(ReservationLimit { max_active: 1, max_principal: 100 });
        assert!(book.reserve(1, 10, Mode::ConfirmOrProve, (100, 2), [10, 11, 40], 1));
        assert!(book.activate(1, 10, 10));
        assert!(book.resolve(1, Signal::ProofAccepted, 10).is_none());
        assert_eq!(book.resolve(1, Signal::ProofAccepted, 40).unwrap().buyer_principal, 100);
        assert!(book.resolve(1, Signal::Timeout, 41).is_none());
        assert!(book.reserve(2, 20, Mode::ConfirmOrProve, (100, 2), [50, 51, 80], 41));
        assert!(book.activate(2, 20, 50));
        assert!(!book.reserve(3, 30, Mode::ConfirmOrProve, (100, 2), [90, 91, 120], 81));
        let refund = book.resolve(2, Signal::Timeout, 81).unwrap();
        assert_eq!((refund.seller_principal, refund.buyer_bond_returned), (100, 2));
        assert!(book.resolve(2, Signal::ProofAccepted, 81).is_none());
        assert!(book.reserve(3, 30, Mode::ConfirmOrProve, (100, 2), [90, 91, 120], 81));
    }
}
