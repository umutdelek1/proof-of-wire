use super::*;
use soroban_sdk::address_payload::AddressPayload;

#[test]
fn funded_terms_digest_matches_typescript() {
    let env = Env::default();
    env.ledger().with_mut(|ledger| ledger.network_id = [1; 32]);
    let bytes = |n| BytesN::from_array(&env, &[n; 32]);
    let contract = |n| Address::from_payload(&env, AddressPayload::ContractIdHash(bytes(n)));
    let account = |n| Address::from_payload(&env, AddressPayload::AccountIdPublicKeyEd25519(bytes(n)));
    let adapter = contract(2);
    let config = Config { engine: contract(11), issuer: Symbol::new(&env, "MX_BANXICO"), code: bytes(12), fee_to: account(8) };
    if let Some(path) = std::env::var_os("POW_ADAPTER_TEST_WASM") {
        env.register_at(&adapter, std::fs::read(path).unwrap().as_slice(), (config,));
    } else {
        env.register_at(&adapter, BankApprover, (config,));
    }
    let payment = Terms { seller: account(6), buyer: contract(7), payee_commit: bytes(9), payer_commit: bytes(10),
        minor: 150_000, from: 101, until: 200, prove_by: 3800 };
    let terms = FundingTerms { payment, token: contract(4), gross: 100_000_000, accept_by: 100, mode: funded::CONFIRM_OR_PROVE };
    let digest = include_str!("../../../experiments/pacto-v2/terms-funded-digest.txt").trim();
    assert_eq!(BankApproverClient::new(&env, &adapter).funded_terms_hash(&contract(3), &terms), String::from_str(&env, digest));
}

fn init(w: &W, mode: u32) -> FundingTerms {
    let terms = FundingTerms { payment: w.terms.clone(), token: w.t.address.clone(), gross: AMT as u64, accept_by: T0, mode };
    let mut escrow = w.escrow();
    escrow.roles.platform = w.c.address.clone();
    let mut milestone = escrow.milestones.first().unwrap();
    milestone.description = w.c.funded_terms_hash(w.at(), &terms);
    escrow.milestones.set(0, milestone);
    w.tw.initialize_escrow(&escrow);
    terms
}

fn ready(w: &W) -> Result<Result<FundedReady, soroban_sdk::ConversionError>, Result<Error, InvokeError>> {
    w.c.try_ready_funded(w.at(), &w.terms.payee_commit, &w.terms.payer_commit)
}

#[test]
fn activation_requires_the_seller_and_exact_terms_even_with_an_existing_balance() {
    let w = fresh();
    let terms = init(&w, funded::CONFIRM_OR_PROVE);
    w.t.transfer(&w.terms.seller, w.at(), &1);
    assert_eq!(w.c.try_accept(w.at()), Err(Ok(Error::ActivationRequired)));
    assert_eq!(ready(&w), Err(Ok(Error::ActivationRequired)));
    w.now(T0 + 2100);
    assert_eq!(w.prove("valid"), Err(Error::NotAccepted));
    w.now(T0 + 1);
    assert_eq!(w.c.try_fund_and_activate(w.at(), &terms), Err(Ok(Error::TooLate)));
    w.now(T0);
    let mut other = terms.clone();
    other.gross += 1;
    assert_eq!(w.c.try_fund_and_activate(w.at(), &other), Err(Ok(Error::OtherTerms)));
    w.env.mock_auths(&[]);
    assert!(w.c.try_fund_and_activate(w.at(), &terms).is_err());
    assert_eq!(w.t.balance(w.at()), 1);
    w.env.mock_all_auths();
    w.c.fund_and_activate(w.at(), &terms);
    assert!(w.env.auths().iter().all(|(address, _)| *address == w.terms.seller));
    assert!(w.tw.get_escrow().flags.disputed);
    assert_eq!(w.t.balance(w.at()), AMT + 1);
    assert_eq!(w.c.try_fund_and_activate(w.at(), &terms), Err(Ok(Error::AlreadyActivated)));
    assert_eq!(w.c.try_ready_funded(w.at(), &w.terms.payee_commit, &w.terms.payee_commit), Err(Ok(Error::WrongPayer)));
    let snapshot = ready(&w).unwrap().unwrap();
    assert_eq!(snapshot.receives, AMT - TW_FEE);
    assert_eq!(snapshot.escrow_balance, AMT + 1);
}

