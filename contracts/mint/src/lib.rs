//! Proof-minted peso stablecoin ("oracle-free Secure Mint").
//!
//! This contract is the *only* admin of a Stellar Asset Contract (SAC). After the
//! issuer calls `set_admin(<this contract>)` and locks its classic issuer account
//! (master weight 0), the only way to create tokens is `mint`, and `mint` only works
//! with a bank-signed CEP proving that pesos arrived in the issuer's reserve
//! account, from the depositor's own KYC'd account, with the depositor's reference.
//! The amount minted is read from the signed CEP, never passed in by anyone.
//!
//! Redemption: the holder burns tokens; the issuer must pay the pesos by SPEI within
//! the SLA and prove it with the payout CEP. If it does not, the holder is paid from
//! the issuer's USDC bond and minting halts.
//!
//! The bond backs a part of the circulation, not all of it. Minting needs a tenth of the cover
//! for every token in circulation. The admin can take out only what is above `floor` (that tenth
//! plus full cover for open redemptions), and only after a public notice.
//!
//! What a stolen admin key can and cannot do is pinned down in `test.rs`.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ScErrorType, Address, Bytes, BytesN, Env, Executable,
    IntoVal, String, Symbol, Val, Vec,
};
use pow_reference::{names_only, Reference, DEPOSIT, PAYOUT};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 101,
    UnknownBankKey = 103,
    BankKeyNotActive = 104,
    BadSignature = 105,
    Malformed = 106,
    WrongBeneficiary = 107,
    WrongAmount = 108,
    MissingReference = 109,
    PaymentBeforeRequest = 110,
    PaymentInFuture = 111,
    CepAlreadyUsed = 112,
    PaymentTooLate = 113,
    SlaNotOver = 114,
    InvalidParams = 115,
    WrongPayer = 116,
    Halted = 117,
    BondTooSmall = 118,
    AlreadySettled = 119,
    NotAllowed = 120,
    CapExceeded = 121,
    /// No matching withdrawal announcement, or its notice (or the halt) is not over.
    NoticeNotOver = 122,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    /// The stablecoin's SAC; this contract must be its admin.
    pub sac: Address,
    /// USDC (or other) SAC the issuer's redemption bond is held in.
    pub bond_token: Address,
    /// PoW Engine: checks the bank's signature and keeps the shared one-use set.
    /// Bank keys live there, behind its delay and guardian: the stablecoin issuer
    /// itself cannot add a "bank".
    pub engine: Address,
    /// Issuer label the engine must report (e.g. MX_BANXICO).
    pub issuer: Symbol,
    /// The issuer's reserve CLABE (public: depositors pay into it).
    pub reserve_clabe: Bytes,
    /// Seconds the issuer has to pay a redemption.
    pub sla: u64,
    /// Bond-token units per peso centavo, set conservatively (see README).
    pub rate: i128,
    /// Most centavos that may be minted in any 24 hours: even a compromised bank key
    /// or verifier can only create this much before the guardian reacts.
    pub daily_cap: i128,
}

/// Mirror of PoW Engine's `Proof`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Proof {
    pub doc_hash: BytesN<32>,
    pub key_id: BytesN<32>,
    pub issuer: Symbol,
    pub scheme: u32,
}
const SCHEME_RS512: u32 = 0;

#[contracttype]
#[derive(Clone, Debug)]
pub struct Account {
    pub user: Address,
    /// sha256(salt || user's own CLABE): deposits must come from it, payouts go to it.
    pub payer_commit: BytesN<32>,
    pub opened_at: u64,
    /// A redemption to this account has defaulted before. It is still paid from the bond, but
    /// it cannot halt the mint a second time.
    pub defaulted: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Redemption {
    pub account: u64,
    pub centavos: i128,
    pub opened_at: u64,
    pub deadline: u64,
    pub settled: bool,
    pub defaulted: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    /// Centavos minted against proven reserve deposits.
    pub minted: i128,
    /// Centavos of redemptions proven paid by the issuer.
    pub paid_out: i128,
    /// Centavos burned and still awaiting payout.
    pub open: i128,
    /// Centavos burned whose payout defaulted and was covered by the bond.
    pub defaulted: i128,
}

/// A bond withdrawal the admin has announced.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Exit {
    pub amount: i128,
    pub from: u64,
    pub until: u64,
}

