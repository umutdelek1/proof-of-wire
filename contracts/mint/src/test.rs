#![cfg(test)]
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::string::String;

const T_OPEN: u64 = 1_797_267_600; // 14 Dec 2026 11:00 Mexico City; deposit CEPs are 11:30–11:39
const T_MINT: u64 = T_OPEN + 2400; // 11:40
const T_REDEEM: u64 = T_OPEN + 3600; // 12:00; payout CEPs are 12:30
const T_PAYOUT: u64 = T_OPEN + 6000; // 12:40
/// Fixed, so that receipts naming it can be signed in advance (vectors/gen/powref.py).
const HERE: &str = "CAGP26GAF56RAAQTDVUXPB4EDNYFPCYR2UPLCW3VGXEYM7IXE3PTVNQN";
const SALT: [u8; 32] = [7u8; 32];
const U: i128 = 100_000; // token units per centavo
const RATE: i128 = 5_500; // USDC units (7 dp) per centavo ≈ 0.055 USDC per peso
const USDC: i128 = 10_000_000;
const WEEK: u64 = 7 * 86_400;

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
    c: PowMintClient<'static>,
    coin: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    usdc: TokenClient<'static>,
    admin: Address,
    guardian: Address,
    issuer: Address,
    user: Address,
    acc: u64,
    j: String,
    engine: pow_engine::PowEngineClient<'static>,
    key: BytesN<32>,
}

fn bytes(env: &Env, j: &str, key: &str) -> Bytes {
    Bytes::from_slice(env, &hex(&jstr(j, 0, key)))
}

fn setup(key_delay: u64, sla: u64, bond: i128) -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T_OPEN - 10 * 86_400);
    let j = std::fs::read_to_string("../../vectors/mint_cases.json").unwrap();
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());

    // The stablecoin: a classic Stellar asset whose SAC admin becomes the contract.
    let issuer = Address::generate(&env);
    let coin_sac = env.register_stellar_asset_contract_v2(issuer.clone());
    // The bond asset (USDC stand-in).
    let usdc_sac = env.register_stellar_asset_contract_v2(Address::generate(&env));

    let admin = Address::generate(&env);
    let guardian = Address::generate(&env);
    // PoW Engine, run by a separate operator (here: its own admin + guardian).
    let engine_admin = Address::generate(&env);
    let engine = pow_engine::PowEngineClient::new(&env, &env.register(pow_engine::PowEngine, (engine_admin, guardian.clone(), verifier, key_delay)));
    let cfg = Config {
        sac: coin_sac.address(),
        bond_token: usdc_sac.address(),
        engine: engine.address.clone(),
        issuer: Symbol::new(&env, "MX_BANXICO"),
        reserve_clabe: Bytes::from_slice(&env, jstr(&j, 0, "reserve_clabe").as_bytes()),
        sla,
        rate: RATE,
        daily_cap: 400_000, // 4,000 MXN per day in these tests
    };
    let id = env.register_at(&Address::from_str(&env, HERE), PowMint, (admin.clone(), cfg));
    let c = PowMintClient::new(&env, &id);
    let sac = StellarAssetClient::new(&env, &coin_sac.address());
    sac.set_admin(&id); // the issuer hands minting to the contract (then locks its account on-chain)

    let key = engine.propose_spei_key(&Symbol::new(&env, "MX_BANXICO"), &bytes(&env, &j, "n"), &bytes(&env, &j, "r2"),
        &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    if bond > 0 {
        StellarAssetClient::new(&env, &usdc_sac.address()).mint(&admin, &bond);
        c.post_bond(&admin, &bond);
    }
    env.ledger().set_timestamp(T_OPEN);
    let user = Address::generate(&env);
    let mut pre = Bytes::from_array(&env, &SALT);
    pre.extend_from_slice(jstr(&j, 0, "user_clabe").as_bytes());
    let acc = c.open_account(&user, &env.crypto().sha256(&pre).to_bytes());
    let coin = TokenClient::new(&env, &coin_sac.address());
    let usdc = TokenClient::new(&env, &usdc_sac.address());
    W { env, c, coin, sac, usdc, admin, guardian, issuer, user, acc, j, engine, key }
}

