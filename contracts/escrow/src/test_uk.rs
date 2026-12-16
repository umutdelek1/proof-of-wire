#![cfg(test)]
//! UK rail (Faster Payments via Open Banking): bank-signed PS256 payment responses.
//! All vectors are synthetic (fake bank key, fake accounts): see ../make_uk_cases.py.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // bank times in the vectors are T_OPEN + 1800 (UTC)
const T_TAKE: u64 = T_OPEN + 60;
const DEADLINE: u64 = T_OPEN + 3600;
const T_CLAIM: u64 = T_OPEN + 2100;
const WINDOW: u64 = 7200;
const REVEAL: u64 = 3600;
const AMT: i128 = 300_0000000; // 300 USDC for £250.00
const BOND: i128 = AMT * 2000 / 10_000;
const CBOND: i128 = AMT * 200 / 10_000;
const PENCE: i128 = 25_000;
/// Fixed, so that receipts naming it can be signed in advance (vectors/gen/powref.py).
const HERE: &str = "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G";
const SALT: [u8; 32] = [5u8; 32];

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn jstr(j: &str, from: usize, key: &str) -> String {
    let k = std::format!("\"{}\": \"", key);
    let i = from + j[from..].find(&k).unwrap() + k.len();
    let e = j[i..].find('"').unwrap();
    j[i..i + e].into()
}
fn commit_of(env: &Env, acct: &str) -> BytesN<32> {
    let mut pre = Bytes::from_array(env, &SALT);
    pre.extend_from_slice(acct.as_bytes());
    env.crypto().sha256(&pre).to_bytes()
}

struct U {
    env: Env,
    c: PowEscrowClient<'static>,
    t: TokenClient<'static>,
    engine: pow_engine::PowEngineClient<'static>,
    seller: Address,
    buyer: Address,
    key: BytesN<32>,
    id: u64,
    j: String,
}

fn setup_rail(rail: u32) -> U {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T_OPEN - 10 * 86_400);
    let j = std::fs::read_to_string("../../vectors/uk_cases.json").unwrap();
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let (admin, guardian) = (Address::generate(&env), Address::generate(&env));
    let engine = pow_engine::PowEngineClient::new(&env, &env.register(pow_engine::PowEngine, (admin, guardian, verifier, 0u64)));
    let key = engine.propose_key(&pow_engine::PS256, &Symbol::new(&env, "GB_OB"),
                                 &Bytes::from_slice(&env, &hex(&jstr(&j, 0, "n"))), &Bytes::from_slice(&env, &hex(&jstr(&j, 0, "r2"))));
    let params = Params { engine: engine.address.clone(), issuer: Symbol::new(&env, "MX_BANXICO"), uk_issuer: Symbol::new(&env, "GB_OB"),
                          window: WINDOW, reveal: REVEAL, buyer_bond_bps: 2000, challenge_bond_bps: 200 };
    let c = PowEscrowClient::new(&env, &env.register_at(&Address::from_str(&env, HERE), PowEscrow, (params,)));
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let t = TokenClient::new(&env, &sac.address());
    let (seller, buyer) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &sac.address()).mint(&seller, &(10 * AMT));
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &AMT);
    env.ledger().set_timestamp(T_OPEN);
    let id = c.open(&seller, &sac.address(), &AMT, &PENCE, &rail, &commit_of(&env, &jstr(&j, 0, "seller")), &DEADLINE, &false);
    env.ledger().set_timestamp(T_TAKE);
    c.take(&id, &buyer, &commit_of(&env, &jstr(&j, 0, "buyer")));
    U { env, c, t, engine, seller, buyer, key, id, j }
}
fn setup() -> U {
    setup_rail(RAIL_FPS)
}

