//! A bank's signature in the roles of a Trustless Work escrow.
//!
//! A Trustless Work escrow (single release, v2) names an approver, a release signer and a dispute
//! resolver. This contract takes all three. Then no person decides whether the pesos arrived:
//! * the seller says so (`confirm`), and no bank data is published; or
//! * anyone shows the receipt that the bank signed (`prove`), and PoW Engine checks it; or
//! * nobody shows one by `prove_by`, and a disputed escrow goes back to the seller (`expire`).
//!
//! The terms (accounts, amount, dates) are not stored here. Their hash is the description of the
//! escrow's first milestone, which Trustless Work does not let anyone change once money is in it.
//!
//! The payment names the escrow: `BYB<tag of the escrow's address>0` (see contracts/reference).
//! `accept` keeps each tag for one escrow, so a receipt can never be used up by a copy of it.
#![no_std]
use pow_reference::{names_only, Reference, ESCROW};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token, xdr::{ScErrorType, ToXdr}, Address, Bytes, BytesN, Env,
    Executable, Map, String, Symbol,
};

mod cep;
mod trustless_work;
use trustless_work::{Escrow, TrustlessWorkClient};

/// From 101 on. A lower number is an error of Trustless Work's contract, passed on as it is.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The address does not run the version of Trustless Work's code that this contract knows.
    NotTrustlessWork = 101,
    /// Another escrow already has this payment reference.
    ReferenceTaken = 102,
    /// Call `accept` first.
    NotAccepted = 103,
    /// This contract must be approver, release signer and dispute resolver.
    RolesNotOurs = 104,
    /// The first milestone does not carry the hash of these terms.
    OtherTerms = 105,
    /// The escrow does not hold its full amount.
    NotFunded = 106,
    /// Released, resolved, disputed, or not the time to pay.
    Closed = 107,
    /// The seller could not ask for a refund: give them the service provider or platform role.
    SellerHasNoRole = 108,
    /// Only Stellar assets: their code is the network's own.
    NotStellarAsset = 109,
    TooEarly = 110,
    TooLate = 111,
    Malformed = 112,
    WrongBeneficiary = 113,
    WrongPayer = 114,
    WrongAmount = 115,
    MissingReference = 116,
    PaymentBeforeTerms = 117,
    PaymentTooLate = 118,
    /// The engine does not know this key, or not as a signer of SPEI receipts.
    UnknownBankKey = 119,
    BankKeyNotActive = 120,
    /// The bank did not sign these bytes.
    BadSignature = 121,
    /// The escrow would pay somebody else.
    NotTheBuyer = 122,
    /// A refund needs an open dispute.
    NotDisputed = 123,
    /// A platform that is owed a fee could stop every payout by refusing to receive it.
    PlatformFee = 124,
    /// The buyer's account has no trustline for the token.
    BuyerCannotReceive = 125,
    /// The Trustless Work fee recipient cannot receive the token.
    FeeReceiverCannotReceive = 126,
    /// The seller's account cannot receive the token (needed for a refund on `expire`).
    SellerCannotReceive = 127,
    /// An accepted proof must settle to the buyer before the escrow can close.
    ProofPending = 128,
    NoPendingProof = 129,
    PayoutPending = 130,
}

/// What both sides agree on. `terms_hash` of it goes into the escrow.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    /// Who locked the tokens and gets them back if nobody pays.
    pub seller: Address,
    /// Who pays the pesos and gets the tokens: the escrow's receiver.
    pub buyer: Address,
    /// sha256(salt || CLABE) of the account to pay, and of the account that pays.
    pub payee_commit: BytesN<32>,
    pub payer_commit: BytesN<32>,
    /// Centavos.
    pub minor: i128,
    /// The payment must be made between these two times.
    pub from: u64,
    pub until: u64,
    /// Last moment to show the receipt.
    pub prove_by: u64,
}

/// What a buyer needs to know before paying.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ready {
    /// Write this in the transfer, and nothing else that looks like it.
    pub reference: String,
    pub token: Address,
    /// Main payout amount (`escrow.amount` minus Trustless Work's fee), excluding any fee transfer;
    /// if `buyer == config.fee_to`, the buyer's net balance also increases by the fee.
    pub receives: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    pub engine: Address,
    /// Issuer label of SPEI receipts in the engine (MX_BANXICO).
    pub issuer: Symbol,
    /// Hash of the Trustless Work code that this contract works with.
    pub code: BytesN<32>,
    /// Trustless Work's fee address. Their contract takes it from the caller, so it is fixed here.
    pub fee_to: Address,
}

