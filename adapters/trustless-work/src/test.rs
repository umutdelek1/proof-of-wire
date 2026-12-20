extern crate std;
use super::*;
use crate::stand_in::StandIn;
const SPEI_SCOPE: pow_engine::SpeiKeyScope = pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX };
use crate::trustless_work::{Flags, Milestone, Roles, Trustline};
use soroban_sdk::testutils::{Address as _, IssuerFlags, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{vec, InvokeError, TryFromVal};
use std::string::String as Text;

#[path = "edge.rs"]
mod edge;
#[path = "funded_test.rs"]
mod funded_test;

const T0: u64 = 1_797_267_600; // 14 Dec 2026 11:00 Mexico City; the receipt says 11:30
const UNTIL: u64 = T0 + 3600; // 12:00
const PROVE_BY: u64 = UNTIL + GRACE;
const AMT: i128 = 100_0000000;
const TW_FEE: i128 = AMT * 30 / 10_000;
const SALT: [u8; 32] = [9u8; 32];

fn hex(s: &str) -> std::vec::Vec<u8> {
    // Panics name the problem, never the input: fixtures may hold private receipt bytes.
    assert!(s.len() % 2 == 0, "hex input has an odd length");
    s.as_bytes().chunks_exact(2).map(|pair| {
        let digit = |c: u8| (c as char).to_digit(16).expect("hex input has a non-hex character") as u8;
        digit(pair[0]) << 4 | digit(pair[1])
    }).collect()
}
fn jstr(j: &str, from: usize, key: &str) -> Text {
    let k = std::format!("\"{}\": \"", key);
    let i = from + j[from..].find(&k).unwrap() + k.len();
    j[i..i + j[i..].find('"').unwrap()].into()
}

struct W {
    env: Env,
    j: Text,
    c: BankApproverClient<'static>,
    tw: TrustlessWorkClient<'static>,
    t: TokenClient<'static>,
    engine: pow_engine::PowEngineClient<'static>,
    key: BytesN<32>,
    terms: Terms,
    platform: Address,
    fee_to: Address,
    guardian: Address,
}

/// Trustless Work's contract: a build of their code if TW_WASM names one, else the stand-in.
fn trustless_work(env: &Env, at: &Address) {
    match std::env::var("TW_WASM") {
        Ok(path) => env.register_at(at, std::fs::read(path).unwrap().as_slice(), ()),
        Err(_) => env.register_at(at, StandIn, ()),
    };
}

/// An escrow that nobody has accepted or funded yet.
fn fresh() -> W {
    fresh_with_fee_receiver(|env, _| Address::generate(env), &[])
}

fn fresh_with_fee_receiver(fee_receiver: impl FnOnce(&Env, &Terms) -> Address, issuer_flags: &[IssuerFlags]) -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let j = std::fs::read_to_string("../../vectors/tw_cases.json").unwrap();
    let new = || Address::generate(&env);
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let guardian = new();
    let engine_args = (new(), guardian.clone(), verifier, 0u64);
    let engine_id = match std::env::var_os("POW_ENGINE_TEST_WASM") {
        Some(path) => env.register(std::fs::read(path).unwrap().as_slice(), engine_args),
        None => env.register(pow_engine::PowEngine, engine_args),
    };
    let engine = pow_engine::PowEngineClient::new(&env, &engine_id);
    let mx = Symbol::new(&env, "MX_BANXICO");
    let part = |k: &str| Bytes::from_slice(&env, &hex(&jstr(&j, 0, k)));
    let key = engine.propose_spei_key(&mx, &part("n"), &part("r2"), &SPEI_SCOPE);

    let at = Address::from_str(&env, &jstr(&j, 0, "escrow"));
    trustless_work(&env, &at);
    let Some(Executable::Wasm(code)) = at.executable() else { panic!("no code") };
    let account = |k: &str| cep::commit(&env, &BytesN::from_array(&env, &SALT), jstr(&j, 0, k).as_bytes());
    let terms = Terms {
        seller: new(), buyer: new(), payee_commit: account("seller_clabe"), payer_commit: account("buyer_clabe"), minor: 150_000,
        from: T0, until: UNTIL, prove_by: PROVE_BY,
    };
    let fee_to = fee_receiver(&env, &terms);
    let adapter_args = (Config { engine: engine.address.clone(), issuer: mx, code, fee_to: fee_to.clone() },);
    let adapter_id = match std::env::var_os("POW_ADAPTER_TEST_WASM") {
        Some(path) => env.register(std::fs::read(path).unwrap().as_slice(), adapter_args),
        None => env.register(BankApprover, adapter_args),
    };
    let c = BankApproverClient::new(&env, &adapter_id);
    let asset = env.register_stellar_asset_contract_v2(new());
    for &flag in issuer_flags {
        asset.issuer().set_flag(flag);
    }
    let sac = asset.address();
    StellarAssetClient::new(&env, &sac).mint(&terms.seller, &(2 * AMT));
    W { tw: TrustlessWorkClient::new(&env, &at), t: TokenClient::new(&env, &sac), platform: new(), env, j, c, engine, key, terms, fee_to, guardian }
}

