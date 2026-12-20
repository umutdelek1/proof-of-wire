#![cfg(test)]
//! Attacks from the two rounds of independent review on 16 Dec 2026, kept as tests.
//! `b..`: each one worked before the fixes and must fail now. `l..`: limits we accept and
//! document in the README; the test pins down exactly what happens.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // Mon 14 Dec 2026 11:00 Mexico City; deposits 11:30, payout 12:30
const T_MINT: u64 = T_OPEN + 2400;
const T_REDEEM: u64 = T_OPEN + 3600;
const T_PAYOUT: u64 = T_OPEN + 6000;
const SLA: u64 = 86_400;
/// Fixed, so that receipts naming them can be signed in advance (vectors/gen/powref.py).
const HERE: &str = "CAGP26GAF56RAAQTDVUXPB4EDNYFPCYR2UPLCW3VGXEYM7IXE3PTVNQN";
const ESCROW: &str = "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G";
const SALT: [u8; 32] = [7u8; 32];
const U: i128 = 100_000;
const RATE: i128 = 5_500;
const USDC: i128 = 10_000_000;
const RESERVE: &str = "012180000000000100";
const USER: &str = "012180000000000002";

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
    engine: pow_engine::PowEngineClient<'static>,
    admin: Address,
    guardian: Address,
    user: Address,
    acc: u64,
    key: BytesN<32>,
    j: String,
}
fn world() -> M {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(T_OPEN - 86_400);
    let j = std::fs::read_to_string("../../vectors/attack_cases.json").unwrap();
    let verifier = e.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let coin = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let usdc = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let (admin, guardian) = (Address::generate(&e), Address::generate(&e));
    let engine = pow_engine::PowEngineClient::new(&e, &e.register(pow_engine::PowEngine, (Address::generate(&e), guardian.clone(), verifier, 0u64)));
    let cfg = Config { sac: coin.clone(), bond_token: usdc.clone(), engine: engine.address.clone(), issuer: Symbol::new(&e, "MX_BANXICO"),
                       reserve_clabe: Bytes::from_slice(&e, RESERVE.as_bytes()), sla: SLA, rate: RATE, daily_cap: 400_000 };
    let c = PowMintClient::new(&e, &e.register_at(&Address::from_str(&e, HERE), PowMint, (admin.clone(), cfg)));
    StellarAssetClient::new(&e, &coin).set_admin(&c.address);
    let key = engine.propose_spei_key(&Symbol::new(&e, "MX_BANXICO"),
                                 &Bytes::from_slice(&e, &hex(&js(&j, 0, "mx_n"))), &Bytes::from_slice(&e, &hex(&js(&j, 0, "mx_r2"))),
                                 &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    StellarAssetClient::new(&e, &usdc).mint(&admin, &(100 * USDC));
    c.post_bond(&admin, &(100 * USDC));
    e.ledger().set_timestamp(T_OPEN);
    let user = Address::generate(&e);
    let acc = c.open_account(&user, &commit(&e, &BytesN::from_array(&e, &SALT), USER.as_bytes()));
    M { coin: TokenClient::new(&e, &coin), usdc: TokenClient::new(&e, &usdc), c, engine, admin, guardian, user, acc, key, j, e }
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
        self.e.ledger().set_timestamp(t)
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
    fn minted_and_redeemed(&self) -> u64 {
        self.at(T_MINT);
        self.mint("dep").unwrap();
        self.at(T_REDEEM);
        self.c.redeem(&self.acc, &(100_000 * U))
    }
}

/// The holder is the payee of the payout, so he can download its CEP and spend it first.
/// It changes nothing: the issuer still proves the payout.
#[test]
fn b01_holder_cannot_burn_the_payout_receipt() {
    let w = world();
    let rid = w.minted_and_redeemed();
    w.at(T_PAYOUT);
    let (m, s) = w.doc("payout");
    w.engine.consume(&w.user, &w.key, &m, &s);
    assert_eq!(w.payout(rid), Ok(()));
    w.at(T_REDEEM + SLA + GRACE + 1);
    assert_eq!(w.c.try_claim_default(&rid), Err(Ok(Error::AlreadySettled)));
    assert_eq!((w.usdc.balance(&w.user), w.c.halted()), (0, false));
}

/// Nobody can spoil a deposit receipt before it mints.
#[test]
fn b02_outsider_cannot_burn_a_deposit_receipt() {
    let w = world();
    w.at(T_MINT);
    let (m, s) = w.doc("dep");
    w.engine.consume(&Address::generate(&w.e), &w.key, &m, &s);
    assert_eq!(w.mint("dep"), Ok(150_000));
    assert_eq!(w.mint("dep"), Err(Error::CepAlreadyUsed));
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
}

/// A stolen admin key cannot empty the bond: a withdrawal is announced in public, and it always
/// leaves the floor behind. The floor is a tenth of the cover, not full protection.
#[test]
fn b03_admin_takes_only_what_is_above_the_floor_and_only_after_notice() {
    let w = world();
    w.at(T_MINT);
    w.mint("dep").unwrap();
    let thief = Address::generate(&w.e);
    let all = 100 * USDC;
    assert_eq!(w.c.try_withdraw_bond(&thief, &all), Err(Ok(Error::NoticeNotOver)));
    let x = w.c.announce_withdrawal(&all);
    assert!(x.from >= T_MINT + SLA + GRACE + NOTICE); // time to redeem, default and collect
    w.at(x.from);
    assert_eq!(w.c.try_withdraw_bond(&thief, &all), Err(Ok(Error::BondTooSmall)));
    let floor = w.c.bond_floor();
    assert_eq!(floor, 9_9000000); // a tenth of the cover for 1,500 MXN
    w.c.withdraw_bond(&thief, &(all - floor));
    assert!(w.c.try_redeem(&w.acc, &(15_000 * U)).is_ok()); // holders can still redeem in parts
    assert_eq!(w.mint("dep_second"), Err(Error::BondTooSmall)); // and nobody new is let in
}

/// Accepted limit: one deposit above the daily cap can never mint. The issuer must publish the
/// cap as the largest deposit (the web demo enforces it).
#[test]
fn l04_a_deposit_above_the_daily_cap_never_mints() {
    let w = world();
    for d in [0u64, 1, 30] {
        w.at(T_MINT + d * 86_400);
        assert_eq!(w.mint("dep_over_cap"), Err(Error::CapExceeded));
    }
}

/// An account the issuer cannot pay still forces a default, even for one centavo, so the issuer
/// must check the account before signing `open_account`. It can halt the mint once, not for ever.
#[test]
fn b05_one_unpayable_account_halts_the_mint_once() {
    let w = world();
    let griefer = Address::generate(&w.e);
    let acc2 = w.c.open_account(&griefer, &BytesN::from_array(&w.e, &[0xAB; 32])); // opens to nothing
    w.at(T_MINT);
    w.mint("dep").unwrap();
    w.coin.transfer(&w.user, &griefer, &(100 * U));
    let due = SLA + GRACE + 1;
    let default = |t: u64, pays: i128| {
        w.at(t);
        let rid = w.c.redeem(&acc2, &U);
        w.at(t + due);
        assert_eq!(w.c.claim_default(&rid), pays);
    };
    let t0 = T_REDEEM;
    default(t0, 6050); // 0.0006 USDC: one centavo plus the 10% penalty
    assert!(w.c.halted());
    // more defaults during the halt neither restart the clock nor stop `resume`
    default(t0 + 5 * 86_400, 5500); // the penalty is paid once
    w.c.redeem(&acc2, &U);
    w.at(t0 + due + NOTICE - 1);
    assert_eq!(w.c.try_resume(), Err(Ok(Error::NoticeNotOver)));
    w.at(t0 + due + NOTICE);
    w.c.resume();
    // and afterwards the same account cannot halt it again, nor cancel an announcement
    w.c.announce_withdrawal(&1);
    default(t0 + due + NOTICE, 5500);
    assert!(!w.c.halted() && w.c.announced().is_some());
    assert_eq!(w.mint("dep_second"), Ok(150_000));
}

/// An issuer who also sells USDC for pesos into the same CLABE: a payment that names an order
/// and a deposit does not mint, and neither does the receipt of the order alone.
#[test]
fn b06_one_payment_cannot_release_an_escrow_and_mint() {
    let w = world();
    let p = pow_escrow::Params { engine: w.engine.address.clone(), issuer: Symbol::new(&w.e, "MX_BANXICO"), uk_issuer: Symbol::new(&w.e, "GB_OB"),
                                 window: 7200, reveal: 3600, buyer_bond_bps: 2000, challenge_bond_bps: 200 };
    let esc = pow_escrow::PowEscrowClient::new(&w.e, &w.e.register_at(&Address::from_str(&w.e, ESCROW), pow_escrow::PowEscrow, (p,)));
    let usdc = StellarAssetClient::new(&w.e, &w.usdc.address);
    usdc.mint(&w.admin, &(80 * USDC));
    usdc.mint(&w.user, &(16 * USDC));
    let cm = |a: &str| commit(&w.e, &w.salt(), a.as_bytes());
    let id = esc.open(&w.admin, &w.usdc.address, &(80 * USDC), &150_000, &pow_escrow::RAIL_SPEI, &cm(RESERVE), &(T_OPEN + 3600), &false);
    esc.take(&id, &w.user, &cm(USER));
    w.at(T_MINT);
    esc.claim(&id, &w.e.crypto().sha256(&w.doc("byb_and_mnt").0).to_bytes());
    esc.confirm(&id); // the issuer saw the 1,500 MXN arrive
    assert_eq!(w.mint("byb_and_mnt"), Err(Error::MissingReference));
    assert_eq!(w.mint("byb_alone"), Err(Error::MissingReference));
    assert_eq!(w.coin.balance(&w.user), 0);
}

/// Accepted limit: if the guardian revokes the genuine bank key while a redemption is open,
/// the issuer cannot prove a payout it made.
#[test]
fn l07_revoking_the_real_key_turns_a_paid_redemption_into_a_default() {
    let w = world();
    let rid = w.minted_and_redeemed();
    w.at(T_PAYOUT);
    w.engine.revoke_key(&w.guardian, &w.key);
    assert_eq!(w.payout(rid), Err(Error::UnknownBankKey));
    w.at(T_REDEEM + SLA + GRACE + 1);
    w.c.claim_default(&rid);
    assert!(w.c.halted());
}

/// Same CEP rules as the escrow: the calendar date counts, and extra separators are refused.
#[test]
fn b08_evening_deposits_mint_the_same_day_and_shifted_fields_never() {
    let w = world();
    w.at(T_OPEN + 8 * 3600 + 300); // 19:05; the SPEI operation date is already tomorrow
    assert_eq!(w.mint("dep_evening"), Ok(150_000));
    assert_eq!(w.mint("dep_pipe"), Err(Error::Malformed)); // really moved 1.00 peso
    let good = std::format!("{}||", std::vec!["x"; 45].join("|"));
    let parse = |s: &str| Parsed::new(&Bytes::from_slice(&w.e, s.as_bytes())).is_ok();
    assert!(parse(&good));
    for bad in [std::format!("{good}|"), std::format!("{good} "), good[..good.len() - 1].into()] {
        assert!(!parse(&bad), "{bad}");
    }
}

/// A redemption landing just before a pending `mint` must not strand the deposit.
#[test]
fn b09_a_redemption_does_not_strand_a_deposit_on_its_way() {
    let w = world();
    w.at(T_MINT);
    w.mint("dep").unwrap();
    w.c.redeem(&w.acc, &(150_000 * U)); // 99 of the 100 USDC bond now covers this redemption
    assert_eq!(w.c.bond_floor(), 99 * USDC);
    assert_eq!(w.mint("dep_second"), Ok(150_000));
}

/// One transfer, its receipt signed twice under two certificate numbers: one mint.
#[test]
fn b10_a_receipt_signed_again_does_not_mint_again() {
    let w = world();
    w.at(T_MINT);
    assert_eq!(w.mint("dep"), Ok(150_000));
    assert_eq!(w.mint("dep_reissued"), Err(Error::CepAlreadyUsed));
    let w = world();
    w.at(T_MINT);
    assert_eq!(w.mint("dep_reissued"), Ok(150_000)); // control: either one is good on its own
    assert_eq!(w.mint("dep"), Err(Error::CepAlreadyUsed));
    assert_eq!(w.mint("dep_second"), Ok(150_000)); // another transfer, a minute later
}

/// Accepted limit: the bond is worth about a tenth of the circulation at its floor. If the admin
/// takes the rest after notice and the issuer then stops paying, holders recover that much.
#[test]
fn l10_at_the_floor_holders_recover_about_a_tenth() {
    let w = world();
    w.at(T_MINT);
    w.mint("dep").unwrap();
    let x = w.c.announce_withdrawal(&i128::MAX);
    w.at(x.from);
    w.c.withdraw_bond(&w.admin, &(100 * USDC - w.c.bond_floor()));
    let mut t = x.from;
    loop {
        let c = w.usdc.balance(&w.c.address) * 100 / (RATE * COVER_PCT);
        if c == 0 {
            break;
        }
        let rid = w.c.redeem(&w.acc, &(c * U));
        t += SLA + GRACE + 1;
        w.at(t);
        w.c.claim_default(&rid);
    }
    let (got, fair) = (w.usdc.balance(&w.user), 150_000 * RATE);
    assert!(got * 100 / fair == 11 || got * 100 / fair == 12);
}

/// Accepted limit: the bond is paid out first come, first served. A dishonest issuer can deposit
/// through a friend, redeem, not pay, and collect most of the bond without announcing anything.
/// (The same issuer also holds the peso reserve: holders trust it, the bond only deters.)
#[test]
fn l11_an_issuer_can_drain_the_bond_through_a_friend() {
    let w = world();
    w.at(T_MINT);
    w.mint("dep").unwrap(); // the friend's own 1,500 MXN, into the issuer's reserve
    let rid = w.c.redeem(&w.acc, &(150_000 * U));
    w.at(T_MINT + SLA + GRACE + 1);
    assert_eq!(w.c.claim_default(&rid), 90_7500000);
    assert_eq!(w.usdc.balance(&w.c.address), 9_2500000);
    assert!(w.c.halted()); // an account's first default does stop new deposits
}

// ------------------------------------------------- second look at the backend, 17 Dec 2026

/// The cap counted per calendar day, so a stolen bank key could mint it twice around midnight.
/// `fuzz::z01` found it; here it is in two receipts.
#[test]
fn b11_the_daily_cap_does_not_double_at_midnight() {
    let w = world();
    w.e.as_contract(&w.c.address, || {
        // 3,000 MXN minted at 23:59 UTC
        let h = (T_MINT / 86_400 * 86_400 + 86_399) / 3600;
        w.e.storage().persistent().set(&DataKey::Recent, &soroban_sdk::vec![&w.e, (h, 300_000i128)]);
    });
    w.at(T_MINT / 86_400 * 86_400 + 86_400 + 60); // two minutes later, a new UTC day
    assert_eq!(w.mint("dep"), Err(Error::CapExceeded));
    w.at(T_MINT / 86_400 * 86_400 + 2 * 86_400);
    assert_eq!(w.mint("dep"), Ok(150_000));
}

/// Settings a holder could not survive are refused at deployment.
#[test]
fn b12_a_mint_with_hopeless_settings_cannot_be_deployed() {
    let w = world();
    let good = w.c.config();
    let try_ = |c: Config| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.e.register(PowMint, (w.admin.clone(), c)))).is_ok();
    assert!(try_(good.clone()));
    let bad = [
        Config { bond_token: good.sac.clone(), ..good.clone() }, // a bond in the very token it backs
        Config { sla: MAX_SLA + 1, ..good.clone() },             // a deadline that never comes
        Config { bond_token: w.engine.address.clone(), ..good.clone() }, // not a Stellar asset
        Config { rate: i128::MAX, ..good.clone() },
        Config { daily_cap: 0, ..good.clone() },
    ];
    for (i, c) in bad.into_iter().enumerate() {
        assert!(!try_(c), "{i}");
    }
}