impl U {
    fn case(&self, name: &str) -> (Bytes, Bytes) {
        let at = self.j.find(&std::format!("\"{}\": {{", name)).unwrap();
        (Bytes::from_slice(&self.env, jstr(&self.j, at, "si").as_bytes()),
         Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, "sig"))))
    }
    fn claim_challenge(&self, msg: &Bytes) {
        self.env.ledger().set_timestamp(T_CLAIM);
        self.c.claim(&self.id, &self.env.crypto().sha256(msg).to_bytes());
        self.env.ledger().set_timestamp(T_CLAIM + 600);
        self.c.challenge(&self.id);
    }
    fn prove(&self, key: &BytesN<32>, m: &Bytes, s: &Bytes) -> Result<(), Error> {
        match self.c.try_prove(&self.id, key, m, s, &BytesN::from_array(&self.env, &SALT)) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            o => panic!("unexpected {:?}", o),
        }
    }
}

#[test]
fn u01_bank_signed_uk_payments_release_v3_v4_and_formatting_variants() {
    for name in ["v3_valid", "v4_get_valid", "pretty_valid", "offset_valid", "five_decimals_valid"] {
        let u = setup();
        let (m, s) = u.case(name);
        u.claim_challenge(&m);
        u.env.cost_estimate().budget().reset_default();
        assert_eq!(u.prove(&u.key, &m, &s), Ok(()), "{name}");
        let cpu = u.env.cost_estimate().budget().cpu_instruction_cost();
        std::println!("UK {name:20} prove cpu_insns={cpu}");
        assert!(cpu < 60_000_000);
        assert_eq!(u.t.balance(&u.buyer), AMT + AMT + CBOND, "{name}"); // tokens + own bond back + challenge bond
        assert_eq!(u.c.get(&u.id).status, Status::Released);
    }
}

#[test]
fn u02_every_wrong_uk_response_fails_and_seller_is_refunded() {
    for (name, err) in [
        ("pending", Error::NotSettled),
        ("v4_acsp", Error::NotSettled),
        ("rejected", Error::NotSettled),
        ("eur", Error::WrongAmount),
        ("short", Error::WrongAmount),
        ("fraction_pence", Error::WrongAmount),
        ("other_creditor", Error::WrongBeneficiary),
        ("third_party", Error::WrongPayer),
        ("no_debtor", Error::WrongPayer),
        ("debtor_conflict", Error::Malformed),
        ("wrong_ref", Error::MissingReference),
        ("ref_only_in_name", Error::MissingReference),
        ("charges_trap", Error::WrongAmount),
        ("injection_in_name", Error::WrongAmount),
        ("duplicate_amount", Error::Malformed),
        ("escaped_key", Error::Malformed),
        ("late", Error::PaymentTooLate),
        ("before_take", Error::PaymentBeforeTake),
        ("forged", Error::BadSignature),
        ("too_deep", Error::Malformed),
        ("legacy_unencoded", Error::Malformed),
        ("escaped_reference", Error::Malformed), // escaped bound fields are refused, not decoded
        ("trailing_garbage", Error::Malformed),
        ("bad_literal", Error::Malformed),
        ("control_char", Error::Malformed),
        ("ref_in_second_structured", Error::MissingReference), // only Structured[0] is the reference
    ] {
        let u = setup();
        let (m, s) = u.case(name);
        u.claim_challenge(&m);
        assert_eq!(u.prove(&u.key, &m, &s), Err(err), "{name}");
        u.env.ledger().set_timestamp(T_CLAIM + 600 + REVEAL + 1);
        assert_eq!(u.c.finalize(&u.id), Status::Refunded, "{name}");
        assert_eq!(u.t.balance(&u.seller), 10 * AMT + BOND, "{name}");
    }
}

#[test]
fn u03_uk_happy_path_needs_no_bank_document_on_chain() {
    let u = setup();
    let (m, _) = u.case("v3_valid");
    u.env.ledger().set_timestamp(T_CLAIM);
    u.c.claim(&u.id, &u.env.crypto().sha256(&m).to_bytes());
    u.env.ledger().set_timestamp(T_CLAIM + WINDOW + 1);
    assert_eq!(u.c.finalize(&u.id), Status::Released);
    assert_eq!(u.t.balance(&u.buyer), AMT + AMT);
}

