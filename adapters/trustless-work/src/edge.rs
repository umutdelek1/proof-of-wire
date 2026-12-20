//! Payment readiness edge cases (E5 and E6).

use super::*;

#[test]
fn accepted_proof_survives_a_failed_transfer_and_can_pay_after_the_deadline() {
    for disputed in [false, true] {
        let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag]);
        w.start(&w.escrow());
        w.now(PROVE_BY);
        if disputed {
            w.tw.dispute_escrow(&w.terms.seller);
        }
        let sac = StellarAssetClient::new(&w.env, &w.t.address);
        sac.set_authorized(&w.terms.buyer, &false);
        w.env.set_auths(&[]);
        assert_eq!(w.prove("valid"), Ok(()));
        assert!(w.c.pending_proof(w.at()).is_some());
        assert_eq!(w.have(), FUNDED);
        w.now(PROVE_BY + 1);
        assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::ProofPending)));
        assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::PayoutPending)));

        w.env.mock_all_auths();
        sac.set_authorized(&w.terms.buyer, &true);
        w.engine.revoke_key(&w.guardian, &w.key);
        w.env.set_auths(&[]);
        assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Ok(Ok(())));
        assert_eq!(w.have(), PAID);
        assert_eq!(w.c.pending_proof(w.at()), None);
        assert!(w.c.try_retry_payout(w.at(), &w.terms).is_err());
        assert_eq!(w.have(), PAID);
    }
}

#[test]
fn every_ending_is_kept_in_contract_state() {
    let received = AMT - TW_FEE;
    // Seller confirmation.
    let w = started();
    w.c.confirm(w.at(), &w.terms);
    let s = w.c.settlement(w.at()).unwrap();
    assert_eq!((s.to, s.proven, s.doc_hash, s.token, s.received), (w.terms.buyer.clone(), false, None, w.t.address.clone(), received));
    assert_eq!(s.ledger, w.env.ledger().sequence());
    // The bank's receipt, before and during a dispute.
    for disputed in [false, true] {
        let w = started();
        if disputed {
            w.tw.dispute_escrow(&w.terms.seller);
        }
        assert_eq!(w.c.settlement(w.at()), None);
        assert_eq!(w.prove("valid"), Ok(()));
        let s = w.c.settlement(w.at()).unwrap();
        let doc = w.env.crypto().sha256(&w.document("valid").0).to_bytes();
        assert_eq!((s.to, s.proven, s.doc_hash, s.received), (w.terms.buyer.clone(), true, Some(doc), received));
    }
    // Nobody proved: the refund goes back to the seller.
    let w = started();
    w.tw.dispute_escrow(&w.terms.seller);
    w.now(PROVE_BY + 1);
    w.c.expire(w.at(), &w.terms);
    let s = w.c.settlement(w.at()).unwrap();
    assert_eq!((s.to, s.proven, s.doc_hash, s.received), (w.terms.seller.clone(), false, None, received));
}

#[test]
fn a_failed_payout_writes_no_settlement_until_it_succeeds() {
    let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag]);
    w.start(&w.escrow());
    w.now(PROVE_BY);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    sac.set_authorized(&w.terms.buyer, &false);
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.c.settlement(w.at()), None);
    sac.set_authorized(&w.terms.buyer, &true);
    w.c.retry_payout(w.at(), &w.terms);
    let s = w.c.settlement(w.at()).unwrap();
    assert_eq!((s.proven, s.doc_hash.is_some(), s.received), (true, true, AMT - TW_FEE));
}

#[test]
fn proof_can_be_recorded_separately_from_payout() {
    let w = started();
    let (msg, sig) = w.document("valid");
    let salt = BytesN::from_array(&w.env, &SALT);
    w.env.set_auths(&[]);
    assert_eq!(w.c.try_record_proof(w.at(), &w.terms, &w.key, &msg, &sig, &salt), Ok(Ok(())));
    assert_eq!(w.have(), FUNDED);
    assert_eq!(w.ready(), Err(Error::ProofPending));
    assert_eq!(w.c.pending_proof(w.at()).unwrap().doc_hash, w.env.crypto().sha256(&msg).to_bytes());
    assert_eq!(w.prove("valid"), Err(Error::ProofPending));
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Ok(Ok(())));
    assert_eq!(w.have(), PAID);
}

#[test]
fn legacy_retry_checks_closed_before_inconsistent_pending_terms() {
    let w = started();
    w.c.confirm(w.at(), &w.terms);
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::NoPendingProof)));
    // Model stale pending metadata on an order already closed by Trustless Work.
    let stale = PendingProof { doc_hash: BytesN::from_array(&w.env, &[0; 32]), terms_hash: w.c.terms_hash(&w.terms),
        token: w.t.address.clone(), amount: AMT + 1 };
    w.env.as_contract(&w.c.address, || w.env.storage().persistent().set(&DataKey::Pending(w.at().clone()), &stale));
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::Closed)));
    assert_eq!(w.have(), PAID);
}

