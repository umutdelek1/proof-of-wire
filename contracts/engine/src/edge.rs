#![cfg(test)]
//! Regression tests for `pow_engine` (E9).
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use std::string::String;

const T0: u64 = 1_797_000_000;
const DELAY: u64 = 2 * 86_400;

fn hex(s: &str) -> std::vec::Vec<u8> {
    if s == "-" {
        return std::vec::Vec::new();
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

struct V {
    scheme: u32,
    material: std::vec::Vec<u8>,
    r2: std::vec::Vec<u8>,
}

fn vec_of(name: &str) -> V {
    let t = std::fs::read_to_string("../../vectors/engine_vectors.txt").unwrap();
    let l: std::vec::Vec<String> = t.lines().find(|l| l.split(' ').next() == Some(name)).unwrap().split(' ').map(String::from).collect();
    V { scheme: l[1].parse().unwrap(), material: hex(&l[2]), r2: hex(&l[3]) }
}

/// E9: The registered modulus and its Montgomery parameter must belong together.
#[test]
fn e9_propose_key_rejects_inconsistent_r2() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let id = env.register(PowEngine, (Address::generate(&env), Address::generate(&env), verifier, DELAY));
    let c = PowEngineClient::new(&env, &id);

    let mx = vec_of("mx_cep");
    let other = vec_of("in_irp");
    assert_ne!(other.r2, mx.r2);

    let issuer = Symbol::new(&env, "MX_BANXICO");
    let modulus = Bytes::from_slice(&env, &mx.material);
    assert_eq!(
        c.try_propose_key(&mx.scheme, &issuer, &modulus, &Bytes::from_slice(&env, &other.r2)),
        Err(Ok(Error::InvalidParams)),
    );
    assert!(c.try_propose_key(&mx.scheme, &issuer, &modulus, &Bytes::from_slice(&env, &mx.r2)).is_ok());
}
