#![cfg(test)]
//! Attacks from the two rounds of independent review on 16 Dec 2026, kept as tests.
//! `a..`: each one took money before the fixes and must fail now. `l..`: limits we accept and
//! document in the README; the test pins down exactly what happens. `n..`: never worked.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // Mon 14 Dec 2026 11:00 Mexico City
const T_TAKE: u64 = T_OPEN + 60;
const DEADLINE: u64 = T_OPEN + 3600;
const T_CLAIM: u64 = T_OPEN + 2100; // 11:35; payments are at 11:30
const WINDOW: u64 = 7200;
const REVEAL: u64 = 3600;
const AMT: i128 = 100_0000000;
const BOND: i128 = AMT / 5;
const CBOND: i128 = AMT / 50;
/// Fixed, so that receipts naming them can be signed in advance (vectors/gen/powref.py).
const HERE: &str = "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G";
const THERE: &str = "CCMQ6FNNDSWOBCHYY2U7KINOZLZFBXHLYFLGALUZV44FSBIEL65RETD2";
const SALT: [u8; 32] = [9u8; 32];
const SELLER: &str = "012180000000000111";
const BUYER: &str = "646180000000000222";
const VICTIM: &str = "072180000000000333";
const UK_SELLER: &str = "UK.OBIE.SortCodeAccountNumber:40400411223344";
const UK_BUYER: &str = "UK.OBIE.SortCodeAccountNumber:20203099887766";
const MXN: i128 = 150_000;
const GBP: i128 = 25_000;

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

struct A {
    e: Env,
    c: PowEscrowClient<'static>,
    t: TokenClient<'static>,
    engine: pow_engine::PowEngineClient<'static>,
    guardian: Address,
    seller: Address,
    buyer: Address,
    mx: BytesN<32>,
    uk: BytesN<32>,
    j: serde_json::Value,
}

fn world(now: u64) -> A {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(now - 86_400);
    let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("../../vectors/attack_cases.json").unwrap()).unwrap();
    let verifier = e.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let guardian = Address::generate(&e);
    let engine = pow_engine::PowEngineClient::new(&e, &e.register(pow_engine::PowEngine, (Address::generate(&e), guardian.clone(), verifier, 0u64)));
    let b = |k: &str| Bytes::from_slice(&e, &hex(j[k].as_str().unwrap()));
    let mx = engine.propose_spei_key(&Symbol::new(&e, "MX_BANXICO"), &b("mx_n"), &b("mx_r2"),
        &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    let uk = engine.propose_key(&pow_engine::PS256, &Symbol::new(&e, "GB_OB"), &b("uk_n"), &b("uk_r2"));
    let sac = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let (seller, buyer) = (Address::generate(&e), Address::generate(&e));
    StellarAssetClient::new(&e, &sac).mint(&seller, &(10 * AMT));
    StellarAssetClient::new(&e, &sac).mint(&buyer, &AMT);
    let c = instance(&e, &engine.address, HERE);
    e.ledger().set_timestamp(now);
    A { t: TokenClient::new(&e, &sac), c, engine, guardian, seller, buyer, mx, uk, j, e }
}
fn instance(e: &Env, engine: &Address, at: &str) -> PowEscrowClient<'static> {
    let p = Params { engine: engine.clone(), issuer: Symbol::new(e, "MX_BANXICO"), uk_issuer: Symbol::new(e, "GB_OB"),
                     window: WINDOW, reveal: REVEAL, buyer_bond_bps: 2000, challenge_bond_bps: 200 };
    PowEscrowClient::new(e, &e.register_at(&Address::from_str(e, at), PowEscrow, (p,)))
}