#[contractevent]
pub struct AccountOpened {
    #[topic]
    pub account: u64,
    #[topic]
    pub user: Address,
}
#[contractevent]
pub struct Minted {
    #[topic]
    pub account: u64,
    pub centavos: i128,
}
/// The issuer owes `centavos` pesos to this account, proven by `deadline`.
#[contractevent]
pub struct Redeemed {
    #[topic]
    pub rid: u64,
    #[topic]
    pub account: u64,
    pub centavos: i128,
    pub deadline: u64,
}
#[contractevent]
pub struct PaidOut {
    #[topic]
    pub rid: u64,
    pub centavos: i128,
}
#[contractevent]
pub struct Defaulted {
    #[topic]
    pub rid: u64,
    #[topic]
    pub account: u64,
    /// Bond-token units paid to the holder.
    pub paid: i128,
    /// Minting is halted after this default.
    pub halted: bool,
}
#[contractevent]
pub struct BondPosted {
    #[topic]
    pub from: Address,
    pub amount: i128,
}
#[contractevent]
pub struct BondExitAnnounced {
    pub amount: i128,
    pub from: u64,
    pub until: u64,
}
#[contractevent]
pub struct BondWithdrawn {
    #[topic]
    pub to: Address,
    pub amount: i128,
}
#[contractevent]
pub struct Resumed {}

#[contracttype]
enum DataKey {
    Admin,
    Cfg,
    NextAcc,
    NextRdm,
    /// Time minting halted.
    Halted,
    Stats,
    /// Announced bond withdrawal.
    Exit,
    /// Transfers already minted: hash of the CEP without its certificate number.
    Paid(BytesN<32>),
    Acc(u64),
    Rdm(u64),
    /// (hour, centavos minted in it) for the last 25 hours.
    Recent,
}

const MX_OFFSET: u64 = 6 * 3600;
const SKEW: u64 = 600;
const GRACE: u64 = 3600;
const MAX_MSG: usize = 2048;
const N_FIELDS: usize = 46;
/// Calendar date of the credit (field 2). Field 1 is the SPEI *operation* date, already the
/// next business day for a payment made in the evening.
const F_FECHA: usize = 4;
const F_HORA: usize = 5;
const F_CLABE_ORD: usize = 10;
const F_CLABE_BEN: usize = 15;
const F_CONCEPTO: usize = 17;
const F_MONTO: usize = 19;
const F_CERT: usize = 44;
/// SAC tokens have 7 decimals: 1 centavo = 10^5 units.
const UNITS_PER_CENTAVO: i128 = 100_000;
/// Redemptions must stay covered by the bond with this margin (percent).
const COVER_PCT: i128 = 120;
/// A holder receives the fair value plus this penalty (percent) the first time they are not
/// paid, and the fair value after that.
const PAYOUT_PCT: i128 = 110;
/// Share (percent) of the cover for the whole circulation that the bond must hold.
const FLOOR_PCT: i128 = 10;
/// Notice before a bond withdrawal, on top of the time one redemption takes to settle.
const NOTICE: u64 = 7 * 86_400;
const DAY: u32 = 17_280;
/// Longest SLA. Without a limit an issuer could set one that never ends, and never default.
const MAX_SLA: u64 = 30 * 86_400;

#[contract]
pub struct PowMint;

#[contractimpl]
impl PowMint {
    pub fn __constructor(env: Env, admin: Address, cfg: Config) {
        // The upper bounds keep every product below far from overflow.
        let ok = (1..=MAX_SLA).contains(&cfg.sla) && (1..=1_000_000_000_000).contains(&cfg.rate)
            && (1..=1_000_000_000_000_000).contains(&cfg.daily_cap) && cfg.reserve_clabe.len() == 18
            // Real Stellar assets, and a bond that is not the token it stands behind.
            && cfg.sac != cfg.bond_token
            && [&cfg.sac, &cfg.bond_token].iter().all(|t| t.executable() == Some(Executable::StellarAsset));
        if !ok {
            panic!("bad config");
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Cfg, &cfg);
        s.set(&DataKey::NextAcc, &1u64);
        s.set(&DataKey::NextRdm, &1u64);
        s.set(&DataKey::Stats, &Stats { minted: 0, paid_out: 0, open: 0, defaulted: 0 });
    }