#[test]
fn u04_a_receipt_from_one_rail_never_settles_the_other() {
    // A Mexican CEP revealed for a UK order, and a UK response revealed for a SPEI order.
    let u = setup();
    let opt = std::fs::read_to_string("../../vectors/opt_cases.json").unwrap();
    let at = opt.find("\"valid\": {").unwrap();
    let cep = Bytes::from_slice(&u.env, &hex(&jstr(&opt, at, "msg")));
    let cep_sig = Bytes::from_slice(&u.env, &hex(&jstr(&opt, at, "sig")));
    u.claim_challenge(&cep);
    assert_eq!(u.prove(&u.key, &cep, &cep_sig), Err(Error::Malformed));

    let u = setup_rail(RAIL_SPEI);
    let (m, s) = u.case("v3_valid");
    u.claim_challenge(&m);
    assert!(u.prove(&u.key, &m, &s).is_err());
    assert!(!u.engine.used(&u.c.address, &u.env.crypto().sha256(&m).to_bytes()));
}

#[test]
fn u05_only_gb_open_banking_ps256_keys_count_for_the_uk_rail() {
    let u = setup();
    let e = &u.env;
    let (m, s) = u.case("v3_valid");
    u.claim_challenge(&m);
    // the real (synthetic) bank key, but registered under another issuer label
    let rogue_n = Bytes::from_slice(e, &hex(&jstr(&u.j, 0, "rogue_n")));
    let rogue_r2 = Bytes::from_slice(e, &hex(&jstr(&u.j, 0, "rogue_r2")));
    let mx_label = u.engine.propose_key(&pow_engine::PS256, &Symbol::new(e, "MX_BANXICO"), &rogue_n, &rogue_r2);
    let (fm, fs) = u.case("forged"); // signed by the rogue key
    let _ = (fm, fs);
    assert_eq!(u.prove(&mx_label, &m, &s), Err(Error::BadSignature)); // wrong key for this signature
    let u2 = setup();
    let (fm, fs) = u2.case("forged");
    u2.claim_challenge(&fm);
    let mx = u2.engine.propose_key(&pow_engine::PS256, &Symbol::new(&u2.env, "MX_BANXICO"),
                                   &Bytes::from_slice(&u2.env, &hex(&jstr(&u2.j, 0, "rogue_n"))),
                                   &Bytes::from_slice(&u2.env, &hex(&jstr(&u2.j, 0, "rogue_r2"))));
    assert!(u2.engine.try_verify(&mx, &fm, &fs).is_ok()); // a valid signature...
    assert_eq!(u2.prove(&mx, &fm, &fs), Err(Error::UnknownBankKey)); // ...from a key not labelled GB_OB
    // same modulus as RS256 under GB_OB: PSS signature does not verify as v1.5
    let rs = u.engine.propose_key(&pow_engine::RS256, &Symbol::new(e, "GB_OB"),
                                  &Bytes::from_slice(e, &hex(&jstr(&u.j, 0, "n"))), &Bytes::from_slice(e, &hex(&jstr(&u.j, 0, "r2"))));
    assert_eq!(u.prove(&rs, &m, &s), Err(Error::BadSignature));
    assert_eq!(u.prove(&u.key, &m, &s), Ok(()));
}

#[test]
fn u06_a_response_used_by_another_app_still_proves_this_order() {
    let u = setup();
    let (m, s) = u.case("v3_valid");
    u.engine.consume(&Address::generate(&u.env), &u.key, &m, &s);
    u.claim_challenge(&m);
    assert_eq!(u.prove(&u.key, &m, &s), Ok(()));
}

#[test]
fn u07_bad_rail_rejected_at_open() {
    let u = setup();
    let token = u.t.address.clone();
    let r = u.c.try_open(&u.seller, &token, &AMT, &PENCE, &2, &commit_of(&u.env, "x"), &DEADLINE, &false);
    assert_eq!(r, Err(Ok(Error::InvalidParams)));
}

#[test]
fn u08_oversize_document_is_refused_cleanly() {
    let u = setup();
    let (_, s) = u.case("v3_valid");
    let big = Bytes::from_slice(&u.env, &[b'A'; 5000]);
    u.claim_challenge(&big);
    assert_eq!(u.prove(&u.key, &big, &s), Err(Error::Malformed));
}