impl A {
    fn cm(&self, acct: &str) -> BytesN<32> {
        commit(&self.e, &self.salt(), acct.as_bytes())
    }
    fn salt(&self) -> BytesN<32> {
        BytesN::from_array(&self.e, &SALT)
    }
    fn doc(&self, n: &str) -> (Bytes, Bytes) {
        let f = |k: &str| Bytes::from_slice(&self.e, &hex(self.j["cases"][n][k].as_str().unwrap()));
        (f("msg"), f("sig"))
    }
    fn h(&self, n: &str) -> BytesN<32> {
        self.e.crypto().sha256(&self.doc(n).0).to_bytes()
    }
    fn at(&self, t: u64) {
        self.e.ledger().set_timestamp(t)
    }
    fn open(&self, rail: u32, strict: bool, deadline: u64) -> u64 {
        let (acct, minor) = if rail == RAIL_SPEI { (SELLER, MXN) } else { (UK_SELLER, GBP) };
        self.c.open(&self.seller, &self.t.address, &AMT, &minor, &rail, &self.cm(acct), &deadline, &strict)
    }
    fn prove(&self, c: &PowEscrowClient, id: u64, key: &BytesN<32>, n: &str) -> Result<(), Error> {
        let (m, s) = self.doc(n);
        match c.try_prove(&id, key, &m, &s, &self.salt()) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            o => panic!("{o:?}"),
        }
    }
    /// Open, take and claim order on the SPEI rail with receipt `n`.
    fn claimed(&self, n: &str) -> u64 {
        let id = self.open(RAIL_SPEI, false, DEADLINE);
        self.at(T_TAKE);
        self.c.take(&id, &self.buyer, &self.cm(BUYER));
        self.at(T_CLAIM);
        self.c.claim(&id, &self.h(n));
        id
    }
    fn bal(&self, a: &Address) -> i128 {
        self.t.balance(a)
    }
}

// ---------------------------------------------------------------- closed attacks

/// The seller receives the pesos, downloads the CEP, and spends it in the engine with his own
/// address as the "app". That mark is his alone: the honest buyer still proves and wins.
#[test]
fn a01_seller_cannot_burn_the_buyers_receipt() {
    let w = world(T_OPEN);
    let id = w.claimed("plain");
    let (m, s) = w.doc("plain");
    w.engine.consume(&w.seller, &w.mx, &m, &s);
    w.c.challenge(&id);
    assert_eq!(w.prove(&w.c, id, &w.mx, "plain"), Ok(()));
    assert_eq!((w.bal(&w.seller), w.bal(&w.buyer)), (9 * AMT - CBOND, 2 * AMT + CBOND));
}

/// Order 1 of another genuine instance is not order 1 of this one: the references differ.
#[test]
fn a02_a_sham_order_on_another_instance_cannot_use_the_receipt() {
    let w = world(T_OPEN);
    let id = w.claimed("plain");
    let other = instance(&w.e, &w.engine.address, THERE);
    let sham = other.open(&w.seller, &w.t.address, &50, &MXN, &RAIL_SPEI, &w.cm(SELLER), &DEADLINE, &false);
    other.take(&sham, &w.seller, &w.cm(BUYER));
    other.claim(&sham, &w.h("plain"));
    assert_eq!(sham, id);
    assert_eq!(w.prove(&other, sham, &w.mx, "plain"), Err(Error::MissingReference));
    w.c.challenge(&id);
    assert_eq!(w.prove(&w.c, id, &w.mx, "plain"), Ok(()));
}

/// One payment whose concept names two orders pays for neither.
#[test]
fn a03_one_payment_cannot_name_two_orders() {
    let w = world(T_OPEN);
    let (o1, o2) = (w.claimed("two_refs"), w.claimed("two_refs"));
    for id in [o1, o2] {
        w.c.challenge(&id);
        assert_eq!(w.prove(&w.c, id, &w.mx, "two_refs"), Err(Error::MissingReference));
    }
    // a look-alike that a person would read as order 2 does not pass either
    let w = world(T_OPEN);
    let id = w.claimed("lookalike");
    assert_eq!(w.prove(&w.c, id, &w.mx, "lookalike"), Err(Error::MissingReference));
    // and the receipt of order 1, released without ever being shown, is worth nothing to order 2
    let w = world(T_OPEN);
    let (o1, o2) = (w.claimed("plain"), w.claimed("plain"));
    w.c.confirm(&o1);
    w.c.challenge(&o2);
    assert_eq!(w.prove(&w.c, o2, &w.mx, "plain"), Err(Error::MissingReference));
    w.at(T_CLAIM + REVEAL + 1);
    assert_eq!(w.c.finalize(&o2), Status::Refunded);
    assert_eq!(w.bal(&w.buyer), AMT + AMT - BOND); // bought once, lost the bond of the false claim
}

