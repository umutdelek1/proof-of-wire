//! Proof-minted peso stablecoin ("oracle-free Secure Mint").
//!
//! This contract is the *only* admin of a Stellar Asset Contract (SAC). After the
//! issuer calls `set_admin(<this contract>)` and locks its classic issuer account
//! (master weight 0), the only way to create tokens is `mint`, and `mint` only works
//! with a Banxico-signed CEP proving that pesos arrived in the issuer's reserve
//! account, from the depositor's own KYC'd account, with the depositor's reference.
//! The amount minted is read from the signed CEP, never passed in by anyone.
//!
//! Redemption: the holder burns tokens; the issuer must pay the pesos by SPEI within
//! the SLA and prove it with the payout CEP. If it does not, the holder is paid from
//! the issuer's USDC bond and minting halts for good.
//!
//! What a stolen admin key can and cannot do is pinned down in `test.rs`.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, xdr::ScErrorType, Address, Bytes, BytesN, Env,
    IntoVal, Symbol, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    UnknownBankKey = 3,
    BankKeyNotActive = 4,
    BadSignature = 5,
    Malformed = 6,
    WrongBeneficiary = 7,
    WrongAmount = 8,
    MissingReference = 9,
    PaymentBeforeRequest = 10,
    PaymentInFuture = 11,
    CepAlreadyUsed = 12,
    PaymentTooLate = 13,
    SlaNotOver = 14,
    InvalidParams = 15,
    WrongPayer = 16,
    Halted = 17,
    BondTooSmall = 18,
    AlreadySettled = 19,
    NotAllowed = 20,
    CapExceeded = 21,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    /// The stablecoin's SAC; this contract must be its admin.
    pub sac: Address,
    /// USDC (or other) SAC the issuer's redemption bond is held in.
    pub bond_token: Address,
    /// PoW Engine: checks the Banxico signature and keeps the shared one-use set.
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
    /// Most centavos that may be minted per UTC day: even a compromised bank key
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

#[contracttype]
enum DataKey {
    Admin,
    Cfg,
    NextAcc,
    NextRdm,
    Halted,
    Stats,
    Acc(u64),
    Rdm(u64),
    Day(u64),
}

const MX_OFFSET: u64 = 6 * 3600;
const SKEW: u64 = 600;
const GRACE: u64 = 3600;
const MAX_MSG: usize = 2048;
const N_FIELDS: usize = 46;
const F_FECHA: usize = 3;
const F_HORA: usize = 5;
const F_CLABE_ORD: usize = 10;
const F_CLABE_BEN: usize = 15;
const F_CONCEPTO: usize = 17;
const F_MONTO: usize = 19;
/// SAC tokens have 7 decimals: 1 centavo = 10^5 units.
const UNITS_PER_CENTAVO: i128 = 100_000;
/// Redemptions must stay covered by the bond with this margin (percent).
const COVER_PCT: i128 = 120;
/// A defaulted holder receives the fair value plus this penalty (percent).
const PAYOUT_PCT: i128 = 110;
const DAY: u32 = 17_280;

#[contract]
pub struct PowMint;

