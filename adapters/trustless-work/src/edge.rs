//! Payment readiness edge cases (E5 and E6).

use super::*;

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
