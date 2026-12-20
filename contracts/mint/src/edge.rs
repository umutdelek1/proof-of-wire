#![cfg(test)]
//! Edge-case, error-code separation, and known-limit tests for `pow_mint` (E4, E7, E8).
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, IssuerFlags, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::InvokeError;
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // Mon 14 Dec 2026 11:00 Mexico City; deposits 11:30, payout 12:30
const T_MINT: u64 = T_OPEN + 2400;
const T_REDEEM: u64 = T_OPEN + 3600;
const SLA: u64 = 86_400;
const HERE: &str = "CAGP26GAF56RAAQTDVUXPB4EDNYFPCYR2UPLCW3VGXEYM7IXE3PTVNQN";
const SALT: [u8; 32] = [7u8; 32];
const U: i128 = 100_000;
const RATE: i128 = 5_500;
const USDC: i128 = 10_000_000;
const RESERVE: &str = "012180000000000100";
const SPEI_SCOPE: pow_engine::SpeiKeyScope = pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX };
const E4_SCOPE: pow_engine::SpeiKeyScope = pow_engine::SpeiKeyScope { bank_code: 646, ..SPEI_SCOPE };
const USER: &str = "012180000000000002";

// Deterministic RSA-2048 test key and RS512-signed deposit CEP dated "31022027" 11:30:00 MX for E4.
const E4_N_HEX: &str = "93d07f2e50a74bc530ce9ccb7346b176a4d8873b527b2e5cf4c0c57d298df2b767bb55c1543a75589d7da63d8189e1540d9afd7d8e9dd0abc64eb2b60dcad42fbfdb01366cb2a5e6279ab48bd8b25909dcbf7ac139c7e79507936de4bc9ccdcd3b3605fdc21606852a9316aadfa7350ef1655adcacdba06394881b4cde32642566be131933837197588106ce28c6b2fcdc042294613eb97f0b6c2cdd09ee4cbc1c0fcce6c80fc732b9a3749ca0923ac72b6c7ba215db9af7fb9842147f6b878c5d301bcde2608d94cfd351c380aa8295a2bd31e73df84605a4bb573c72cad475a60db096ee1327e66918d61351ca70c4fb90f709756d5959b5bd91d5934ba7a5";
const E4_R2_HEX: &str = "41f1cabcd2cf509eed1cb2e9c9f28b92760274babdd02dc2a9bb301db38cfb20fe7c0002b331020d0a59d9e4f8d7d90277c8b9e005fa04d8e6609c84bd522e01e489fb1271f7fc3c7a8d2317b6e4d39c0f0912645e72f9fa62e3851d0d98f15e883bbe765937a61a9b9c1697e67f11456d7aede212db806a9d05cc9db098a2a67879860e972f95b7f42b53b5e6078357a7c30c6bd9d0e83eef7825400b00305d4d5588d11cc519b3fc964a355507a1030ebebacddd994f80dc81708a0770131a73d3c9195400f7125407ff55c0ff924d7a2145adda9101694b3bc7d370ec961e53f095d97a64e68148f4892538ce6ac919af37ba37d13373bcb97c7513059223";
const E4_MNT_MSG: &str = "||30|31022027|31022027|113000|40012|BANCOA|ORDENANTE SINTETICO|40|012180000000000002|XAXX010101000|BANCOB|BENEFICIARIO SINTETICO|40|646180000000000100|XAXX010101000|DEPOSITO MNTDEAMIAZXQO1|0.00|1500.00|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|00000100000100099999||";
const E4_MNT_SIG_HEX: &str = "5835e0f0dca9c710b4b8699f1a87bf66fbaaf6fd9a40491add8c8ab6786e52416a825f466a23d6e647d655e2f0aa11e26dfb2bb3f048371d72d2150154603f9790f91c3640bb8cb6f0d7b39973ad1aec3050cbdf6f779a3f7383347f17e93cc6360116dadf441aa067d91961fa678febfb7de473e5be359a2f54e0414aa3e12c97bbe5f57ef3358b9a53bf2f16c1853956e322eb04d9cd620178d1759f42cfef14c82427620fe296886100d9cd9ff063b93228f58410af911111b1774390e9ee1ff67371c8bfd7219d65aecbf274bd00454641cad6be6d88d37e79ea9f397ba2e4af4cba92497d51c583f551c028ca599af6735cebb08ac26bb098104be4ae66";

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn js(j: &str, from: usize, key: &str) -> String {
    let k = std::format!("\"{key}\": \"");
    let i = from + j[from..].find(&k).unwrap() + k.len();
    j[i..i + j[i..].find('"').unwrap()].into()
}