/// PoW Engine's answer.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Proof {
    pub doc_hash: BytesN<32>,
    pub key_id: BytesN<32>,
    pub issuer: Symbol,
    pub scheme: u32,
}

#[contractclient(name = "EngineClient")]
pub trait Engine {
    fn consume_spei(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Proof;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingProof {
    pub doc_hash: BytesN<32>,
    pub terms_hash: String,
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
pub struct ProofAccepted {
    #[topic]
    pub escrow: Address,
    pub doc_hash: BytesN<32>,
}

/// How an escrow ended, kept in this contract's state so a receipt can be read without transaction
/// history, which RPC providers keep for days only. Written once, when the payout succeeds; a failed
/// transfer leaves only the pending proof. It records the payout call's outcome: `received` is the
/// measured balance change and is recorded as 0 if no tokens moved.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settlement {
    pub to: Address,
    /// The bank's receipt released it. Otherwise the seller confirmed or a refund expired.
    pub proven: bool,
    /// sha256 of the receipt's signed bytes, for a proven payout.
    pub doc_hash: Option<BytesN<32>>,
    pub token: Address,
    /// The recipient's balance change in this call, measured before and after Trustless Work pays.
    /// It can be 0 only when the successful call moved no tokens, and includes Trustless Work's fee
    /// if the recipient is also the fee address.
    pub received: i128,
    pub ledger: u32,
}

/// The escrow ended. `proven`: the bank's receipt was shown and checked.
#[contractevent]
pub struct Settled {
    #[topic]
    pub escrow: Address,
    pub to: Address,
    pub proven: bool,
}

#[contracttype]
enum DataKey {
    Config,
    /// Payment reference -> the one escrow it belongs to.
    Ref(Bytes),
    Pending(Address),
    Settled(Address),
}

const RS512: u32 = 0;
/// Clock slack around the payment's time, as in PoW Escrow.
const SKEW: u64 = 600;
/// Least time between the last payment and the last proof. Receipts are ready within minutes.
const GRACE: u64 = 3600;
/// Trustless Work's own fee: 0.3%, fixed in their code.
const TW_FEE_BPS: i128 = 30;

#[contract]
pub struct BankApprover;

#[contractimpl]
impl BankApprover {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&DataKey::Config, &config);
    }

    /// The text for the first milestone's description.
    pub fn terms_hash(env: Env, terms: Terms) -> String {
        let h = env.crypto().sha256(&terms.to_xdr(&env)).to_array();
        let mut hex = [0u8; 64];
        for (i, b) in h.iter().enumerate() {
            hex[2 * i] = b"0123456789abcdef"[(b >> 4) as usize];
            hex[2 * i + 1] = b"0123456789abcdef"[(b & 15) as usize];
        }
        String::from_bytes(&env, &hex)
    }

    /// Anyone, once per escrow, before the buyer pays: keeps its payment reference for it.
    pub fn accept(env: Env, escrow: Address) -> Result<(), Error> {
        if escrow.executable() != Some(Executable::Wasm(Self::config(env.clone()).code)) {
            return Err(Error::NotTrustlessWork);
        }
        let k = DataKey::Ref(reference(&env, &escrow));
        match env.storage().persistent().get::<_, Address>(&k) {
            Some(other) if other != escrow => Err(Error::ReferenceTaken),
            _ => {
                env.storage().persistent().set(&k, &escrow);
                Self::bump(&env, &k);
                Ok(())
            }
        }
    }