impl W {
    fn case(&self, name: &str) -> (Bytes, Bytes) {
        let at = self.j.find(&std::format!("\"{}\": {{", name)).unwrap();
        (Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, "msg"))),
         Bytes::from_slice(&self.env, &hex(&jstr(&self.j, at, "sig"))))
    }
    fn salt(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &SALT)
    }
    /// Key ids are public (sha256(scheme || modulus)): the prover names the key.
    fn key_for(&self, name: &str) -> BytesN<32> {
        if !name.contains("rogue") {
            return self.key.clone();
        }
        let mut pre = Bytes::from_array(&self.env, &pow_engine::RS512.to_be_bytes());
        pre.append(&bytes(&self.env, &self.j, "rogue_n"));
        self.env.crypto().sha256(&pre).to_bytes()
    }
    fn mint(&self, name: &str) -> Result<i128, Error> {
        let (m, s) = self.case(name);
        match self.c.try_mint(&self.acc, &self.key_for(name), &m, &s, &self.salt()) {
            Ok(Ok(v)) => Ok(v),
            Err(Ok(e)) => Err(e),
            other => panic!("unexpected {:?}", other),
        }
    }
    fn payout(&self, rid: u64, name: &str) -> Result<(), Error> {
        let (m, s) = self.case(name);
        match self.c.try_prove_payout(&rid, &self.key, &m, &s, &self.salt()) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(e)) => Err(e),
            other => panic!("unexpected {:?}", other),
        }
    }
    fn minted_ok(&self) -> i128 {
        self.env.ledger().set_timestamp(T_MINT);
        self.mint("dep_valid").unwrap()
    }
    /// Supply on chain == proven deposits − burned redemptions.
    fn assert_supply(&self, holders: &[&Address]) {
        let st = self.c.stats();
        let held: i128 = holders.iter().map(|a| self.coin.balance(a)).sum();
        assert_eq!(held, (st.minted - st.open - st.paid_out - st.defaulted) * U);
    }
}

// ------------------------------------------------------------------ minting

#[test]
fn m01_bank_proven_deposit_mints_exact_amount_without_any_privileged_signature() {
    let w = setup(0, 86_400, 100 * USDC);
    assert_eq!(w.sac.admin(), w.c.address);
    w.env.ledger().set_timestamp(T_MINT);
    w.env.set_auths(&[]); // no mocked signatures at all: the CEP is the only authority
    w.env.cost_estimate().budget().reset_default();
    assert_eq!(w.mint("dep_valid"), Ok(150_000));
    let cpu = w.env.cost_estimate().budget().cpu_instruction_cost();
    std::println!("mint() total cpu_insns = {cpu}");
    assert!(cpu < 100_000_000);
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
    w.assert_supply(&[&w.user]);
}

#[test]
fn m02_same_cep_never_mints_twice() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    assert_eq!(w.mint("dep_valid"), Err(Error::CepAlreadyUsed));
    assert_eq!(w.mint("dep_valid_second"), Ok(150_000)); // a genuinely new deposit does
    assert_eq!(w.coin.balance(&w.user), 300_000 * U);
}

#[test]
fn m03_issuer_and_admin_keys_cannot_mint_directly() {
    let w = setup(0, 86_400, 100 * USDC);
    let thief = Address::generate(&w.env);
    // Issuer key signs a direct SAC mint: refused, the admin is now the contract.
    let r = w.sac
        .mock_auths(&[MockAuth {
            address: &w.issuer,
            invoke: &MockAuthInvoke {
                contract: &w.sac.address,
                fn_name: "mint",
                args: (thief.clone(), 1_000_000i128).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_mint(&thief, &1_000_000);
    assert!(r.is_err());
    // Nobody's signature (admin, guardian, issuer) can mint without the contract.
    w.env.set_auths(&[]);
    assert!(w.sac.try_mint(&thief, &1_000_000).is_err());
    assert!(w.sac.try_set_admin(&thief).is_err());
    assert_eq!(w.coin.balance(&thief), 0);
}

#[test]
fn m04_money_not_into_the_reserve_mints_nothing() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_other_ben"), Err(Error::WrongBeneficiary));
    // A payout *from* the reserve cannot be passed off as a deposit.
    assert_eq!(w.mint("dep_outflow_as_deposit"), Err(Error::WrongBeneficiary));
}

#[test]
fn m05_third_party_payment_does_not_mint_triangulation() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_third_party"), Err(Error::WrongPayer));
}

#[test]
fn m06_forged_cep_rejected() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_forged"), Err(Error::BadSignature));
    assert_eq!(w.coin.balance(&w.user), 0);
}

#[test]
fn m07_other_accounts_reference_rejected() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_prefix_trap"), Err(Error::MissingReference));
}

