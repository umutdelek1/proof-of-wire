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
