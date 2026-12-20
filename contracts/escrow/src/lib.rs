//! Optimistic SPEI escrow: the bank receipt (CEP) goes on-chain only if there is a dispute.
//!
//! The seller locks tokens and wants pesos by SPEI. A buyer takes the order and posts a
//! bond. After paying, the buyer *claims*, publishing only sha256(CEP) (no names, CLABEs
//! or RFCs). Then:
//! * the seller confirms -> instant release; or
//! * nobody objects within `window` -> release (the optimistic path); or
//! * the seller challenges (with a small bond) -> the buyer must reveal the CEP whose hash
//!   was claimed, and the contract runs the full RSA check. If valid, the buyer
//!   wins everything including the challenge bond. If not revealed in time, the seller
//!   gets the tokens back plus the buyer's bond.
//!
//! Happy path: no personal data on-chain and no RSA cost. Disputes: the same checks as
//! the proof-required escrow (beneficiary, payer, amount, reference, time, signature).
//!
//! One payment, one order: the bank document must carry exactly one PoW reference, and that
//! reference names this contract and this order (`reference(id)`, see contracts/reference).
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ScErrorType, Address, Bytes, BytesN, Env, Executable,
    IntoVal, String, Symbol, Val, Vec,
};
use pow_reference::{names_only, Reference};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 101,
    WrongState = 102,
    UnknownBankKey = 103,
    BankKeyNotActive = 104,
    BadSignature = 105,
    Malformed = 106,
    WrongBeneficiary = 107,
    WrongAmount = 108,
    MissingReference = 109,
    PaymentBeforeTake = 110,
    PaymentTooLate = 111,
    TooEarly = 112,
    TooLate = 113,
    HashMismatch = 114,
    InvalidParams = 115,
    WrongPayer = 116,
    NotAllowed = 117,
    /// UK: the bank-signed status is not a completed settlement.
    NotSettled = 118,
    /// No pending balance to withdraw for this address and token.
    NothingOwed = 119,
}