/// Same id on two instances: one ordinary payment counts on one of them only. (A deployer who
/// searches long enough can build a twin with the same tag, hence "use the published address".)
#[test]
fn a04_one_payment_counts_on_one_published_instance() {
    let w = world(T_OPEN);
    let b = instance(&w.e, &w.engine.address, THERE);
    assert!(w.c.reference(&1) != b.reference(&1));
    let o1 = w.claimed("plain");
    w.at(T_TAKE);
    let o2 = b.open(&w.seller, &w.t.address, &AMT, &MXN, &RAIL_SPEI, &w.cm(SELLER), &DEADLINE, &false);
    b.take(&o2, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);
    b.claim(&o2, &w.h("plain"));
    w.c.confirm(&o1);
    b.challenge(&o2);
    assert_eq!(w.prove(&b, o2, &w.mx, "plain"), Err(Error::MissingReference));
    // control: a payment that names the other instance is good there
    let w = world(T_OPEN);
    let b = instance(&w.e, &w.engine.address, THERE);
    let o = b.open(&w.seller, &w.t.address, &AMT, &MXN, &RAIL_SPEI, &w.cm(SELLER), &DEADLINE, &false);
    w.at(T_TAKE);
    b.take(&o, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);
    b.claim(&o, &w.h("other_instance"));
    assert_eq!(w.prove(&b, o, &w.mx, "other_instance"), Ok(()));
}

/// UK: a bank may sign a fresh document each time the payment is read (the JWS header carries
/// `iat`). Two documents, one payment, one reference: one order.
#[test]
fn a05_uk_two_documents_about_one_payment_prove_one_order() {
    let w = world(T_OPEN);
    assert!(w.h("uk_one_1") != w.h("uk_one_2"));
    for (d1, d2, first) in [("uk_one_1", "uk_one_2", Ok(())), ("uk_get_1", "uk_get_2", Err(Error::MissingReference))] {
        let w = world(T_OPEN);
        let (o1, o2) = (w.open(RAIL_FPS, false, DEADLINE), w.open(RAIL_FPS, false, DEADLINE));
        w.at(T_TAKE);
        w.c.take(&o1, &w.buyer, &w.cm(UK_BUYER));
        w.c.take(&o2, &w.buyer, &w.cm(UK_BUYER));
        w.at(T_CLAIM);
        w.c.claim(&o1, &w.h(d1));
        w.c.claim(&o2, &w.h(d2));
        w.c.challenge(&o1);
        w.c.challenge(&o2);
        assert_eq!(w.prove(&w.c, o1, &w.uk, d1), first);
        assert_eq!(w.prove(&w.c, o2, &w.uk, d2), Err(Error::MissingReference));
    }
}

/// UK: a second order named in the free text next to the reference refuses the payment.
#[test]
fn a18_uk_free_text_cannot_name_another_order() {
    for (doc, expect) in [("uk_free_text", Err(Error::MissingReference)), ("uk_free_text_ok", Ok(()))] {
        let w = world(T_OPEN);
        let id = w.open(RAIL_FPS, false, DEADLINE);
        w.at(T_TAKE);
        w.c.take(&id, &w.buyer, &w.cm(UK_BUYER));
        w.at(T_CLAIM);
        w.c.claim(&id, &w.h(doc));
        assert_eq!(w.prove(&w.c, id, &w.uk, doc), expect);
    }
}

