#![cfg(test)]
extern crate std;
use soroban_sdk::{Bytes, Env, IntoVal, Symbol, Val, Vec};
use std::string::String;

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn field(j: &str, key: &str) -> String {
    let k = std::format!("\"{}\": \"", key);
    let i = j.find(&k).unwrap() + k.len();
    let e = j[i..].find('"').unwrap();
    j[i..i + e].into()
}

#[test]
fn rejects_a_2047_bit_modulus_for_every_verifier_entry_point() {
    let env = Env::default();
    let wasm = std::fs::read("../cepverify256.wasm").unwrap();
    let verifier = env.register(wasm.as_slice(), ());
    // Public key material and genuine signatures generated with a synthetic 2047-bit RSA key.
    let mut fields = include_str!("../rsa2047.txt").split_whitespace().map(|s| hex(s));
    let [n, r2, message, digest, rs512, rs256, ps256] = core::array::from_fn(|_| fields.next().unwrap());
    assert!(n[0] >= 0x40 && n[0] < 0x80);
    for (f, input, signature) in [
        ("verify", &message, &rs512),
        ("verify256", &digest, &rs256),
        ("verify_pss256", &digest, &ps256),
    ] {
        let args = Vec::<Val>::from_array(&env, [n.as_slice(), r2.as_slice(), signature.as_slice(), input.as_slice()]
            .map(|bytes| Bytes::from_slice(&env, bytes).into_val(&env)));
        assert!(!env.invoke_contract::<bool>(&verifier, &Symbol::new(&env, f), args), "{f}");
    }
}

#[test]
fn measure_cep_rsa_sha512_under_soroban_metering() {
    let wasm = std::fs::read("../cepverify256.wasm").unwrap();
    let vj = std::fs::read_to_string("../../vectors/vectors.json").unwrap();
    let env = Env::default();
    let id = env.register(wasm.as_slice(), ());
    let n = Bytes::from_slice(&env, &hex(&field(&vj, "n")));
    let r2 = Bytes::from_slice(&env, &hex(&field(&vj, "r2")));
    // crude split of the vecs array
    for chunk in vj.split("{\"size\": ").skip(1) {
        let size: u32 = chunk.split(',').next().unwrap().trim().parse().unwrap();
        let msg_hex = field(&std::format!("{{{}", chunk), "msg");
        let sig_hex = field(&std::format!("{{{}", chunk), "sig");
        let mut msg_b = hex(&msg_hex);
        let sig = Bytes::from_slice(&env, &hex(&sig_hex));
        for tamper in [false, true] {
            if tamper { msg_b[size as usize / 2] ^= 1; }
            let msg = Bytes::from_slice(&env, &msg_b);
            let args: Vec<Val> = (n.clone(), r2.clone(), sig.clone(), msg).into_val(&env);
            env.cost_estimate().budget().reset_default();
            let ok: bool = env.invoke_contract(&id, &Symbol::new(&env, "verify"), args);
            let cpu = env.cost_estimate().budget().cpu_instruction_cost();
            let mem = env.cost_estimate().budget().memory_bytes_cost();
            std::println!("size={size:5} tampered={tamper:5} valid={ok:5} cpu_insns={cpu:>10} mem_bytes={mem:>8}");
            assert_eq!(ok, !tamper);
        }
    }
}

#[test]
fn measure_real_india_irp_rs256_signature_under_soroban_metering() {
    // A real NIC/IRP-signed e-invoice JWT (public test data); key recovered by gcd.
    let wasm = std::fs::read("../cepverify256.wasm").unwrap();
    let vj = std::fs::read_to_string("../../vectors/irp_vector.json").unwrap();
    let env = Env::default();
    let id = env.register(wasm.as_slice(), ());
    let n = Bytes::from_slice(&env, &hex(&field(&vj, "n")));
    let r2 = Bytes::from_slice(&env, &hex(&field(&vj, "r2")));
    let sig = Bytes::from_slice(&env, &hex(&field(&vj, "sig")));
    let mut m = hex(&field(&vj, "msg"));
    for tamper in [false, true] {
        if tamper { let i = m.len() / 2; m[i] ^= 1; }
        env.cost_estimate().budget().reset_default();
        let msg = Bytes::from_slice(&env, &m);
        let dg: Bytes = env.crypto().sha256(&msg).to_bytes().into();
        let args: Vec<Val> = (n.clone(), r2.clone(), sig.clone(), dg).into_val(&env);
        let ok: bool = env.invoke_contract(&id, &Symbol::new(&env, "verify256"), args);
        let cpu = env.cost_estimate().budget().cpu_instruction_cost();
        std::println!("India IRP RS256 jwt_bytes={} tampered={tamper:5} valid={ok:5} cpu_insns={cpu:>10}", m.len());
        assert_eq!(ok, !tamper);
    }
}

