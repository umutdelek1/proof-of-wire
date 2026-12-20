#![cfg(test)]
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // 14 Dec 2026 11:00 Mexico City
const T_TAKE: u64 = T_OPEN + 60; // 11:01
const DEADLINE: u64 = T_OPEN + 3600; // 12:00
const T_CLAIM: u64 = T_OPEN + 2100; // 11:35 (CEP is 11:30)
const WINDOW: u64 = 7200;
const REVEAL: u64 = 3600;
const AMT: i128 = 100_0000000; // 100 USDC
const BOND: i128 = AMT * 2000 / 10_000; // 20 USDC
const CBOND: i128 = AMT * 200 / 10_000; // 2 USDC
/// Fixed, so that receipts naming it can be signed in advance (vectors/gen/powref.py).
const HERE: &str = "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G";
const SALT: [u8; 32] = [9u8; 32];

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn jstr(j: &str, from: usize, key: &str) -> String {
    let k = std::format!("\"{}\": \"", key);
    let i = from + j[from..].find(&k).unwrap() + k.len();
    let e = j[i..].find('"').unwrap();
    j[i..i + e].into()
}

struct W {
    env: Env,
    c: PowEscrowClient<'static>,
    t: TokenClient<'static>,
    seller: Address,
    buyer: Address,
    guardian: Address,
    id: u64,
    j: String,
    engine: pow_engine::PowEngineClient<'static>,
    key: BytesN<32>,
}

fn commit_of(env: &Env, clabe: &str) -> BytesN<32> {
    let mut pre = Bytes::from_array(env, &SALT);
    pre.extend_from_slice(clabe.as_bytes());
    env.crypto().sha256(&pre).to_bytes()
}

fn setup() -> W {
    setup_mode(false)
}

fn setup_mode(strict: bool) -> W {
    setup_full(strict, 0)
}

fn setup_full(strict: bool, key_delay: u64) -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T_OPEN - 10 * 86_400);
    let j = std::fs::read_to_string("../../vectors/opt_cases.json").unwrap();
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let (admin, guardian) = (Address::generate(&env), Address::generate(&env));
    let engine = pow_engine::PowEngineClient::new(&env, &env.register(pow_engine::PowEngine, (admin, guardian.clone(), verifier, key_delay)));
    let key = engine.propose_spei_key(&Symbol::new(&env, "MX_BANXICO"),
                       &Bytes::from_slice(&env, &hex(&jstr(&j, 0, "n"))),
                       &Bytes::from_slice(&env, &hex(&jstr(&j, 0, "r2"))),
                       &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    let params = Params { engine: engine.address.clone(), issuer: Symbol::new(&env, "MX_BANXICO"), uk_issuer: Symbol::new(&env, "GB_OB"), window: WINDOW, reveal: REVEAL, buyer_bond_bps: 2000, challenge_bond_bps: 200 };
    let c = PowEscrowClient::new(&env, &env.register_at(&Address::from_str(&env, HERE), PowEscrow, (params,)));
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let t = TokenClient::new(&env, &sac.address());
    let (seller, buyer) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &sac.address()).mint(&seller, &(10 * AMT));
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &AMT);
    env.ledger().set_timestamp(T_OPEN);
    let id = c.open(&seller, &sac.address(), &AMT, &150_000, &RAIL_SPEI, &commit_of(&env, &jstr(&j, 0, "seller_clabe")), &DEADLINE, &strict);
    env.ledger().set_timestamp(T_TAKE);
    c.take(&id, &buyer, &commit_of(&env, &jstr(&j, 0, "buyer_clabe")));
    W { env, c, t, seller, buyer, guardian, id, j, engine, key }
}

