#![cfg(test)]
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use std::string::String;

const T0: u64 = 1_797_000_000;
const DELAY: u64 = 2 * 86_400;

fn hex(s: &str) -> std::vec::Vec<u8> {
    if s == "-" { return std::vec::Vec::new(); }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
struct V { scheme: u32, material: std::vec::Vec<u8>, r2: std::vec::Vec<u8>, sig: std::vec::Vec<u8>, msg: std::vec::Vec<u8> }
fn vec_of(name: &str) -> V {
    let t = std::fs::read_to_string("../../vectors/engine_vectors.txt").unwrap();
    let l: std::vec::Vec<String> = t.lines().find(|l| l.split(' ').next() == Some(name)).unwrap().split(' ').map(String::from).collect();
    V { scheme: l[1].parse().unwrap(), material: hex(&l[2]), r2: hex(&l[3]), sig: hex(&l[4]), msg: hex(&l[5]) }
}
struct W { env: Env, c: PowEngineClient<'static>, admin: Address, guardian: Address }
fn setup() -> W {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let verifier = env.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let admin = Address::generate(&env);
    let guardian = Address::generate(&env);
    let args = (admin.clone(), guardian.clone(), verifier, DELAY);
    let id = match std::env::var_os("POW_ENGINE_TEST_WASM") {
        Some(path) => env.register(std::fs::read(path).unwrap().as_slice(), args),
        None => env.register(PowEngine, args),
    };
    let c = PowEngineClient::new(&env, &id);
    W { env, c, admin, guardian }
}
fn b(env: &Env, v: &[u8]) -> Bytes { Bytes::from_slice(env, v) }
fn reg(w: &W, name: &str, label: &str) -> (BytesN<32>, V) {
    let v = vec_of(name);
    let id = w.c.propose_key(&v.scheme, &Symbol::new(&w.env, label), &b(&w.env, &v.material), &b(&w.env, &v.r2));
    (id, v)
}
fn go_live(w: &W) { w.env.ledger().set_timestamp(T0 + DELAY); }

#[test]
fn spei_keys_are_limited_to_the_registered_institution_and_validity_window() {
    let w = setup();
    let v = vec_of("mx_cep");
    let scope = SpeiKeyScope { bank_code: 646, valid_from: T0 + DELAY + 60, valid_until: T0 + DELAY + 120 };
    let key = w.c.propose_spei_key(&Symbol::new(&w.env, "MX_BANXICO"), &b(&w.env, &v.material), &b(&w.env, &v.r2), &scope);
    let (doc, sig) = (b(&w.env, &v.msg), b(&w.env, &v.sig));
    assert_eq!(w.c.spei_scope(&key), Some(scope.clone()));
    go_live(&w);
    assert_eq!(w.c.try_verify_spei(&key, &doc, &sig), Err(Ok(Error::KeyNotActive)));
    w.env.ledger().set_timestamp(scope.valid_from);
    assert!(w.c.try_verify_spei(&key, &doc, &sig).is_ok_and(|result| result.is_ok()));
    w.env.ledger().set_timestamp(scope.valid_until);
    assert_eq!(w.c.try_verify_spei(&key, &doc, &sig), Err(Ok(Error::KeyNotActive)));
    w.c.revoke_key(&w.guardian, &key);
    assert_eq!(w.c.spei_scope(&key), None);
}

#[test]
fn spei_requires_explicit_authority_for_the_beneficiarys_bank() {
    let w = setup();
    let (generic, v) = reg(&w, "mx_cep", "MX_BANXICO");
    go_live(&w);
    let (doc, sig) = (b(&w.env, &v.msg), b(&w.env, &v.sig));
    assert_eq!(w.c.verify(&generic, &doc, &sig).key_id, generic);
    assert_eq!(w.c.try_verify_spei(&generic, &doc, &sig), Err(Ok(Error::OutsideSpeiScope)));

    let other = setup();
    let issuer = Symbol::new(&other.env, "MX_BANXICO");
    let scope = SpeiKeyScope { bank_code: 12, valid_from: T0, valid_until: T0 + DELAY + 120 };
    let key = other.c.propose_spei_key(&issuer, &b(&other.env, &v.material), &b(&other.env, &v.r2), &scope);
    go_live(&other);
    let (doc, sig) = (b(&other.env, &v.msg), b(&other.env, &v.sig));
    let app = Address::generate(&other.env);
    assert_eq!(other.c.try_consume_spei(&app, &key, &doc, &sig), Err(Ok(Error::OutsideSpeiScope)));
    assert!(!other.c.used(&app, &other.env.crypto().sha256(&doc).to_bytes()));
}

#[test]
fn k01_all_five_schemes_verify_and_cost() {
    let w = setup();
    let names = [("mx_cep", "MX_BANXICO"), ("in_irp", "IN_NIC_IRP"), ("uk_ob", "GB_BANK"), ("sa_zatca", "SA_ZATCA"), ("es256", "FAPI_ES256")];
    let ids: std::vec::Vec<_> = names.iter().map(|(n, l)| {
        w.env.cost_estimate().budget().reset_default();
        let key = reg(&w, n, l);
        let cpu = w.env.cost_estimate().budget().cpu_instruction_cost();
        std::println!("{n:9} registration cpu_insns={cpu:>10}");
        key
    }).collect();
    go_live(&w);
    for ((n, l), (id, v)) in names.iter().zip(ids.iter()) {
        w.env.cost_estimate().budget().reset_default();
        let p = w.c.verify(id, &b(&w.env, &v.msg), &b(&w.env, &v.sig));
        let cpu = w.env.cost_estimate().budget().cpu_instruction_cost();
        std::println!("{n:9} scheme={} issuer={l:11} cpu_insns={cpu:>10}", v.scheme);
        assert_eq!(p.issuer, Symbol::new(&w.env, l));
        assert_eq!(p.scheme, v.scheme);
        assert_eq!(p.doc_hash, w.env.crypto().sha256(&b(&w.env, &v.msg)).to_bytes());
        assert!(cpu < 40_000_000);
    }
}

#[test]
fn k02_tampered_documents_rejected() {
    let w = setup();
    let ids: std::vec::Vec<_> = ["mx_cep", "in_irp", "uk_ob", "sa_zatca"].iter().map(|n| reg(&w, n, "X")).collect();
    go_live(&w);
    for (id, v) in &ids {
        let mut m = v.msg.clone();
        let i = m.len() / 2;
        m[i] ^= 1;
        assert_eq!(w.c.try_verify(id, &b(&w.env, &m), &b(&w.env, &v.sig)), Err(Ok(Error::BadSignature)));
    }
    // P-256: the host traps on a bad signature, so the call fails outright.
    let (id, v) = reg(&w, "es256", "X");
    w.env.ledger().set_timestamp(T0 + 2 * DELAY);
    let mut m = v.msg.clone();
    m[3] ^= 1;
    assert!(w.c.try_verify(&id, &b(&w.env, &m), &b(&w.env, &v.sig)).is_err());
}

#[test]
fn k03_key_delay_then_active() {
    let w = setup();
    let (id, v) = reg(&w, "uk_ob", "GB_BANK");
    w.env.ledger().set_timestamp(T0 + DELAY - 1);
    assert_eq!(w.c.try_verify(&id, &b(&w.env, &v.msg), &b(&w.env, &v.sig)), Err(Ok(Error::KeyNotActive)));
    go_live(&w);
    assert!(w.c.try_verify(&id, &b(&w.env, &v.msg), &b(&w.env, &v.sig)).is_ok());
}

#[test]
fn k04_unknown_and_revoked_keys() {
    let w = setup();
    let (id, v) = reg(&w, "in_irp", "IN_NIC_IRP");
    go_live(&w);
    let bogus = BytesN::from_array(&w.env, &[9u8; 32]);
    assert_eq!(w.c.try_verify(&bogus, &b(&w.env, &v.msg), &b(&w.env, &v.sig)), Err(Ok(Error::UnknownKey)));
    let stranger = Address::generate(&w.env);
    assert_eq!(w.c.try_revoke_key(&stranger, &id), Err(Ok(Error::NotAllowed)));
    w.c.revoke_key(&w.guardian, &id);
    assert_eq!(w.c.try_verify(&id, &b(&w.env, &v.msg), &b(&w.env, &v.sig)), Err(Ok(Error::UnknownKey)));
    let (id2, _) = reg(&w, "in_irp", "IN_NIC_IRP");
    assert_eq!(id, id2);
    w.c.revoke_key(&w.admin, &id2);
    assert!(w.c.key(&id2).is_none());
}

#[test]
fn k05_scheme_confusion_impossible() {
    // The same RSA modulus registered under another padding gets a different id and
    // the signature does not verify under it.
    let w = setup();
    let uk = vec_of("uk_ob");
    let inn = vec_of("in_irp");
    let e = &w.env;
    let uk_as_rs256 = w.c.propose_key(&RS256, &Symbol::new(e, "X"), &b(e, &uk.material), &b(e, &uk.r2));
    let in_as_ps256 = w.c.propose_key(&PS256, &Symbol::new(e, "X"), &b(e, &inn.material), &b(e, &inn.r2));
    let in_as_rs512 = w.c.propose_key(&RS512, &Symbol::new(e, "X"), &b(e, &inn.material), &b(e, &inn.r2));
    let (uk_ps, _) = reg(&w, "uk_ob", "GB");
    assert_ne!(uk_as_rs256, uk_ps);
    go_live(&w);
    assert_eq!(w.c.try_verify(&uk_as_rs256, &b(e, &uk.msg), &b(e, &uk.sig)), Err(Ok(Error::BadSignature)));
    assert_eq!(w.c.try_verify(&in_as_ps256, &b(e, &inn.msg), &b(e, &inn.sig)), Err(Ok(Error::BadSignature)));
    assert_eq!(w.c.try_verify(&in_as_rs512, &b(e, &inn.msg[..2048]), &b(e, &inn.sig)), Err(Ok(Error::BadSignature)));
    // and a signature from one issuer does not pass under another issuer's key
    let mx = vec_of("mx_cep");
    assert_eq!(w.c.try_verify(&uk_ps, &b(e, &mx.msg), &b(e, &mx.sig)), Err(Ok(Error::BadSignature)));
}

#[test]
fn k06_consume_once_per_app_and_never_for_another_app() {
    let w = setup();
    let (id, v) = reg(&w, "mx_cep", "MX_BANXICO");
    go_live(&w);
    let (escrow, mint) = (Address::generate(&w.env), Address::generate(&w.env));
    let e = &w.env;
    let p = w.c.consume(&escrow, &id, &b(e, &v.msg), &b(e, &v.sig));
    assert!(w.c.used(&escrow, &p.doc_hash) && !w.c.used(&mint, &p.doc_hash));
    assert_eq!(w.c.try_consume(&escrow, &id, &b(e, &v.msg), &b(e, &v.sig)), Err(Ok(Error::AlreadyUsed)));
    assert!(w.c.try_consume(&mint, &id, &b(e, &v.msg), &b(e, &v.sig)).is_ok());
    // read-only verify still answers, and does not consume anything
    let (id2, v2) = reg(&w, "in_irp", "IN");
    w.env.ledger().set_timestamp(T0 + 2 * DELAY);
    let q = w.c.verify(&id2, &b(e, &v2.msg), &b(e, &v2.sig));
    assert!(!w.c.used(&mint, &q.doc_hash));
    // a failed proof consumes nothing
    let mut m = v2.msg.clone();
    m[100] ^= 1;
    assert!(w.c.try_consume(&mint, &id2, &b(e, &m), &b(e, &v2.sig)).is_err());
    assert!(!w.c.used(&mint, &e.crypto().sha256(&b(e, &m)).to_bytes()));
}

#[test]
fn k07_auth_is_required() {
    let w = setup();
    let e = &w.env;
    let v = vec_of("uk_ob");
    e.set_auths(&[]);
    let r = w.c.try_propose_key(&PS256, &Symbol::new(e, "GB"), &b(e, &v.material), &b(e, &v.r2));
    assert!(r.is_err(), "propose without admin auth must fail");
    e.mock_all_auths();
    let id = w.c.propose_key(&PS256, &Symbol::new(e, "GB"), &b(e, &v.material), &b(e, &v.r2));
    go_live(&w);
    let app = Address::generate(e);
    let other = Address::generate(e);
    let (msg, sig) = (b(e, &v.msg), b(e, &v.sig));
    let inv = MockAuthInvoke { contract: &w.c.address, fn_name: "consume", args: (app.clone(), id.clone(), msg.clone(), sig.clone()).into_val(e), sub_invokes: &[] };
    e.set_auths(&[]);
    let r = w.c.mock_auths(&[MockAuth { address: &other, invoke: &inv }]).try_consume(&app, &id, &msg, &sig);
    assert!(r.is_err(), "consume needs the app's own auth");
    let r = w.c.mock_auths(&[MockAuth { address: &app, invoke: &inv }]).try_consume(&app, &id, &msg, &sig);
    assert!(r.is_ok());
    e.mock_all_auths();
    let inv2 = MockAuthInvoke { contract: &w.c.address, fn_name: "revoke_key", args: (w.guardian.clone(), id.clone()).into_val(e), sub_invokes: &[] };
    e.set_auths(&[]);
    let r = w.c.mock_auths(&[MockAuth { address: &other, invoke: &inv2 }]).try_revoke_key(&w.guardian, &id);
    assert!(r.is_err(), "naming the guardian is not enough, it must sign");
}

#[test]
fn k08_high_s_ecdsa_accepted_after_normalization() {
    let w = setup();
    let (id, v) = reg(&w, "sa_zatca", "SA_ZATCA");
    let (id2, v2) = reg(&w, "es256", "FAPI");
    go_live(&w);
    let e = &w.env;
    let hi = vec_of("sa_zatca_highs");
    let hi2 = vec_of("es256_highs");
    assert_ne!(hi.sig, v.sig);
    assert!(w.c.try_verify(&id, &b(e, &hi.msg), &b(e, &hi.sig)).is_ok());
    assert!(w.c.try_verify(&id2, &b(e, &hi2.msg), &b(e, &hi2.sig)).is_ok());
    // both forms name the same document: consuming one blocks the other
    let app = Address::generate(e);
    w.c.consume(&app, &id, &b(e, &v.msg), &b(e, &v.sig));
    assert_eq!(w.c.try_consume(&app, &id, &b(e, &hi.msg), &b(e, &hi.sig)), Err(Ok(Error::AlreadyUsed)));
    let _ = v2;
}

#[test]
fn k09_bad_key_params_rejected() {
    let w = setup();
    let e = &w.env;
    let uk = vec_of("uk_ob");
    let sa = vec_of("sa_zatca");
    let s = Symbol::new(e, "X");
    assert_eq!(w.c.try_propose_key(&PS256, &s, &b(e, &uk.material[1..]), &b(e, &uk.r2)), Err(Ok(Error::InvalidParams)));
    assert_eq!(w.c.try_propose_key(&PS256, &s, &b(e, &uk.material), &b(e, &uk.r2[1..])), Err(Ok(Error::InvalidParams)));
    let mut small = uk.material.clone();
    small[0] = 0x7f;
    assert_eq!(w.c.try_propose_key(&RS256, &s, &b(e, &small), &b(e, &uk.r2)), Err(Ok(Error::InvalidParams)));
    let mut comp = sa.material.clone();
    comp[0] = 0x02;
    assert_eq!(w.c.try_propose_key(&ES256K, &s, &b(e, &comp), &b(e, &[])), Err(Ok(Error::InvalidParams)));
    assert_eq!(w.c.try_propose_key(&ES256K, &s, &b(e, &sa.material[..64]), &b(e, &[])), Err(Ok(Error::InvalidParams)));
    assert_eq!(w.c.try_propose_key(&ES256K, &s, &b(e, &sa.material), &b(e, &uk.r2)), Err(Ok(Error::InvalidParams)));
    assert_eq!(w.c.try_propose_key(&9, &s, &b(e, &sa.material), &b(e, &[])), Err(Ok(Error::InvalidParams)));
}

#[test]
fn k10_malformed_signatures_and_oversize_documents() {
    let w = setup();
    let (mx, v) = reg(&w, "mx_cep", "MX");
    let (sa, s) = reg(&w, "sa_zatca", "SA");
    go_live(&w);
    let e = &w.env;
    assert_eq!(w.c.try_verify(&mx, &b(e, &v.msg), &b(e, &v.sig[1..])), Err(Ok(Error::Malformed)));
    assert_eq!(w.c.try_verify(&sa, &b(e, &s.msg), &b(e, &s.sig[1..])), Err(Ok(Error::Malformed)));
    let big = std::vec![b'|'; 2049];
    assert_eq!(w.c.try_verify(&mx, &b(e, &big), &b(e, &v.sig)), Err(Ok(Error::Malformed)));
    let ok = std::vec![b'|'; 2048];
    assert_eq!(w.c.try_verify(&mx, &b(e, &ok), &b(e, &v.sig)), Err(Ok(Error::BadSignature)));
}

#[test]
fn k11_ecdsa_k1_edge_cases() {
    // recovery id 1 must be tried; s just under n/2 is already low and must stay as is.
    let w = setup();
    let (id, _) = reg(&w, "sa_rid1", "SA_ZATCA");
    go_live(&w);
    let e = &w.env;
    for n in ["sa_rid1", "sa_near_half"] {
        let v = vec_of(n);
        assert!(w.c.try_verify(&id, &b(e, &v.msg), &b(e, &v.sig)).is_ok(), "{n}");
    }
}

#[test]
fn k12_registered_key_cannot_be_relabelled_or_reset() {
    let w = setup();
    let (id, v) = reg(&w, "mx_cep", "MX_BANXICO");
    go_live(&w);
    let e = &w.env;
    assert_eq!(w.c.try_propose_key(&v.scheme, &Symbol::new(e, "GB_BANK"), &b(e, &v.material), &b(e, &v.r2)), Err(Ok(Error::KeyExists)));
    let k = w.c.key(&id).unwrap();
    assert_eq!(k.issuer, Symbol::new(e, "MX_BANXICO"));
    assert_eq!(k.active_from, T0 + DELAY);
    assert!(w.c.try_verify(&id, &b(e, &v.msg), &b(e, &v.sig)).is_ok());
}

/// Name of the last event this contract published, e.g. `key_proposed`.
fn last_event(w: &W) -> String {
    use soroban_sdk::{testutils::Events as _, xdr::{ContractEventBody, ScVal}};
    let all = w.env.events().all().filter_by_contract(&w.c.address);
    let ContractEventBody::V0(body) = &all.events().last().expect("no event").body;
    match &body.topics[0] { ScVal::Symbol(s) => s.0.to_utf8_string_lossy(), o => panic!("{o:?}") }
}

/// The delay only protects anyone if a new key can be seen while it waits.
#[test]
fn k13_proposing_and_revoking_a_key_is_public() {
    let w = setup();
    let (id, _) = reg(&w, "mx_cep", "MX_BANXICO");
    assert_eq!(last_event(&w), "key_proposed");
    w.c.revoke_key(&w.guardian, &id);
    assert_eq!(last_event(&w), "key_revoked");
    assert_eq!(w.c.try_revoke_key(&w.guardian, &id), Err(Ok(Error::UnknownKey))); // and nothing to announce twice
}

#[test]
fn k14_an_even_modulus_is_refused() {
    let w = setup();
    // 2^2047 is full-width and has an R^2 remainder of zero, but it is even.
    let mut modulus = [0u8; 256];
    modulus[0] = 0x80;
    assert_eq!(
        w.c.try_propose_key(&RS512, &Symbol::new(&w.env, "X"), &b(&w.env, &modulus), &b(&w.env, &[0; 256])),
        Err(Ok(Error::InvalidParams)),
    );
}

/// Roles change only with both signatures: neither stolen key is enough.
#[test]
fn k15_one_stolen_role_key_cannot_take_over() {
    let w = setup();
    let (a2, g2) = (Address::generate(&w.env), Address::generate(&w.env));
    let args: soroban_sdk::Vec<soroban_sdk::Val> = (a2.clone(), g2.clone()).into_val(&w.env);
    let inv = MockAuthInvoke { contract: &w.c.address, fn_name: "set_roles", args, sub_invokes: &[] };
    for thief in [&w.admin, &w.guardian] {
        assert!(w.c.mock_auths(&[MockAuth { address: thief, invoke: &inv }]).try_set_roles(&a2, &g2).is_err());
    }
    assert_eq!((w.c.config().admin, w.c.config().guardian), (w.admin.clone(), w.guardian.clone()));
    w.c.mock_auths(&[MockAuth { address: &w.admin, invoke: &inv }, MockAuth { address: &w.guardian, invoke: &inv }]).set_roles(&a2, &g2);
    assert_eq!((w.c.config().admin, w.c.config().guardian, w.c.config().key_delay), (a2, g2, DELAY));
    w.env.mock_all_auths();
    let (id, _) = reg(&w, "mx_cep", "MX_BANXICO");
    assert_eq!(w.c.try_revoke_key(&w.guardian, &id), Err(Ok(Error::NotAllowed))); // the old guardian is out
}

/// One account holding both roles signs once: asking it twice in one call would always fail.
#[test]
fn k18_one_account_with_both_roles_can_hand_them_over() {
    let w = setup();
    let both = Address::generate(&w.env);
    w.env.mock_all_auths();
    w.c.set_roles(&both, &both);
    let (a2, g2) = (Address::generate(&w.env), Address::generate(&w.env));
    let args: soroban_sdk::Vec<soroban_sdk::Val> = (a2.clone(), g2.clone()).into_val(&w.env);
    let inv = MockAuthInvoke { contract: &w.c.address, fn_name: "set_roles", args, sub_invokes: &[] };
    assert!(w.c.mock_auths(&[MockAuth { address: &both, invoke: &inv }]).try_set_roles(&a2, &g2).is_ok());
    assert_eq!((w.c.config().admin, w.c.config().guardian), (a2, g2));
}

/// Without `keep_alive` the engine and its verifier live only as long as the network's minimum.
#[test]
fn k16_keep_alive_extends_the_engine_and_its_verifier() {
    use soroban_sdk::testutils::{storage::Instance as _, Deployer as _};
    let w = setup();
    let verifier = w.c.config().verifier;
    let ttl = || (w.env.as_contract(&w.c.address, || w.env.storage().instance().get_ttl()), w.env.deployer().get_contract_instance_ttl(&verifier), w.env.deployer().get_contract_code_ttl(&verifier));
    let before = ttl();
    w.c.mock_auths(&[]).keep_alive(); // anyone may pay
    let after = ttl();
    let max = w.env.as_contract(&w.c.address, || w.env.storage().max_ttl());
    assert!(before.0 < after.0 && before.1 < after.1 && before.2 < after.2, "{before:?} {after:?}");
    assert!(after.0 >= max - 1 && after.1 >= max - 1 && after.2 >= max - 1, "{after:?} {max}");
}

/// s = 0, s = n and s > n are outside the signature space.
#[test]
fn k17_ecdsa_s_must_be_in_range() {
    let w = setup();
    for (name, n) in [("sa_zatca", SECP256K1_N), ("es256", P256_N)] {
        let (id, v) = reg(&w, name, "X");
        go_live(&w);
        let mut above = n;
        above[31] += 1;
        for s in [[0u8; 32], n, above, [0xff; 32]] {
            let mut sig = v.sig.clone();
            sig[32..].copy_from_slice(&s);
            assert_eq!(w.c.try_verify(&id, &b(&w.env, &v.msg), &b(&w.env, &sig)), Err(Ok(Error::BadSignature)), "{name}");
        }
        w.env.ledger().set_timestamp(T0);
    }
}

#[test]
fn k19_ecdsa_r_must_be_in_range() {
    let w = setup();
    for (name, n) in [("sa_zatca", SECP256K1_N), ("es256", P256_N)] {
        let (id, v) = reg(&w, name, "X");
        go_live(&w);
        for r in [[0u8; 32], n, [0xff; 32]] {
            let mut sig = v.sig.clone();
            sig[..32].copy_from_slice(&r);
            assert_eq!(w.c.try_verify(&id, &b(&w.env, &v.msg), &b(&w.env, &sig)), Err(Ok(Error::BadSignature)), "{name}");
        }
        w.env.ledger().set_timestamp(T0);
    }
}

#[test]
fn k20_public_keys_off_either_curve_are_rejected() {
    let w = setup();
    let mut off_curve = [0u8; 65];
    off_curve[0] = 4;
    for scheme in [ES256K, ES256] {
        assert_eq!(
            w.c.try_propose_key(&scheme, &Symbol::new(&w.env, "X"), &b(&w.env, &off_curve), &b(&w.env, &[])),
            Err(Ok(Error::InvalidParams)),
        );
    }
}

#[test]
fn k21_key_activation_rejects_timestamp_overflow() {
    let w = setup();
    let v = vec_of("mx_cep");
    let issuer = Symbol::new(&w.env, "MX");
    let material = b(&w.env, &v.material);
    let r2 = b(&w.env, &v.r2);
    w.env.ledger().set_timestamp(u64::MAX - DELAY + 1);
    assert_eq!(w.c.try_propose_key(&v.scheme, &issuer, &material, &r2), Err(Ok(Error::InvalidParams)));
    w.env.ledger().set_timestamp(u64::MAX - DELAY);
    let id = w.c.propose_key(&v.scheme, &issuer, &material, &r2);
    assert_eq!(w.c.key(&id).unwrap().active_from, u64::MAX);
}

fn key_ttl(w: &W, id: &BytesN<32>) -> u32 {
    use soroban_sdk::testutils::storage::Persistent as _;
    w.env.as_contract(&w.c.address, || w.env.storage().persistent().get_ttl(&DataKey::Key(id.clone())))
}

fn advance_to_key_renewal(w: &W) -> u32 {
    w.c.keep_alive();
    let max = w.env.as_contract(&w.c.address, || w.env.storage().max_ttl());
    let elapsed = max - max / 2;
    w.env.ledger().set_sequence_number(w.env.ledger().sequence() + elapsed);
    max
}

#[test]
fn k22_anyone_can_renew_a_registered_key() {
    let w = setup();
    let (id, _) = reg(&w, "mx_cep", "MX");
    let max = advance_to_key_renewal(&w);
    assert!(key_ttl(&w, &id) <= max / 2);
    w.c.mock_auths(&[]).keep_key_alive(&id);
    assert_eq!(key_ttl(&w, &id), max);
    assert_eq!(w.c.try_keep_key_alive(&BytesN::from_array(&w.env, &[0; 32])), Err(Ok(Error::UnknownKey)));
}

#[test]
fn k23_successful_consume_renews_its_key() {
    let w = setup();
    let (id, v) = reg(&w, "mx_cep", "MX");
    let max = advance_to_key_renewal(&w);
    go_live(&w);
    let before = key_ttl(&w, &id);
    let msg = b(&w.env, &v.msg);
    let sig = b(&w.env, &v.sig);
    w.c.verify(&id, &msg, &sig);
    assert_eq!(key_ttl(&w, &id), before);
    w.c.consume(&Address::generate(&w.env), &id, &msg, &sig);
    assert_eq!(key_ttl(&w, &id), max);
}