    // ------------------------------------------------------------------ minting

    /// The issuer approves a KYC'd depositor (admin auth) and the depositor binds
    /// their Stellar address and their own bank account (user auth). Before signing, the
    /// issuer must check off-chain that `payer_commit` opens to an account it can pay: a
    /// redemption it cannot pay and prove is a default. The depositor writes
    /// `deposit_reference(id)` in the SPEI concepto.
    pub fn open_account(env: Env, user: Address, payer_commit: BytesN<32>) -> u64 {
        let admin = Self::admin(&env);
        admin.require_auth();
        // The network refuses a second signature request for one address in one call.
        if user != admin {
            user.require_auth();
        }
        let id: u64 = env.storage().instance().get(&DataKey::NextAcc).unwrap();
        env.storage().instance().set(&DataKey::NextAcc, &(id + 1));
        let k = DataKey::Acc(id);
        AccountOpened { account: id, user: user.clone() }.publish(&env);
        let acc = Account { user, payer_commit, opened_at: env.ledger().timestamp(), defaulted: false };
        env.storage().persistent().set(&k, &acc);
        bump(&env, &k);
        env.storage().instance().extend_ttl(DAY * 30, DAY * 60);
        id
    }

    /// Anyone may submit; tokens always go to the account's user, never to the
    /// submitter, so copying a pending CEP gains nothing. Returns centavos minted.
    pub fn mint(env: Env, account: u64, key_id: BytesN<32>, msg: Bytes, sig: Bytes, salt: BytesN<32>) -> Result<i128, Error> {
        if env.storage().instance().has(&DataKey::Halted) {
            return Err(Error::Halted);
        }
        let cfg = Self::cfg(&env);
        let acc: Account = env.storage().persistent().get(&DataKey::Acc(account)).ok_or(Error::NotFound)?;
        let p = Parsed::new(&msg)?;
        // Into the reserve, from the depositor's own account.
        if p.get(F_CLABE_BEN) != reserve(&cfg).as_slice() {
            return Err(Error::WrongBeneficiary);
        }
        if commit(&env, &salt, p.get(F_CLABE_ORD)) != acc.payer_commit {
            return Err(Error::WrongPayer);
        }
        if !names_only(&[p.get(F_CONCEPTO)], &Self::want(&env, DEPOSIT, account)) {
            return Err(Error::MissingReference);
        }
        let ts = cep_timestamp(p.get(F_FECHA), p.get(F_HORA))?;
        let now = env.ledger().timestamp();
        if ts + SKEW < acc.opened_at {
            return Err(Error::PaymentBeforeRequest);
        }
        if ts > now + SKEW {
            return Err(Error::PaymentInFuture);
        }
        // The amount comes from the signed CEP; nobody passes it in.
        let centavos = parse_centavos(p.get(F_MONTO))?;
        Self::verify(&env, &cfg, &key_id, &msg, &sig)?;
        // One transfer mints once, even if the bank signs its receipt again with a new certificate:
        // everything before the certificate number identifies the transfer.
        let paid = DataKey::Paid(env.crypto().sha256(&msg.slice(..p.s[F_CERT] as u32)).to_bytes());
        if env.storage().persistent().has(&paid) {
            return Err(Error::CepAlreadyUsed);
        }
        // No rent in advance: an archived mark still counts (the network will not run a call that
        // touches it without restoring it).
        env.storage().persistent().set(&paid, &account);
        // This hour and the 24 before it, so that no 24 hours ever hold more than the cap. A count
        // per calendar day would allow twice the cap around midnight.
        let (hour, mut sum) = (now / 3600, centavos);
        let mut recent: Vec<(u64, i128)> = Vec::new(&env);
        let before: Vec<(u64, i128)> = env.storage().persistent().get(&DataKey::Recent).unwrap_or(Vec::new(&env));
        let mut this_hour = centavos;
        for (h, v) in before.iter().filter(|(h, _)| h + 24 >= hour) {
            sum += v;
            if h == hour {
                this_hour += v;
            } else {
                recent.push_back((h, v));
            }
        }
        if sum > cfg.daily_cap {
            return Err(Error::CapExceeded);
        }
        recent.push_back((hour, this_hour));
        env.storage().persistent().set(&DataKey::Recent, &recent);

        let mut st = Self::stats(env.clone());
        st.minted += centavos;
        // No new tokens unless the bond already stands behind a tenth of the circulation. Open
        // redemptions do not count here: a holder redeeming must not strand a deposit on its way.
        if Self::bond(&env, &cfg) < backing(&cfg, &st) {
            return Err(Error::BondTooSmall);
        }
        env.storage().instance().set(&DataKey::Stats, &st);
        token::StellarAssetClient::new(&env, &cfg.sac).mint(&acc.user, &(centavos * UNITS_PER_CENTAVO));
        Minted { account, centavos }.publish(&env);
        Ok(centavos)
    }