#[test]
fn a_funded_shortfall_keeps_the_buyer_award_and_allows_permissionless_delivery_after_top_up() {
    let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag, IssuerFlags::ClawbackEnabledFlag]);
    let terms = init(&w, funded::CONFIRM_OR_PROVE);
    w.c.fund_and_activate(w.at(), &terms);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    sac.clawback(w.at(), &1);
    assert_eq!(ready(&w), Err(Ok(Error::NotFunded)));
    w.now(w.terms.prove_by);
    let (msg, sig) = w.document("valid");
    let salt = BytesN::from_array(&w.env, &SALT);
    w.env.mock_auths(&[]);
    assert!(w.c.try_record_proof(w.at(), &w.terms, &w.key, &msg, &sig, &salt).is_err());
    assert!(w.c.award(w.at()).is_none());
    w.env.mock_all_auths();
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.env.auths()[0].0, w.terms.buyer);
    let award = w.c.award(w.at()).unwrap();
    assert_eq!(award.decision, Decision::ProofAccepted);
    assert_eq!(award.to, w.terms.buyer);
    assert_eq!(award.bank_key, Some(w.key.clone()));
    assert!(w.c.settlement(w.at()).is_none());
    w.now(w.terms.prove_by + 1);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::DecisionExists)));
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::PayoutPending)));
    w.engine.revoke_key(&w.guardian, &w.key);
    w.t.transfer(&w.terms.seller, w.at(), &1);
    w.env.mock_auths(&[]);
    w.c.retry_payout(w.at(), &w.terms);
    assert_eq!(w.c.settlement(w.at()).unwrap().received, AMT - TW_FEE);
    assert_eq!(w.c.award(w.at()), Some(award));
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::Closed)));
}

#[test]
fn proof_only_cannot_confirm_and_offline_timeout_refunds_once() {
    let w = fresh();
    let terms = init(&w, funded::PROOF_REQUIRED);
    w.c.fund_and_activate(w.at(), &terms);
    assert_eq!(w.c.try_confirm(w.at(), &w.terms), Err(Ok(Error::ProofRequired)));
    w.now(w.terms.prove_by);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::TooEarly)));
    w.now(w.terms.prove_by + 1);
    w.env.mock_auths(&[]);
    w.c.expire(w.at(), &w.terms);
    let award = w.c.award(w.at()).unwrap();
    assert_eq!(award.decision, Decision::RefundAwarded);
    assert_eq!(award.to, w.terms.seller);
    assert_eq!(w.c.settlement(w.at()).unwrap().received, AMT - TW_FEE);
    assert_eq!(w.have(), REFUNDED);
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Err(Ok(Error::Closed)));
}

#[test]
fn seller_confirmation_awards_even_if_delivery_is_blocked() {
    let w = fresh_with_fee_receiver(|env, _| Address::generate(env), &[IssuerFlags::RevocableFlag]);
    let terms = init(&w, funded::CONFIRM_OR_PROVE);
    w.c.fund_and_activate(w.at(), &terms);
    let sac = StellarAssetClient::new(&w.env, &w.t.address);
    sac.set_authorized(&w.terms.buyer, &false);
    w.now(w.terms.prove_by + 1);
    w.c.confirm(w.at(), &w.terms);
    assert_eq!(w.c.award(w.at()).unwrap().decision, Decision::SellerConfirmed);
    assert!(w.c.settlement(w.at()).is_none());
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::DecisionExists)));
    sac.set_authorized(&w.terms.buyer, &true);
    w.env.mock_auths(&[]);
    w.c.retry_payout(w.at(), &w.terms);
    assert_eq!(w.have(), PAID);
}
