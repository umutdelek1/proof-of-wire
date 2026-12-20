//! The smallest contract that accepts a bank's signature as an approval. Copy it into your own.
#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, Address, Bytes, BytesN, Env, Symbol,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    WrongIssuer = 1,
    WrongScheme = 2,
}

#[contract]
pub struct BankApproval;

const ENGINE: Symbol = symbol_short!("engine");
const RS512: u32 = 0;

// --- shown on the site: start
#[contracttype]
pub struct Proof {
    pub doc_hash: BytesN<32>,
    pub key_id: BytesN<32>,
    pub issuer: Symbol,
    pub scheme: u32,
}

#[contractclient(name = "PowEngine")]
pub trait Engine {
    fn verify(env: Env, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Proof;

    fn consume_spei(
        env: Env, app: Address,
        key_id: BytesN<32>, signed: Bytes, sig: Bytes,
    ) -> Proof;
}

#[contractimpl]
impl BankApproval {
    /// Set once. Never take the engine's address from a caller.
    pub fn __constructor(env: Env, engine: Address) {
        env.storage().instance().set(&ENGINE, &engine);
    }

    pub fn approve(
        env: Env, key_id: BytesN<32>, signed: Bytes, sig: Bytes,
    ) -> Proof {
        let at: Address = env.storage().instance().get(&ENGINE).unwrap();
        let engine = PowEngine::new(&env, &at);
        let me = env.current_contract_address();

        let proof = engine.verify(&key_id, &signed, &sig);
        if proof.issuer != Symbol::new(&env, "MX_BANXICO") {
            panic_with_error!(&env, Error::WrongIssuer);
        }
        if proof.scheme != RS512 {
            panic_with_error!(&env, Error::WrongScheme);
        }
        // A payment application also checks the account, amount and reference here.
        // consume_spei checks the beneficiary's institution and marks the bytes used here.
        engine.consume_spei(&me, &key_id, &signed, &sig)
    }
}
// --- shown on the site: end

#[cfg(test)]
mod test;