/// Holders and the issuer can follow every obligation without polling.
#[test]
fn b13_every_step_is_an_event() {
    use soroban_sdk::{testutils::Events as _, xdr::{ContractEventBody, ScVal}};
    let w = world();
    let name = || {
        let all = w.e.events().all().filter_by_contract(&w.c.address);
        let ContractEventBody::V0(b) = &all.events().last().expect("no event").body;
        match &b.topics[0] { ScVal::Symbol(s) => s.0.to_utf8_string_lossy(), o => panic!("{o:?}") }
    };
    w.at(T_MINT);
    w.mint("dep").unwrap();
    assert_eq!(name(), "minted");
    w.at(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    assert_eq!(name(), "redeemed");
    w.at(T_PAYOUT);
    w.payout(rid).unwrap();
    assert_eq!(name(), "paid_out");
    let rid = w.c.redeem(&w.acc, &(1_000 * U));
    w.c.announce_withdrawal(&1);
    assert_eq!(name(), "bond_exit_announced");
    w.at(T_PAYOUT + SLA + GRACE + 1);
    w.c.claim_default(&rid);
    assert_eq!(name(), "defaulted");
    w.at(T_PAYOUT + SLA + GRACE + 1 + NOTICE);
    w.c.resume();
    assert_eq!(name(), "resumed");
    w.c.post_bond(&w.admin, &0);
    assert_eq!(name(), "bond_posted");
}

#[test]
fn b14_keep_alive_pays_rent_for_the_contract() {
    use soroban_sdk::testutils::storage::Instance as _;
    let w = world();
    let ttl = || w.e.as_contract(&w.c.address, || (w.e.storage().instance().get_ttl(), w.e.storage().max_ttl()));
    let before = ttl().0;
    w.c.mock_auths(&[]).keep_alive();
    assert!(before < ttl().0 && ttl().0 >= ttl().1 - 1);
}

/// The issuer opening an account for itself signs once; asking one address twice always fails.
#[test]
fn b15_the_issuer_can_open_its_own_account() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let w = world();
    let admin: Address = w.e.as_contract(&w.c.address, || w.e.storage().instance().get(&DataKey::Admin).unwrap());
    let pc = BytesN::from_array(&w.e, &[9u8; 32]);
    let args: Vec<Val> = (admin.clone(), pc.clone()).into_val(&w.e);
    let inv = MockAuthInvoke { contract: &w.c.address, fn_name: "open_account", args, sub_invokes: &[] };
    assert!(w.c.mock_auths(&[MockAuth { address: &admin, invoke: &inv }]).try_open_account(&admin, &pc).is_ok());
}