/// E5 (known limit): `ready()` does not take the payer's account as input, so it cannot verify
/// `terms.payer_commit`; a mismatch is caught later by `prove()` with `Error::WrongPayer`.
#[test]
fn known_limit_ready_does_not_check_payer() {
    let mut w = fresh();
    w.terms.payer_commit = w.terms.payee_commit.clone();
    w.start(&w.escrow());
    w.now(T0 + 2100);

    let ready = w.ready().unwrap();
    assert_eq!(ready.token, w.t.address);
    assert_eq!(ready.receives, AMT - TW_FEE);
    assert_eq!(w.prove("valid"), Err(Error::WrongPayer));
    assert_eq!(w.have(), FUNDED);
}

#[test]
fn ready_rejects_deauthorized_fee_receiver() {
    let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag]);
    w.start(&w.escrow());
    w.now(T0 + 2100);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);

    sac.set_authorized(&w.fee_to, &false);
    assert!(!sac.authorized(&w.fee_to));
    assert_eq!(w.ready(), Err(Error::FeeReceiverCannotReceive));

    sac.set_authorized(&w.fee_to, &true);
    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
}

#[test]
fn ready_rejects_classic_fee_receiver_without_a_trustline() {
    // A second asset gives us an existing classic account with no trustline for the escrow asset.
    let w = fresh_with_fee_receiver(
        |env, _| env.register_stellar_asset_contract_v2(Address::generate(env)).issuer().address(),
        &[],
    );
    w.start(&w.escrow());
    w.now(T0 + 2100);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);

    // Even on an asset that does not require issuer approval, a missing trustline makes authorized error.
    assert_eq!(sac.try_authorized(&w.fee_to), Err(Ok(soroban_sdk::Error::from_contract_error(13))));
    assert_eq!(w.ready(), Err(Error::FeeReceiverCannotReceive));

    sac.trust(&w.fee_to);
    assert!(sac.authorized(&w.fee_to));
    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
}

#[test]
fn ready_allows_buyer_as_fee_receiver() {
    let w = fresh_with_fee_receiver(|_, terms| terms.buyer.clone(), &[]);
    w.start(&w.escrow());
    w.now(T0 + 2100);

    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
    w.c.confirm(w.at(), &w.terms);
    assert_eq!(w.t.balance(&w.terms.buyer), AMT);
    assert_eq!(w.t.balance(w.at()), 0);
}

#[test]
fn ready_allows_seller_as_fee_receiver() {
    let w = fresh_with_fee_receiver(|_, terms| terms.seller.clone(), &[]);
    w.start(&w.escrow());
    w.now(T0 + 2100);

    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
    w.c.confirm(w.at(), &w.terms);
    assert_eq!(w.t.balance(&w.terms.buyer), AMT - TW_FEE);
    assert_eq!(w.t.balance(&w.terms.seller), AMT + TW_FEE);
    assert_eq!(w.t.balance(w.at()), 0);
}

#[test]
fn ready_rejects_deauthorized_seller() {
    let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag]);
    w.start(&w.escrow());
    w.now(T0 + 2100);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);

    sac.set_authorized(&w.terms.seller, &false);
    assert!(!sac.authorized(&w.terms.seller));
    assert_eq!(w.ready(), Err(Error::SellerCannotReceive));

    sac.set_authorized(&w.terms.seller, &true);
    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
}

#[test]
fn ready_rejects_classic_seller_without_a_trustline() {
    let mut w = fresh();
    // A second asset gives us an existing classic account with no trustline for the escrow asset.
    w.terms.seller = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .issuer()
        .address();
    let e = w.escrow();
    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    sac.mint(&w.platform, &AMT);
    w.tw.initialize_escrow(&e);
    w.c.accept(w.at());
    w.tw.fund_escrow(&w.platform, &e, &AMT);
    w.now(T0 + 2100);

    assert_eq!(sac.try_authorized(&w.terms.seller), Err(Ok(soroban_sdk::Error::from_contract_error(13))));
    assert_eq!(w.ready(), Err(Error::SellerCannotReceive));

    sac.trust(&w.terms.seller);
    assert!(sac.authorized(&w.terms.seller));
    assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);
}