    // --------------------------------------------------------------- redemption

    /// The holder burns `units` and asks for pesos to their registered account.
    /// Refused if the bond would no longer cover every open redemption.
    pub fn redeem(env: Env, account: u64, units: i128) -> Result<u64, Error> {
        let cfg = Self::cfg(&env);
        let acc: Account = env.storage().persistent().get(&DataKey::Acc(account)).ok_or(Error::NotFound)?;
        acc.user.require_auth();
        if units <= 0 || units % UNITS_PER_CENTAVO != 0 {
            return Err(Error::InvalidParams);
        }
        let centavos = units / UNITS_PER_CENTAVO;
        let mut st = Self::stats(env.clone());
        let bond = Self::bond(&env, &cfg);
        if cover(&cfg, st.open + centavos) > bond {
            return Err(Error::BondTooSmall);
        }
        token::TokenClient::new(&env, &cfg.sac).burn(&acc.user, &units);
        st.open += centavos;
        env.storage().instance().set(&DataKey::Stats, &st);

        let id: u64 = env.storage().instance().get(&DataKey::NextRdm).unwrap();
        env.storage().instance().set(&DataKey::NextRdm, &(id + 1));
        let now = env.ledger().timestamp();
        let k = DataKey::Rdm(id);
        env.storage().persistent().set(&k, &Redemption {
            account, centavos, opened_at: now, deadline: now + cfg.sla, settled: false, defaulted: false,
        });
        bump(&env, &k);
        Redeemed { rid: id, account, centavos, deadline: now + cfg.sla }.publish(&env);
        Ok(id)
    }

    /// The issuer (or anyone) proves the payout with the CEP of the SPEI transfer
    /// from the reserve to the holder's account, reference `payout_reference(rid)`.
    pub fn prove_payout(env: Env, rid: u64, key_id: BytesN<32>, msg: Bytes, sig: Bytes, salt: BytesN<32>) -> Result<(), Error> {
        let cfg = Self::cfg(&env);
        let k = DataKey::Rdm(rid);
        let mut r: Redemption = env.storage().persistent().get(&k).ok_or(Error::NotFound)?;
        if r.settled {
            return Err(Error::AlreadySettled);
        }
        let acc: Account = env.storage().persistent().get(&DataKey::Acc(r.account)).unwrap();
        let p = Parsed::new(&msg)?;
        if p.get(F_CLABE_ORD) != reserve(&cfg).as_slice() {
            return Err(Error::WrongPayer);
        }
        if commit(&env, &salt, p.get(F_CLABE_BEN)) != acc.payer_commit {
            return Err(Error::WrongBeneficiary);
        }
        if parse_centavos(p.get(F_MONTO))? != r.centavos {
            return Err(Error::WrongAmount);
        }
        if !names_only(&[p.get(F_CONCEPTO)], &Self::want(&env, PAYOUT, rid)) {
            return Err(Error::MissingReference);
        }
        let ts = cep_timestamp(p.get(F_FECHA), p.get(F_HORA))?;
        let now = env.ledger().timestamp();
        if ts + SKEW < r.opened_at {
            return Err(Error::PaymentBeforeRequest);
        }
        if ts > now + SKEW {
            return Err(Error::PaymentInFuture);
        }
        if ts > r.deadline + SKEW {
            return Err(Error::PaymentTooLate);
        }
        Self::verify(&env, &cfg, &key_id, &msg, &sig)?;

        r.settled = true;
        env.storage().persistent().set(&k, &r);
        let mut st = Self::stats(env.clone());
        st.open -= r.centavos;
        st.paid_out += r.centavos;
        env.storage().instance().set(&DataKey::Stats, &st);
        PaidOut { rid, centavos: r.centavos }.publish(&env);
        Ok(())
    }

