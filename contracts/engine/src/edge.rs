#![cfg(test)]
//! Edge-case tests for `pow_engine` (E9).
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use std::string::String;

const T0: u64 = 1_797_000_000;
const DELAY: u64 = 2 * 86_400;

// sig' = sig * k^-1 mod n, where n = mx_cep.material, sig = mx_cep.sig,
// r2_wrong = in_irp.r2, R = 2^2048, k = r2_wrong * R^-2 mod n.
const E9_SIG_PRIME_HEX: &str = "8399364877f65303e4b00d3d0ffb3a062227d272ed29ef01d540ddaa4878f508b60c77d41a3c26d987b3e39842a5e6a8fe0c955d188167656885ebb2dad187257da443c87d20c0fa4917ffeb70671d659c376149dcad33c7e1d931ccd424de211ebd73272e42ca475347c98b4feb445521b72091c8f8b50de0ce7d1da7cf8fb5d20342f840dc39cdcb14e5142b3ac87cec26e8273ecfb745ecc03a1096a8719fa6267936f2f4cdcd9ea48899e6f32777314012fe0020d5f65ad801ede444c35c74ac6be386c987736a3278b40d4e2e53b7fb7582e89eb2d04f9d938c794924f8c387fb1bce2202a4948d30e5c5dcfffdee9a7f276d3bd6e785753a9ebb6af1cf";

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

/// E9 (known limit, to be inverted in phase 2 / İ-9): `propose_key` currently checks only that
/// `r2.len() == 256` and does not verify `r2 == R^2 mod n`. Pairing `mx_cep`'s modulus with
/// `in_irp`'s `r2` is accepted, causes genuine signatures to fail, and allows a rescaled
/// `sig' = sig * k^-1 mod n` to verify and consume. In phase 2 (İ-9), this test will be inverted
/// to expect `Err(Ok(Error::InvalidParams))` from `try_propose_key`.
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

    // Rescaled signature sig' = sig * k^-1 mod n (with k = r2_wrong * R^-2 mod n) cancels the wrong r2 and verifies.
    let sig_prime_bytes = hex(E9_SIG_PRIME_HEX);
    assert_ne!(sig_prime_bytes, mx.sig);
    let sig_prime = Bytes::from_slice(&env, &sig_prime_bytes);
    let proof = c.verify(&key_id, &msg, &sig_prime);
    assert_eq!(proof.doc_hash, env.crypto().sha256(&msg).to_bytes());
    assert_eq!(proof.key_id, key_id);
    assert_eq!(proof.issuer, Symbol::new(&env, "MX_BANXICO"));
    assert_eq!(proof.scheme, RS512);

    // `consume` also accepts sig' and marks the document hash used.
    let app = Address::generate(&env);
    let consumed = c.consume(&app, &key_id, &msg, &sig_prime);
    assert_eq!(consumed, proof);
    assert!(c.used(&app, &proof.doc_hash));
}