impl W {
    fn escrow(&self) -> Escrow {
        let (env, me) = (&self.env, self.c.address.clone());
        let s = |x: &str| String::from_str(env, x);
        Escrow {
            engagement_id: s("1"), title: s("100 USDC for 1,500.00 MXN"), description: s("SPEI"), amount: AMT, platform_fee: 0,
            roles: Roles {
                approver: me.clone(), release_signer: me.clone(), dispute_resolver: me, service_provider: self.terms.seller.clone(),
                platform: self.platform.clone(), receiver: self.terms.buyer.clone(),
            },
            milestones: vec![env, Milestone { description: self.c.terms_hash(&self.terms), status: s("open"), evidence: s(""), approved: false }],
            flags: Flags { disputed: false, released: false, resolved: false },
            trustline: Trustline { address: self.t.address.clone() }, receiver_memo: 0,
        }
    }
    fn at(&self) -> &Address {
        &self.tw.address
    }
    fn start(&self, e: &Escrow) {
        self.tw.initialize_escrow(e);
        self.c.accept(self.at());
        self.tw.fund_escrow(&self.terms.seller, e, &AMT);
    }
    fn ready(&self) -> Result<Ready, Error> {
        self.ready_for("seller_clabe")
    }
    fn ready_for(&self, account: &str) -> Result<Ready, Error> {
        let account = Bytes::from_slice(&self.env, jstr(&self.j, 0, account).as_bytes());
        match self.c.try_ready(self.at(), &self.terms, &account, &BytesN::from_array(&self.env, &SALT)) {
            Ok(r) => Ok(r.unwrap()),
            Err(e) => Err(e.unwrap()),
        }
    }
    fn prove(&self, case: &str) -> Result<(), Error> {
        self.try_prove(case).map_err(|e| Error::try_from(e).expect("an error of ours"))
    }
    fn try_prove(&self, case: &str) -> Result<(), soroban_sdk::Error> {
        let (msg, sig) = self.document(case);
        match self.c.try_prove(self.at(), &self.terms, &self.key, &msg, &sig, &BytesN::from_array(&self.env, &SALT)) {
            Ok(_) => Ok(()),
            Err(Ok(e)) => Err(e.into()),
            Err(Err(InvokeError::Contract(code))) => Err(soroban_sdk::Error::from_contract_error(code)), // not ours
            Err(Err(e)) => panic!("{case}: {e:?}"),
        }
    }
    fn document(&self, case: &str) -> (Bytes, Bytes) {
        let at = self.j.find(&std::format!("\"{}\": {{", case)).unwrap();
        let part = |k: &str| Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, k)));
        (part("msg"), part("sig"))
    }
    fn have(&self) -> [i128; 5] {
        [&self.terms.seller, &self.terms.buyer, &self.fee_to, &self.platform, self.at()].map(|a| self.t.balance(a))
    }
    fn now(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }
}

/// seller, buyer, Trustless Work, platform, escrow
const START: [i128; 5] = [2 * AMT, 0, 0, 0, 0];
const FUNDED: [i128; 5] = [AMT, 0, 0, 0, AMT];
const PAID: [i128; 5] = [AMT, AMT - TW_FEE, TW_FEE, 0, 0];
const REFUNDED: [i128; 5] = [2 * AMT - TW_FEE, 0, TW_FEE, 0, 0];

