#![cfg(test)]
//! Edge-case tests for `pow_engine` (E9).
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
    sig: std::vec::Vec<u8>,
    msg: std::vec::Vec<u8>,
}

fn vec_of(name: &str) -> V {
    let t = std::fs::read_to_string("../../vectors/engine_vectors.txt").unwrap();
    let l: std::vec::Vec<String> = t.lines().find(|l| l.split(' ').next() == Some(name)).unwrap().split(' ').map(String::from).collect();
    V { scheme: l[1].parse().unwrap(), material: hex(&l[2]), r2: hex(&l[3]), sig: hex(&l[4]), msg: hex(&l[5]) }
}

/// E9 (known limit, to be inverted in phase 2 / İ-9): `propose_key` checks only that
/// `r2.len() == 256` and does not verify `r2 == R^2 mod n`. Pairing `mx_cep`'s modulus with
/// `in_irp`'s `r2` is accepted, and genuine signatures under that key then fail. The test reads
/// the vectors at run time (CI regenerates them with fresh keys), so it holds for any key pair.
/// In phase 2 (İ-9) it is inverted to expect `Err(Ok(Error::InvalidParams))` from `try_propose_key`.
#[test]
fn known_limit_propose_key_accepts_inconsistent_r2() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let id = env.register(PowEngine, (Address::generate(&env), Address::generate(&env), verifier, DELAY));
    let c = PowEngineClient::new(&env, &id);

    let mx = vec_of("mx_cep");
    let other = vec_of("in_irp");
    assert_ne!(other.r2, mx.r2);

    // propose_key accepts mx_cep's modulus paired with in_irp's r2 (only checks length == 256).
    let key_id = c.propose_key(
        &mx.scheme,
        &Symbol::new(&env, "MX_BANXICO"),
        &Bytes::from_slice(&env, &mx.material),
        &Bytes::from_slice(&env, &other.r2),
    );
    env.ledger().set_timestamp(T0 + DELAY);

    let msg = Bytes::from_slice(&env, &mx.msg);
    let sig = Bytes::from_slice(&env, &mx.sig);
    // Genuine signature fails with BadSignature because Montgomery entry multiplies by wrong r2.
    assert_eq!(c.try_verify(&key_id, &msg, &sig), Err(Ok(Error::BadSignature)));
}
