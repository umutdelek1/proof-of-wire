//! PoW Engine — a shared, pluggable "signed financial document" verifier for Soroban.
//!
//! Governments and payment rails already sign the documents that prove money moved or
//! a sale happened. This contract checks those signatures on-chain, with no oracle:
//!
//! | scheme | who signs                                   | how it is checked               |
//! |--------|---------------------------------------------|---------------------------------|
//! | 0 RS512 | Mexico: SPEI receipt (CEP), receiving bank  | RSA-2048 PKCS#1 v1.5 in WASM    |
//! | 1 RS256 | India: IRP e-invoice JWT; DKIM; CFDI sello  | RSA-2048 PKCS#1 v1.5 in WASM    |
//! | 2 PS256 | UK Open Banking `x-jws-signature`, FAPI     | RSA-2048 PSS in WASM            |
//! | 3 ES256K| Saudi ZATCA-style e-invoice stamp           | native secp256k1 recover        |
//! | 4 ES256 | P-256 JWS (FAPI / Open Finance profiles)    | native secp256r1 verify         |
//!
//! The engine only answers one question: *were these exact bytes signed by registered
//! issuer key K?* Each app (PoW Escrow, PoW Mint, an invoice registry…) parses the
//! fields it cares about. Issuer keys are registered by the admin with a delay, so a
//! stolen admin key cannot add a fake "bank" and use it at once; the guardian can
//! revoke. `consume` keeps a one-use set for each app: an app cannot use a document twice,
//! and nobody can use up a document in another app's name. Binding a payment to one app is
//! the app's job: PoW Escrow and PoW Mint do it with the payment reference, which carries a
//! tag of the contract it pays for (see contracts/reference).
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Bytes, BytesN, Env,
    IntoVal, Symbol, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    UnknownKey = 1,
    KeyNotActive = 2,
    BadSignature = 3,
    Malformed = 4,
    AlreadyUsed = 5,
    NotAllowed = 6,
    InvalidParams = 7,
    KeyExists = 8,
    OutsideSpeiScope = 9,
}

pub const RS512: u32 = 0;
pub const RS256: u32 = 1;
pub const PS256: u32 = 2;
pub const ES256K: u32 = 3;
pub const ES256: u32 = 4;

#[contracttype]
#[derive(Clone, Debug)]
pub struct IssuerKey {
    pub scheme: u32,
    /// Human label, e.g. MX_BANXICO, IN_NIC_IRP, GB_<bank>, SA_ZATCA.
    pub issuer: Symbol,
    /// RSA: modulus n (256 B). EC: uncompressed public key (65 B).
    pub material: Bytes,
    /// RSA only: R^2 mod n for Montgomery (256 B). Empty for EC.
    pub r2: Bytes,
    pub active_from: u64,
}

/// SPEI certificate metadata checked by the registry administrator when onboarding the bank.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpeiKeyScope {
    /// Three-digit institution code from the beneficiary's CLABE.
    pub bank_code: u32,
    pub valid_from: u64,
    pub valid_until: u64,
}

#[contracttype]
#[derive(Clone)]
struct RegisteredKey {
    key: IssuerKey,
    scope: KeyScope,
}

#[contracttype]
#[derive(Clone)]
enum KeyScope {
    Generic,
    Spei(SpeiKeyScope),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    /// sha256 of the signed bytes. It names these bytes, not the payment: a bank may sign
    /// two documents about one payment.
    pub doc_hash: BytesN<32>,
    pub key_id: BytesN<32>,
    pub issuer: Symbol,
    pub scheme: u32,
}

#[contracttype]
enum DataKey {
    Admin,
    Guardian,
    Verifier,
    Delay,
    Key(BytesN<32>),
    /// (app, document hash)
    Used(Address, BytesN<32>),
}

/// Who runs the registry. Anyone can read it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub guardian: Address,
    pub verifier: Address,
    pub key_delay: u64,
}