struct M {
    e: Env,
    c: PowMintClient<'static>,
    coin: TokenClient<'static>,
    usdc: TokenClient<'static>,
    usdc_sac: StellarAssetClient<'static>,
    engine: pow_engine::PowEngineClient<'static>,
    user: Address,
    acc: u64,
    key: BytesN<32>,
    j: String,
}

fn world_at(open_ts: u64, bond_flags: &[IssuerFlags]) -> M {
    world_with_reserve(open_ts, bond_flags, RESERVE)
}

fn world_with_reserve(open_ts: u64, bond_flags: &[IssuerFlags], reserve: &str) -> M {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(open_ts - 86_400);
    let j = std::fs::read_to_string("../../vectors/attack_cases.json").unwrap();
    let verifier = e.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let coin = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let usdc_obj = e.register_stellar_asset_contract_v2(Address::generate(&e));
    for f in bond_flags {
        usdc_obj.issuer().set_flag(*f);
    }
    let usdc_addr = usdc_obj.address();
    let usdc_sac = StellarAssetClient::new(&e, &usdc_addr);
    let (admin, guardian) = (Address::generate(&e), Address::generate(&e));
    let engine = pow_engine::PowEngineClient::new(
        &e,
        &e.register(pow_engine::PowEngine, (Address::generate(&e), guardian, verifier, 0u64)),
    );
    let cfg = Config {
        sac: coin.clone(),
        bond_token: usdc_addr.clone(),
        engine: engine.address.clone(),
        issuer: Symbol::new(&e, "MX_BANXICO"),
        reserve_clabe: Bytes::from_slice(&e, reserve.as_bytes()),
        sla: SLA,
        rate: RATE,
        daily_cap: 400_000,
    };
    let c = PowMintClient::new(&e, &e.register_at(&Address::from_str(&e, HERE), PowMint, (admin.clone(), cfg)));
    StellarAssetClient::new(&e, &coin).set_admin(&c.address);
    let key = engine.propose_spei_key(
        &Symbol::new(&e, "MX_BANXICO"),
        &Bytes::from_slice(&e, &hex(&js(&j, 0, "mx_n"))),
        &Bytes::from_slice(&e, &hex(&js(&j, 0, "mx_r2"))),
        &SPEI_SCOPE,
    );
    usdc_sac.mint(&admin, &(100 * USDC));
    c.post_bond(&admin, &(100 * USDC));
    e.ledger().set_timestamp(open_ts);
    let user = Address::generate(&e);
    let acc = c.open_account(&user, &commit(&e, &BytesN::from_array(&e, &SALT), USER.as_bytes()));
    M { coin: TokenClient::new(&e, &coin), usdc: TokenClient::new(&e, &usdc_addr), usdc_sac, c, engine, user, acc, key, j, e }
}

impl M {
    fn doc(&self, n: &str) -> (Bytes, Bytes) {
        let at = self.j.find(&std::format!("\"{n}\": {{")).unwrap();
        (Bytes::from_slice(&self.e, &hex(&js(&self.j, at, "msg"))), Bytes::from_slice(&self.e, &hex(&js(&self.j, at, "sig"))))
    }
    fn salt(&self) -> BytesN<32> {
        BytesN::from_array(&self.e, &SALT)
    }
    fn at(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
    }
    fn mint(&self, n: &str) -> Result<i128, Error> {
        let (m, s) = self.doc(n);
        match self.c.try_mint(&self.acc, &self.key, &m, &s, &self.salt()) {
            Ok(Ok(v)) => Ok(v),
            Err(Ok(e)) => Err(e),
            o => panic!("{o:?}"),
        }
    }
    fn payout(&self, rid: u64) -> Result<(), Error> {
        let (m, s) = self.doc("payout");
        match self.c.try_prove_payout(&rid, &self.key, &m, &s, &self.salt()) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            o => panic!("{o:?}"),
        }
    }
}