/// Payment rail of an order.
pub const RAIL_SPEI: u32 = 0; // Mexico: CEP signed by the receiving bank (RS512)
pub const RAIL_FPS: u32 = 1; // UK: Open Banking bank-signed payment response (PS256)
const SCHEME_PS256: u32 = 2;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Taken,
    Claimed,
    Challenged,
    Released,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Params {
    /// PoW Engine: verifies the bank's signature and keeps the shared nullifier set.
    pub engine: Address,
    /// Issuer label the engine must report for SPEI receipts (e.g. MX_BANXICO).
    pub issuer: Symbol,
    /// Issuer label for UK Open Banking bank signing keys (e.g. GB_OB).
    pub uk_issuer: Symbol,
    /// Seconds the seller has to challenge a claim.
    pub window: u64,
    /// Seconds the buyer has to reveal the CEP once challenged.
    pub reveal: u64,
    /// Buyer bond and seller challenge bond, in basis points of the amount.
    pub buyer_bond_bps: i128,
    pub challenge_bond_bps: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Escrow {
    pub seller: Address,
    pub buyer: Option<Address>,
    pub token: Address,
    pub amount: i128,
    /// Fiat expected, in minor units (centavos for SPEI, pence for FPS).
    pub minor: i128,
    /// RAIL_SPEI or RAIL_FPS.
    pub rail: u32,
    /// sha256(salt || seller CLABE) and sha256(salt || buyer CLABE).
    pub payee_commit: BytesN<32>,
    pub payer_commit: Option<BytesN<32>>,
    pub deadline: u64,
    pub taken_at: u64,
    pub claim_hash: Option<BytesN<32>>,
    pub claimed_at: u64,
    pub reveal_by: u64,
    /// Challenge bond actually posted (0 when strict mode forced the reveal).
    pub cbond: i128,
    /// Strict mode: if the seller stays silent through the window, the buyer must
    /// still reveal the CEP (protects sellers who may be offline).
    pub strict: bool,
    pub status: Status,
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub id: u64,
    #[topic]
    pub seller: Address,
    pub token: Address,
    pub amount: i128,
    pub minor: i128,
    pub rail: u32,
    pub deadline: u64,
    pub strict: bool,
}
#[contractevent]
pub struct Taken {
    #[topic]
    pub id: u64,
    #[topic]
    pub seller: Address,
    pub buyer: Address,
}
/// The seller must look at the bank account now: silence until `challenge_by` pays the buyer.
#[contractevent]
pub struct Claimed {
    #[topic]
    pub id: u64,
    #[topic]
    pub seller: Address,
    pub cep_hash: BytesN<32>,
    pub challenge_by: u64,
}
/// The buyer must show the document by `reveal_by`.
#[contractevent]
pub struct Challenged {
    #[topic]
    pub id: u64,
    #[topic]
    pub buyer: Address,
    pub reveal_by: u64,
}
#[contractevent]
pub struct Released {
    #[topic]
    pub id: u64,
    #[topic]
    pub buyer: Address,
    /// The bank document was shown and checked.
    pub proven: bool,
}
#[contractevent]
pub struct Refunded {
    #[topic]
    pub id: u64,
    #[topic]
    pub seller: Address,
}
#[contractevent]
pub struct Owed {
    #[topic]
    pub to: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}
#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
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
enum DataKey {
    Params,
    Next,
    Esc(u64),
    Owed(Address, Address),
    Proven(u64),
}

const MX_OFFSET: u64 = 6 * 3600;
const SKEW: u64 = 600;
const GRACE: u64 = 3600;
/// Longest time an order may stay open. Also keeps `deadline + GRACE` far from overflow.
const MAX_OPEN: u64 = 30 * 86_400;
/// Far above any real asset's supply, and far below where a bond calculation could overflow.
const MAX_AMOUNT: i128 = 1_000_000_000_000_000_000_000_000_000_000;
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

#[contract]
pub struct PowEscrow;

#[contractimpl]
impl PowEscrow {
    pub fn __constructor(env: Env, params: Params) {
        // Bounded, because a window or bond that overflows would lock every order for good.
        let (time, bps) = (1..=MAX_OPEN, 1..=10_000i128);
        if !time.contains(&params.window) || !time.contains(&params.reveal) || !bps.contains(&params.buyer_bond_bps) || !bps.contains(&params.challenge_bond_bps) {
            panic!("bad params");
        }
        let s = env.storage().instance();
        s.set(&DataKey::Params, &params);
        s.set(&DataKey::Next, &1u64);
    }

    // ------------------------------------------------------------- lifecycle

    /// `payee_commit` = sha256(salt || seller account): the CLABE for SPEI,
    /// "SchemeName:Identification" (e.g. UK.OBIE.SortCodeAccountNumber:...) for FPS.
    #[allow(clippy::too_many_arguments)]
    pub fn open(env: Env, seller: Address, token: Address, amount: i128, minor: i128, rail: u32,
                payee_commit: BytesN<32>, deadline: u64, strict: bool) -> Result<u64, Error> {
        seller.require_auth();
        let now = env.ledger().timestamp();
        if amount <= 0 || amount > MAX_AMOUNT || minor <= 0 || deadline <= now || deadline > now + MAX_OPEN || rail > RAIL_FPS {
            return Err(Error::InvalidParams);
        }
        // Dust whose bonds round down to nothing would make lying free.
        let p = Self::params(&env);
        if amount * p.buyer_bond_bps < 10_000 || amount * p.challenge_bond_bps < 10_000 {
            return Err(Error::InvalidParams);
        }
        // Stellar assets only (USDC and any other classic asset). Their code is the network's own:
        // no transfer fee and no call back into this contract.
        if token.executable() != Some(Executable::StellarAsset) {
            return Err(Error::InvalidParams);
        }
        token::TokenClient::new(&env, &token).transfer(&seller, &env.current_contract_address(), &amount);
        let id: u64 = env.storage().instance().get(&DataKey::Next).unwrap();
        env.storage().instance().set(&DataKey::Next, &(id + 1));
        let e = Escrow {
            seller, buyer: None, token, amount, minor, rail, payee_commit, payer_commit: None, deadline,
            taken_at: 0, claim_hash: None, claimed_at: 0, reveal_by: 0, cbond: 0, strict, status: Status::Open,
        };
        Self::save(&env, id, &e);
        env.storage().instance().extend_ttl(17_280 * 30, 17_280 * 60);
        Opened { id, seller: e.seller, token: e.token, amount, minor, rail, deadline, strict }.publish(&env);
        Ok(id)
    }

    /// The buyer commits to paying from their own account and posts a bond.
    pub fn take(env: Env, id: u64, buyer: Address, payer_commit: BytesN<32>) -> Result<(), Error> {
        buyer.require_auth();
        let mut e = Self::load(&env, id)?;
        if e.status != Status::Open {
            return Err(Error::WrongState);
        }
        if env.ledger().timestamp() >= e.deadline {
            return Err(Error::TooLate);
        }
        let bond = e.amount * Self::params(&env).buyer_bond_bps / 10_000;
        token::TokenClient::new(&env, &e.token).transfer(&buyer, &env.current_contract_address(), &bond);
        Taken { id, seller: e.seller.clone(), buyer: buyer.clone() }.publish(&env);
        e.buyer = Some(buyer);
        e.payer_commit = Some(payer_commit);
        e.taken_at = env.ledger().timestamp();
        e.status = Status::Taken;
        Self::save(&env, id, &e);
        Ok(())
    }

    /// "I paid": publishes only the hash of the CEP.
    pub fn claim(env: Env, id: u64, cep_hash: BytesN<32>) -> Result<(), Error> {
        let mut e = Self::load(&env, id)?;
        e.buyer.clone().ok_or(Error::WrongState)?.require_auth();
        if e.status != Status::Taken {
            return Err(Error::WrongState);
        }
        let now = env.ledger().timestamp();
        if now > e.deadline + GRACE {
            return Err(Error::TooLate);
        }
        Claimed { id, seller: e.seller.clone(), cep_hash: cep_hash.clone(), challenge_by: now + Self::params(&env).window }.publish(&env);
        e.claim_hash = Some(cep_hash);
        e.claimed_at = now;
        e.status = Status::Claimed;
        Self::save(&env, id, &e);
        Ok(())
    }

    /// The seller saw the pesos arrive: release at once. Confirming after a challenge gives
    /// the buyer the challenge bond too, so forcing a buyer to reveal is never free.
    pub fn confirm(env: Env, id: u64) -> Result<(), Error> {
        let mut e = Self::load(&env, id)?;
        e.seller.require_auth();
        let challenged = e.status == Status::Challenged;
        if !(e.status == Status::Taken || e.status == Status::Claimed || challenged) {
            return Err(Error::WrongState);
        }
        let p = Self::params(&env);
        let buyer = e.buyer.clone().unwrap();
        let amount = e.amount + e.amount * p.buyer_bond_bps / 10_000 + e.cbond;
        e.status = Status::Released;
        Self::save(&env, id, &e);
        Self::pay(&env, &e.token, &buyer, amount);
        Released { id, buyer, proven: false }.publish(&env);
        Ok(())
    }

    /// The seller says the pesos never arrived; the buyer must now reveal the CEP.
    pub fn challenge(env: Env, id: u64) -> Result<(), Error> {
        let mut e = Self::load(&env, id)?;
        e.seller.require_auth();
        if e.status != Status::Claimed {
            return Err(Error::WrongState);
        }
        let p = Self::params(&env);
        let now = env.ledger().timestamp();
        if now > e.claimed_at + p.window {
            return Err(Error::TooLate);
        }
        let cbond = e.amount * p.challenge_bond_bps / 10_000;
        token::TokenClient::new(&env, &e.token).transfer(&e.seller, &env.current_contract_address(), &cbond);
        e.cbond = cbond;
        e.reveal_by = now + p.reveal;
        e.status = Status::Challenged;
        Self::save(&env, id, &e);
        Challenged { id, buyer: e.buyer.unwrap(), reveal_by: e.reveal_by }.publish(&env);
        Ok(())
    }

    /// Reveal the claimed CEP (anyone may submit it). Also usable before a challenge
    /// for an immediate release.
    pub fn prove(env: Env, id: u64, key_id: BytesN<32>, msg: Bytes, sig: Bytes, salt: BytesN<32>) -> Result<(), Error> {
        let mut e = Self::load(&env, id)?;
        let challenged = e.status == Status::Challenged;
        if !(e.status == Status::Claimed || challenged) {
            return Err(Error::WrongState);
        }
        let now = env.ledger().timestamp();
        if challenged && now > e.reveal_by {
            return Err(Error::TooLate);
        }
        let h: BytesN<32> = env.crypto().sha256(&msg).to_bytes();
        if Some(h.clone()) != e.claim_hash {
            return Err(Error::HashMismatch);
        }
        Self::check(&env, id, &e, &key_id, &msg, &sig, &salt, now)?;

        let p = Self::params(&env);
        let mut pay = e.amount + e.amount * p.buyer_bond_bps / 10_000;
        if challenged {
            pay += e.cbond;
        }
        let buyer = e.buyer.clone().unwrap();
        e.status = Status::Released;
        Self::save(&env, id, &e);
        let pk = DataKey::Proven(id);
        env.storage().persistent().set(&pk, &true);
        bump(&env, &pk);
        Self::pay(&env, &e.token, &buyer, pay);
        Released { id, buyer, proven: true }.publish(&env);
        Ok(())
    }

    /// Anyone: settle an unchallenged claim after the window, or an unanswered challenge
    /// after the reveal deadline.
    pub fn finalize(env: Env, id: u64) -> Result<Status, Error> {
        let mut e = Self::load(&env, id)?;
        let p = Self::params(&env);
        let now = env.ledger().timestamp();
        let bond = e.amount * p.buyer_bond_bps / 10_000;
        match e.status {
            Status::Claimed => {
                if now <= e.claimed_at + p.window {
                    return Err(Error::TooEarly);
                }
                let buyer = e.buyer.clone().unwrap();
                if e.strict {
                    // Silence counts as a challenge, with no challenge bond.
                    e.reveal_by = now + p.reveal;
                    e.status = Status::Challenged;
                    Self::save(&env, id, &e);
                    Challenged { id, buyer, reveal_by: e.reveal_by }.publish(&env);
                } else {
                    e.status = Status::Released;
                    Self::save(&env, id, &e);
                    Self::pay(&env, &e.token, &buyer, e.amount + bond);
                    Released { id, buyer, proven: false }.publish(&env);
                }
            }
            Status::Challenged => {
                if now <= e.reveal_by {
                    return Err(Error::TooEarly);
                }
                e.status = Status::Refunded;
                Self::save(&env, id, &e);
                Self::pay(&env, &e.token, &e.seller, e.amount + bond + e.cbond);
                Refunded { id, seller: e.seller.clone() }.publish(&env);
            }
            _ => return Err(Error::WrongState),
        }
        Ok(e.status)
    }

    /// Nobody took the order by the deadline, or the buyer never claimed (bond forfeited).
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let mut e = Self::load(&env, id)?;
        let now = env.ledger().timestamp();
        let pay = match e.status {
            Status::Open => {
                if now < e.deadline {
                    return Err(Error::TooEarly);
                }
                e.amount
            }
            Status::Taken => {
                if now <= e.deadline + GRACE {
                    return Err(Error::TooEarly);
                }
                let bond = e.amount * Self::params(&env).buyer_bond_bps / 10_000;
                e.amount + bond
            }
            _ => return Err(Error::WrongState),
        };
        e.status = Status::Refunded;
        Self::save(&env, id, &e);
        Self::pay(&env, &e.token, &e.seller, pay);
        Refunded { id, seller: e.seller }.publish(&env);
        Ok(())
    }

    /// Pending payout that could not be delivered directly when an order settled.
    pub fn owed(env: Env, to: Address, token: Address) -> i128 {
        env.storage().persistent().get(&DataKey::Owed(to, token)).unwrap_or(0)
    }

    /// Pull a pending payout (all of it with `None`, or a partial `Some(amount)`)
    /// after resolving whatever blocked the original transfer.
    pub fn withdraw(env: Env, to: Address, token: Address, amount: Option<i128>) -> Result<i128, Error> {
        to.require_auth();
        let k = DataKey::Owed(to.clone(), token.clone());
        // A non-positive amount is malformed whatever is owed; checked first.
        if matches!(amount, Some(a) if a <= 0) {
            return Err(Error::InvalidParams);
        }
        let pending: i128 = env.storage().persistent().get(&k).unwrap_or(0);
        if pending <= 0 {
            return Err(Error::NothingOwed);
        }
        let send = match amount {
            None => pending,
            Some(a) if a > 0 && a <= pending => a,
            Some(_) => return Err(Error::InvalidParams),
        };
        let rest = pending - send;
        if rest == 0 {
            env.storage().persistent().remove(&k);
        } else {
            env.storage().persistent().set(&k, &rest);
            bump(&env, &k);
        }
        token::TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &send);
        Withdrawn { to, token, amount: send }.publish(&env);
        Ok(send)
    }

    /// Whether order `id` was released via a bank-signed document (`prove`).
    pub fn proven(env: Env, id: u64) -> bool {
        env.storage().persistent().get(&DataKey::Proven(id)).unwrap_or(false)
    }

    /// The windows, bonds and engine this escrow runs with.
    pub fn config(env: Env) -> Params {
        Self::params(&env)
    }

    /// Does order `id` pay out for a transfer to `account`? A buyer must see `true` before paying:
    /// a seller can name one account in the chat and commit to another in the contract, and then no
    /// receipt would ever prove the payment. Only simulate this: a sent call publishes the account.
    pub fn pays_to(env: Env, id: u64, account: Bytes, salt: BytesN<32>) -> Result<bool, Error> {
        let mut pre = Bytes::from_array(&env, &salt.to_array());
        pre.append(&account);
        Ok(env.crypto().sha256(&pre).to_bytes() == Self::load(&env, id)?.payee_commit)
    }

    /// Anyone: pay this contract's rent as far ahead as the network allows.
    pub fn keep_alive(env: Env) {
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max - 1, max);
    }

    pub fn get(env: Env, id: u64) -> Result<Escrow, Error> {
        Self::load(&env, id)
    }

    /// What the buyer must write as the payment reference for order `id`, and nothing else
    /// that looks like one. The seller should release only for a payment carrying it.
    pub fn reference(env: Env, id: u64) -> String {
        let r = Self::want(&env, id);
        String::from_bytes(&env, r.as_slice())
    }

    // -------------------------------------------------------------- internal

    fn want(env: &Env, id: u64) -> Reference {
        Reference::new(env, &env.current_contract_address(), pow_reference::ESCROW, id)
    }
    fn params(env: &Env) -> Params {
        env.storage().instance().get(&DataKey::Params).unwrap()
    }
    fn load(env: &Env, id: u64) -> Result<Escrow, Error> {
        env.storage().persistent().get(&DataKey::Esc(id)).ok_or(Error::NotFound)
    }
    fn save(env: &Env, id: u64, e: &Escrow) {
        let k = DataKey::Esc(id);
        env.storage().persistent().set(&k, e);
        bump(env, &k);
    }
    /// Every outgoing payout goes through here: if direct delivery fails (e.g. a deauthorized
    /// recipient account), the amount is recorded under `Owed` so the order can still settle
    /// and the recipient can pull it later with `withdraw`.
    fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
        if amount <= 0 {
            return;
        }
        let t = token::TokenClient::new(env, token);
        if !matches!(t.try_transfer(&env.current_contract_address(), to, &amount), Ok(Ok(()))) {
            let k = DataKey::Owed(to.clone(), token.clone());
            let prev: i128 = env.storage().persistent().get(&k).unwrap_or(0);
            let next = prev.checked_add(amount).expect("owed overflow");
            env.storage().persistent().set(&k, &next);
            bump(env, &k);
            Owed { to: to.clone(), token: token.clone(), amount }.publish(env);
        }
    }

    /// Same checks as the proof-required escrow.
    #[allow(clippy::too_many_arguments)]
    fn check(env: &Env, id: u64, e: &Escrow, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes, salt: &BytesN<32>, now: u64) -> Result<(), Error> {
        if e.rail == RAIL_FPS {
            return Self::check_fps(env, id, e, key_id, msg, sig, salt, now);
        }
        let p = Parsed::new(msg)?;
        if commit(env, salt, p.get(F_CLABE_BEN)) != e.payee_commit {
            return Err(Error::WrongBeneficiary);
        }
        if Some(commit(env, salt, p.get(F_CLABE_ORD))) != e.payer_commit {
            return Err(Error::WrongPayer);
        }
        if parse_minor(p.get(F_MONTO))? != e.minor {
            return Err(Error::WrongAmount);
        }
        if !names_only(&[p.get(F_CONCEPTO)], &Self::want(env, id)) {
            return Err(Error::MissingReference);
        }
        let ts = cep_timestamp(p.get(F_FECHA), p.get(F_HORA))?;
        if ts + SKEW < e.taken_at {
            return Err(Error::PaymentBeforeTake);
        }
        if ts > e.deadline + SKEW || ts > now + SKEW {
            return Err(Error::PaymentTooLate);
        }
        let p = Self::params(env);
        Self::engine(env, &p.engine, key_id, msg, sig, &p.issuer, SCHEME_RS512)
    }

    /// UK Faster Payments via Open Banking: same rules as SPEI, read from the bank's
    /// signed JSON (see `uk.rs`): settled status, GBP amount, the seller's account as
    /// creditor, the buyer's committed account as debtor, the order reference, the time.
    #[allow(clippy::too_many_arguments)]
    fn check_fps(env: &Env, id: u64, e: &Escrow, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes, salt: &BytesN<32>, now: u64) -> Result<(), Error> {
        let n = msg.len() as usize;
        if n > uk::MAX_JWS {
            return Err(Error::Malformed);
        }
        let mut buf = [0u8; uk::MAX_JWS];
        msg.copy_into_slice(&mut buf[..n]);
        let pay = uk::Payment::parse(&buf[..n])?;
        let mut acc = [0u8; 128];
        let k = pay.creditor(&mut acc)?;
        if commit(env, salt, &acc[..k]) != e.payee_commit {
            return Err(Error::WrongBeneficiary);
        }
        let k = pay.debtor(&mut acc)?;
        if Some(commit(env, salt, &acc[..k])) != e.payer_commit {
            return Err(Error::WrongPayer);
        }
        if pay.minor != e.minor {
            return Err(Error::WrongAmount);
        }
        if !pay.names_only(&Self::want(env, id))? {
            return Err(Error::MissingReference);
        }
        if pay.time + SKEW < e.taken_at {
            return Err(Error::PaymentBeforeTake);
        }
        if pay.time > e.deadline + SKEW || pay.time > now + SKEW {
            return Err(Error::PaymentTooLate);
        }
        let p = Self::params(env);
        Self::engine(env, &p.engine, key_id, msg, sig, &p.uk_issuer, SCHEME_PS256)
    }

    /// Signature, issuer key and the shared one-use rule: all in the engine.
    #[allow(clippy::too_many_arguments)]
    fn engine(env: &Env, engine: &Address, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes, issuer: &Symbol, scheme: u32) -> Result<(), Error> {
        let args: Vec<Val> = (env.current_contract_address(), key_id.clone(), msg.clone(), sig.clone()).into_val(env);
        let method = if scheme == SCHEME_RS512 { "consume_spei" } else { "consume" };
        let proof = match env.try_invoke_contract::<Proof, soroban_sdk::Error>(engine, &Symbol::new(env, method), args) {
            Ok(Ok(proof)) => proof,
            Err(Ok(err)) if err.is_type(ScErrorType::Contract) => {
                return Err(match err.get_code() {
                    1 | 9 => Error::UnknownBankKey,
                    2 => Error::BankKeyNotActive,
                    4 => Error::Malformed,
                    5 => Error::WrongState, // this receipt was already used here
                    _ => Error::BadSignature,
                })
            }
            _ => return Err(Error::BadSignature),
        };
        if proof.issuer != *issuer || proof.scheme != scheme {
            return Err(Error::UnknownBankKey);
        }
        Ok(())
    }
}

/// An order lives 30 days at most, plus its windows. Rent beyond that is money burned: an archived
/// order is restored by whoever touches it next.
fn bump(env: &Env, k: &DataKey) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(k, (17_280 * 35).min(max), (17_280 * 45).min(max));
}

fn commit(env: &Env, salt: &BytesN<32>, clabe: &[u8]) -> BytesN<32> {
    let mut pre = Bytes::from_array(env, &salt.to_array());
    pre.extend_from_slice(clabe);
    env.crypto().sha256(&pre).to_bytes()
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

fn parse_minor(x: &[u8]) -> Result<i128, Error> {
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
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = (era * 146097 + doe - 719468) as u64;
    Ok(days * 86400 + hh * 3600 + mm * 60 + ss + MX_OFFSET)
}

mod uk;

#[cfg(test)]
mod test;
#[cfg(test)]
mod attacks;
#[cfg(test)]
mod test_uk;
#[cfg(test)]
mod fuzz;
#[cfg(test)]
mod edge;