/// A key was proposed. The delay helps only if somebody watches for this and checks the key.
#[contractevent]
pub struct KeyProposed {
    #[topic]
    pub issuer: Symbol,
    pub key_id: BytesN<32>,
    pub scheme: u32,
    pub active_from: u64,
}

#[contractevent]
pub struct KeyRevoked {
    #[topic]
    pub by: Address,
    pub key_id: BytesN<32>,
}

#[contractevent]
pub struct SpeiKeyProposed {
    #[topic]
    pub key_id: BytesN<32>,
    pub scope: SpeiKeyScope,
}

#[contractevent]
pub struct RolesChanged {
    pub admin: Address,
    pub guardian: Address,
}

#[contractevent]
pub struct Consumed {
    #[topic]
    pub app: Address,
    pub doc_hash: BytesN<32>,
    pub issuer: Symbol,
}

#[contract]
pub struct PowEngine;

#[contractimpl]
impl PowEngine {
    /// `verifier`: the companion RSA WASM, including `check_rsa_key` for registration.
    pub fn __constructor(env: Env, admin: Address, guardian: Address, verifier: Address, key_delay: u64) {
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Guardian, &guardian);
        s.set(&DataKey::Verifier, &verifier);
        s.set(&DataKey::Delay, &key_delay);
    }

    /// Admin only. Register a key for generic signature verification.
    pub fn propose_key(env: Env, scheme: u32, issuer: Symbol, material: Bytes, r2: Bytes) -> Result<BytesN<32>, Error> {
        Self::register(env, scheme, issuer, material, r2, None)
    }

    /// Admin only. Register an RS512 key for credit receipts of one SPEI institution.
    pub fn propose_spei_key(env: Env, issuer: Symbol, material: Bytes, r2: Bytes, scope: SpeiKeyScope) -> Result<BytesN<32>, Error> {
        Self::register(env, RS512, issuer, material, r2, Some(scope))
    }

    fn register(env: Env, scheme: u32, issuer: Symbol, material: Bytes, r2: Bytes, spei: Option<SpeiKeyScope>) -> Result<BytesN<32>, Error> {
        Self::admin(&env).require_auth();
        let delay: u64 = env.storage().instance().get(&DataKey::Delay).unwrap();
        let mut active_from = env.ledger().timestamp().checked_add(delay).ok_or(Error::InvalidParams)?;
        if let Some(scope) = &spei {
            active_from = active_from.max(scope.valid_from);
            if !(1..=999).contains(&scope.bank_code) || scope.valid_until <= active_from {
                return Err(Error::InvalidParams);
            }
        }
        let ok = match scheme {
            RS512 | RS256 | PS256 => {
                material.len() == 256
                    && r2.len() == 256
                    && material.get(0).unwrap() >= 0x80
                    && material.get(255).unwrap() & 1 == 1
                    && Self::matches_montgomery_parameter(&env, &material, &r2)
            }
            ES256K | ES256 => {
                if material.len() != 65 || material.get(0) != Some(0x04) || !r2.is_empty() {
                    return Err(Error::InvalidParams);
                }
                let mut point = [0u8; 65];
                material.copy_into_slice(&mut point);
                match scheme {
                    ES256K => k256::PublicKey::from_sec1_bytes(&point).is_ok(),
                    _ => p256::PublicKey::from_sec1_bytes(&point).is_ok(),
                }
            }
            _ => false,
        };
        if !ok {
            return Err(Error::InvalidParams);
        }
        // id = sha256(scheme_be32 || material): the same modulus under two schemes gets
        // two ids, so a key registered for one padding can never be read as another.
        let mut pre = Bytes::from_array(&env, &scheme.to_be_bytes());
        pre.append(&material);
        let key_id: BytesN<32> = env.crypto().sha256(&pre).to_bytes();
        let k = DataKey::Key(key_id.clone());
        // A registered key's label and activation time are fixed: re-proposing could
        // otherwise relabel a live bank key or reset its delay. Revoke first.
        if env.storage().persistent().has(&k) {
            return Err(Error::KeyExists);
        }
        let key = IssuerKey { scheme, issuer: issuer.clone(), material, r2, active_from };
        let scope = spei.clone().map_or(KeyScope::Generic, KeyScope::Spei);
        env.storage().persistent().set(&k, &RegisteredKey { key, scope });
        bump(&env, &k);
        KeyProposed { issuer, key_id: key_id.clone(), scheme, active_from }.publish(&env);
        if let Some(scope) = spei {
            SpeiKeyProposed { key_id: key_id.clone(), scope }.publish(&env);
        }
        Ok(key_id)
    }

    /// Admin or guardian.
    pub fn revoke_key(env: Env, by: Address, key_id: BytesN<32>) -> Result<(), Error> {
        let g: Address = env.storage().instance().get(&DataKey::Guardian).unwrap();
        if by != Self::admin(&env) && by != g {
            return Err(Error::NotAllowed);
        }
        by.require_auth();
        let k = DataKey::Key(key_id.clone());
        if !env.storage().persistent().has(&k) {
            return Err(Error::UnknownKey);
        }
        env.storage().persistent().remove(&k);
        KeyRevoked { by, key_id }.publish(&env);
        Ok(())
    }

    /// Replace the admin and the guardian. Both of the present ones must sign: a stolen admin key
    /// cannot remove the guardian who would revoke its keys, and a stolen guardian key gains nothing.
    pub fn set_roles(env: Env, admin: Address, guardian: Address) {
        let c = Self::config(env.clone());
        c.admin.require_auth();
        // The network refuses a second signature request for one address in one call.
        if c.guardian != c.admin {
            c.guardian.require_auth();
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Guardian, &guardian);
        RolesChanged { admin, guardian }.publish(&env);
    }

    pub fn config(env: Env) -> Config {
        let s = env.storage().instance();
        Config {
            admin: s.get(&DataKey::Admin).unwrap(),
            guardian: s.get(&DataKey::Guardian).unwrap(),
            verifier: s.get(&DataKey::Verifier).unwrap(),
            key_delay: s.get(&DataKey::Delay).unwrap(),
        }
    }

    /// Anyone: pay the rent of this contract and of the RSA verifier, as far ahead as the network
    /// allows. If nobody does, they are archived and the next caller pays to restore them; nothing
    /// is lost and no used mark can be skipped.
    pub fn keep_alive(env: Env) {
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max - 1, max);
        let verifier: Address = env.storage().instance().get(&DataKey::Verifier).unwrap();
        env.deployer().extend_ttl(verifier, max - 1, max);
    }

    /// Anyone may extend a registered bank key's persistent entry.
    pub fn keep_key_alive(env: Env, key_id: BytesN<32>) -> Result<(), Error> {
        let k = DataKey::Key(key_id);
        if !env.storage().persistent().has(&k) {
            return Err(Error::UnknownKey);
        }
        bump(&env, &k);
        Ok(())
    }

    pub fn key(env: Env, key_id: BytesN<32>) -> Option<IssuerKey> {
        let entry: RegisteredKey = env.storage().persistent().get(&DataKey::Key(key_id))?;
        Some(entry.key)
    }

    pub fn spei_scope(env: Env, key_id: BytesN<32>) -> Option<SpeiKeyScope> {
        let entry: RegisteredKey = env.storage().persistent().get(&DataKey::Key(key_id))?;
        match entry.scope {
            KeyScope::Generic => None,
            KeyScope::Spei(scope) => Some(scope),
        }
    }

    /// Read-only check. Does not mark the document used.
    pub fn verify(env: Env, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, Error> {
        Self::check(&env, &key_id, &signed, &sig, false)
    }

    /// Check an original signed CEP and the institution authorized to sign it.
    pub fn verify_spei(env: Env, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, Error> {
        Self::check(&env, &key_id, &signed, &sig, true)
    }

    /// Verify and mark these exact signed bytes used for `app` (which must authorize).
    /// Payment-level uniqueness is the application's responsibility.
    pub fn consume(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, Error> {
        Self::consume_document(env, app, key_id, signed, sig, false)
    }

    /// Consume a CEP only after validating its beneficiary institution.
    pub fn consume_spei(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, Error> {
        Self::consume_document(env, app, key_id, signed, sig, true)
    }

    fn consume_document(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes, spei: bool) -> Result<Proof, Error> {
        app.require_auth();
        let p = Self::check(&env, &key_id, &signed, &sig, spei)?;
        let k = DataKey::Used(app.clone(), p.doc_hash.clone());
        if env.storage().persistent().has(&k) {
            return Err(Error::AlreadyUsed);
        }
        // No rent in advance: an archived mark still counts, because the network refuses a call that
        // touches it without restoring it.
        env.storage().persistent().set(&k, &true);
        bump(&env, &DataKey::Key(key_id));
        Consumed { app, doc_hash: p.doc_hash.clone(), issuer: p.issuer.clone() }.publish(&env);
        Ok(p)
    }

    /// Has `app` already used this document?
    pub fn used(env: Env, app: Address, doc_hash: BytesN<32>) -> bool {
        env.storage().persistent().has(&DataKey::Used(app, doc_hash))
    }

    // ---------------------------------------------------------------- internal

    fn admin(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    fn matches_montgomery_parameter(env: &Env, material: &Bytes, r2: &Bytes) -> bool {
        let verifier: Address = env.storage().instance().get(&DataKey::Verifier).unwrap();
        let args: Vec<Val> = (material.clone(), r2.clone()).into_val(env);
        env.invoke_contract(&verifier, &Symbol::new(env, "check_rsa_key"), args)
    }

    fn check(env: &Env, key_id: &BytesN<32>, signed: &Bytes, sig: &Bytes, spei: bool) -> Result<Proof, Error> {
        let entry: RegisteredKey = env.storage().persistent().get(&DataKey::Key(key_id.clone())).ok_or(Error::UnknownKey)?;
        let key = entry.key;
        let now = env.ledger().timestamp();
        if now < key.active_from {
            return Err(Error::KeyNotActive);
        }
        if let KeyScope::Spei(scope) = entry.scope {
            if now >= scope.valid_until {
                return Err(Error::KeyNotActive);
            }
            if spei && spei_beneficiary_bank(signed)? != scope.bank_code {
                return Err(Error::OutsideSpeiScope);
            }
        } else if spei {
            return Err(Error::OutsideSpeiScope);
        }
        let digest = env.crypto().sha256(signed);
        let ok = match key.scheme {
            RS512 | RS256 | PS256 => {
                if sig.len() != 256 || (key.scheme == RS512 && signed.len() > 2048) {
                    return Err(Error::Malformed);
                }
                let verifier: Address = env.storage().instance().get(&DataKey::Verifier).unwrap();
                let (func, last): (&str, Bytes) = match key.scheme {
                    RS512 => ("verify", signed.clone()),
                    RS256 => ("verify256", digest.to_bytes().into()),
                    _ => ("verify_pss256", digest.to_bytes().into()),
                };
                let args: Vec<Val> = (key.material.clone(), key.r2.clone(), sig.clone(), last).into_val(env);
                env.invoke_contract::<bool>(&verifier, &Symbol::new(env, func), args)
            }
            ES256K => {
                let s = low_s(env, sig, &SECP256K1_N)?;
                let want: BytesN<65> = key.material.clone().try_into().map_err(|_| Error::Malformed)?;
                // Try both recovery ids; the signature is valid iff one gives the key.
                env.crypto().secp256k1_recover(&digest, &s, 0) == want
                    || env.crypto().secp256k1_recover(&digest, &s, 1) == want
            }
            ES256 => {
                let s = low_s(env, sig, &P256_N)?;
                let pk: BytesN<65> = key.material.clone().try_into().map_err(|_| Error::Malformed)?;
                // Host traps on an invalid signature: the whole call fails.
                env.crypto().secp256r1_verify(&pk, &digest, &s);
                true
            }
            _ => false,
        };
        if !ok {
            return Err(Error::BadSignature);
        }
        Ok(Proof { doc_hash: digest.to_bytes(), key_id: key_id.clone(), issuer: key.issuer, scheme: key.scheme })
    }
}

/// The CEP's original signed string has 46 separators. Fields 14 and 15 carry the
/// beneficiary account type (40 for CLABE) and account. Never take the bank from caller metadata.
fn spei_beneficiary_bank(signed: &Bytes) -> Result<u32, Error> {
    const MAX_CEP: usize = 2048;
    let len = signed.len() as usize;
    if len == 0 || len > MAX_CEP {
        return Err(Error::Malformed);
    }
    let mut buf = [0u8; MAX_CEP];
    signed.copy_into_slice(&mut buf[..len]);
    let data = &buf[..len];
    if data.last() != Some(&b'|') || data.iter().filter(|&&b| b == b'|').count() != 46 {
        return Err(Error::Malformed);
    }
    let mut fields = data.split(|&b| b == b'|').skip(14);
    if fields.next() != Some(b"40") {
        return Err(Error::OutsideSpeiScope);
    }
    let clabe = fields.next().ok_or(Error::Malformed)?;
    if clabe.len() != 18 || !clabe.iter().all(u8::is_ascii_digit) {
        return Err(Error::Malformed);
    }
    Ok(clabe[..3].iter().fold(0, |code, &digit| code * 10 + u32::from(digit - b'0')))
}

const SECP256K1_N: [u8; 32] = [
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE,
    0xBA, 0xAE, 0xDC, 0xE6, 0xAF, 0x48, 0xA0, 0x3B, 0xBF, 0xD2, 0x5E, 0x8C, 0xD0, 0x36, 0x41, 0x41,
];
const P256_N: [u8; 32] = [
    0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xBC, 0xE6, 0xFA, 0xAD, 0xA7, 0x17, 0x9E, 0x84, 0xF3, 0xB9, 0xCA, 0xC2, 0xFC, 0x63, 0x25, 0x51,
];

/// r||s with s replaced by n - s when s > n/2. ECDSA accepts both (s, n-s); the host
/// only takes the low form, and real issuers (e.g. OpenSSL-based) emit either.
fn low_s(env: &Env, sig: &Bytes, n: &[u8; 32]) -> Result<BytesN<64>, Error> {
    if sig.len() != 64 {
        return Err(Error::Malformed);
    }
    let mut b = [0u8; 64];
    sig.copy_into_slice(&mut b);
    let mut s = [0u8; 32];
    s.copy_from_slice(&b[32..]);
    let r = &b[..32];
    if r == [0u8; 32] || r >= n.as_slice() {
        return Err(Error::BadSignature);
    }
    if s == [0u8; 32] || s >= *n {
        return Err(Error::BadSignature);
    }
    // half = n >> 1
    let mut half = [0u8; 32];
    let mut carry = 0u8;
    for i in 0..32 {
        half[i] = (n[i] >> 1) | carry;
        carry = (n[i] & 1) << 7;
    }
    if s > half {
        let mut borrow = 0i16;
        for i in (0..32).rev() {
            let mut d = n[i] as i16 - s[i] as i16 - borrow;
            borrow = if d < 0 { d += 256; 1 } else { 0 };
            b[32 + i] = d as u8;
        }
    }
    Ok(BytesN::from_array(env, &b))
}

fn bump(env: &Env, k: &DataKey) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(k, max / 2, max);
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod edge;
