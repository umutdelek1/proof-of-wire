extern crate std;
use super::*;
use pow_engine::{PowEngine as RealEngine, PowEngineClient, PS256};
use soroban_sdk::testutils::Address as _;

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

/// One line of vectors/engine_vectors.txt: name, scheme, key, r2, signature, document.
fn vector(env: &Env, name: &str) -> [Bytes; 4] {
    let all = std::fs::read_to_string("../../vectors/engine_vectors.txt").unwrap();
    let line = all.lines().find(|l| l.split(' ').next() == Some(name)).unwrap();
    let f: std::vec::Vec<&str> = line.split(' ').collect();
    [2, 3, 4, 5].map(|i| Bytes::from_slice(env, &hex(f[i].trim())))
}

struct W {
    env: Env,
    app: BankApprovalClient<'static>,
    engine: PowEngineClient<'static>,
    key: BytesN<32>,
    doc: Bytes,
    sig: Bytes,
}

fn setup(vector_name: &str, scheme: u32, issuer: &str) -> W {
    let env = Env::default();
    env.mock_all_auths();
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let engine = env.register(RealEngine, (Address::generate(&env), Address::generate(&env), verifier, 0u64));
    let [n, r2, sig, doc] = vector(&env, vector_name);
    let engine_client = PowEngineClient::new(&env, &engine);
    let issuer = Symbol::new(&env, issuer);
    let key = if scheme == RS512 {
        engine_client.propose_spei_key(&issuer, &n, &r2, &pow_engine::SpeiKeyScope { bank_code: 646, valid_from: 0, valid_until: u64::MAX })
    } else {
        engine_client.propose_key(&scheme, &issuer, &n, &r2)
    };
    let app = BankApprovalClient::new(&env, &env.register(BankApproval, (engine,)));
    env.set_auths(&[]); // from here on nobody has signed anything: only the bank's signature counts
    W { env, app, engine: engine_client, key, doc, sig }
}

#[test]
fn x01_a_document_the_bank_signed_is_approved() {
    let w = setup("mx_cep", RS512, "MX_BANXICO");
    let p = w.app.approve(&w.key, &w.doc, &w.sig);
    assert_eq!(p.doc_hash, w.env.crypto().sha256(&w.doc).to_bytes());
}

#[test]
fn x02_a_changed_document_is_refused() {
    let w = setup("mx_cep", RS512, "MX_BANXICO");
    let mut doc = w.doc.clone();
    doc.set(10, doc.get(10).unwrap() ^ 1);
    assert!(w.app.try_approve(&w.key, &doc, &w.sig).is_err());
}

#[test]
fn x03_a_document_counts_once() {
    let w = setup("mx_cep", RS512, "MX_BANXICO");
    w.app.approve(&w.key, &w.doc, &w.sig);
    assert!(w.app.try_approve(&w.key, &w.doc, &w.sig).is_err());
}

#[test]
fn x04_another_registered_issuer_is_not_enough() {
    let w = setup("uk_ob", PS256, "GB_OB");
    assert_eq!(w.app.try_approve(&w.key, &w.doc, &w.sig).err(), Some(Ok(Error::WrongIssuer.into())));
}

#[test]
fn x05_the_expected_issuer_with_the_wrong_scheme_is_refused_before_consume() {
    let w = setup("uk_ob", PS256, "MX_BANXICO");
    assert_eq!(w.app.try_approve(&w.key, &w.doc, &w.sig).err(), Some(Ok(Error::WrongScheme.into())));
    let hash = w.env.crypto().sha256(&w.doc).to_bytes();
    assert!(!w.engine.used(&w.app.address, &hash));
}