#[test]
fn measure_zatca_style_ecdsa_secp256k1_under_soroban_metering() {
    // Synthetic ZATCA-style stamp: ECDSA secp256k1 over SHA-256 (not real ZATCA data).
    // Verification = native secp256k1_recover for recovery id 0 and 1, compare to the key.
    let vj = std::fs::read_to_string("../../vectors/ecdsa_vector.json").unwrap();
    let get = |k: &str| { let p = std::format!("\"{}\": \"", k); let i = vj.find(&p).unwrap() + p.len(); hex(&vj[i..i + vj[i..].find('"').unwrap()]) };
    let env = Env::default();
    let mut msg = get("msg");
    let sig = get("sig");
    let pubk = get("pub");
    for tamper in [false, true] {
        if tamper { msg[10] ^= 1; }
        env.cost_estimate().budget().reset_default();
        let m = Bytes::from_slice(&env, &msg);
        let digest = env.crypto().sha256(&m);
        let s = soroban_sdk::BytesN::<64>::from_array(&env, &sig.clone().try_into().unwrap());
        let want = soroban_sdk::BytesN::<65>::from_array(&env, &pubk.clone().try_into().unwrap());
        let mut ok = false;
        for rid in 0u32..2 {
            let got = env.crypto().secp256k1_recover(&digest, &s, rid);
            if got == want { ok = true; }
        }
        let cpu = env.cost_estimate().budget().cpu_instruction_cost();
        std::println!("ZATCA-style ECDSA secp256k1 tampered={tamper:5} valid={ok:5} cpu_insns={cpu:>10}");
        assert_eq!(ok, !tamper);
    }
}

#[test]
fn wycheproof_and_uk_jws_ps256_rs256_under_soroban_metering() {
    // Each line: kind id expect n r2 sig msg  (hex, '-' = empty). kind: pss -> verify_pss256, v15 -> verify256.
    let wasm = std::fs::read("../cepverify256.wasm").unwrap();
    let txt = std::fs::read_to_string("../../vectors/pss_cases.txt").unwrap();
    let env = Env::default();
    let id = env.register(wasm.as_slice(), ());
    let (mut pass, mut fail) = (0u32, std::vec::Vec::new());
    let (mut max_cpu, mut uk_cpu) = (0u64, 0u64);
    for line in txt.lines() {
        let f: std::vec::Vec<&str> = line.split(' ').collect();
        let hx = |s: &str| if s == "-" { std::vec::Vec::new() } else { hex(s) };
        env.cost_estimate().budget().reset_default();
        let msg = Bytes::from_slice(&env, &hx(f[6]));
        let mut dg: Bytes = env.crypto().sha256(&msg).to_bytes().into();
        if f[0] == "pssdg31" { dg = dg.slice(0..31); }
        let args: Vec<Val> = (Bytes::from_slice(&env, &hex(f[3])), Bytes::from_slice(&env, &hex(f[4])),
                              Bytes::from_slice(&env, &hx(f[5])), dg).into_val(&env);
        let func = if f[0].starts_with("pss") { "verify_pss256" } else { "verify256" };
        let ok: bool = env.invoke_contract(&id, &Symbol::new(&env, func), args);
        let cpu = env.cost_estimate().budget().cpu_instruction_cost();
        if ok { max_cpu = max_cpu.max(cpu); }
        if f[1] == "uk_valid" { uk_cpu = cpu; }
        if ok == (f[2] == "1") { pass += 1 } else { fail.push(std::format!("{} {} expect={} got={}", f[0], f[1], f[2], ok)); }
    }
    std::println!("PS256/RS256 vectors: pass={pass} fail={} uk_ps256_cpu={uk_cpu} max_valid_cpu={max_cpu}", fail.len());
    for x in &fail { std::println!("  FAIL {x}"); }
    assert!(fail.is_empty());
}

#[test]
fn wycheproof_rs512_for_mexico_cep_verifier() {
    // The deployed verifier's entry point for SPEI receipts: verify(n, r2, sig, msg), SHA-512 inside the WASM.
    let wasm = std::fs::read("../cepverify256.wasm").unwrap();
    let txt = std::fs::read_to_string("../../vectors/sha512_cases.txt").unwrap();
    let env = Env::default();
    let id = env.register(wasm.as_slice(), ());
    let (mut pass, mut fail) = (0u32, std::vec::Vec::new());
    for line in txt.lines() {
        let f: std::vec::Vec<&str> = line.split(' ').collect();
        let hx = |s: &str| if s == "-" { std::vec::Vec::new() } else { hex(s) };
        env.cost_estimate().budget().reset_default();
        let args: Vec<Val> = (Bytes::from_slice(&env, &hex(f[3])), Bytes::from_slice(&env, &hex(f[4])),
                              Bytes::from_slice(&env, &hx(f[5])), Bytes::from_slice(&env, &hx(f[6]))).into_val(&env);
        let ok: bool = env.invoke_contract(&id, &Symbol::new(&env, "verify"), args);
        if ok == (f[2] == "1") { pass += 1 } else { fail.push(std::format!("{} expect={} got={}", f[1], f[2], ok)); }
    }
    std::println!("RS512 (CEP verifier) Wycheproof: pass={pass} fail={}", fail.len());
    for x in &fail { std::println!("  FAIL {x}"); }
    assert!(fail.is_empty());
}