fn started() -> W {
    let w = fresh();
    w.start(&w.escrow());
    assert_eq!(w.have(), FUNDED);
    w.now(T0 + 2100); // the receipt is five minutes old
    w
}

// Test-only platform account. It deliberately exposes no authorization or update route.
#[soroban_sdk::contract]
struct FrozenPlatform;

#[soroban_sdk::contractimpl]
impl FrozenPlatform {
    pub fn version() -> u32 {
        1
    }
}

#[test]
#[ignore = "requires the pinned Trustless Work WASM"]
fn pacto_canary_roles_survive_funding_confirmation_and_dispute() {
    assert!(std::env::var_os("TW_WASM").is_some(), "run this canary with the pinned Trustless Work WASM");
    enum Settlement { Confirmation, Proof, SellerDispute, BuyerDispute, Timeout }
    use Settlement::*;
    for settlement in [Confirmation, Proof, SellerDispute, BuyerDispute, Timeout] {
        let mut w = fresh();
        w.platform = w.env.register(FrozenPlatform, ());
        let conditions = w.escrow();
        assert_eq!(conditions.roles.service_provider, w.terms.seller);
        assert_eq!(conditions.roles.receiver, w.terms.buyer);
        assert_eq!(conditions.roles.platform, w.platform);
        w.tw.initialize_escrow(&conditions);
        w.c.accept(w.at());
        assert_eq!(w.ready(), Err(Error::NotFunded));

        let mut different_terms = conditions.clone();
        different_terms.amount += 1;
        assert!(w.tw.try_fund_escrow(&w.terms.seller, &different_terms, &AMT).is_err());
        w.env.mock_auths(&[]);
        assert!(w.tw.try_fund_escrow(&w.terms.seller, &conditions, &AMT).is_err());
        w.env.mock_all_auths();
        w.tw.fund_escrow(&w.terms.seller, &conditions, &AMT);
        assert_eq!(w.env.auths()[0].0, w.terms.seller);
        assert_eq!(w.have(), FUNDED);
        assert_eq!(w.ready().unwrap().receives, AMT - TW_FEE);

        let mut appended = conditions.clone();
        appended.milestones.push_back(appended.milestones.first().unwrap());
        // FrozenPlatform exposes no function that authorizes as the platform, so no call can ever carry its
        // auth. An empty auth list reproduces that: the platform-only update must fail on its own.
        w.env.mock_auths(&[]);
        assert!(w.tw.try_update_escrow(&w.platform, &appended).is_err());
        assert_eq!(w.tw.get_escrow().milestones.len(), 1);
        w.env.mock_all_auths();
        w.now(T0 + 2100);
        match settlement {
            Confirmation => {
                w.c.confirm(w.at(), &w.terms);
                assert_eq!(w.env.auths()[0].0, w.terms.seller);
            }
            Proof => assert_eq!(w.prove("valid"), Ok(())),
            SellerDispute | BuyerDispute => {
                let signer = if matches!(settlement, SellerDispute) { &w.terms.seller } else { &w.terms.buyer };
                assert!(w.tw.try_dispute_escrow(&w.fee_to).is_err());
                w.tw.dispute_escrow(signer);
                assert_eq!(&w.env.auths()[0].0, signer);
                assert_eq!(w.prove("valid"), Ok(()));
            }
            Timeout => {
                // The buyer went offline. The seller disputes; after the cutoff anyone settles the refund.
                w.tw.dispute_escrow(&w.terms.seller);
                assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::TooEarly)));
                w.now(w.terms.prove_by + 1);
                w.env.mock_auths(&[]);
                w.c.expire(w.at(), &w.terms);
                assert_eq!(w.have(), REFUNDED);
                continue;
            }
        }
        assert_eq!(w.have(), PAID);
    }
}