/// A '|' inside the concept would shift the amount field. A CEP has exactly 46 separators.
#[test]
fn a06_extra_separators_are_refused() {
    let w = world(T_OPEN);
    let id = w.claimed("pipe_in_concepto"); // really moved 1.00 peso
    assert_eq!(w.prove(&w.c, id, &w.mx, "pipe_in_concepto"), Err(Error::Malformed));
    let good = std::format!("{}||", std::vec!["x"; 45].join("|"));
    let parse = |s: &str| Parsed::new(&Bytes::from_slice(&w.e, s.as_bytes())).is_ok();
    assert!(parse(&good));
    for bad in [std::format!("{good}|"), std::format!("{good} "), good[..good.len() - 1].into(), good.replacen('|', "", 1)] {
        assert!(!parse(&bad), "{bad}");
    }
}

/// Paid Friday 19:00: the SPEI operation date (field 3) is already Monday, the calendar date
/// (field 4) is Friday. The payment counts on the day it was made, and only then.
#[test]
fn a07_evening_payments_are_read_on_the_right_day() {
    let fri = 1_797_036_600; // Fri 11 Dec 2026 18:50 Mexico City
    for (start, expect) in [(fri, Ok(())), (fri + 3 * 86_400, Err(Error::PaymentBeforeTake))] {
        let w = world(start);
        let id = w.open(RAIL_SPEI, false, start + 4200);
        w.at(start + 60);
        w.c.take(&id, &w.buyer, &w.cm(BUYER));
        w.at(start + 900); // 19:05
        w.c.claim(&id, &w.h("friday_evening"));
        assert_eq!(w.prove(&w.c, id, &w.mx, "friday_evening"), expect);
    }
}

/// Accepted limit: the guardian is trusted not to revoke a genuine bank key. If it does while
/// a dispute is open, the honest buyer cannot prove and loses the bond.
#[test]
fn l08_revoking_the_real_key_decides_open_disputes() {
    let w = world(T_OPEN);
    let id = w.claimed("plain");
    w.c.challenge(&id);
    w.engine.revoke_key(&w.guardian, &w.mx);
    assert_eq!(w.prove(&w.c, id, &w.mx, "plain"), Err(Error::UnknownBankKey));
    w.at(T_CLAIM + REVEAL + 1);
    assert_eq!(w.c.finalize(&id), Status::Refunded);
    assert_eq!(w.bal(&w.buyer), AMT - BOND);
}

/// Accepted limit: the payer must be the account the buyer declared at `take`. Whose account
/// that really is, the contract cannot know.
#[test]
fn l09_the_payer_is_the_declared_account_not_a_verified_identity() {
    let w = world(T_OPEN);
    let id = w.claimed("victim_pays"); // declared BUYER, a third party paid
    assert_eq!(w.prove(&w.c, id, &w.mx, "victim_pays"), Err(Error::WrongPayer));
    let w = world(T_OPEN);
    let id = w.open(RAIL_SPEI, false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&id, &w.buyer, &w.cm(VICTIM)); // declared the third party's account in advance
    w.at(T_CLAIM);
    w.c.claim(&id, &w.h("victim_pays"));
    assert_eq!(w.prove(&w.c, id, &w.mx, "victim_pays"), Ok(()));
}

/// A deadline near u64::MAX made claim and refund overflow and locked the buyer's bond.
#[test]
fn a10_deadline_is_capped() {
    let w = world(T_OPEN);
    let open = |d: u64| w.c.try_open(&w.seller, &w.t.address, &AMT, &MXN, &RAIL_SPEI, &w.cm(SELLER), &d, &false);
    assert_eq!(open(u64::MAX), Err(Ok(Error::InvalidParams)));
    assert_eq!(open(T_OPEN + MAX_OPEN + 1), Err(Ok(Error::InvalidParams)));
    assert!(open(T_OPEN + MAX_OPEN).is_ok());
}