/// E4 (Mint, known limit): Receipt dated "31022027" (31 February 2027) rolls over to 2027-03-03.
#[test]
fn known_limit_feb_31_accepted_as_march_3() {
    let ts_feb31 = cep_timestamp(b"31022027", b"113000");
    let ts_mar03 = cep_timestamp(b"03032027", b"113000");
    assert_eq!(ts_feb31, Ok(1_804_095_000));
    assert_eq!(ts_feb31, ts_mar03);

    // End-to-end: a bank-signed deposit CEP dated "31022027" mints when ledger time is 2027-03-03 11:40 MX.
    let mar03_1100 = 1_804_095_000 - 1800;
    let e4_reserve = "646180000000000100";
    let w = world_with_reserve(mar03_1100, &[], e4_reserve);
    let key = w.engine.propose_spei_key(
        &Symbol::new(&w.e, "MX_BANXICO"),
        &Bytes::from_slice(&w.e, &hex(E4_N_HEX)),
        &Bytes::from_slice(&w.e, &hex(E4_R2_HEX)),
        &E4_SCOPE,
    );
    let msg = Bytes::from_slice(&w.e, E4_MNT_MSG.as_bytes());
    let sig = Bytes::from_slice(&w.e, &hex(E4_MNT_SIG_HEX));
    w.at(mar03_1100 + 2400); // 2027-03-03 11:40 MX
    assert_eq!(w.c.try_mint(&w.acc, &key, &msg, &sig, &w.salt()), Ok(Ok(150_000)));
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);

    // On 2027-02-28 11:40 MX, "31022027" is parsed as 2027-03-03 and refused as PaymentInFuture (not Malformed).
    let feb28_1100 = cep_timestamp(b"28022027", b"110000").unwrap();
    let w2 = world_with_reserve(feb28_1100, &[], e4_reserve);
    let key2 = w2.engine.propose_spei_key(
        &Symbol::new(&w2.e, "MX_BANXICO"),
        &Bytes::from_slice(&w2.e, &hex(E4_N_HEX)),
        &Bytes::from_slice(&w2.e, &hex(E4_R2_HEX)),
        &E4_SCOPE,
    );
    let msg2 = Bytes::from_slice(&w2.e, E4_MNT_MSG.as_bytes());
    let sig2 = Bytes::from_slice(&w2.e, &hex(E4_MNT_SIG_HEX));
    w2.at(feb28_1100 + 2400);
    assert_eq!(w2.c.try_mint(&w2.acc, &key2, &msg2, &sig2, &w2.salt()), Err(Ok(Error::PaymentInFuture)));
}

/// E7 (known limit): Bond token with clawback enabled; bond issuer can reclaim the mint's bond tokens.
#[test]
fn known_limit_issuer_can_reclaim_bond_tokens() {
    // Sub-case A: full clawback (100% of the mint's bond balance clawed back -> 0 remains).
    let w = world_at(T_OPEN, &[IssuerFlags::RevocableFlag, IssuerFlags::ClawbackEnabledFlag]);
    w.at(T_MINT);
    w.mint("dep").unwrap();
    w.at(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U)); // due on first default: 60.5 USDC
    assert_eq!(w.c.stats().open, 100_000);
    assert_eq!(w.usdc.balance(&w.c.address), 100 * USDC);

    w.usdc_sac.clawback(&w.c.address, &(100 * USDC));
    assert_eq!(w.usdc.balance(&w.c.address), 0);

    w.at(T_REDEEM + SLA + GRACE + 1);
    let full_cb_res = w.c.try_claim_default(&rid);
    assert_eq!(full_cb_res, Ok(Ok(0)));
    assert_eq!(w.usdc.balance(&w.user), 0);
    let st = w.c.stats();
    assert_eq!(st.open, 0);
    assert_eq!(st.defaulted, 100_000);
    let r = w.c.redemption(&rid);
    assert!(r.settled && r.defaulted);
    assert!(w.c.halted());

    // Sub-case B: partial clawback (90 USDC clawed back, leaving 10 USDC < 60.5 USDC due).
    let w2 = world_at(T_OPEN, &[IssuerFlags::RevocableFlag, IssuerFlags::ClawbackEnabledFlag]);
    w2.at(T_MINT);
    w2.mint("dep").unwrap();
    w2.at(T_REDEEM);
    let rid2 = w2.c.redeem(&w2.acc, &(100_000 * U));
    w2.usdc_sac.clawback(&w2.c.address, &(90 * USDC));
    assert_eq!(w2.usdc.balance(&w2.c.address), 10 * USDC);

    w2.at(T_REDEEM + SLA + GRACE + 1);
    let paid = w2.c.claim_default(&rid2);
    assert_eq!(paid, 10 * USDC); // min(60.5 USDC, 10 USDC)
    assert_eq!(w2.usdc.balance(&w2.user), 10 * USDC);
    assert_eq!(w2.usdc.balance(&w2.c.address), 0);
    let st2 = w2.c.stats();
    assert_eq!(st2.open, 0);
    assert_eq!(st2.defaulted, 100_000);
    let r2 = w2.c.redemption(&rid2);
    assert!(r2.settled && r2.defaulted);
    assert!(w2.c.halted());
}