#[test]
#[ignore = "requires the pinned Trustless Work WASM"]
fn pacto_buyer_as_service_provider_is_not_ready() {
    assert!(std::env::var_os("TW_WASM").is_some(), "run this canary with the pinned Trustless Work WASM");
    let mut w = fresh();
    w.platform = w.env.register(FrozenPlatform, ());
    let mut conditions = w.escrow();
    conditions.roles.service_provider = w.terms.buyer.clone();
    w.start(&conditions);
    assert_eq!(w.ready(), Err(Error::SellerHasNoRole));
}

#[test]
#[ignore = "requires the pinned Trustless Work WASM"]
fn pacto_standard_role_mapping_is_not_ready() {
    // Pacto's standard escrow: the seller approves and releases, the platform resolves disputes.
    assert!(std::env::var_os("TW_WASM").is_some(), "run this canary with the pinned Trustless Work WASM");
    let mut w = fresh();
    w.platform = w.env.register(FrozenPlatform, ());
    let mut conditions = w.escrow();
    conditions.roles.service_provider = w.terms.buyer.clone();
    conditions.roles.approver = w.terms.seller.clone();
    conditions.roles.release_signer = w.terms.seller.clone();
    conditions.roles.dispute_resolver = w.platform.clone();
    w.start(&conditions);
    assert_eq!(w.ready(), Err(Error::RolesNotOurs));
}

#[test]
#[ignore = "requires the pinned Trustless Work WASM and the offline XML interop runner"]
fn synthetic_cep_interop() {
    assert!(std::env::var_os("TW_WASM").is_some());
    let fixture = std::fs::read_to_string(std::env::var_os("POW_CEP_INTEROP").unwrap()).unwrap();
    let w = started();
    let at = |key| jstr(&fixture, 0, key);
    let part = |key| Bytes::from_slice(&w.env, &hex(&at(key)));
    let msg = part("message");
    let parsed = cep::Parsed::new(&msg).unwrap();
    assert_eq!(parsed.payer(), at("payer").as_bytes());
    assert_eq!(parsed.beneficiary(), at("payee").as_bytes());
    assert_eq!(parsed.concept(), at("concept").as_bytes());
    assert_eq!(parsed.minor(), Ok(at("minor").parse::<i128>().unwrap()));
    assert_eq!(parsed.time(), Ok(at("payment_time").parse::<u64>().unwrap()));

    let key = w.engine.propose_spei_key(&Symbol::new(&w.env, "MX_BANXICO"), &part("n"), &part("r2"), &SPEI_SCOPE);
    let signature = part("signature");
    let proof = w.engine.verify_spei(&key, &msg, &signature);
    assert_eq!(proof.doc_hash, BytesN::from_array(&w.env, &hex(&at("sha256")).try_into().unwrap()));
    assert_eq!(w.have(), FUNDED);
    w.c.record_proof(w.at(), &w.terms, &key, &msg, &signature, &BytesN::from_array(&w.env, &SALT));
    assert_eq!(w.c.pending_proof(w.at()).unwrap().doc_hash, proof.doc_hash);
    assert_eq!(w.have(), FUNDED);
    w.c.retry_payout(w.at(), &w.terms);
    assert_eq!(w.have(), PAID);
}