/// Confirming after a challenge costs the challenge bond, even if it lands before the proof.
/// Accepted limit: in strict mode silence forces the reveal, and nobody posts a bond.
#[test]
fn a11_confirming_after_a_challenge_costs_the_challenge_bond() {
    let w = world(T_OPEN);
    let id = w.claimed("plain");
    w.c.challenge(&id);
    w.c.confirm(&id);
    assert_eq!((w.bal(&w.seller), w.bal(&w.buyer), w.bal(&w.c.address)), (9 * AMT - CBOND, 2 * AMT + CBOND, 0));
}

/// Accepted limit: ACSC is settlement on the payer's side. Many banks never send more.
#[test]
fn l12_uk_payer_side_settlement_is_accepted() {
    let w = world(T_OPEN);
    let id = w.open(RAIL_FPS, false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&id, &w.buyer, &w.cm(UK_BUYER));
    w.at(T_CLAIM);
    w.c.claim(&id, &w.h("uk_acsc"));
    assert_eq!(w.prove(&w.c, id, &w.uk, "uk_acsc"), Ok(()));
}

/// A revoked issuer key can only be registered again with valid parameters.
#[test]
fn l13_invalid_rsa_parameters_cannot_register_a_revoked_key() {
    let w = world(T_OPEN);
    let (m, s) = w.doc("plain");
    assert!(w.engine.try_verify(&w.mx, &m, &s).is_ok());
    w.engine.revoke_key(&w.guardian, &w.mx);
    let n = Bytes::from_slice(&w.e, &hex(w.j["mx_n"].as_str().unwrap()));
    let mut bad = hex(w.j["mx_r2"].as_str().unwrap());
    bad[255] ^= 1;
    assert_eq!(
        w.engine.try_propose_key(&pow_engine::RS512, &Symbol::new(&w.e, "MX_BANXICO"), &n, &Bytes::from_slice(&w.e, &bad)),
        Err(Ok(pow_engine::Error::InvalidParams)),
    );
    assert_eq!(w.engine.try_verify(&w.mx, &m, &s), Err(Ok(pow_engine::Error::UnknownKey)));
}

#[test]
fn a17_payment_after_the_deadline_does_not_count() {
    // paid 11:30; a deadline of 11:20 with ten minutes of slack is the last that fits
    for (deadline, expect) in [(T_OPEN + 1200, Ok(())), (T_OPEN + 1199, Err(Error::PaymentTooLate))] {
        let w = world(T_OPEN);
        let id = w.open(RAIL_SPEI, false, deadline);
        w.at(T_TAKE);
        w.c.take(&id, &w.buyer, &w.cm(BUYER));
        w.at(T_CLAIM);
        w.c.claim(&id, &w.h("plain"));
        assert_eq!(w.prove(&w.c, id, &w.mx, "plain"), expect);
    }
}

/// Accepted limit: ten minutes of clock slack on each side of the window.
#[test]
fn l14_payment_up_to_ten_minutes_before_take_counts() {
    for (taken, expect) in [(T_OPEN + 1800 + 600, Ok(())), (T_OPEN + 1800 + 601, Err(Error::PaymentBeforeTake))] {
        let w = world(T_OPEN);
        let id = w.open(RAIL_SPEI, false, DEADLINE);
        w.at(taken);
        w.c.take(&id, &w.buyer, &w.cm(BUYER));
        w.c.claim(&id, &w.h("plain"));
        assert_eq!(w.prove(&w.c, id, &w.mx, "plain"), expect);
    }
}

// ------------------------------------------------------------- hostile tokens

#[contract]
pub struct BadToken;
/// Works today; nothing stops its author from changing what `transfer` does tomorrow.
#[contractimpl]
impl BadToken {
    pub fn give(env: Env, to: Address, v: i128) {
        env.storage().persistent().set(&to, &v);
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        let b = Self::balance(env.clone(), from.clone());
        env.storage().persistent().set(&from, &(b - amount));
        let b = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&to, &(b + amount));
    }
}