    /// The buyer asks this right before paying to `account`, and pays only if it answers: then the
    /// bank's receipt will release the tokens. Only simulate it: a sent call publishes the account.
    /// Does not check `terms.payer_commit` because the payer's account is not an input here; the
    /// buyer must verify it off-chain before paying, or `prove` will reject with `WrongPayer`.
    /// Recipient checks (`buyer`, `seller`, and `fee_to` when the fee is non-zero) only verify
    /// trustline existence and authorization via SAC `authorized()`; classic trustline limit and
    /// buying liabilities are not readable from Soroban, so capacity is not checked and a payout or
    /// refund can still fail if a recipient's trustline lacks headroom.
    pub fn ready(env: Env, escrow: Address, terms: Terms, account: Bytes, salt: BytesN<32>) -> Result<Ready, Error> {
        let e = Self::load(&env, &escrow, &terms)?;
        Self::require_no_pending(&env, &escrow)?;
        let mut pre = Bytes::from_array(&env, &salt.to_array());
        pre.append(&account);
        if env.crypto().sha256(&pre).to_bytes() != terms.payee_commit {
            return Err(Error::WrongBeneficiary);
        }
        let (f, now) = (&e.flags, env.ledger().timestamp());
        if f.released || f.resolved || f.disputed || now < terms.from || now > terms.until {
            return Err(Error::Closed);
        }
        if terms.minor <= 0 || terms.prove_by < terms.until + GRACE {
            return Err(Error::OtherTerms);
        }
        let r = &e.roles;
        if terms.seller != r.service_provider && terms.seller != r.platform {
            return Err(Error::SellerHasNoRole);
        }
        if e.platform_fee != 0 {
            return Err(Error::PlatformFee);
        }
        let token = e.trustline.address;
        let balance = token::TokenClient::new(&env, &token).balance(&escrow);
        if balance < e.amount {
            return Err(Error::NotFunded);
        }
        let sac = token::StellarAssetClient::new(&env, &token);
        if sac.try_authorized(&terms.buyer) != Ok(Ok(true)) {
            return Err(Error::BuyerCannotReceive);
        }
        if sac.try_authorized(&terms.seller) != Ok(Ok(true)) {
            return Err(Error::SellerCannotReceive);
        }
        // `release_funds` charges the fee on `e.amount`, while `resolve_dispute` (disputed `prove`
        // or `expire`) charges it on the escrow's full `balance`. Check `fee_to` if either path
        // would transfer a non-zero fee.
        let fee = tw_fee(e.amount);
        if fee > 0 || tw_fee(balance) > 0 {
            let fee_to = Self::config(env.clone()).fee_to;
            if sac.try_authorized(&fee_to) != Ok(Ok(true)) {
                return Err(Error::FeeReceiverCannotReceive);
            }
        }
        Ok(Ready { reference: String::from(&reference(&env, &escrow)), token, receives: e.amount - fee })
    }

    /// The seller saw the pesos arrive. Nothing about the bank is published.
    pub fn confirm(env: Env, escrow: Address, terms: Terms) -> Result<(), Error> {
        let e = Self::load(&env, &escrow, &terms)?;
        terms.seller.require_auth();
        Self::require_no_pending(&env, &escrow)?;
        Self::pay_without_proof(&env, &escrow, &e, &terms.buyer)?;
        Ok(())
    }

    /// Accept the receipt and attempt to pay the buyer in the same call.
    /// A failed payout leaves a pending proof for `retry_payout`.
    pub fn prove(env: Env, escrow: Address, terms: Terms, key_id: BytesN<32>, msg: Bytes, sig: Bytes, salt: BytesN<32>) -> Result<(), Error> {
        let e = Self::record(&env, &escrow, &terms, &key_id, &msg, &sig, &salt)?;
        Self::try_payout(&env, &escrow, &e);
        Ok(())
    }

    /// Accept the receipt without attempting a transfer. Anyone may submit it before the deadline.
    pub fn record_proof(env: Env, escrow: Address, terms: Terms, key_id: BytesN<32>, msg: Bytes, sig: Bytes, salt: BytesN<32>) -> Result<(), Error> {
        Self::record(&env, &escrow, &terms, &key_id, &msg, &sig, &salt)?;
        Ok(())
    }

    /// Pay an accepted proof, including after the proof submission deadline.
    pub fn retry_payout(env: Env, escrow: Address, terms: Terms) -> Result<(), Error> {
        let e = Self::load(&env, &escrow, &terms)?;
        let p = Self::pending_proof(env.clone(), escrow.clone()).ok_or(Error::NoPendingProof)?;
        if e.flags.released || e.flags.resolved {
            return Err(Error::Closed);
        }
        if e.trustline.address != p.token || e.amount != p.amount || e.platform_fee != 0 || Self::terms_hash(env.clone(), terms) != p.terms_hash {
            return Err(Error::OtherTerms);
        }
        if !Self::try_payout(&env, &escrow, &e) {
            return Err(Error::PayoutPending);
        }
        Ok(())
    }

    pub fn pending_proof(env: Env, escrow: Address) -> Option<PendingProof> {
        env.storage().persistent().get(&DataKey::Pending(escrow))
    }

    /// How the escrow ended, if this contract paid it out.
    pub fn settlement(env: Env, escrow: Address) -> Option<Settlement> {
        env.storage().persistent().get(&DataKey::Settled(escrow))
    }