impl W {
    fn case(&self, name: &str) -> (Bytes, Bytes) {
        let at = self.j.find(&std::format!("\"{}\": {{", name)).unwrap();
        (Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, "msg"))),
         Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, "sig"))))
    }
    fn hash(&self, name: &str) -> BytesN<32> {
        self.env.crypto().sha256(&self.case(name).0).to_bytes()
    }
    fn claim(&self, name: &str) {
        self.env.ledger().set_timestamp(T_CLAIM);
        self.c.claim(&self.id, &self.hash(name));
    }
    fn prove(&self, name: &str) -> Result<(), Error> {
        let (m, s) = self.case(name);
        match self.c.try_prove(&self.id, &self.key, &m, &s, &BytesN::from_array(&self.env, &SALT)) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            o => panic!("unexpected {:?}", o),
        }
    }
    fn total(&self) -> i128 {
        self.t.balance(&self.seller) + self.t.balance(&self.buyer) + self.t.balance(&self.c.address)
    }
}

#[test]
fn o01_happy_path_seller_confirms_no_cep_ever_on_chain_and_cheap() {
    let w = setup();
    w.claim("valid");
    w.env.cost_estimate().budget().reset_default();
    w.c.confirm(&w.id);
    std::println!("confirm cpu_insns = {}", w.env.cost_estimate().budget().cpu_instruction_cost());
    assert_eq!(w.t.balance(&w.buyer), AMT + AMT); // own 100 back as bond + 100 bought
    assert_eq!(w.c.get(&w.id).status, Status::Released);
}

#[test]
fn o02_unchallenged_claim_releases_after_window_without_any_cep() {
    let w = setup();
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW);
    assert_eq!(w.c.try_finalize(&w.id), Err(Ok(Error::TooEarly)));
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1);
    w.env.set_auths(&[]); // anyone can finalize
    w.env.cost_estimate().budget().reset_default();
    assert_eq!(w.c.finalize(&w.id), Status::Released);
    std::println!("optimistic finalize cpu_insns = {}", w.env.cost_estimate().budget().cpu_instruction_cost());
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT);
}

#[test]
fn o03_false_claim_challenged_and_not_revealed_seller_gets_tokens_and_buyer_bond() {
    let w = setup();
    let before = w.t.balance(&w.seller);
    w.claim("valid"); // claims a payment it never made
    w.env.ledger().set_timestamp(T_CLAIM + 600);
    w.c.challenge(&w.id);
    w.env.ledger().set_timestamp(T_CLAIM + 600 + REVEAL);
    assert_eq!(w.c.try_finalize(&w.id), Err(Ok(Error::TooEarly)));
    w.env.ledger().set_timestamp(T_CLAIM + 600 + REVEAL + 1);
    assert_eq!(w.c.finalize(&w.id), Status::Refunded);
    assert_eq!(w.t.balance(&w.seller), before + AMT + BOND); // escrow back + buyer's bond
    assert_eq!(w.t.balance(&w.buyer), AMT - BOND);
}

#[test]
fn o04_honest_claim_challenged_buyer_reveals_and_wins_challenge_bond() {
    let w = setup();
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + 600);
    w.c.challenge(&w.id);
    w.env.ledger().set_timestamp(T_CLAIM + 1200);
    w.env.cost_estimate().budget().reset_default();
    assert_eq!(w.prove("valid"), Ok(()));
    std::println!("dispute prove cpu_insns = {}", w.env.cost_estimate().budget().cpu_instruction_cost());
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT + CBOND);
}

#[test]
fn o05_reveal_must_be_the_claimed_cep() {
    let w = setup();
    w.claim("other_ben"); // committed to a CEP that paid someone else
    w.env.ledger().set_timestamp(T_CLAIM + 600);
    w.c.challenge(&w.id);
    assert_eq!(w.prove("valid"), Err(Error::HashMismatch)); // cannot swap in another receipt
    assert_eq!(w.prove("other_ben"), Err(Error::WrongBeneficiary));
}

