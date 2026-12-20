//! Admission and settlement policy model. The host authenticates signals and updates state atomically.

#[derive(Clone, Copy)]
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
    let decision = match (signal, now <= prove_by) {
        (Signal::SellerConfirmed, true) if matches!(mode, Mode::ConfirmOrProve) => Decision::SellerConfirmed,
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
    fn refunded_bonds_do_not_control_admission() {
        let limit = ReservationLimit { max_active: 4, max_principal: 500 };
        assert!(limit.admits(3, 400, false, 100));
        assert!(!limit.admits(3, 400, true, 100));
        assert!(!limit.admits(3, 400, false, 101));
        assert!(!limit.admits(4, 100, false, 100));
        assert!(!limit.admits(0, u64::MAX, false, 100));
    }
}