    fn record(env: &Env, escrow: &Address, terms: &Terms, key_id: &BytesN<32>, msg: &Bytes, sig: &Bytes, salt: &BytesN<32>) -> Result<Escrow, Error> {
        let e = Self::load(env, escrow, terms)?;
        Self::require_no_pending(env, escrow)?;
        if e.flags.released || e.flags.resolved {
            return Err(Error::Closed);
        }
        let now = env.ledger().timestamp();
        if now > terms.prove_by {
            return Err(Error::TooLate);
        }
        let token = &e.trustline.address;
        if e.platform_fee != 0 {
            return Err(Error::PlatformFee);
        }
        if token::TokenClient::new(env, token).balance(escrow) < e.amount {
            return Err(Error::NotFunded);
        }
        let p = cep::Parsed::new(msg)?;
        if cep::commit(env, salt, p.beneficiary()) != terms.payee_commit {
            return Err(Error::WrongBeneficiary);
        }
        if cep::commit(env, salt, p.payer()) != terms.payer_commit {
            return Err(Error::WrongPayer);
        }
        if p.minor()? != terms.minor {
            return Err(Error::WrongAmount);
        }
        if !names_only(&[p.concept()], &Reference::new(env, escrow, ESCROW, 0)) {
            return Err(Error::MissingReference);
        }
        let t = p.time()?;
        if t + SKEW < terms.from {
            return Err(Error::PaymentBeforeTerms);
        }
        if t > terms.until + SKEW || t > now + SKEW {
            return Err(Error::PaymentTooLate);
        }
        let c = Self::config(env.clone());
        let proof = match EngineClient::new(env, &c.engine).try_consume_spei(&env.current_contract_address(), key_id, msg, sig) {
            Ok(Ok(p)) if p.issuer == c.issuer && p.scheme == RS512 => p,
            Ok(_) => return Err(Error::UnknownBankKey),
            Err(Ok(e)) if e.is_type(ScErrorType::Contract) => {
                return Err(match e.get_code() {
                    1 | 9 => Error::UnknownBankKey,
                    2 => Error::BankKeyNotActive,
                    4 => Error::Malformed,
                    _ => Error::BadSignature,
                })
            }
            Err(_) => return Err(Error::BadSignature),
        };
        let pending = DataKey::Pending(escrow.clone());
        let claim = PendingProof { doc_hash: proof.doc_hash.clone(), terms_hash: Self::terms_hash(env.clone(), terms.clone()), token: token.clone(), amount: e.amount };
        env.storage().persistent().set(&pending, &claim);
        Self::bump(env, &pending);
        Self::bump(env, &DataKey::Ref(reference(env, escrow)));
        ProofAccepted { escrow: escrow.clone(), doc_hash: proof.doc_hash }.publish(env);
        Ok(e)
    }