#[test]
#[ignore = "requires the pinned Trustless Work WASM and a private file written by cep_private_check.py"]
fn private_real_cep_bytes() {
    // Real documents carry personal data: the assertions name the check, never the values.
    assert!(std::env::var_os("TW_WASM").is_some());
    let j = std::fs::read_to_string(std::env::var_os("POW_CEP_PRIVATE").expect("set POW_CEP_PRIVATE")).unwrap();
    let w = started();
    let part = |from, key| Bytes::from_slice(&w.env, &hex(&jstr(&j, from, key)));
    let scope = pow_engine::SpeiKeyScope { bank_code: jstr(&j, 0, "bank_code").parse().unwrap(), valid_from: 0, valid_until: u64::MAX };
    let key = w.engine.propose_spei_key(&Symbol::new(&w.env, "MX_CEP"), &part(0, "n"), &part(0, "r2"), &scope);
    let (mut from, mut seen) = (0, 0);
    while let Some(i) = j[from..].find("\"message\"") {
        from += i;
        let at = |key| jstr(&j, from, key);
        let (msg, signature) = (part(from, "message"), part(from, "signature"));
        let parsed = cep::Parsed::new(&msg).ok().expect("parser accepts the real layout");
        assert!(parsed.payer() == hex(&at("payer")).as_slice(), "payer field");
        assert!(parsed.beneficiary() == hex(&at("payee")).as_slice(), "payee field");
        assert!(parsed.concept() == hex(&at("concept")).as_slice(), "concept field");
        assert!(parsed.minor() == Ok(at("minor").parse::<i128>().unwrap()), "amount");
        assert!(parsed.time() == Ok(at("payment_time").parse::<u64>().unwrap()), "payment time");
        let proof = w.engine.try_verify(&key, &msg, &signature).ok().expect("RS512 signature").unwrap();
        let expected: [u8; 32] = hex(&at("sha256")).try_into().ok().expect("document hash is 32 bytes");
        assert!(proof.doc_hash == BytesN::from_array(&w.env, &expected), "document hash");
        assert!(w.engine.try_verify_spei(&key, &msg, &signature).is_ok() == (at("scope") == "in"), "bank scope");
        let mut changed = msg.clone();
        changed.set(2, if msg.get(2) == Some(b'1') { b'2' } else { b'1' });
        assert!(w.engine.try_verify(&key, &changed, &signature).is_err(), "changed byte rejected");
        seen += 1;
        from += 1;
    }
    assert!(seen > 0 && seen == jstr(&j, 0, "count").parse::<usize>().unwrap(), "record count");
}

#[test]
fn t01_the_banks_receipt_releases_the_escrow_and_nobody_signs() {
    let w = started();
    let r = w.ready().unwrap();
    assert_eq!((r.token, r.receives), (w.t.address.clone(), PAID[1]));
    assert_eq!(r.reference.len(), 14);
    w.env.set_auths(&[]); // only the bank's signature counts
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.have(), PAID);
    assert!(w.tw.get_escrow().flags.released);
    assert!(w.try_prove("valid").is_err()); // and only once
    assert_eq!(w.have(), PAID);
}

#[test]
fn t02_every_wrong_receipt_is_refused() {
    let w = started();
    for (case, e) in [
        ("forged", Error::BadSignature), ("other_ben", Error::WrongBeneficiary), ("third_party", Error::WrongPayer),
        ("short_amount", Error::WrongAmount), ("wrong_ref", Error::MissingReference), ("two_refs", Error::MissingReference),
        ("before", Error::PaymentBeforeTerms), ("future", Error::PaymentTooLate), ("extra_field", Error::Malformed),
    ] {
        assert_eq!(w.prove(case), Err(e), "{case}");
    }
    w.now(PROVE_BY);
    assert_eq!(w.prove("late"), Err(Error::PaymentTooLate)); // paid eleven minutes after the deadline
    assert_eq!(w.have(), FUNDED);
    assert_eq!(w.prove("valid"), Ok(())); // none of them used anything up
}

#[test]
fn t03_the_seller_can_confirm_without_any_bank_document() {
    let w = started();
    w.c.confirm(w.at(), &w.terms);
    let who: std::vec::Vec<_> = w.env.auths().into_iter().map(|a| a.0).collect();
    assert_eq!(who, [w.terms.seller.clone()]);
    assert_eq!(w.have(), PAID);
    let w = started();
    w.env.set_auths(&[]);
    assert!(w.c.try_confirm(w.at(), &w.terms).is_err()); // nobody else can
}

#[test]
fn t04_a_dispute_does_not_stop_a_buyer_who_paid() {
    for who in 0..2 {
        let w = started();
        w.tw.dispute_escrow([&w.terms.seller, &w.platform][who]);
        assert_eq!(w.ready(), Err(Error::Closed)); // but nobody should start paying now
        assert_eq!(w.prove("valid"), Ok(()));
        assert_eq!(w.have(), PAID);
        assert!(w.tw.get_escrow().flags.resolved);
        assert!(w.try_prove("valid").is_err());
    }
}