/// E8 (known limit): Payout receipt dated before redemption deadline, but claim_default fires after deadline + GRACE before prove_payout.
#[test]
fn known_limit_claim_default_blocks_late_submitted_payout_proof() {
    let w = world_at(T_OPEN, &[]);
    w.at(T_MINT);
    w.mint("dep").unwrap();
    w.at(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    let r_open = w.c.redemption(&rid);

    // Confirm the genuine payout receipt's timestamp is well before the redemption deadline.
    let (pm, _) = w.doc("payout");
    let parsed = Parsed::new(&pm).unwrap();
    let payout_ts = cep_timestamp(parsed.get(F_FECHA), parsed.get(F_HORA)).unwrap();
    assert!(payout_ts < r_open.deadline); // 12:30 < 12:00 + 24h

    // Nobody submits prove_payout before deadline + GRACE; claim_default is called at deadline + GRACE + 1.
    w.at(r_open.deadline + GRACE + 1);
    let default_res = w.c.try_claim_default(&rid);
    assert_eq!(default_res, Ok(Ok(100_000 * RATE * 110 / 100))); // 60.5 USDC paid from bond
    assert_eq!(w.usdc.balance(&w.user), 60_5000000);
    assert!(w.c.halted());
    let r_after_default = w.c.redemption(&rid);
    assert!(r_after_default.settled && r_after_default.defaulted);

    // Now submitting the genuine timely payout receipt fails with AlreadySettled (and does not consume it in engine).
    assert_eq!(w.payout(rid), Err(Error::AlreadySettled));
    assert!(!w.engine.used(&w.c.address, &w.e.crypto().sha256(&pm).to_bytes()));
    let st = w.c.stats();
    assert_eq!((st.minted, st.open, st.paid_out, st.defaulted), (150_000, 0, 0, 100_000));
}

/// Mint errors live in 101..=122 so SAC errors (1..=13) are never misread as PowMint errors.
#[test]
fn mint_error_codes_distinguished_from_sac_errors() {
    assert_eq!(Error::NotFound as u32, 101);
    assert_eq!(Error::UnknownBankKey as u32, 103);
    assert_eq!(Error::PaymentBeforeRequest as u32, 110);
    assert_eq!(Error::PaymentInFuture as u32, 111);
    assert_eq!(Error::PaymentTooLate as u32, 113);
    assert_eq!(Error::NoticeNotOver as u32, 122);

    // SAC BalanceError (10) on burn during redeem is distinct from PaymentBeforeRequest (110).
    let w = world_at(T_OPEN, &[IssuerFlags::RevocableFlag]);
    w.at(T_REDEEM);
    let redeem_res = w.c.try_redeem(&w.acc, &U);
    assert_eq!(redeem_res, Err(Err(InvokeError::Contract(10))));
    assert_ne!(redeem_res, Err(Ok(Error::PaymentBeforeRequest)));

    // SAC BalanceDeauthorizedError (11) on claim_default is distinct from PaymentInFuture (111).
    w.at(T_MINT);
    w.mint("dep").unwrap();
    w.at(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    w.usdc_sac.set_authorized(&w.user, &false);
    w.at(T_REDEEM + SLA + GRACE + 1);
    let def_res = w.c.try_claim_default(&rid);
    assert_eq!(def_res, Err(Err(InvokeError::Contract(11))));
    assert_ne!(def_res, Err(Ok(Error::PaymentInFuture)));
}
