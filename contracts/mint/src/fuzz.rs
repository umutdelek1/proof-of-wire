#![cfg(test)]
//! Randomised sequences checked against an independent model, with a stub engine so thousands of
//! receipts fit in a test run (the real signature checks have their own tests).
//! After every call: no host trap, the result the model expects, supply = proven deposits - burns,
//! and a bond that still pays every open redemption in full.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use std::{format, string::String, vec::Vec as V};

/// Same interface and one-use rule as PoW Engine. A signature is "good" if it is one byte, 1.
mod stub {
    use super::super::Proof;
    use soroban_sdk::{contract, contracterror, contractimpl, Address, Bytes, BytesN, Env, Symbol};
    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq)]
    #[repr(u32)]
    pub enum E { BadSignature = 3, AlreadyUsed = 5 }
    #[contract]
    pub struct Stub;
    #[contractimpl]
    impl Stub {
        pub fn consume_spei(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, E> {
            app.require_auth();
            if sig.len() != 1 || sig.get(0) != Some(1) { return Err(E::BadSignature); }
            let doc_hash = env.crypto().sha256(&signed).to_bytes();
            if env.storage().persistent().has(&(app.clone(), doc_hash.clone())) { return Err(E::AlreadyUsed); }
            env.storage().persistent().set(&(app, doc_hash.clone()), &true);
            Ok(Proof { doc_hash, key_id, issuer: Symbol::new(&env, "MX"), scheme: 0 })
        }
    }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: u64) -> u64 { (self.next() >> 11) % n }
    fn one_in(&mut self, n: u64) -> bool { self.below(n) == 0 }
    fn pick<'a, T>(&mut self, x: &'a [T]) -> &'a T { &x[self.below(x.len() as u64) as usize] }
}

const T0: u64 = 1_797_267_600;
const SLA: u64 = 86_400;
const RATE: i128 = 5_500;
const CAP: i128 = 1_000_000;
const RESERVE: &str = "646180000000000100";
const BANK: [&str; 3] = ["012180000000000002", "012180000000000003", "012180000000000004"];