#[test]
fn m08_deposit_older_than_account_rejected() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_old"), Err(Error::PaymentBeforeRequest));
}

#[test]
fn m09_amount_read_from_cep_to_the_centavo_and_strictly() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_centavos"), Ok(150_005));
    assert_eq!(w.coin.balance(&w.user), 150_005 * U);
    assert_eq!(w.mint("dep_bad_amount"), Err(Error::Malformed));
    assert_eq!(w.mint("dep_one_decimal"), Err(Error::Malformed));
    assert_eq!(w.mint("dep_no_dot"), Err(Error::Malformed));
    assert_eq!(w.coin.balance(&w.user), 150_005 * U);
}

#[test]
fn m10_stolen_engine_admin_key_registering_a_fake_bank_key_is_caught_by_delay_and_guardian() {
    // The issuer's own admin cannot add banks at all (PoW Mint has no such function).
    // Even the engine's admin key, if stolen, only gets a delayed key the guardian kills.
    let w = setup(WEEK, 86_400, 100 * USDC);
    // setup proposed the real key at T_OPEN-10d with a 7-day delay: active now.
    w.env.ledger().set_timestamp(T_OPEN + 60);
    let rogue = w.engine.propose_spei_key(&Symbol::new(&w.env, "MX_BANXICO"),
                                     &bytes(&w.env, &w.j, "rogue_n"), &bytes(&w.env, &w.j, "rogue_r2"),
                                     &pow_engine::SpeiKeyScope { bank_code: 12, valid_from: 0, valid_until: u64::MAX });
    assert_eq!(rogue, w.key_for("dep_rogue_cert"));
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_rogue_cert"), Err(Error::BankKeyNotActive));
    // A stranger cannot revoke; the guardian can, within the week.
    let stranger = Address::generate(&w.env);
    assert!(w.engine.try_revoke_key(&stranger, &rogue).is_err());
    w.engine.revoke_key(&w.guardian, &rogue);
    w.env.ledger().set_timestamp(T_MINT + WEEK + 1);
    assert_eq!(w.mint("dep_rogue_cert"), Err(Error::UnknownBankKey));
    assert_eq!(w.coin.balance(&w.user), 0);
}

#[test]
fn m11_whoever_submits_the_cep_tokens_go_to_the_account_owner() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    let relayer = Address::generate(&w.env);
    w.mint("dep_valid").unwrap(); // the call takes no recipient argument at all
    assert_eq!(w.coin.balance(&relayer), 0);
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
}

#[test]
fn m12_account_needs_issuer_kyc_approval_and_user_signature() {
    let w = setup(0, 86_400, 100 * USDC);
    let x = Address::generate(&w.env);
    let pc = BytesN::from_array(&w.env, &[1u8; 32]);
    let inv = MockAuthInvoke {
        contract: &w.c.address,
        fn_name: "open_account",
        args: (x.clone(), pc.clone()).into_val(&w.env),
        sub_invokes: &[],
    };
    let user_sig = MockAuth { address: &x, invoke: &inv };
    let admin_sig = MockAuth { address: &w.admin, invoke: &inv };
    // The user alone (no issuer KYC approval) cannot open an account...
    assert!(w.c.mock_auths(&[user_sig.clone()]).try_open_account(&x, &pc).is_err());
    // ...nor can the issuer alone bind someone else's address.
    assert!(w.c.mock_auths(&[admin_sig.clone()]).try_open_account(&x, &pc).is_err());
    // Both together can.
    assert!(w.c.mock_auths(&[admin_sig, user_sig]).try_open_account(&x, &pc).is_ok());
}