#[test]
fn t05_nobody_paid_the_seller_gets_the_tokens_back() {
    let w = started();
    w.env.set_auths(&[]);
    w.now(PROVE_BY + 1);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::NotDisputed)));
    w.env.mock_all_auths();
    w.now(PROVE_BY);
    w.tw.dispute_escrow(&w.terms.seller);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::TooEarly)));
    w.now(PROVE_BY + 1);
    assert_eq!(w.prove("valid"), Err(Error::TooLate));
    w.env.set_auths(&[]); // anyone may call it
    w.c.expire(w.at(), &w.terms);
    assert_eq!(w.have(), REFUNDED);
    assert!(w.c.try_expire(w.at(), &w.terms).is_err());
}

#[test]
fn t06_the_last_second_to_prove_counts() {
    let w = started();
    w.tw.dispute_escrow(&w.terms.seller);
    w.now(PROVE_BY);
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.have(), PAID);
}

#[test]
fn t07_a_platform_that_adds_a_milestone_cannot_block_the_buyer() {
    let w = started();
    let mut e = w.tw.get_escrow();
    let mut extra = e.milestones.get(0).unwrap();
    extra.description = String::from_str(&w.env, "one more thing");
    e.milestones.push_back(extra);
    w.tw.update_escrow(&w.platform, &e);
    assert_eq!(w.prove("valid"), Ok(())); // payment is pending while another milestone is unapproved
    assert!(w.c.pending_proof(w.at()).is_some());
    assert_eq!(w.have(), FUNDED);
    w.tw.dispute_escrow(&w.terms.buyer); // the buyer's own role is enough
    assert_eq!(w.c.try_retry_payout(w.at(), &w.terms), Ok(Ok(())));
    assert_eq!(w.c.pending_proof(w.at()), None);
    assert_eq!(w.have(), PAID);
}

#[test]
fn t08_ready_refuses_every_escrow_that_would_not_pay() {
    type Change = fn(&W, &mut Escrow);
    let cases: [(Change, Error); 8] = [
        (|w, e| e.roles.approver = w.platform.clone(), Error::RolesNotOurs),
        (|w, e| e.roles.release_signer = w.platform.clone(), Error::RolesNotOurs),
        (|w, e| e.roles.dispute_resolver = w.platform.clone(), Error::RolesNotOurs),
        (|w, e| e.roles.receiver = w.terms.seller.clone(), Error::NotTheBuyer),
        (|w, e| e.roles.service_provider = w.platform.clone(), Error::SellerHasNoRole),
        (|_, e| e.amount += 1, Error::NotFunded),
        (|_, e| e.platform_fee = 1, Error::PlatformFee),
        (|w, e| {
            let mut m = e.milestones.get(0).unwrap();
            m.description = w.c.terms_hash(&Terms { minor: 1, ..w.terms.clone() });
            e.milestones.set(0, m);
        }, Error::OtherTerms),
    ];
    for (change, e) in cases {
        let w = fresh();
        let mut x = w.escrow();
        change(&w, &mut x);
        w.start(&x);
        assert_eq!(w.ready(), Err(e));
    }
    let w = started();
    assert_eq!(w.ready_for("buyer_clabe"), Err(Error::WrongBeneficiary)); // not the account in the terms
    w.now(UNTIL + 1);
    assert_eq!(w.ready(), Err(Error::Closed));
    // Too little time to show a receipt.
    let mut w = fresh();
    w.terms.prove_by -= 1;
    w.start(&w.escrow());
    assert_eq!(w.ready(), Err(Error::OtherTerms));
    // A receipt made now would be too old for terms that start later.
    let mut w = fresh();
    w.terms.from += 1;
    w.start(&w.escrow());
    assert_eq!(w.ready(), Err(Error::Closed));
}

#[test]
fn t09_only_trustless_works_own_code_is_accepted() {
    let w = fresh();
    w.tw.initialize_escrow(&w.escrow());
    assert_eq!(w.ready(), Err(Error::NotAccepted));
    assert_eq!(w.prove("valid"), Err(Error::NotAccepted));
    assert_eq!(w.c.try_accept(&w.t.address), Err(Ok(Error::NotTrustlessWork)));
    assert_eq!(w.c.try_accept(&Address::generate(&w.env)), Err(Ok(Error::NotTrustlessWork)));
    let verifier = w.env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    assert_eq!(w.c.try_accept(&verifier), Err(Ok(Error::NotTrustlessWork)));
    w.c.accept(w.at());
    w.c.accept(w.at()); // again is harmless
}