/// Unix seconds -> civil date, by counting days: not the algorithm the contract uses.
fn civil(t: u64) -> (u64, u64, u64, u64, u64, u64) {
    let (mut d, s) = (t / 86_400, t % 86_400);
    let leap = |y: u64| (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let mut y = 1970;
    loop { let n = if leap(y) { 366 } else { 365 }; if d < n { break } d -= n; y += 1; }
    let mut m = 1;
    for n in [31, if leap(y) { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] { if d < n { break } d -= n; m += 1; }
    (y, m, d + 1, s / 3600, s / 60 % 60, s % 60)
}
fn cep(t: u64, payer: &str, payee: &str, concept: &str, minor: i128, cert: u64) -> V<u8> {
    let (y, m, d, hh, mm, ss) = civil(t - 6 * 3600);
    let date = format!("{d:02}{m:02}{y:04}");
    let mut f: V<String> = (0..46).map(|_| "NA".into()).collect();
    f[0] = "".into(); f[1] = "".into(); f[3] = date.clone(); f[4] = date; f[5] = format!("{hh:02}{mm:02}{ss:02}");
    f[10] = payer.into(); f[15] = payee.into(); f[17] = concept.into(); f[19] = format!("{}.{:02}", minor / 100, minor % 100);
    f[44] = format!("{cert:020}"); f[45] = "".into();
    (f.join("|") + "|").into_bytes()
}

#[derive(Clone)]
struct Dep { bytes: V<u8>, acc: usize, minor: i128, time: u64, good: bool, signed: bool }
#[derive(Clone)]
struct Red { id: u64, acc: usize, c: i128, at: u64, done: bool }

#[test]
fn z01_random_mints_stay_backed() {
    let worlds: u64 = std::env::var("FUZZ").ok().and_then(|x| x.parse().ok()).unwrap_or(60);
    let (mut calls, mut mints, mut reds, mut pays, mut defaults, mut exits, mut resumes, mut worst) = (0, 0, 0, 0, 0, 0, 0, 0i128);
    for seed in 1..=worlds {
        let mut g = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let e = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        e.mock_all_auths();
        e.cost_estimate().budget().reset_unlimited();
        e.ledger().set_timestamp(T0);
        let eng = e.register(stub::Stub, ());
        let coin = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
        let usdc = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
        let admin = Address::generate(&e);
        let cfg = Config { sac: coin.clone(), bond_token: usdc.clone(), engine: eng, issuer: Symbol::new(&e, "MX"), reserve_clabe: Bytes::from_slice(&e, RESERVE.as_bytes()), sla: SLA, rate: RATE, daily_cap: CAP };
        let c = PowMintClient::new(&e, &e.register(PowMint, (admin.clone(), cfg)));
        StellarAssetClient::new(&e, &coin).set_admin(&c.address);
        StellarAssetClient::new(&e, &usdc).mint(&admin, &1_000_000_000_000);
        let (coin, usdc) = (TokenClient::new(&e, &coin), TokenClient::new(&e, &usdc));
        let salt = BytesN::from_array(&e, &[3; 32]);
        let users: V<Address> = (0..3).map(|_| Address::generate(&e)).collect();
        let mut opened = V::new();
        for k in 0..3 { c.open_account(&users[k], &commit(&e, &salt, BANK[k].as_bytes())); opened.push(T0); }
        let first = *g.pick(&[2_000_000_000i128, 8_000_000_000, 30_000_000_000]);
        c.post_bond(&admin, &first);
        // The model.
        let (mut bond, mut open, mut minted, mut burned, mut paid, mut lost, mut direct) = (first, 0i128, 0i128, 0i128, 0i128, 0i128, 0i128);
        let mut held = [0i128; 3]; // centavos
        let mut bad = [false; 3];
        let mut halted: Option<u64> = None;
        let mut exit: Option<(i128, u64, u64)> = None;
        let mut hist: V<(u64, i128)> = V::new();
        let (mut deps, mut reds_, mut spent): (V<Dep>, V<Red>, V<usize>) = (V::new(), V::new(), V::new());
        let mut now = T0;
        for step in 0..80 {
            calls += 1;
            now += match g.below(10) { 0 => SLA + GRACE - 1 + g.below(3), 1 => NOTICE, 2 => 86_400 - now % 86_400 - 1 + g.below(3), _ => g.below(9_000) };
            e.ledger().set_timestamp(now);
            let cover = |o: i128| o * RATE * 120 / 100;
            let backing = |circ: i128| cover(circ) * 10 / 100;
            let k = g.below(3) as usize;
            let op = *g.pick(&[0, 0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9]);
            let (got, want): (Result<(), Error>, bool) = match op {
                // A deposit receipt (right or wrong, new or an old one again), submitted to the mint.
                0 => {
                    let d = if !deps.is_empty() && g.one_in(5) { deps[g.below(deps.len() as u64) as usize].clone() } else {
                        let v = g.below(12);
                        let rf = |id: u64| String::from_utf8(Reference::new(&e, &c.address, DEPOSIT, id).as_slice().to_vec()).unwrap();
                        let minor = 1 + *g.pick(&[0, 99, 149_999, 399_999, CAP as u64 - 1, CAP as u64]) as i128;
                        let time = match g.below(6) { 0 => now + SKEW - 1 + g.below(3), 1 => T0 - SKEW - 1 + g.below(3), _ => now - g.below(5_000).min(now - T0) };
                        let concept = match v { 0 => rf(k as u64 + 2), 1 => format!("{} {}", rf(k as u64 + 1), rf(9)), _ => rf(k as u64 + 1) };
                        let (payer, payee) = (if v == 2 { BANK[(k + 1) % 3] } else { BANK[k] }, if v == 3 { BANK[0] } else { RESERVE });
                        let d = Dep { bytes: cep(time, payer, payee, &concept, minor, 1), acc: k, minor, time, good: v > 3, signed: v != 4 };
                        deps.push(d.clone());
                        // Sometimes the bank signs the same transfer again under a new certificate.
                        if g.one_in(6) { let mut d2 = d.clone(); d2.bytes = cep(time, payer, payee, &concept, minor, 2); deps.push(d2); }
                        d
                    };
                    let r = flat(c.try_mint(&(d.acc as u64 + 1), &BytesN::from_array(&e, &[0; 32]), &Bytes::from_slice(&e, &d.bytes), &Bytes::from_slice(&e, &[d.signed as u8]), &salt).map(|x| x.map(|_| ())));
                    let circ = minted - burned;
                    let base = halted.is_none() && d.good && d.signed && d.time + SKEW >= opened[d.acc] && d.time <= now + SKEW && !spent.iter().any(|&t| same(&deps[t], &d)) && bond >= backing(circ + d.minor);
                    // The cap is the contract's own rule; the model only insists on what it promises.
                    let room = r != Err(Error::CapExceeded);
                    if base && !room { assert!(over_cap(&hist, now, d.minor), "seed {seed}: cap refused a mint that fits"); }
                    let ok = base && room;
                    if ok { minted += d.minor; held[d.acc] += d.minor; spent.push(deps.iter().position(|x| x.bytes == d.bytes).unwrap()); hist.push((now, d.minor)); mints += 1; }
                    let day: i128 = hist.iter().filter(|(t, _)| *t + 86_400 > now).map(|(_, v)| v).sum();
                    worst = worst.max(day);
                    (r, ok)
                }
                1 => {
                    let units = match g.below(6) { 0 => 1 + g.below(99_999) as i128, 1 => 0, 2 => (held[k] + 1) * UNITS_PER_CENTAVO, 3 => held[k] * UNITS_PER_CENTAVO, _ => (held[k] / 3) * UNITS_PER_CENTAVO };
                    let cent = units / UNITS_PER_CENTAVO;
                    let whole = units > 0 && units % UNITS_PER_CENTAVO == 0;
                    let fits = cover(open + cent) <= bond;
                    let raw = c.try_redeem(&(k as u64 + 1), &units);
                    if whole && fits && cent > held[k] { assert!(raw.is_err()); continue; } // the token itself refuses
                    let id = match &raw { Ok(Ok(id)) => *id, _ => 0 };
                    let ok = whole && fits;
                    if ok { held[k] -= cent; burned += cent; open += cent; reds += 1; reds_.push(Red { id, acc: k, c: cent, at: now, done: false }); }
                    (flat(raw.map(|x| x.map(|_| ()))), ok)
                }
                // The issuer pays (or claims to), maybe late, short, elsewhere or with the wrong reference.
                2 => {
                    if reds_.is_empty() { continue; }
                    let i = g.below(reds_.len() as u64) as usize;
                    let r0 = reds_[i].clone();
                    let v = g.below(10);
                    let time = match g.below(5) { 0 => r0.at - SKEW - 1 + g.below(3), 1 => r0.at + SLA + SKEW - 1 + g.below(3), 2 => now + SKEW - 1 + g.below(3), _ => now };
                    let rf = String::from_utf8(Reference::new(&e, &c.address, PAYOUT, if v == 0 { r0.id + 1 } else { r0.id }).as_slice().to_vec()).unwrap();
                    let b = cep(time, if v == 1 { BANK[0] } else { RESERVE }, if v == 2 { RESERVE } else { BANK[r0.acc] }, &rf, if v == 3 { r0.c + 1 } else { r0.c }, 1);
                    let r = flat(c.try_prove_payout(&r0.id, &BytesN::from_array(&e, &[0; 32]), &Bytes::from_slice(&e, &b), &Bytes::from_slice(&e, &[(v != 4) as u8]), &salt));
                    let ok = !r0.done && v > 4 && time + SKEW >= r0.at && time <= now + SKEW && time <= r0.at + SLA + SKEW;
                    if ok { reds_[i].done = true; open -= r0.c; paid += r0.c; pays += 1; }
                    (r, ok)
                }
                3 => {
                    if reds_.is_empty() { continue; }
                    let i = g.below(reds_.len() as u64) as usize;
                    let r0 = reds_[i].clone();
                    let before = usdc.balance(&users[r0.acc]);
                    let raw = c.try_claim_default(&r0.id);
                    let ok = !r0.done && now > r0.at + SLA + GRACE;
                    if ok {
                        let due = r0.c * RATE * if bad[r0.acc] { 100 } else { 110 } / 100;
                        assert_eq!(usdc.balance(&users[r0.acc]) - before, due, "seed {seed}: a default was not paid in full");
                        bond -= due; open -= r0.c; lost += r0.c; reds_[i].done = true; defaults += 1;
                        if !bad[r0.acc] { bad[r0.acc] = true; if halted.is_none() { halted = Some(now); exit = None; } }
                    }
                    (flat(raw.map(|x| x.map(|_| ()))), ok)
                }
                4 => {
                    let a = *g.pick(&[0i128, 1, 1_000_000_000, 50_000_000_000]);
                    let r = flat(c.try_announce_withdrawal(&a).map(|x| x.map(|_| ())));
                    let ok = a > 0 && halted.is_none();
                    if ok { let f = now + SLA + GRACE + NOTICE; exit = Some((a, f, f + NOTICE)); }
                    (r, ok)
                }
                5 | 6 => {
                    if let (Some((_, f, _)), true) = (exit, g.one_in(2)) { if f > now { now = f - 1 + g.below(3); e.ledger().set_timestamp(now); } }
                    let a = *g.pick(&[1i128, 1_000_000_000, bond.max(1), (bond - cover(open) - backing(minted - burned)).max(1)]);
                    let r = flat(c.try_withdraw_bond(&admin, &a));
                    let ok = halted.is_none() && exit.map_or(false, |(m, f, u)| now >= f && now <= u && a <= m) && bond - a >= cover(open) + backing(minted - burned);
                    if ok { bond -= a; exit = None; exits += 1; }
                    (r, ok)
                }
                7 => {
                    let r = flat(c.try_resume());
                    let ok = halted.map_or(false, |t| now >= t + NOTICE) && bond >= cover(open) + backing(minted - burned);
                    if ok { halted = None; resumes += 1; }
                    (r, ok)
                }
                8 => { let a = 1 + g.below(3_000_000_000) as i128; c.post_bond(&admin, &a); bond += a; continue; }
                _ => {
                    let (a, b) = (k, (k + 1) % 3);
                    let v = held[a] / 2;
                    if g.one_in(3) && v > 0 { coin.burn(&users[a], &(v * UNITS_PER_CENTAVO)); held[a] -= v; direct += v; }
                    else { coin.transfer(&users[a], &users[b], &(v * UNITS_PER_CENTAVO)); held[a] -= v; held[b] += v; }
                    continue;
                }
            };
            assert_eq!(got.is_ok(), want, "seed {seed} step {step} op {op} got {got:?} now {now} halted {halted:?} exit {exit:?} bond {bond} open {open}");
            let st = c.stats();
            assert_eq!(st, Stats { minted, paid_out: paid, open, defaulted: lost }, "seed {seed}");
            for q in 0..3 { assert_eq!(coin.balance(&users[q]), held[q] * UNITS_PER_CENTAVO); }
            assert_eq!(held.iter().sum::<i128>(), minted - burned - direct);
            assert_eq!((usdc.balance(&c.address), c.halted()), (bond, halted.is_some()), "seed {seed} op {op}");
            assert!(bond * 100 >= open * RATE * 110, "seed {seed}: the bond no longer pays every open redemption");
        }
    }
    std::println!("{calls} calls, {mints} mints, {reds} redemptions, {pays} payouts, {defaults} defaults, {exits} withdrawals, {resumes} resumes; most minted in 24 h: {worst} of a cap of {CAP}");
    assert!(mints > 0 && pays > 0 && defaults > 0 && exits > 0 && resumes > 0);
    assert!(worst <= CAP, "more than the daily cap was minted within 24 hours");
}
/// Everything but the certificate number at the end: the same transfer.
fn same(a: &Dep, b: &Dep) -> bool { a.bytes[..a.bytes.len() - 23] == b.bytes[..b.bytes.len() - 23] }
/// A refusal for the cap is right only if the last 25 hours plus this deposit exceed it.
fn over_cap(h: &[(u64, i128)], now: u64, add: i128) -> bool { h.iter().filter(|(t, _)| *t + 25 * 3600 > now).map(|(_, v)| v).sum::<i128>() + add > CAP }

/// A host trap is a failure of the test, whatever the model expected.
fn flat<X: core::fmt::Debug>(r: Result<Result<(), X>, Result<Error, soroban_sdk::InvokeError>>) -> Result<(), Error> {
    match r { Ok(Ok(())) => Ok(()), Err(Ok(e)) => Err(e), o => panic!("host trap: {o:?}") }
}