// --------------------------------------------------------------- redemption

#[test]
fn m13_redeem_burns_then_payout_cep_settles_it() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    assert_eq!(w.coin.balance(&w.user), 50_000 * U);
    w.assert_supply(&[&w.user]);
    w.env.ledger().set_timestamp(T_PAYOUT);
    w.env.set_auths(&[]);
    assert_eq!(w.payout(rid, "rdm_valid"), Ok(()));
    let st = w.c.stats();
    assert_eq!((st.minted, st.open, st.paid_out, st.defaulted), (150_000, 0, 100_000, 0));
    assert_eq!(w.c.try_claim_default(&rid), Err(Ok(Error::AlreadySettled)));
    w.assert_supply(&[&w.user]);
}

#[test]
fn m14_wrong_payout_proofs_rejected() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    w.env.ledger().set_timestamp(T_PAYOUT);
    assert_eq!(w.payout(rid, "rdm_wrong_amount"), Err(Error::WrongAmount));
    assert_eq!(w.payout(rid, "rdm_wrong_payee"), Err(Error::WrongBeneficiary));
    assert_eq!(w.payout(rid, "rdm_deposit_as_payout"), Err(Error::WrongPayer));
    assert_eq!(w.payout(rid, "dep_valid"), Err(Error::WrongPayer)); // a deposit is not a payout
    // A genuine reserve->user transfer that is not this redemption does not count.
    assert_eq!(w.payout(rid, "rdm_no_ref"), Err(Error::MissingReference));
    assert!(!w.c.redemption(&rid).settled);
}

#[test]
fn m15_unpaid_redemption_is_covered_by_bond_and_halts_minting() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    w.env.ledger().set_timestamp(T_REDEEM + 86_400 + 3_600);
    assert_eq!(w.c.try_claim_default(&rid), Err(Ok(Error::SlaNotOver)));
    w.env.ledger().set_timestamp(T_REDEEM + 86_400 + 3_601);
    w.env.set_auths(&[]); // anyone can trigger it
    let paid = w.c.claim_default(&rid);
    assert_eq!(paid, 100_000 * RATE * 110 / 100); // 60.5 USDC for 1000 MXN
    assert_eq!(w.usdc.balance(&w.user), paid);
    assert!(w.c.halted());
    assert_eq!(w.mint("dep_valid_second"), Err(Error::Halted));
    w.env.mock_all_auths();
    assert_eq!(w.c.try_withdraw_bond(&w.admin, &1), Err(Ok(Error::Halted)));
    assert_eq!(w.payout(rid, "rdm_valid"), Err(Error::AlreadySettled));
    w.assert_supply(&[&w.user]);
}

#[test]
fn m16_redemptions_beyond_bond_cover_refused_before_burning() {
    let w = setup(0, 86_400, 50 * USDC); // 1000 MXN needs 66 USDC of cover
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    assert_eq!(w.c.try_redeem(&w.acc, &(100_000 * U)), Err(Ok(Error::BondTooSmall)));
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
    assert!(w.c.try_redeem(&w.acc, &(50_000 * U)).is_ok()); // 33 USDC of cover: fine
}