/// Fee-on-transfer, re-entrant or freezable-by-code tokens could leave the pool short or block a
/// challenge. Orders take Stellar assets only, whose contract is the network's own code.
#[test]
fn a15_only_stellar_assets_can_be_escrowed() {
    let w = world(T_OPEN);
    let open = |t: &Address| w.c.try_open(&w.seller, t, &1000, &MXN, &RAIL_SPEI, &w.cm(SELLER), &DEADLINE, &false);
    let own_code = w.e.register(BadToken, ());
    BadTokenClient::new(&w.e, &own_code).give(&w.seller, &1000);
    assert_eq!(open(&own_code), Err(Ok(Error::InvalidParams)));
    assert_eq!(open(&Address::generate(&w.e)), Err(Ok(Error::InvalidParams)));
    assert!(open(&w.t.address).is_ok());
}

// ------------------------------------------------------------ parser checks

fn b64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut o = String::new();
    for c in b.chunks(3) {
        let v = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..=c.len() {
            o.push(T[(v >> (18 - 6 * k)) as usize & 63] as char);
        }
    }
    o
}

/// Differential test against serde_json. Hostile payer text in names/remittance, then random
/// byte edits. Whenever the contract's parser accepts, serde_json must accept too and must
/// read the same amount, accounts, status and reference. No input may panic.
#[test]
fn n02_uk_parser_agrees_with_serde_json_on_hostile_and_mutated_input() {
    let mut r = 0x9E37_79B9_7F4A_7C15u64;
    let mut next = move || { r ^= r << 13; r ^= r >> 7; r ^= r << 17; r };
    let bits = ["\"", "\\", "\\\"", "\",\"Amount\":\"9.99\"", "}", "{", "]", "[", ",", ":", "Data", "Status", "ACSC", "BYB1", "\u{0}",
                "\n", "é", "\u{202e}", "Initiation", "\"}}", "null", "\\u0022", "/", " "];
    let frag = [b'"', b'\\', b'{', b'}', b'[', b']', b',', b':', b'0', b'.', b' ', b'-', b'n', 0u8, 0xff];
    let (mut accepted, mut mutated_ok, n) = (0u32, 0u32, 300_000);
    let env = Env::default();
    let want = Reference::new(&env, &Address::from_str(&env, HERE), pow_reference::ESCROW, 7);
    let mine = std::str::from_utf8(want.as_slice()).unwrap();
    for it in 0..n {
        let mut txt = || (0..next() % 7).map(|_| bits[(next() % bits.len() as u64) as usize]).collect::<String>();
        let (a, b, c) = (txt(), txt(), txt());
        let doc = serde_json::json!({"Data": {"Status": "ACCC", "StatusUpdateDateTime": "2026-12-14T17:30:00Z",
            "Debtor": {"SchemeName": "S", "Identification": "1", "Name": a},
            "Initiation": {"InstructedAmount": {"Amount": "250.00", "Currency": "GBP"},
                "CreditorAccount": {"SchemeName": "S", "Identification": "2", "Name": b},
                "RemittanceInformation": {"Unstructured": [c, {"x": [1, true, null]}], "Reference": mine}}}});
        let mut raw = serde_json::to_vec(&doc).unwrap();
        let edit = it % 3 != 0;
        if edit {
            for _ in 0..1 + next() % 3 {
                let i = (next() % raw.len() as u64) as usize;
                let f = frag[(next() % frag.len() as u64) as usize];
                match next() % 4 {
                    0 => raw[i] = f,
                    1 => raw.insert(i, f),
                    2 => { raw.remove(i); }
                    _ => { let j = (i + next() as usize % 40).min(raw.len()); let s = raw[i..j].to_vec(); let k = next() as usize % raw.len(); raw.splice(k..k, s); }
                }
            }
        }
        let si = std::format!("e30.{}", b64(&raw));
        let Ok(p) = uk::parse_for_test(si.as_bytes()) else { assert!(edit, "valid doc refused"); continue };
        accepted += 1;
        mutated_ok += edit as u32;
        let (mut x, mut y) = ([0u8; 128], [0u8; 128]);
        let (Ok(cn), Ok(dn)) = (p.creditor(&mut x), p.debtor(&mut y)) else { continue };
        // serde_json also refuses a few things we tolerate (bad escapes or bytes inside unbound text, "1-2" as a number)
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(&raw) else { assert!(edit); continue };
        let i = &v["Data"]["Initiation"];
        let acct = |o: &serde_json::Value| std::format!("{}:{}", o["SchemeName"].as_str().unwrap(), o["Identification"].as_str().unwrap());
        assert_eq!(std::str::from_utf8(&x[..cn]).unwrap(), acct(&i["CreditorAccount"]));
        assert_eq!(std::str::from_utf8(&y[..dn]).unwrap(), acct(&v["Data"]["Debtor"]));
        let am: f64 = i["InstructedAmount"]["Amount"].as_str().unwrap().parse().unwrap();
        assert_eq!(p.minor, (am * 100.0).round() as i128);
        assert_eq!(v["Data"]["Status"].as_str().unwrap(), "ACCC");
        if p.names_only(&want) == Ok(true) {
            assert!(i["RemittanceInformation"]["Reference"].as_str().unwrap().contains(mine));
        }
    }
    std::println!("n02: {n} documents, {accepted} accepted ({mutated_ok} after random edits), 0 disagreements, 0 panics");
}