#[test]
fn o06_every_wrong_receipt_fails_on_reveal() {
    for (name, err) in [
        ("third_party", Error::WrongPayer),
        ("forged", Error::BadSignature),
        ("short_amount", Error::WrongAmount),
        ("wrong_ref", Error::MissingReference),
        ("late", Error::PaymentTooLate),
        ("before_take", Error::PaymentBeforeTake),
    ] {
        let w = setup();
        w.claim(name);
        w.env.ledger().set_timestamp(T_CLAIM + 600);
        w.c.challenge(&w.id);
        assert_eq!(w.prove(name), Err(err), "{name}");
        w.env.ledger().set_timestamp(T_CLAIM + 600 + REVEAL + 1);
        assert_eq!(w.c.finalize(&w.id), Status::Refunded, "{name}");
    }
}

#[test]
fn o07_challenge_only_inside_window_and_reveal_only_before_deadline() {
    let w = setup();
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1);
    assert_eq!(w.c.try_challenge(&w.id), Err(Ok(Error::TooLate)));
    let w = setup();
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + 10);
    w.c.challenge(&w.id);
    w.env.ledger().set_timestamp(T_CLAIM + 10 + REVEAL + 1);
    assert_eq!(w.prove("valid"), Err(Error::TooLate));
}

#[test]
fn o08_buyer_may_prove_before_any_challenge_for_instant_release() {
    let w = setup();
    w.claim("valid");
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT);
    assert_eq!(w.c.try_challenge(&w.id), Err(Ok(Error::WrongState)));
}

#[test]
fn o09_roles_enforced() {
    let w = setup();
    w.env.set_auths(&[]);
    w.env.ledger().set_timestamp(T_CLAIM);
    assert!(w.c.try_claim(&w.id, &w.hash("valid")).is_err()); // needs buyer signature
    w.env.mock_all_auths();
    w.c.claim(&w.id, &w.hash("valid"));
    w.env.set_auths(&[]);
    assert!(w.c.try_confirm(&w.id).is_err()); // needs seller signature
    assert!(w.c.try_challenge(&w.id).is_err());
}

#[test]
fn o10_taken_but_never_claimed_forfeits_buyer_bond() {
    let w = setup();
    let before = w.t.balance(&w.seller);
    w.env.ledger().set_timestamp(DEADLINE + 3600);
    assert_eq!(w.c.try_refund(&w.id), Err(Ok(Error::TooEarly)));
    w.env.ledger().set_timestamp(DEADLINE + 3601);
    assert_eq!(w.c.try_claim(&w.id, &w.hash("valid")), Err(Ok(Error::TooLate)));
    w.c.refund(&w.id);
    assert_eq!(w.t.balance(&w.seller), before + AMT + BOND);
}

#[test]
fn o11_no_double_settlement() {
    let w = setup();
    w.claim("valid");
    w.c.confirm(&w.id);
    assert_eq!(w.prove("valid"), Err(Error::WrongState));
    assert_eq!(w.c.try_finalize(&w.id), Err(Ok(Error::WrongState)));
    assert_eq!(w.c.try_refund(&w.id), Err(Ok(Error::WrongState)));
    assert_eq!(w.c.try_confirm(&w.id), Err(Ok(Error::WrongState)));
}

#[test]
fn o12_confirm_after_a_challenge_pays_the_challenge_bond_to_the_buyer() {
    let w = setup();
    let before = w.t.balance(&w.seller);
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + 600);
    w.c.challenge(&w.id);
    w.c.confirm(&w.id); // "sorry, the pesos did arrive"
    assert_eq!(w.t.balance(&w.seller), before - CBOND);
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT + CBOND);
}

#[test]
fn o13_rogue_bank_key_revoked_by_guardian() {
    let w = setup();
    let stranger = Address::generate(&w.env);
    assert!(w.engine.try_revoke_key(&stranger, &w.key).is_err());
    w.engine.revoke_key(&w.guardian, &w.key);
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + 600);
    w.c.challenge(&w.id);
    assert_eq!(w.prove("valid"), Err(Error::UnknownBankKey));
}