    /// After SLA + grace with no payout proof, anyone can trigger this: the holder
    /// is paid from the bond and minting halts (see `resume`).
    pub fn claim_default(env: Env, rid: u64) -> Result<i128, Error> {
        let cfg = Self::cfg(&env);
        let k = DataKey::Rdm(rid);
        let mut r: Redemption = env.storage().persistent().get(&k).ok_or(Error::NotFound)?;
        if r.settled {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() <= r.deadline + GRACE {
            return Err(Error::SlaNotOver);
        }
        let ka = DataKey::Acc(r.account);
        let mut acc: Account = env.storage().persistent().get(&ka).unwrap();
        let bond = token::TokenClient::new(&env, &cfg.bond_token);
        // The penalty is paid once per account, so being impossible to pay is not a way to earn.
        let pct = if acc.defaulted { 100 } else { PAYOUT_PCT };
        let due = r.centavos * cfg.rate * pct / 100;
        let pay = core::cmp::min(due, bond.balance(&env.current_contract_address()));
        bond.transfer(&env.current_contract_address(), &acc.user, &pay);

        r.settled = true;
        r.defaulted = true;
        env.storage().persistent().set(&k, &r);
        let mut st = Self::stats(env.clone());
        st.open -= r.centavos;
        st.defaulted += r.centavos;
        env.storage().instance().set(&DataKey::Stats, &st);
        // An account's first default halts the mint. Later ones do not, or a holder the issuer
        // cannot pay could keep it halted for a centavo at a time.
        if !acc.defaulted {
            acc.defaulted = true;
            env.storage().persistent().set(&ka, &acc);
            if !Self::halted(env.clone()) {
                env.storage().instance().set(&DataKey::Halted, &env.ledger().timestamp());
                env.storage().instance().remove(&DataKey::Exit);
            }
        }
        Defaulted { rid, account: r.account, paid: pay, halted: Self::halted(env.clone()) }.publish(&env);
        Ok(pay)
    }

    // --------------------------------------------------------------------- bond

    pub fn post_bond(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let cfg = Self::cfg(&env);
        token::TokenClient::new(&env, &cfg.bond_token).transfer(&from, &env.current_contract_address(), &amount);
        BondPosted { from, amount }.publish(&env);
    }

    /// Admin: announce a withdrawal. It can be made only after the notice, which is longer than a
    /// redemption takes, and only during the week after it.
    pub fn announce_withdrawal(env: Env, amount: i128) -> Result<Exit, Error> {
        Self::admin(&env).require_auth();
        if amount <= 0 {
            return Err(Error::InvalidParams);
        }
        if env.storage().instance().has(&DataKey::Halted) {
            return Err(Error::Halted);
        }
        let from = env.ledger().timestamp() + Self::cfg(&env).sla + GRACE + NOTICE;
        let x = Exit { amount, from, until: from + NOTICE };
        env.storage().instance().set(&DataKey::Exit, &x);
        BondExitAnnounced { amount, from: x.from, until: x.until }.publish(&env);
        Ok(x)
    }

    /// Admin: make the announced withdrawal, once. Never while halted, never below the floor.
    pub fn withdraw_bond(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        Self::admin(&env).require_auth();
        let s = env.storage().instance();
        if s.has(&DataKey::Halted) {
            return Err(Error::Halted);
        }
        if amount <= 0 {
            return Err(Error::InvalidParams);
        }
        let x: Exit = s.get(&DataKey::Exit).ok_or(Error::NoticeNotOver)?;
        let now = env.ledger().timestamp();
        if now < x.from || now > x.until || amount > x.amount {
            return Err(Error::NoticeNotOver);
        }
        let cfg = Self::cfg(&env);
        if Self::bond(&env, &cfg) - amount < floor(&cfg, &Self::stats(env.clone())) {
            return Err(Error::BondTooSmall);
        }
        s.remove(&DataKey::Exit);
        token::TokenClient::new(&env, &cfg.bond_token).transfer(&env.current_contract_address(), &to, &amount);
        BondWithdrawn { to, amount }.publish(&env);
        Ok(())
    }

    /// Admin: minting may restart a week after it halted, if the bond is at or above the floor
    /// (which covers every open redemption in full). Minting still needs real deposits.
    pub fn resume(env: Env) -> Result<(), Error> {
        Self::admin(&env).require_auth();
        let s = env.storage().instance();
        let since: u64 = s.get(&DataKey::Halted).ok_or(Error::InvalidParams)?;
        let (cfg, st) = (Self::cfg(&env), Self::stats(env.clone()));
        if env.ledger().timestamp() < since + NOTICE {
            return Err(Error::NoticeNotOver);
        }
        if Self::bond(&env, &cfg) < floor(&cfg, &st) {
            return Err(Error::BondTooSmall);
        }
        s.remove(&DataKey::Halted);
        Resumed {}.publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------- views

    /// What a depositor writes in the SPEI concepto, and what the issuer writes in a payout.
    pub fn deposit_reference(env: Env, account: u64) -> String {
        String::from_bytes(&env, Self::want(&env, DEPOSIT, account).as_slice())
    }
    pub fn payout_reference(env: Env, rid: u64) -> String {
        String::from_bytes(&env, Self::want(&env, PAYOUT, rid).as_slice())
    }
    /// The announced bond withdrawal, if any.
    pub fn announced(env: Env) -> Option<Exit> {
        env.storage().instance().get(&DataKey::Exit)
    }
    /// The least the bond may hold right now.
    pub fn bond_floor(env: Env) -> i128 {
        floor(&Self::cfg(&env), &Self::stats(env.clone()))
    }

    /// What a holder should read before trusting this mint: reserve account, SLA, rate, cap, bond
    /// token and engine. None of it can change.
    pub fn config(env: Env) -> Config {
        Self::cfg(&env)
    }

    /// Anyone: pay this contract's rent as far ahead as the network allows.
    pub fn keep_alive(env: Env) {
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max - 1, max);
    }

    pub fn stats(env: Env) -> Stats {
        env.storage().instance().get(&DataKey::Stats).unwrap()
    }
    pub fn halted(env: Env) -> bool {
        env.storage().instance().has(&DataKey::Halted)
    }
    pub fn account(env: Env, id: u64) -> Result<Account, Error> {
        env.storage().persistent().get(&DataKey::Acc(id)).ok_or(Error::NotFound)
    }
    pub fn redemption(env: Env, id: u64) -> Result<Redemption, Error> {
        env.storage().persistent().get(&DataKey::Rdm(id)).ok_or(Error::NotFound)
    }

    // ---------------------------------------------------------------- internal

    fn admin(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }
    fn want(env: &Env, prefix: &[u8; 3], id: u64) -> Reference {
        Reference::new(env, &env.current_contract_address(), prefix, id)
    }
    fn bond(env: &Env, cfg: &Config) -> i128 {
        token::TokenClient::new(env, &cfg.bond_token).balance(&env.current_contract_address())
    }
    fn cfg(env: &Env) -> Config {
        env.storage().instance().get(&DataKey::Cfg).unwrap()
    }
    /// Signature, issuer key and the shared one-use rule, all in the engine
    /// (the expensive part, called after every cheap field check).
    fn verify(env: &Env, cfg: &Config, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes) -> Result<(), Error> {
        let args: Vec<Val> = (env.current_contract_address(), key_id.clone(), msg.clone(), sig.clone()).into_val(env);
        let proof = match env.try_invoke_contract::<Proof, soroban_sdk::Error>(&cfg.engine, &Symbol::new(env, "consume_spei"), args) {
            Ok(Ok(proof)) => proof,
            Err(Ok(err)) if err.is_type(ScErrorType::Contract) => {
                return Err(match err.get_code() {
                    1 | 9 => Error::UnknownBankKey,
                    2 => Error::BankKeyNotActive,
                    4 => Error::Malformed,
                    5 => Error::CepAlreadyUsed, // by this mint
                    _ => Error::BadSignature,
                })
            }
            _ => return Err(Error::BadSignature),
        };
        if proof.issuer != cfg.issuer || proof.scheme != SCHEME_RS512 {
            return Err(Error::UnknownBankKey);
        }
        Ok(())
    }
}

fn bump(env: &Env, k: &DataKey) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(k, max / 2, max);
}