/// Every key on the way to a field we read may appear once, whatever its value.
#[test]
fn a16_repeated_keys_on_bound_paths_are_refused() {
    let t = |s: &str| uk::parse_for_test(std::format!("e30.{}", b64(s.as_bytes())).as_bytes()).map(|p| p.minor);
    let ok = r#"{"Data":{"Status":"ACCC","StatusUpdateDateTime":"2026-12-14T17:30:00Z","X":1,"X":2,"Initiation":{"InstructedAmount":{"Amount":"250.00","Currency":"GBP"}}},"Meta":{}}"#;
    assert_eq!(t(ok), Ok(25_000)); // a repeated key we never read is the bank's business
    for (from, to) in [
        (r#""Status":"ACCC""#, r#""Status":"ACCC","Status":null"#),
        (r#""Status":"ACCC""#, r#""Status":7,"Status":"ACCC""#),
        (r#""X":1"#, r#""Initiation":{}"#),
        (r#""X":1"#, r#""Initiation":{"InstructedAmount":{"Amount":1}}"#),
        (r#""Amount":"250.00""#, r#""Amount":"250.00","Amount":"1.00""#),
        (r#""Meta":{}"#, r#""Data":{}"#),
    ] {
        assert_eq!(t(&ok.replacen(from, to, 1)), Err(Error::Malformed), "{to}");
    }
    // the same key under two different parents is fine
    assert_eq!(t(&ok.replace(r#""X":1"#, r#""Charges":{"Amount":"9.00","Currency":"EUR"}"#)), Ok(25_000));
}

#[test]
fn n03_spei_field_parsers() {
    for s in ["-1.00", "+1.00", "1,500.00", "1500,00", "1500.0", "1500", " 1500.00", "1e3.00", ".00", "1.500.00", "99999999999999.99"] {
        assert!(parse_minor(s.as_bytes()).is_err(), "{s}");
    }
    assert_eq!(parse_minor(b"0001500.00"), Ok(150_000));
    assert_eq!(parse_minor(b"9999999999999.99"), Ok(999_999_999_999_999));
}

// ------------------------------------------------- second look at the backend, 17 Dec 2026

/// Bonds are a percentage. On dust they rounded down to nothing, and a false claim or a false
/// challenge cost nothing.
#[test]
fn a19_orders_too_small_to_carry_a_bond_are_refused() {
    let w = world(T_OPEN);
    let open = |amt: i128| w.c.try_open(&w.seller, &w.t.address, &amt, &MXN, &RAIL_SPEI, &w.cm(SELLER), &DEADLINE, &false);
    for amt in [1, 4, 49, MAX_AMOUNT + 1, i128::MAX] {
        assert_eq!(open(amt), Err(Ok(Error::InvalidParams)), "{amt}");
    }
    assert!(open(50).is_ok()); // 2% of 50 is one unit
}

/// A seller has `WINDOW` seconds to answer a claim, so a claim must be something one can watch for.
#[test]
fn a20_every_step_is_an_event() {
    use soroban_sdk::{testutils::Events as _, xdr::{ContractEventBody, ScVal}};
    let w = world(T_OPEN);
    let name = || {
        let all = w.e.events().all().filter_by_contract(&w.c.address);
        let ContractEventBody::V0(b) = &all.events().last().expect("no event").body;
        match &b.topics[0] { ScVal::Symbol(s) => s.0.to_utf8_string_lossy(), o => panic!("{o:?}") }
    };
    let id = w.open(RAIL_SPEI, true, DEADLINE);
    assert_eq!(name(), "opened");
    w.at(T_TAKE);
    w.c.take(&id, &w.buyer, &w.cm(BUYER));
    assert_eq!(name(), "taken");
    w.at(T_CLAIM);
    w.c.claim(&id, &w.h("plain"));
    assert_eq!(name(), "claimed");
    w.at(T_CLAIM + WINDOW + 1);
    w.c.finalize(&id); // strict: silence counts as a challenge
    assert_eq!(name(), "challenged");
    w.prove(&w.c, id, &w.mx, "plain").unwrap();
    assert_eq!(name(), "released");
    let id = w.open(RAIL_SPEI, false, T_CLAIM + WINDOW + 2);
    w.at(T_CLAIM + WINDOW + 2);
    w.c.refund(&id);
    assert_eq!(name(), "refunded");
}

/// A seller who commits to one account and tells the buyer another keeps everything: the receipt is
/// genuine and proves a payment to somebody else. The buyer sees it before paying, with `pays_to`.
#[test]
fn l15_a_buyer_must_check_the_committed_account_before_paying() {
    let w = world(T_OPEN);
    let trap = w.c.open(&w.seller, &w.t.address, &AMT, &MXN, &RAIL_SPEI, &w.cm(VICTIM), &DEADLINE, &false);
    let b = |s: &str| Bytes::from_slice(&w.e, s.as_bytes());
    assert_eq!((w.c.pays_to(&trap, &b(SELLER), &w.salt()), w.c.pays_to(&trap, &b(VICTIM), &w.salt())), (false, true));
    assert_eq!(w.c.try_pays_to(&(trap + 1), &b(SELLER), &w.salt()), Err(Ok(Error::NotFound)));
    w.at(T_TAKE);
    w.c.take(&trap, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);
    w.c.claim(&trap, &w.h("plain"));
    w.c.challenge(&trap);
    assert_eq!(w.prove(&w.c, trap, &w.mx, "plain"), Err(Error::WrongBeneficiary));
}

/// A window or bond that overflows would lock every order, so such a contract cannot be deployed.
#[test]
fn a21_parameters_that_would_lock_orders_cannot_be_deployed() {
    let w = world(T_OPEN);
    let good = w.c.config();
    let try_ = |p: Params| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.e.register(PowEscrow, (p,)))).is_ok();
    assert!(try_(good.clone()));
    for p in [Params { window: u64::MAX, ..good.clone() }, Params { reveal: MAX_OPEN + 1, ..good.clone() }, Params { window: 0, ..good.clone() },
              Params { buyer_bond_bps: 10_001, ..good.clone() }, Params { challenge_bond_bps: i128::MAX, ..good.clone() }, Params { challenge_bond_bps: 0, ..good.clone() }] {
        assert!(!try_(p));
    }
}

#[test]
fn a22_keep_alive_pays_rent_for_the_contract() {
    use soroban_sdk::testutils::storage::Instance as _;
    let w = world(T_OPEN);
    let ttl = || w.e.as_contract(&w.c.address, || (w.e.storage().instance().get_ttl(), w.e.storage().max_ttl()));
    let before = ttl().0;
    w.c.mock_auths(&[]).keep_alive();
    assert!(before < ttl().0 && ttl().0 >= ttl().1 - 1);
}