#[test]
fn t10_a_reference_belongs_to_the_first_escrow_that_has_it() {
    let w = fresh();
    let k = DataKey::Ref(reference(&w.env, w.at()));
    w.env.as_contract(&w.c.address, || w.env.storage().persistent().set(&k, &w.platform)); // as if another address had the same tag
    assert_eq!(w.c.try_accept(w.at()), Err(Ok(Error::ReferenceTaken)));
    assert_eq!(w.ready(), Err(Error::NotAccepted));
}

#[test]
fn t11_a_revoked_or_differently_labelled_key_does_not_count() {
    let mut w = started();
    w.engine.revoke_key(&w.guardian, &w.key);
    assert_eq!(w.prove("valid"), Err(Error::UnknownBankKey));
    let part = |k: &str| Bytes::from_slice(&w.env, &hex(&jstr(&w.j, 0, k)));
    w.key = w.engine.propose_spei_key(&Symbol::new(&w.env, "OTHER"), &part("n"), &part("r2"), &SPEI_SCOPE);
    assert_eq!(w.prove("valid"), Err(Error::UnknownBankKey));
    w.key = w.engine.propose_key(&pow_engine::RS256, &Symbol::new(&w.env, "MX_BANXICO"), &part("n"), &part("r2"));
    assert_eq!(w.prove("rs256"), Err(Error::UnknownBankKey)); // SPEI receipts are RS512
    assert_eq!(w.have(), FUNDED);
}

#[test]
fn t12_only_stellar_assets() {
    let w = fresh();
    let mut x = w.escrow();
    x.trustline.address = w.engine.address.clone();
    w.tw.initialize_escrow(&x);
    w.c.accept(w.at());
    assert_eq!(w.ready(), Err(Error::NotStellarAsset));
    assert_eq!(w.have(), START);
}

#[test]
fn t13_terms_hash_is_sha256_in_hex() {
    let w = fresh();
    let h = w.env.crypto().sha256(&w.terms.clone().to_xdr(&w.env)).to_array();
    let want: Text = h.iter().map(|b| std::format!("{b:02x}")).collect();
    assert_eq!(w.c.terms_hash(&w.terms), String::from_str(&w.env, &want));
}

#[test]
fn t14_a_buyer_without_a_trustline_is_told_before_paying() {
    let mut w = fresh();
    let account = [7u8; 32];
    let key = soroban_sdk::xdr::ScAddress::Account(soroban_sdk::xdr::AccountId(soroban_sdk::xdr::PublicKey::PublicKeyTypeEd25519(account.into())));
    w.terms.buyer = Address::try_from_val(&w.env, &key).unwrap();
    w.start(&w.escrow());
    assert_eq!(w.ready(), Err(Error::BuyerCannotReceive));
}

#[test]
fn t15_terms_that_name_a_seller_without_a_role_move_nothing() {
    // Someone else holds the seller role and funded the escrow. The terms name the caller as seller.
    let w = fresh();
    let owner = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.t.address).mint(&owner, &AMT);
    let mut e = w.escrow();
    e.roles.service_provider = owner.clone();
    w.tw.initialize_escrow(&e);
    w.c.accept(w.at());
    w.tw.fund_escrow(&owner, &e, &AMT);
    w.now(T0 + 2100);
    assert_eq!(w.c.try_confirm(w.at(), &w.terms), Err(Ok(Error::SellerHasNoRole)));
    assert_eq!(w.prove("valid"), Err(Error::SellerHasNoRole));
    w.tw.dispute_escrow(&owner);
    w.now(PROVE_BY + 1);
    assert_eq!(w.c.try_expire(w.at(), &w.terms), Err(Ok(Error::SellerHasNoRole)));
    assert_eq!([w.t.balance(&owner), w.t.balance(&w.terms.seller), w.t.balance(w.at())], [0, 2 * AMT, AMT]);
}