#[contractimpl]
impl PowMint {
    pub fn __constructor(env: Env, admin: Address, cfg: Config) {
        if cfg.sla == 0 || cfg.rate <= 0 || cfg.daily_cap <= 0 || cfg.reserve_clabe.len() != 18 {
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
    /// their Stellar address and their own bank account (user auth). The returned
    /// id is the reference `MNT<id>` the depositor writes in the SPEI concepto.
    pub fn open_account(env: Env, user: Address, payer_commit: BytesN<32>) -> u64 {
        Self::admin(&env).require_auth();
        user.require_auth();
        let id: u64 = env.storage().instance().get(&DataKey::NextAcc).unwrap();
        env.storage().instance().set(&DataKey::NextAcc, &(id + 1));
        let k = DataKey::Acc(id);
        let acc = Account { user, payer_commit, opened_at: env.ledger().timestamp() };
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
        let mut rf = [0u8; 24];
        let rl = fmt_ref(b"MNT", account, &mut rf);
        if !contains_token(p.get(F_CONCEPTO), &rf[..rl]) {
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
        let dk = DataKey::Day(now / 86_400);
        let today: i128 = env.storage().temporary().get(&dk).unwrap_or(0);
        if today + centavos > cfg.daily_cap {
            return Err(Error::CapExceeded);
        }
        env.storage().temporary().set(&dk, &(today + centavos));
        env.storage().temporary().extend_ttl(&dk, DAY * 2, DAY * 2);

        let mut st = Self::stats(env.clone());
        st.minted += centavos;
        env.storage().instance().set(&DataKey::Stats, &st);
        token::StellarAssetClient::new(&env, &cfg.sac).mint(&acc.user, &(centavos * UNITS_PER_CENTAVO));
        env.events().publish((Symbol::new(&env, "mint"), account), centavos);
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
        let bond = token::TokenClient::new(&env, &cfg.bond_token).balance(&env.current_contract_address());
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
        Ok(id)
    }

    /// The issuer (or anyone) proves the payout with the CEP of the SPEI transfer
    /// from the reserve to the holder's account, reference `RDM<id>`.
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
        let mut rf = [0u8; 24];
        let rl = fmt_ref(b"RDM", rid, &mut rf);
        if !contains_token(p.get(F_CONCEPTO), &rf[..rl]) {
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
        Ok(())
    }

    /// After SLA + grace with no payout proof, anyone can trigger this: the holder
    /// is paid from the bond and minting halts permanently.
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
        let acc: Account = env.storage().persistent().get(&DataKey::Acc(r.account)).unwrap();
        let bond = token::TokenClient::new(&env, &cfg.bond_token);
        let due = r.centavos * cfg.rate * PAYOUT_PCT / 100;
        let pay = core::cmp::min(due, bond.balance(&env.current_contract_address()));
        bond.transfer(&env.current_contract_address(), &acc.user, &pay);

        r.settled = true;
        r.defaulted = true;
        env.storage().persistent().set(&k, &r);
        let mut st = Self::stats(env.clone());
        st.open -= r.centavos;
        st.defaulted += r.centavos;
        env.storage().instance().set(&DataKey::Stats, &st);
        env.storage().instance().set(&DataKey::Halted, &true);
        Ok(pay)
    }

    // --------------------------------------------------------------------- bond

    pub fn post_bond(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let cfg = Self::cfg(&env);
        token::TokenClient::new(&env, &cfg.bond_token).transfer(&from, &env.current_contract_address(), &amount);
    }

    /// Never after a default; never below what open redemptions need.
    pub fn withdraw_bond(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        Self::admin(&env).require_auth();
        if env.storage().instance().has(&DataKey::Halted) {
            return Err(Error::Halted);
        }
        let cfg = Self::cfg(&env);
        let bond = token::TokenClient::new(&env, &cfg.bond_token);
        let left = bond.balance(&env.current_contract_address()) - amount;
        if amount <= 0 || left < cover(&cfg, Self::stats(env.clone()).open) {
            return Err(Error::BondTooSmall);
        }
        bond.transfer(&env.current_contract_address(), &to, &amount);
        Ok(())
    }

    // ------------------------------------------------------------------- views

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
    fn cfg(env: &Env) -> Config {
        env.storage().instance().get(&DataKey::Cfg).unwrap()
    }
    /// Signature, issuer key and the shared one-use rule, all in the engine
    /// (the expensive part, called after every cheap field check).
    fn verify(env: &Env, cfg: &Config, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes) -> Result<(), Error> {
        let args: Vec<Val> = (env.current_contract_address(), key_id.clone(), msg.clone(), sig.clone()).into_val(env);
        let proof = match env.try_invoke_contract::<Proof, soroban_sdk::Error>(&cfg.engine, &Symbol::new(env, "consume"), args) {
            Ok(Ok(proof)) => proof,
            Err(Ok(err)) if err.is_type(ScErrorType::Contract) => {
                return Err(match err.get_code() {
                    1 => Error::UnknownBankKey,
                    2 => Error::BankKeyNotActive,
                    4 => Error::Malformed,
                    5 => Error::CepAlreadyUsed, // here, or by any other app on the engine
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
        let mut s = [0usize; N_FIELDS + 1];
        let mut k = 1;
        for i in 0..len {
            if buf[i] == b'|' {
                s[k] = i + 1;
                k += 1;
                if k > N_FIELDS {
                    return Ok(Parsed { buf, s });
                }
            }
        }
        Err(Error::Malformed)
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

fn fmt_ref(prefix: &[u8; 3], id: u64, out: &mut [u8; 24]) -> usize {
    out[..3].copy_from_slice(prefix);
    let mut tmp = [0u8; 20];
    let (mut v, mut n) = (id, 0);
    loop {
        tmp[n] = b'0' + (v % 10) as u8;
        v /= 10;
        n += 1;
        if v == 0 {
            break;
        }
    }
    for i in 0..n {
        out[3 + i] = tmp[n - 1 - i];
    }
    3 + n
}

/// `needle` with no letter or digit directly before or after it (MNT1 ≠ MNT10).
fn contains_token(hay: &[u8], needle: &[u8]) -> bool {
    if needle.len() > hay.len() {
        return false;
    }
    let alnum = |c: u8| c.is_ascii_alphanumeric();
    for i in 0..=hay.len() - needle.len() {
        if &hay[i..i + needle.len()] == needle
            && (i == 0 || !alnum(hay[i - 1]))
            && (i + needle.len() == hay.len() || !alnum(hay[i + needle.len()]))
        {
            return true;
        }
    }
    false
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