#[test]
fn o14_random_histories_conserve_tokens_and_settle_once() {
    let cases = ["valid", "valid", "forged", "third_party", "short_amount"];
    for seed in 1..=60u64 {
        let w = setup();
        let total = w.total();
        let mut r = seed;
        let mut next = || { r ^= r << 13; r ^= r >> 7; r ^= r << 17; r };
        let mut t = T_TAKE;
        let pick = cases[(next() % cases.len() as u64) as usize];
        for _ in 0..10 {
            t += [30u64, 600, 3600, 7300][(next() % 4) as usize];
            w.env.ledger().set_timestamp(t);
            let _ = match next() % 7 {
                0 => w.c.try_claim(&w.id, &w.hash(pick)).map(|_| ()).map_err(|_| ()),
                1 => w.c.try_confirm(&w.id).map(|_| ()).map_err(|_| ()),
                2 => w.c.try_challenge(&w.id).map(|_| ()).map_err(|_| ()),
                3 => w.prove(pick).map_err(|_| ()),
                4 => w.c.try_finalize(&w.id).map(|_| ()).map_err(|_| ()),
                _ => w.c.try_refund(&w.id).map(|_| ()).map_err(|_| ()),
            };
            assert_eq!(w.total(), total);
            let st = w.c.get(&w.id).status;
            if st == Status::Released || st == Status::Refunded {
                assert_eq!(w.t.balance(&w.c.address), 0);
            }
            // A receipt that fails the checks can never end with the buyer holding the escrow.
            if pick != "valid" && st == Status::Released {
                // only reachable through seller confirm or an unchallenged window
                assert!(w.t.balance(&w.buyer) >= AMT);
            }
        }
    }
}

#[test]
fn o15_untaken_order_refunds_only_after_deadline_and_cannot_be_taken_late() {
    let w = setup();
    let token = w.t.address.clone();
    w.env.ledger().set_timestamp(T_OPEN);
    let before = w.t.balance(&w.seller);
    let id2 = w.c.open(&w.seller, &token, &AMT, &150_000, &RAIL_SPEI, &commit_of(&w.env, "012180000000000111"), &DEADLINE, &false);
    assert_eq!(w.t.balance(&w.seller), before - AMT);
    w.env.ledger().set_timestamp(DEADLINE - 1);
    assert_eq!(w.c.try_refund(&id2), Err(Ok(Error::TooEarly)));
    w.env.ledger().set_timestamp(DEADLINE);
    let late = Address::generate(&w.env);
    assert_eq!(w.c.try_take(&id2, &late, &commit_of(&w.env, "x")), Err(Ok(Error::TooLate)));
    w.c.refund(&id2);
    assert_eq!(w.t.balance(&w.seller), before);
}

#[test]
fn o16_strict_mode_silent_seller_forces_reveal_false_claim_loses() {
    let w = setup_mode(true);
    let before = w.t.balance(&w.seller);
    w.claim("third_party"); // claims with a receipt that would fail
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1);
    assert_eq!(w.c.finalize(&w.id), Status::Challenged); // seller offline: no release
    assert_eq!(w.t.balance(&w.buyer), AMT - BOND); // nothing paid out
    assert_eq!(w.prove("third_party"), Err(Error::WrongPayer));
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1 + REVEAL + 1);
    assert_eq!(w.c.finalize(&w.id), Status::Refunded);
    assert_eq!(w.t.balance(&w.seller), before + AMT + BOND); // no challenge bond was posted
    assert_eq!(w.t.balance(&w.c.address), 0);
}

#[test]
fn o17_strict_mode_honest_buyer_reveals_and_is_paid() {
    let w = setup_mode(true);
    w.claim("valid");
    w.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1);
    assert_eq!(w.c.finalize(&w.id), Status::Challenged);
    assert_eq!(w.prove("valid"), Ok(()));
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT); // no challenge bond to win
    assert_eq!(w.t.balance(&w.c.address), 0);
}