    /// After `prove_by`, for an escrow in dispute: everything goes back to the seller. The seller
    /// opens the dispute in Trustless Work's contract. Anyone may call this.
    pub fn expire(env: Env, escrow: Address, terms: Terms) -> Result<(), Error> {
        let e = Self::load(&env, &escrow, &terms)?;
        Self::require_no_pending(&env, &escrow)?;
        if env.ledger().timestamp() <= terms.prove_by {
            return Err(Error::TooEarly);
        }
        if !e.flags.disputed {
            return Err(Error::NotDisputed);
        }
        Self::pay_without_proof(&env, &escrow, &e, &terms.seller)?;
        Ok(())
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&DataKey::Config).unwrap()
    }

    /// Anyone: pay this contract's rent as far ahead as the network allows.
    pub fn keep_alive(env: Env) {
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max - 1, max);
    }

    // -------------------------------------------------------------- internal

    fn require_no_pending(env: &Env, escrow: &Address) -> Result<(), Error> {
        if env.storage().persistent().has(&DataKey::Pending(escrow.clone())) {
            return Err(Error::ProofPending);
        }
        Ok(())
    }

    fn bump(env: &Env, key: &DataKey) {
        let max = env.storage().max_ttl();
        env.storage().persistent().extend_ttl(key, (17_280 * 35).min(max), (17_280 * 45).min(max));
    }

    /// The escrow, if it is accepted, ours to decide, made for these terms, and pays a Stellar asset.
    fn load(env: &Env, escrow: &Address, terms: &Terms) -> Result<Escrow, Error> {
        if env.storage().persistent().get(&DataKey::Ref(reference(env, escrow))) != Some(escrow.clone()) {
            return Err(Error::NotAccepted);
        }
        let e = TrustlessWorkClient::new(env, escrow).get_escrow();
        let (me, r) = (env.current_contract_address(), &e.roles);
        if r.approver != me || r.release_signer != me || r.dispute_resolver != me {
            return Err(Error::RolesNotOurs);
        }
        if e.milestones.first().map(|m| m.description) != Some(Self::terms_hash(env.clone(), terms.clone())) {
            return Err(Error::OtherTerms);
        }
        if r.receiver != terms.buyer {
            return Err(Error::NotTheBuyer);
        }
        if e.trustline.address.executable() != Some(Executable::StellarAsset) {
            return Err(Error::NotStellarAsset);
        }
        Ok(e)
    }

    /// Pays out through Trustless Work's own functions. A dispute is resolved; otherwise the
    /// milestone is approved and the escrow released. Refuses an escrow that has already ended;
    /// their contract also refuses to pay twice.
    fn pay_without_proof(env: &Env, escrow: &Address, e: &Escrow, to: &Address) -> Result<(), Error> {
        if e.flags.released || e.flags.resolved {
            return Err(Error::Closed);
        }
        let (tw, me, fee_to) = (TrustlessWorkClient::new(env, escrow), env.current_contract_address(), Self::config(env.clone()).fee_to);
        let before = token::TokenClient::new(env, &e.trustline.address).balance(to);
        if e.flags.disputed {
            let all = token::TokenClient::new(env, &e.trustline.address).balance(escrow);
            tw.resolve_dispute(&me, &fee_to, &Map::from_array(env, [(to.clone(), all)]));
        } else {
            tw.approve_milestone(&0, &me);
            tw.release_funds(&me, &fee_to);
        }
        Self::settle(env, escrow, to, None, &e.trustline.address, before);
        Ok(())
    }

    /// Their contract reverts a failed payout, so this runs only after tokens moved.
    /// Written once: an existing settlement is never overwritten.
    fn settle(env: &Env, escrow: &Address, to: &Address, doc_hash: Option<BytesN<32>>, token: &Address, before: i128) {
        let key = DataKey::Settled(escrow.clone());
        if env.storage().persistent().has(&key) {
            return;
        }
        let received = token::TokenClient::new(env, token).balance(to) - before;
        let proven = doc_hash.is_some();
        let entry = Settlement { to: to.clone(), proven, doc_hash, token: token.clone(), received, ledger: env.ledger().sequence() };
        env.storage().persistent().set(&key, &entry);
        let max = env.storage().max_ttl();
        env.storage().persistent().extend_ttl(&key, max - 1, max);
        Settled { escrow: escrow.clone(), to: to.clone(), proven }.publish(env);
    }

    /// A failed child call rolls back its own transfers. An approved milestone can
    /// survive a later transfer failure, so a retry skips approval if it is already set.
    /// Without a pending proof it does nothing, so it can never record a `proven: false` ending.
    fn try_payout(env: &Env, escrow: &Address, e: &Escrow) -> bool {
        let pending = DataKey::Pending(escrow.clone());
        let Some(proof) = env.storage().persistent().get::<_, PendingProof>(&pending) else {
            return false;
        };
        let (tw, me, fee_to) = (TrustlessWorkClient::new(env, escrow), env.current_contract_address(), Self::config(env.clone()).fee_to);
        let buyer = &e.roles.receiver;
        let all = token::TokenClient::new(env, &e.trustline.address).balance(escrow);
        if all < e.amount {
            return false;
        }
        let before = token::TokenClient::new(env, &e.trustline.address).balance(buyer);
        let paid = if e.flags.disputed {
            matches!(tw.try_resolve_dispute(&me, &fee_to, &Map::from_array(env, [(buyer.clone(), all)])), Ok(Ok(())))
        } else {
            if !e.milestones.first().unwrap().approved && !matches!(tw.try_approve_milestone(&0, &me), Ok(Ok(()))) {
                return false;
            }
            matches!(tw.try_release_funds(&me, &fee_to), Ok(Ok(())))
        };
        if paid {
            env.storage().persistent().remove(&pending);
            Self::settle(env, escrow, buyer, Some(proof.doc_hash), &e.trustline.address, before);
        }
        paid
    }
}

fn tw_fee(amount: i128) -> i128 {
    amount * TW_FEE_BPS / 10_000
}

fn reference(env: &Env, escrow: &Address) -> Bytes {
    Bytes::from_slice(env, Reference::new(env, escrow, ESCROW, 0).as_slice())
}

#[cfg(test)]
mod stand_in;
#[cfg(test)]
mod test;