#[test]
fn m17_bond_leaves_only_after_notice_and_never_below_the_floor() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    w.c.redeem(&w.acc, &(100_000 * U)); // open: 66 USDC; 500 MXN in circulation: 10% of 33 USDC
    assert_eq!(w.c.bond_floor(), 69_3000000);
    let take = |x: i128| w.c.try_withdraw_bond(&w.admin, &x);
    assert_eq!(take(1), Err(Ok(Error::NoticeNotOver))); // nothing announced
    assert_eq!(w.c.try_announce_withdrawal(&0), Err(Ok(Error::InvalidParams)));
    let x = w.c.announce_withdrawal(&(40 * USDC));
    assert_eq!(x, Exit { amount: 40 * USDC, from: T_REDEEM + 86_400 + GRACE + NOTICE, until: T_REDEEM + 86_400 + GRACE + 2 * NOTICE });
    assert_eq!(w.c.announced(), Some(x.clone()));
    w.env.ledger().set_timestamp(x.from - 1);
    assert_eq!(take(1), Err(Ok(Error::NoticeNotOver)));
    w.env.ledger().set_timestamp(x.until + 1);
    assert_eq!(take(1), Err(Ok(Error::NoticeNotOver))); // an old announcement cannot be kept in a drawer
    w.env.ledger().set_timestamp(x.from);
    assert_eq!(take(0), Err(Ok(Error::InvalidParams)));
    assert_eq!(take(40 * USDC + 1), Err(Ok(Error::NoticeNotOver))); // more than announced
    assert_eq!(take(30_7000001), Err(Ok(Error::BondTooSmall)));
    w.env.set_auths(&[]);
    assert!(take(30_7000000).is_err()); // everything in order except the admin's signature
    w.env.mock_all_auths();
    assert_eq!(take(30_7000000), Ok(Ok(())));
    assert_eq!(w.usdc.balance(&w.c.address), w.c.bond_floor());
    assert_eq!(take(1), Err(Ok(Error::NoticeNotOver))); // one announcement, one withdrawal
    w.env.set_auths(&[]);
    assert!(take(1).is_err() && w.c.try_announce_withdrawal(&1).is_err()); // admin only
}

#[test]
fn m25_no_minting_without_the_bond_behind_it() {
    let w = setup(0, 86_400, 9 * USDC); // 1,500 MXN needs a 9.90 USDC floor
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_valid"), Err(Error::BondTooSmall));
    assert_eq!(w.coin.balance(&w.user), 0);
    StellarAssetClient::new(&w.env, &w.usdc.address).mint(&w.admin, &9_000_000);
    w.c.post_bond(&w.admin, &9_000_000); // top up by 0.90: the same receipt now mints
    assert_eq!(w.mint("dep_valid"), Ok(150_000));
    assert_eq!(w.c.bond_floor(), 9_9000000);
}

#[test]
fn m26_a_halt_can_be_cured_but_not_rushed() {
    let w = setup(0, 86_400, 100 * USDC);
    assert_eq!(w.c.try_resume(), Err(Ok(Error::InvalidParams))); // nothing to resume
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let a = w.c.redeem(&w.acc, &(100_000 * U));
    w.c.announce_withdrawal(&USDC);
    let halt = T_REDEEM + 86_400 + GRACE + 1;
    w.env.ledger().set_timestamp(halt);
    w.c.claim_default(&a); // pays 60.5 USDC
    assert_eq!((w.c.halted(), w.c.announced()), (true, None));
    assert_eq!(w.c.try_announce_withdrawal(&USDC), Err(Ok(Error::Halted)));
    w.env.ledger().set_timestamp(halt + NOTICE - 1);
    assert_eq!(w.c.try_resume(), Err(Ok(Error::NoticeNotOver)));
    w.env.ledger().set_timestamp(halt + NOTICE);
    w.env.set_auths(&[]);
    assert!(w.c.try_resume().is_err()); // admin only
    w.env.mock_all_auths();
    w.c.resume();
    assert!(!w.c.halted());
    assert_eq!(w.mint("dep_valid_second"), Ok(150_000));
}

#[test]
fn m28_another_accounts_first_default_during_a_halt_keeps_the_first_clock() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    let other = Address::generate(&w.env);
    let acc2 = w.c.open_account(&other, &BytesN::from_array(&w.env, &[1; 32]));
    w.coin.transfer(&w.user, &other, &(1000 * U));
    w.env.ledger().set_timestamp(T_REDEEM);
    let (a, b) = (w.c.redeem(&w.acc, &U), w.c.redeem(&acc2, &U));
    let halt = T_REDEEM + 86_400 + GRACE + 1;
    w.env.ledger().set_timestamp(halt);
    w.c.claim_default(&a);
    w.env.ledger().set_timestamp(halt + NOTICE - 10);
    w.c.claim_default(&b);
    w.env.ledger().set_timestamp(halt + NOTICE);
    assert_eq!(w.c.try_resume(), Ok(Ok(())));
}