fn reserve(cfg: &Config) -> [u8; 18] {
    let mut r = [0u8; 18];
    cfg.reserve_clabe.copy_into_slice(&mut r);
    r
}

fn commit(env: &Env, salt: &BytesN<32>, clabe: &[u8]) -> BytesN<32> {
    let mut pre = Bytes::from_array(env, &salt.to_array());
    pre.extend_from_slice(clabe);
    env.crypto().sha256(&pre).to_bytes()
}

/// Bond-token units needed to keep `open` centavos covered.
fn cover(cfg: &Config, open: i128) -> i128 {
    open * cfg.rate * COVER_PCT / 100
}

/// `FLOOR_PCT` percent of the cover for the tokens in circulation.
fn backing(cfg: &Config, st: &Stats) -> i128 {
    let circulating = st.minted - st.paid_out - st.open - st.defaulted;
    cover(cfg, circulating) * FLOOR_PCT / 100
}

/// What a withdrawal must leave behind: that share plus full cover for every open redemption.
fn floor(cfg: &Config, st: &Stats) -> i128 {
    cover(cfg, st.open) + backing(cfg, st)
}

struct Parsed {
    buf: [u8; MAX_MSG],
    s: [usize; N_FIELDS + 1],
}

impl Parsed {
    fn new(msg: &Bytes) -> Result<Parsed, Error> {
        let len = msg.len() as usize;
        if len == 0 || len > MAX_MSG {
            return Err(Error::Malformed);
        }
        let mut buf = [0u8; MAX_MSG];
        msg.copy_into_slice(&mut buf[..len]);
        // Exactly 46 separators, the last one ending the string, as in the public sample CEPs we checked. A '|' typed
        // into the payment concept would shift the fields after it, so extra ones are refused.
        let mut s = [0usize; N_FIELDS + 1];
        let mut k = 0;
        for i in 0..len {
            if buf[i] == b'|' {
                if k == N_FIELDS {
                    return Err(Error::Malformed);
                }
                k += 1;
                s[k] = i + 1;
            }
        }
        if k != N_FIELDS || s[k] != len {
            return Err(Error::Malformed);
        }
        Ok(Parsed { buf, s })
    }
    fn get(&self, i: usize) -> &[u8] {
        &self.buf[self.s[i]..self.s[i + 1] - 1]
    }
}