#[test]
fn o18_strict_mode_seller_confirm_still_instant_and_private() {
    let w = setup_mode(true);
    w.claim("valid");
    w.c.confirm(&w.id);
    assert_eq!(w.t.balance(&w.buyer), 2 * AMT);
}

#[test]
fn o19_key_with_wrong_issuer_label_or_scheme_is_refused() {
    // The engine admin registers the same modulus as some other issuer / padding: the
    // escrow only accepts proofs labelled MX_BANXICO with the CEP scheme.
    let w = setup();
    let e = &w.env;
    let n = Bytes::from_slice(e, &hex(&jstr(&w.j, 0, "n")));
    let r2 = Bytes::from_slice(e, &hex(&jstr(&w.j, 0, "r2")));
    w.engine.revoke_key(&w.guardian, &w.key);
    let other_label = w.engine.propose_key(&pow_engine::RS512, &Symbol::new(e, "GB_BANK"), &n, &r2);
    w.claim("valid");
    let (m, s) = w.case("valid");
    let salt = BytesN::from_array(e, &SALT);
    assert_eq!(w.c.try_prove(&w.id, &other_label, &m, &s, &salt), Err(Ok(Error::UnknownBankKey)));
    // the refused attempt consumed nothing in the engine
    assert!(!w.engine.used(&w.c.address, &w.hash("valid")));
    let rs256 = w.engine.propose_key(&pow_engine::RS256, &Symbol::new(e, "MX_BANXICO"), &n, &r2);
    assert_eq!(w.c.try_prove(&w.id, &rs256, &m, &s, &salt), Err(Ok(Error::UnknownBankKey)));
    w.engine.revoke_key(&w.guardian, &other_label);
    let good = w.engine.propose_spei_key(&Symbol::new(e, "MX_BANXICO"), &n, &r2,
        &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    assert_eq!(w.c.try_prove(&w.id, &good, &m, &s, &salt), Ok(Ok(())));
}

#[test]
fn o20_a_receipt_used_by_another_app_still_proves_this_order() {
    // Nobody can spend this order's receipt in advance: another app's mark is its own.
    let w = setup();
    let (m, s) = w.case("valid");
    let other_app = Address::generate(&w.env);
    w.engine.consume(&other_app, &w.key, &m, &s);
    w.claim("valid");
    assert_eq!(w.prove("valid"), Ok(()));
    assert!(w.engine.used(&w.c.address, &w.hash("valid")));
    assert_eq!(w.prove("valid"), Err(Error::WrongState));
}

#[test]
fn o21_freshly_registered_key_cannot_be_used_before_the_delay() {
    let w = setup_full(false, 30 * 86_400);
    w.claim("valid");
    assert_eq!(w.prove("valid"), Err(Error::BankKeyNotActive));
}

#[test]
fn o22_valid_proof_under_another_scheme_is_refused() {
    // A secp256k1 key wrongly labelled MX_BANXICO signs the exact CEP bytes. The engine
    // says "valid ES256K"; the escrow must still refuse: only the CEP's RSA scheme counts.
    let w = setup();
    let e = &w.env;
    let k = std::fs::read_to_string("../../vectors/opt_k1.json").unwrap();
    let pubk = Bytes::from_slice(e, &hex(&jstr(&k, 0, "pub")));
    let sig = Bytes::from_slice(e, &hex(&jstr(&k, 0, "sig")));
    let ec = w.engine.propose_key(&pow_engine::ES256K, &Symbol::new(e, "MX_BANXICO"), &pubk, &Bytes::new(e));
    w.claim("valid");
    let (m, _) = w.case("valid");
    assert!(w.engine.try_verify(&ec, &m, &sig).is_ok());
    let salt = BytesN::from_array(e, &SALT);
    assert_eq!(w.c.try_prove(&w.id, &ec, &m, &sig, &salt), Err(Ok(Error::UnknownBankKey)));
}