#[test]
fn m27_resume_needs_a_full_bond() {
    let w = setup(0, 86_400, 66 * USDC); // just covers 1,000 MXN
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let a = w.c.redeem(&w.acc, &(100_000 * U));
    w.env.ledger().set_timestamp(T_REDEEM + 86_400 + GRACE + 1);
    w.c.claim_default(&a); // 5.5 USDC left; 500 MXN in circulation needs 3.3
    assert_eq!(w.c.bond_floor(), 3_3000000);
    w.env.as_contract(&w.c.address, || {
        TokenClient::new(&w.env, &w.usdc.address).transfer(&w.c.address, &w.admin, &3_0000000); // simulate a thin bond
    });
    w.env.ledger().set_timestamp(T_REDEEM + 86_400 + GRACE + 1 + NOTICE);
    assert_eq!(w.c.try_resume(), Err(Ok(Error::BondTooSmall)));
    w.c.post_bond(&w.admin, &2_0000000);
    assert_eq!(w.c.try_resume(), Ok(Ok(())));
}

#[test]
fn m18_payout_after_the_sla_does_not_count() {
    let w = setup(0, 600, 100 * USDC); // 10-minute SLA: deadline 12:10, CEP at 12:30
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    w.env.ledger().set_timestamp(T_PAYOUT);
    assert_eq!(w.payout(rid, "rdm_valid"), Err(Error::PaymentTooLate));
}

#[test]
fn m19_only_the_holder_redeems_and_only_whole_centavos() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    assert_eq!(w.c.try_redeem(&w.acc, &(U + 1)), Err(Ok(Error::InvalidParams)));
    w.env.set_auths(&[]);
    assert!(w.c.try_redeem(&w.acc, &U).is_err());
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
}

#[test]
fn m20_random_histories_keep_supply_equal_to_proven_reserve_flows() {
    // Mix good and bad deposits, redemptions, payouts and defaults in random order;
    // after every step the token supply equals proven deposits minus burns, and the
    // bond always covers open redemptions until a default halts the issuer.
    for seed in 1..=40u64 {
        let w = setup(0, 86_400, 200 * USDC);
        let mut r = seed;
        let mut next = || { r ^= r << 13; r ^= r >> 7; r ^= r << 17; r };
        let mut open: std::vec::Vec<u64> = std::vec::Vec::new();
        let deps = ["dep_valid", "dep_valid_second", "dep_centavos", "dep_forged", "dep_third_party",
                    "dep_other_ben", "dep_rogue_cert", "dep_outflow_as_deposit"];
        let mut t = T_MINT;
        for _ in 0..12 {
            t += 60;
            w.env.ledger().set_timestamp(t);
            match next() % 4 {
                0 | 1 => { let _ = w.mint(deps[(next() % deps.len() as u64) as usize]); }
                2 => {
                    let bal = w.coin.balance(&w.user) / U;
                    if bal > 0 {
                        let amt = 1 + (next() as i128 % bal);
                        if let Ok(Ok(id)) = w.c.try_redeem(&w.acc, &(amt * U)) { open.push(id); }
                    }
                }
                _ => {
                    if let Some(id) = open.pop() {
                        w.env.ledger().set_timestamp(t + 86_400 + 3_601);
                        let _ = w.c.try_claim_default(&id);
                        w.env.ledger().set_timestamp(t);
                    }
                }
            }
            w.assert_supply(&[&w.user]);
            let st = w.c.stats();
            if !w.c.halted() {
                assert!(w.usdc.balance(&w.c.address) >= st.open * RATE * 120 / 100);
                assert!(w.usdc.balance(&w.c.address) >= w.c.bond_floor() || st.open > 0);
            }
            assert!(st.minted <= 150_000 + 150_000 + 150_005); // only the three genuine deposits ever mint
        }
    }
}