/// "1500.05" -> 150005. Exactly two decimals, digits only, positive.
fn parse_centavos(x: &[u8]) -> Result<i128, Error> {
    let n = x.len();
    if n < 4 || n > 16 || x[n - 3] != b'.' {
        return Err(Error::Malformed);
    }
    let mut v: i128 = 0;
    for (i, c) in x.iter().enumerate() {
        if i == n - 3 {
            continue;
        }
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        v = v * 10 + (c - b'0') as i128;
    }
    if v <= 0 {
        return Err(Error::Malformed);
    }
    Ok(v)
}

fn digits(x: &[u8]) -> Result<u64, Error> {
    let mut v = 0u64;
    for c in x {
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        v = v * 10 + (c - b'0') as u64;
    }
    Ok(v)
}

/// DDMMYYYY + HHMMSS in Mexico City time -> Unix seconds (UTC).
fn cep_timestamp(fecha: &[u8], hora: &[u8]) -> Result<u64, Error> {
    if fecha.len() != 8 || hora.len() != 6 {
        return Err(Error::Malformed);
    }
    let (d, m, y) = (digits(&fecha[0..2])?, digits(&fecha[2..4])?, digits(&fecha[4..8])?);
    let (hh, mm, ss) = (digits(&hora[0..2])?, digits(&hora[2..4])?, digits(&hora[4..6])?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || y < 2020 || hh > 23 || mm > 59 || ss > 59 {
        return Err(Error::Malformed);
    }
    let (y, m) = (y as i64 - if m <= 2 { 1 } else { 0 }, m as i64);
    let era = y / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = (era * 146097 + doe - 719468) as u64;
    Ok(days * 86400 + hh * 3600 + mm * 60 + ss + MX_OFFSET)
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod attacks;
#[cfg(test)]
mod fuzz;
#[cfg(test)]
mod edge;