#[test]
fn ready_skips_fee_receiver_check_when_fee_is_zero() {
    // 333 * 30 / 10_000 == 0, so upstream Trustless Work skips transferring any fee.
    const DUST: i128 = 333;
    let w = fresh_with_fee_receiver(
        |env, _| env.register_stellar_asset_contract_v2(Address::generate(env)).issuer().address(),
        &[],
    );
    let mut e = w.escrow();
    e.amount = DUST;
    w.tw.initialize_escrow(&e);
    w.c.accept(w.at());
    w.tw.fund_escrow(&w.terms.seller, &e, &DUST);
    w.now(T0 + 2100);

    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    assert_eq!(sac.try_authorized(&w.fee_to), Err(Ok(soroban_sdk::Error::from_contract_error(13))));
    assert_eq!(w.ready().unwrap().receives, DUST);

    // Actual release succeeds too without touching `fee_to`.
    w.c.confirm(w.at(), &w.terms);
    assert_eq!(w.t.balance(&w.terms.buyer), DUST);
    assert_eq!(w.t.try_balance(&w.fee_to), Err(Ok(soroban_sdk::Error::from_contract_error(13))));
    assert_eq!(w.t.balance(w.at()), 0);

    // Same for disputed `expire` refund when fee rounds down to 0.
    let w2 = fresh_with_fee_receiver(
        |env, _| env.register_stellar_asset_contract_v2(Address::generate(env)).issuer().address(),
        &[],
    );
    let mut e2 = w2.escrow();
    e2.amount = DUST;
    w2.tw.initialize_escrow(&e2);
    w2.c.accept(w2.at());
    w2.tw.fund_escrow(&w2.terms.seller, &e2, &DUST);
    w2.now(T0 + 2100);
    assert_eq!(w2.ready().unwrap().receives, DUST);
    w2.tw.dispute_escrow(&w2.terms.seller);
    w2.now(PROVE_BY + 1);
    w2.c.expire(w2.at(), &w2.terms);
    assert_eq!(w2.t.balance(&w2.terms.seller), 2 * AMT);
    assert_eq!(w2.t.try_balance(&w2.fee_to), Err(Ok(soroban_sdk::Error::from_contract_error(13))));
    assert_eq!(w2.t.balance(w2.at()), 0);
}

#[test]
fn a_released_escrow_cannot_be_settled_again_by_a_late_dispute() {
    let w = started();
    w.c.confirm(w.at(), &w.terms);
    let first = w.c.settlement(w.at()).unwrap();
    assert_eq!((first.to.clone(), first.proven, first.received), (w.terms.buyer.clone(), false, AMT - TW_FEE));
    // Trustless Work accepts a dispute even after release. It must not reopen this ending.
    w.tw.dispute_escrow(&w.terms.seller);
    assert_eq!(w.c.try_confirm(w.at(), &w.terms), Err(Ok(Error::Closed)));
    w.now(PROVE_BY + 1);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::Closed)));
    assert_eq!(w.c.settlement(w.at()), Some(first));
    assert_eq!(w.have(), PAID);

    let w = started();
    w.tw.dispute_escrow(&w.terms.seller);
    assert_eq!(w.prove("valid"), Ok(()));
    let first = w.c.settlement(w.at()).unwrap();
    assert_eq!(w.c.try_confirm(w.at(), &w.terms), Err(Ok(Error::Closed)));
    assert_eq!(w.c.settlement(w.at()), Some(first));
    assert_eq!(w.have(), PAID);
}

#[test]
fn an_ending_never_trusts_a_non_stellar_token() {
    let w = fresh();
    let mut x = w.escrow();
    x.trustline.address = w.engine.address.clone();
    w.tw.initialize_escrow(&x);
    w.c.accept(w.at());
    assert_eq!(w.c.try_confirm(w.at(), &w.terms), Err(Ok(Error::NotStellarAsset)));
    assert_eq!(w.prove("valid"), Err(Error::NotStellarAsset));
    w.tw.dispute_escrow(&w.terms.seller);
    w.now(PROVE_BY + 1);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::NotStellarAsset)));
    assert_eq!(w.c.settlement(w.at()), None);
}

#[test]
fn try_payout_without_a_pending_proof_does_nothing() {
    let w = started();
    assert_eq!(w.c.pending_proof(w.at()), None);
    let e = w.tw.get_escrow();
    let paid = w.env.as_contract(&w.c.address, || BankApprover::try_payout(&w.env, w.at(), &e));
    assert!(!paid);
    assert_eq!(w.c.settlement(w.at()), None);
    assert_eq!(w.have(), FUNDED);
    assert!(!w.tw.get_escrow().milestones.first().unwrap().approved);
}

#[test]
fn ready_checks_fee_receiver_when_fee_is_positive() {
    // 334 * 30 / 10_000 == 1, the smallest amount where Trustless Work transfers a fee.
    const MIN_FEE_AMT: i128 = 334;
    let w = fresh_with_fee_receiver(
        |env, _| env.register_stellar_asset_contract_v2(Address::generate(env)).issuer().address(),
        &[],
    );
    let mut e = w.escrow();
    e.amount = MIN_FEE_AMT;
    w.tw.initialize_escrow(&e);
    w.c.accept(w.at());
    w.tw.fund_escrow(&w.terms.seller, &e, &MIN_FEE_AMT);
    w.now(T0 + 2100);

    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    assert_eq!(w.ready(), Err(Error::FeeReceiverCannotReceive));

    sac.trust(&w.fee_to);
    assert_eq!(w.ready().unwrap().receives, MIN_FEE_AMT - 1);

    // An escrow with amount 333 overfunded to 334 still pays a 1-unit fee on dispute/expire.
    let w2 = fresh_with_fee_receiver(
        |env, _| env.register_stellar_asset_contract_v2(Address::generate(env)).issuer().address(),
        &[],
    );
    let mut e2 = w2.escrow();
    e2.amount = 333;
    w2.tw.initialize_escrow(&e2);
    w2.c.accept(w2.at());
    w2.tw.fund_escrow(&w2.terms.seller, &e2, &MIN_FEE_AMT);
    w2.now(T0 + 2100);
    assert_eq!(w2.ready(), Err(Error::FeeReceiverCannotReceive));
}