#[test]
fn m21_daily_cap_limits_what_any_key_compromise_could_mint() {
    let w = setup(0, 86_400, 100 * USDC);
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_valid"), Ok(150_000));
    assert_eq!(w.mint("dep_valid_second"), Ok(150_000));
    w.env.ledger().set_timestamp(T_MINT + 3_600); // later the same day
    assert_eq!(w.mint("dep_centavos"), Err(Error::CapExceeded)); // would reach 4,500.05 MXN
    assert_eq!(w.coin.balance(&w.user), 300_000 * U);
    w.env.ledger().set_timestamp(T_MINT + 86_400); // the same hour tomorrow still sees today's
    assert_eq!(w.mint("dep_centavos"), Err(Error::CapExceeded));
    w.env.ledger().set_timestamp(T_MINT + 25 * 3600);
    assert_eq!(w.mint("dep_centavos"), Ok(150_005));
}

#[test]
fn m22_one_receipt_mints_once_and_nobody_else_can_spend_it() {
    let w = setup(0, 86_400, 100 * USDC);
    let (m, s) = w.case("dep_valid");
    w.engine.consume(&Address::generate(&w.env), &w.key, &m, &s); // somebody else's mark
    w.env.ledger().set_timestamp(T_MINT);
    assert_eq!(w.mint("dep_valid"), Ok(150_000));
    assert!(w.engine.used(&w.c.address, &w.env.crypto().sha256(&m).to_bytes()));
    assert_eq!(w.mint("dep_valid"), Err(Error::CepAlreadyUsed));
    assert_eq!(w.coin.balance(&w.user), 150_000 * U);
}

#[test]
fn m23_only_banxico_labelled_rs512_proofs_mint() {
    let w = setup(0, 86_400, 100 * USDC);
    let e = &w.env;
    w.env.ledger().set_timestamp(T_MINT);
    let (m, _) = w.case("dep_valid");
    // a live key with another issuer label: its valid CEP signature is refused, nothing consumed
    let gb = w.engine.propose_key(&pow_engine::RS512, &Symbol::new(e, "GB_BANK"), &bytes(e, &w.j, "rogue_n"), &bytes(e, &w.j, "rogue_r2"));
    let (rm, rs) = w.case("dep_rogue_cert");
    assert!(w.engine.try_verify(&gb, &rm, &rs).is_ok());
    assert_eq!(w.c.try_mint(&w.acc, &gb, &rm, &rs, &w.salt()), Err(Ok(Error::UnknownBankKey)));
    assert!(!w.engine.used(&w.c.address, &e.crypto().sha256(&rm).to_bytes()));
    // a secp256k1 key mislabelled MX_BANXICO, validly signing the CEP bytes: refused
    let k = std::fs::read_to_string("../../vectors/mint_k1.json").unwrap();
    let ec = w.engine.propose_key(&pow_engine::ES256K, &Symbol::new(e, "MX_BANXICO"),
                                  &Bytes::from_slice(e, &hex(&jstr(&k, 0, "pub"))), &Bytes::new(e));
    let ecsig = Bytes::from_slice(e, &hex(&jstr(&k, 0, "sig")));
    assert!(w.engine.try_verify(&ec, &m, &ecsig).is_ok());
    assert_eq!(w.c.try_mint(&w.acc, &ec, &m, &ecsig, &w.salt()), Err(Ok(Error::UnknownBankKey)));
    assert_eq!(w.mint("dep_valid"), Ok(150_000));
}

#[test]
fn m24_payout_needs_a_genuine_unused_bank_signature() {
    let w = setup(0, 86_400, 100 * USDC);
    w.minted_ok();
    w.env.ledger().set_timestamp(T_REDEEM);
    let rid = w.c.redeem(&w.acc, &(100_000 * U));
    w.env.ledger().set_timestamp(T_PAYOUT);
    let (m, s) = w.case("rdm_valid");
    let mut bad = std::vec::Vec::new();
    for i in 0..s.len() { bad.push(s.get(i).unwrap()); }
    bad[17] ^= 1;
    let forged = Bytes::from_slice(&w.env, &bad);
    assert_eq!(w.c.try_prove_payout(&rid, &w.key, &m, &forged, &w.salt()), Err(Ok(Error::BadSignature)));
    // the holder cannot spoil the genuine payout receipt by spending it first
    w.engine.consume(&w.user, &w.key, &m, &s);
    assert_eq!(w.payout(rid, "rdm_valid"), Ok(()));
    assert_eq!(w.payout(rid, "rdm_valid"), Err(Error::AlreadySettled));
}
