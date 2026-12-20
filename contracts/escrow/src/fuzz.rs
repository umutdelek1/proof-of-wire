#![cfg(test)]
//! Randomised sequences checked against an independent model, with a stub engine so thousands of
//! documents fit in a test run (the real signature checks have their own tests).
//! After every call: no host trap, the result the model expects, and every token accounted for.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, EnvTestConfig, IssuerFlags, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::InvokeError;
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
            Self::consume(env, app, key_id, signed, sig)
        }

        pub fn consume(env: Env, app: Address, key_id: BytesN<32>, signed: Bytes, sig: Bytes) -> Result<Proof, E> {
            app.require_auth();
            if sig.len() != 1 || sig.get(0) != Some(1) { return Err(E::BadSignature); }
            let doc_hash = env.crypto().sha256(&signed).to_bytes();
            if env.storage().persistent().has(&(app.clone(), doc_hash.clone())) { return Err(E::AlreadyUsed); }
            env.storage().persistent().set(&(app, doc_hash.clone()), &true);
            let uk = key_id.get(0) == Some(1);
            Ok(Proof { doc_hash, key_id, issuer: Symbol::new(&env, if uk { "GB" } else { "MX" }), scheme: if uk { 2 } else { 0 } })
        }
    }
}

pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    pub fn below(&mut self, n: u64) -> u64 { (self.next() >> 11) % n }
    pub fn one_in(&mut self, n: u64) -> bool { self.below(n) == 0 }
    pub fn pick<'a, T>(&mut self, x: &'a [T]) -> &'a T { &x[self.below(x.len() as u64) as usize] }
}

const T0: u64 = 1_797_267_600;
const W: u64 = 7200;
const R: u64 = 3600;
const MX: [&str; 3] = ["012180000000000111", "646180000000000222", "072180000000000333"];
const UK: [&str; 3] = ["40400411223344", "20203099887766", "20203011110000"];

#[derive(Clone, Copy, PartialEq, Debug)]
enum S { Open, Taken, Claimed, Challenged, Done }
#[derive(Clone)]
struct Doc { bytes: V<u8>, ok_for: Option<(u64, u32)>, time: u64, signed: bool }
#[derive(Clone)]
struct O { id: u64, rail: u32, amt: i128, minor: i128, deadline: u64, strict: bool, st: S, taken: u64, claimed: u64, reveal_by: u64, bond: i128, cbond: i128, doc: Option<usize>, proven: bool }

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
pub fn cep(t: u64, payer: &str, payee: &str, concept: &str, minor: i128) -> V<u8> {
    let (y, m, d, hh, mm, ss) = civil(t - 6 * 3600);
    let date = format!("{d:02}{m:02}{y:04}");
    let mut f: V<String> = (0..46).map(|_| "NA".into()).collect();
    f[0] = "".into(); f[1] = "".into(); f[2] = "1".into(); f[3] = date.clone(); f[4] = date; f[5] = format!("{hh:02}{mm:02}{ss:02}");
    f[10] = payer.into(); f[15] = payee.into(); f[17] = concept.into(); f[19] = format!("{}.{:02}", minor / 100, minor % 100);
    f[44] = "00001000000000000001".into(); f[45] = "".into();
    (f.join("|") + "|").into_bytes()
}
pub fn b64(x: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut o = String::new();
    for c in x.chunks(3) {
        let v = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..=c.len() { o.push(A[(v >> (18 - 6 * k) & 63) as usize] as char); }
    }
    o
}
fn jws(t: u64, payer: &str, payee: &str, r: &str, minor: i128, status: &str) -> V<u8> {
    let (y, m, d, hh, mm, ss) = civil(t);
    let body = format!(r#"{{"Data":{{"Status":"{status}","StatusUpdateDateTime":"{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z","Initiation":{{"InstructedAmount":{{"Amount":"{}.{:02}","Currency":"GBP"}},"CreditorAccount":{{"SchemeName":"X","Identification":"{payee}"}},"DebtorAccount":{{"SchemeName":"X","Identification":"{payer}"}},"RemittanceInformation":{{"Reference":"{r}"}}}}}}}}"#, minor / 100, minor % 100);
    format!("e30.{}", b64(body.as_bytes())).into_bytes()
}

#[test]
fn z01_random_orders_never_lose_or_create_money() {
    let worlds: u64 = std::env::var("FUZZ").ok().and_then(|x| x.parse().ok()).unwrap_or(60);
    let (mut calls, mut oks, mut released, mut refunded, mut proofs, mut deferred, mut withdraws, mut partial_withdraws) = (0, 0, 0, 0, 0, 0, 0, 0);
    for seed in 1..=worlds {
        let mut g = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let e = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        e.mock_all_auths();
        e.cost_estimate().budget().reset_unlimited();
        e.ledger().set_timestamp(T0);
        let eng = e.register(stub::Stub, ());
        let sac_obj = e.register_stellar_asset_contract_v2(Address::generate(&e));
        sac_obj.issuer().set_flag(IssuerFlags::RevocableFlag);
        let sac = sac_obj.address();
        let admin = StellarAssetClient::new(&e, &sac);
        let t = TokenClient::new(&e, &sac);
        let p = Params { engine: eng, issuer: Symbol::new(&e, "MX"), uk_issuer: Symbol::new(&e, "GB"), window: W, reveal: R, buyer_bond_bps: 2000, challenge_bond_bps: 200 };
        let c = PowEscrowClient::new(&e, &e.register(PowEscrow, (p,)));
        let (seller, buyer) = (Address::generate(&e), Address::generate(&e));
        const START: i128 = 1_000_000_000_000;
        for a in [&seller, &buyer] { admin.mint(a, &START); }
        let (mut ms, mut mb) = (START, START); // the model's balances
        let (mut owed_s, mut owed_b) = (0i128, 0i128);
        let (mut s_auth, mut b_auth) = (true, true);
        let salt = BytesN::from_array(&e, &[3; 32]);
        let cm = |rail: u32, who: usize| if rail == 0 { commit(&e, &salt, MX[who].as_bytes()) } else { commit(&e, &salt, format!("X:{}", UK[who]).as_bytes()) };
        let mut os: V<O> = V::new();
        let mut docs: V<Doc> = V::new();
        let mut used: V<usize> = V::new();
        let mut now = T0;
        for _ in 0..70 {
            calls += 1;
            // Randomly toggle seller/buyer SAC authorization so outgoing payouts exercise `Owed`
            // and incoming transfers / withdrawals exercise SAC error separation.
            if !os.is_empty() && g.one_in(8) {
                if g.one_in(2) {
                    s_auth = !s_auth;
                    admin.set_authorized(&seller, &s_auth);
                } else {
                    b_auth = !b_auth;
                    admin.set_authorized(&buyer, &b_auth);
                }
            }
            // Time moves in small steps, or exactly onto / next to a boundary of some order.
            if g.one_in(3) && !os.is_empty() {
                let o = g.pick(&os).clone();
                let b = *g.pick(&[o.deadline, o.deadline + GRACE, o.claimed + W, o.reveal_by]);
                let b = (b + g.below(3)).saturating_sub(1);
                if b > now && b < now + 40 * 86_400 { now = b; }
            } else { now += g.below(400); }
            e.ledger().set_timestamp(now);
            let i = if os.is_empty() { 0 } else { g.below(os.len() as u64) as usize };
            // Two calls in three fit the order's state, so that sequences get deep; the rest are anything.
            let op = if os.is_empty() { 0 } else if (owed_s > 0 || owed_b > 0) && g.one_in(5) { 12 } else if g.one_in(3) { g.below(13) } else {
                match os[i].st { S::Open => *g.pick(&[0, 1, 1, 11]), S::Taken => *g.pick(&[3, 3, 3, 3, 9, 11]), S::Claimed => *g.pick(&[5, 5, 6, 10]), S::Challenged => *g.pick(&[6, 6, 6, 9, 10]), S::Done => 0 }
            };
            // (what the contract did, what the model says)
            let (got, want): (Out, Want) = match op {
                0 if os.len() < 5 => {
                    let rail = g.below(2) as u32;
                    let amt = *g.pick(&[1i128, 49, 50, 12_345_678_901, 100_0000000]);
                    let minor = 1 + g.below(1_000_000) as i128;
                    let deadline = now + *g.pick(&[1u64, 3600, 86_400, 30 * 86_400]);
                    let strict = g.one_in(3);
                    let r = c.try_open(&seller, &sac, &amt, &minor, &rail, &cm(rail, 0), &deadline, &strict);
                    let ok_params = amt * 200 / 10_000 > 0 || !MIN_BONDS;
                    let want = if !ok_params { Want::Err } else if !s_auth { Want::SacDeauth } else { Want::Ok };
                    if want == Want::Ok { if let Ok(Ok(id)) = r {
                        ms -= amt;
                        os.push(O { id, rail, amt, minor, deadline, strict, st: S::Open, taken: 0, claimed: 0, reveal_by: 0, bond: amt / 5, cbond: 0, doc: None, proven: false });
                    } }
                    (flat_in(r.map(|x| x.map(|_| ()))), want)
                }
                1 | 2 => {
                    let o = &mut os[i];
                    let r = flat_in(c.try_take(&o.id, &buyer, &cm(o.rail, 1)));
                    let ok_state = o.st == S::Open && now < o.deadline;
                    let want = if !ok_state { Want::Err } else if !b_auth { Want::SacDeauth } else { Want::Ok };
                    if want == Want::Ok { o.st = S::Taken; o.taken = now; mb -= o.bond; }
                    (r, want)
                }
                3 | 4 => {
                    // The bank signs some transfer (maybe the wrong one), and the buyer claims with it.
                    let (o, k) = (os[i].clone(), g.below(12));
                    let target = if k == 0 { g.pick(&os).clone() } else { o.clone() };
                    let time = match g.below(5) { 0 => now.saturating_sub(g.below(90_000)), 1 => o.taken.saturating_sub(SKEW + 1) + g.below(3), 2 => o.deadline + SKEW - 1 + g.below(3), 3 => now + SKEW - 1 + g.below(3), _ => now }.max(T0 - 90_000);
                    let (payer, payee) = (if k == 1 { 2 } else { 1 }, if k == 2 { 2 } else { 0 });
                    let minor = if k == 3 { o.minor + 1 } else { o.minor };
                    let rf = |id: u64| String::from_utf8(Reference::new(&e, &c.address, pow_reference::ESCROW, id).as_slice().to_vec()).unwrap();
                    let concept = match k { 4 => format!("{} {}", rf(target.id), rf(target.id + 1)), 5 => "PAGO".into(), 6 => format!("{}0", rf(target.id)), _ => rf(target.id) };
                    let status = if k == 7 && o.rail == 1 { "AcceptedSettlementInProcess" } else { "AcceptedSettlementCompleted" };
                    let bytes = if o.rail == 0 { cep(time, MX[payer], MX[payee], &concept, minor) } else { jws(time, UK[payer], UK[payee], &concept, minor, status) };
                    let good = !(1..=6).contains(&k) && !(k == 7 && o.rail == 1) && target.id == o.id;
                    let h = e.crypto().sha256(&Bytes::from_slice(&e, &bytes)).to_bytes();
                    docs.push(Doc { bytes, ok_for: good.then_some((o.id, o.rail)), time, signed: k != 8 });
                    let r = flat(c.try_claim(&o.id, &h));
                    let ok = o.st == S::Taken && now <= o.deadline + GRACE;
                    if ok { let o = &mut os[i]; o.st = S::Claimed; o.claimed = now; o.doc = Some(docs.len() - 1); }
                    (Out::from_res(r), Want::from_bool(ok))
                }
                5 => {
                    let r = flat_in(c.try_challenge(&os[i].id));
                    let o = &mut os[i];
                    let ok_state = o.st == S::Claimed && now <= o.claimed + W;
                    let want = if !ok_state { Want::Err } else if !s_auth { Want::SacDeauth } else { Want::Ok };
                    if want == Want::Ok { o.st = S::Challenged; o.cbond = o.amt * 2 / 100; ms -= o.cbond; o.reveal_by = now + R; }
                    (r, want)
                }
                6 | 7 | 8 => {
                    let o = os[i].clone();
                    let k = match o.doc { Some(k) if !g.one_in(8) => k, _ if docs.is_empty() => continue, _ => g.below(docs.len() as u64) as usize };
                    let d = docs[k].clone();
                    let key = BytesN::from_array(&e, &[if g.one_in(15) { 1 - o.rail as u8 } else { o.rail as u8 }; 32]);
                    let key_ok = key.get(0) == Some(o.rail as u8);
                    let sig = Bytes::from_slice(&e, &[d.signed as u8]);
                    let r = flat(c.try_prove(&o.id, &key, &Bytes::from_slice(&e, &d.bytes), &sig, &salt));
                    let live = o.st == S::Claimed || (o.st == S::Challenged && now <= o.reveal_by);
                    let in_time = d.time + SKEW >= o.taken && d.time <= o.deadline + SKEW && d.time <= now + SKEW;
                    let same = o.doc.map_or(false, |x| docs[x].bytes == d.bytes);
                    let ok = live && same && d.ok_for == Some((o.id, o.rail)) && in_time && d.signed && key_ok && !used.iter().any(|&u| docs[u].bytes == d.bytes);
                    if ok {
                        used.push(k); proofs += 1;
                        let pay = o.amt + o.bond + o.cbond;
                        if b_auth { mb += pay; } else { owed_b += pay; deferred += 1; }
                        os[i].st = S::Done; os[i].proven = true; released += 1;
                    }
                    (Out::from_res(r), Want::from_bool(ok))
                }
                9 => {
                    let r = flat(c.try_confirm(&os[i].id));
                    let o = &mut os[i];
                    let ok = matches!(o.st, S::Taken | S::Claimed | S::Challenged);
                    if ok {
                        let pay = o.amt + o.bond + o.cbond;
                        if b_auth { mb += pay; } else { owed_b += pay; deferred += 1; }
                        o.st = S::Done; released += 1;
                    }
                    (Out::from_res(r), Want::from_bool(ok))
                }
                10 => {
                    let r = flat(c.try_finalize(&os[i].id).map(|x| x.map(|_| ())));
                    let o = &mut os[i];
                    let ok = match o.st {
                        S::Claimed if now > o.claimed + W => {
                            if o.strict { o.st = S::Challenged; o.reveal_by = now + R; }
                            else {
                                let pay = o.amt + o.bond;
                                if b_auth { mb += pay; } else { owed_b += pay; deferred += 1; }
                                o.st = S::Done; released += 1;
                            }
                            true
                        }
                        S::Challenged if now > o.reveal_by => {
                            let pay = o.amt + o.bond + o.cbond;
                            if s_auth { ms += pay; } else { owed_s += pay; deferred += 1; }
                            o.st = S::Done; refunded += 1; true
                        }
                        _ => false,
                    };
                    (Out::from_res(r), Want::from_bool(ok))
                }
                11 => {
                    let r = flat(c.try_refund(&os[i].id));
                    let o = &mut os[i];
                    let ok = match o.st {
                        S::Open if now >= o.deadline => {
                            if s_auth { ms += o.amt; } else { owed_s += o.amt; deferred += 1; }
                            true
                        }
                        S::Taken if now > o.deadline + GRACE => {
                            let pay = o.amt + o.bond;
                            if s_auth { ms += pay; } else { owed_s += pay; deferred += 1; }
                            true
                        }
                        _ => false,
                    };
                    if ok { o.st = S::Done; refunded += 1; }
                    (Out::from_res(r), Want::from_bool(ok))
                }
                12 => {
                    let pick_seller = if owed_s > 0 && owed_b == 0 { true } else if owed_b > 0 && owed_s == 0 { false } else { g.one_in(2) };
                    let (who, auth, owed, bal) = if pick_seller {
                        (&seller, s_auth, &mut owed_s, &mut ms)
                    } else {
                        (&buyer, b_auth, &mut owed_b, &mut mb)
                    };
                    let req: Option<i128> = if *owed > 0 {
                        match g.below(6) {
                            0 => None,
                            1 => Some(1),
                            2 => Some((*owed / 2).max(1)),
                            3 => Some(1 + g.below((*owed).min(u64::MAX as i128) as u64) as i128),
                            4 => Some(*owed),
                            _ => Some(*g.pick(&[0, -1, *owed + 1])),
                        }
                    } else {
                        match g.below(3) { 0 => None, 1 => Some(0), _ => Some(1) }
                    };
                    let raw = c.try_withdraw(who, &sac, &req);
                    let bad_amt = matches!(req, Some(a) if a <= 0 || a > *owed);
                    let want = if *owed == 0 || bad_amt { Want::Err } else if !auth { Want::SacDeauth } else { Want::Ok };
                    if want == Want::Ok {
                        let sent = req.unwrap_or(*owed);
                        assert_eq!(raw, Ok(Ok(sent)), "seed {seed} withdraw amount mismatch");
                        if sent < *owed { partial_withdraws += 1; }
                        *bal += sent;
                        *owed -= sent;
                        withdraws += 1;
                    } else if matches!(req, Some(a) if a <= 0) {
                        assert_eq!(raw, Err(Ok(Error::InvalidParams)), "seed {seed} expected InvalidParams");
                    } else if *owed == 0 {
                        assert_eq!(raw, Err(Ok(Error::NothingOwed)), "seed {seed} expected NothingOwed");
                    } else if bad_amt {
                        assert_eq!(raw, Err(Ok(Error::InvalidParams)), "seed {seed} expected InvalidParams");
                    }
                    (flat_in(raw.map(|x| x.map(|_| ()))), want)
                }
                _ => continue,
            };
            assert_eq!(got.matches(want), true, "seed {seed} op {op} now {now} got {got:?} want {want:?} s_auth {s_auth} b_auth {b_auth} order {:?}", os.get(i).map(|o| (o.id, o.rail, o.st, o.strict, o.taken, o.claimed, o.deadline)));
            oks += (want == Want::Ok) as u32;
            let held: i128 = os.iter().map(|o| match o.st { S::Open => o.amt, S::Taken | S::Claimed => o.amt + o.bond, S::Challenged => o.amt + o.bond + o.cbond, S::Done => 0 }).sum();
            assert_eq!((c.owed(&seller, &sac), c.owed(&buyer, &sac)), (owed_s, owed_b), "seed {seed} op {op}");
            assert_eq!((t.balance(&seller), t.balance(&buyer), t.balance(&c.address)), (ms, mb, held + owed_s + owed_b), "seed {seed} op {op}");
            for o in &os { assert_eq!(c.proven(&o.id), o.proven, "seed {seed} op {op} order {}", o.id); }
        }
        // Whatever happened (even if parties are still deauthorized), no order is stuck:
        // time alone closes every order, and re-authorized parties can withdraw everything owed.
        now += 60 * 86_400;
        e.ledger().set_timestamp(now);
        for o in &os {
            let _ = c.try_refund(&o.id);
            let _ = c.try_finalize(&o.id);
        }
        e.ledger().set_timestamp(now + R + 1);
        for o in &os { let _ = c.try_finalize(&o.id); }
        admin.set_authorized(&seller, &true);
        admin.set_authorized(&buyer, &true);
        if c.owed(&seller, &sac) > 0 { c.withdraw(&seller, &sac, &None); }
        if c.owed(&buyer, &sac) > 0 { c.withdraw(&buyer, &sac, &None); }
        assert_eq!((c.owed(&seller, &sac), c.owed(&buyer, &sac)), (0, 0), "seed {seed}: owed left behind");
        assert_eq!(t.balance(&c.address), 0, "seed {seed}: tokens stuck");
        assert_eq!(t.balance(&seller) + t.balance(&buyer), 2 * START);
    }
    std::println!("{calls} calls, {oks} accepted, {proofs} proofs, {released} released, {refunded} refunded, {deferred} deferred, {withdraws} withdraws ({partial_withdraws} partial)");
    assert!(released > 0 && refunded > 0 && proofs > 0 && deferred > 0 && withdraws > 0 && partial_withdraws > 0);
}
const MIN_BONDS: bool = true;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Want { Ok, Err, SacDeauth }
impl Want {
    fn from_bool(ok: bool) -> Self { if ok { Self::Ok } else { Self::Err } }
}
#[derive(Debug)]
enum Out { Ok, Err, SacDeauth }
impl Out {
    fn from_res(r: Result<(), Error>) -> Self { match r { Ok(()) => Self::Ok, Err(_) => Self::Err } }
    fn matches(&self, w: Want) -> bool {
        matches!((self, w), (Out::Ok, Want::Ok) | (Out::Err, Want::Err) | (Out::SacDeauth, Want::SacDeauth))
    }
}

/// A host trap is a failure of the test, whatever the model expected.
fn flat<X: core::fmt::Debug>(r: Result<Result<(), X>, Result<Error, soroban_sdk::InvokeError>>) -> Result<(), Error> {
    match r { Ok(Ok(())) => Ok(()), Err(Ok(e)) => Err(e), o => panic!("host trap: {o:?}") }
}
fn flat_in<X: core::fmt::Debug>(r: Result<Result<(), X>, Result<Error, soroban_sdk::InvokeError>>) -> Out {
    match r {
        Ok(Ok(())) => Out::Ok,
        Err(Ok(_)) => Out::Err,
        Err(Err(InvokeError::Contract(11))) => Out::SacDeauth,
        o => panic!("host trap: {o:?}"),
    }
}

/// Dates and times: the contract against day-by-day counting, for random instants 2020-2099.
#[test]
fn z02_cep_and_iso_times_match_a_calendar() {
    let mut g = Rng(77);
    for _ in 0..40_000 {
        let t = 1_577_836_800 + g.below(80 * 365 * 86_400);
        let (y, m, d, hh, mm, ss) = civil(t);
        assert_eq!(cep_timestamp(format!("{d:02}{m:02}{y:04}").as_bytes(), format!("{hh:02}{mm:02}{ss:02}").as_bytes()), Ok(t + 6 * 3600));
        let off = g.below(14 * 60 + 1) as i64 * if g.one_in(2) { 1 } else { -1 };
        let (y2, m2, d2, h2, mi2, s2) = civil((t as i64 + off * 60) as u64);
        let z = if off == 0 && g.one_in(2) { "Z".into() } else { format!("{}{:02}:{:02}", if off < 0 { '-' } else { '+' }, off.abs() / 60, off.abs() % 60) };
        if y2 >= 2020 {
            assert_eq!(uk::time_for_test(format!("{y2:04}-{m2:02}-{d2:02}T{h2:02}:{mi2:02}:{s2:02}{z}").as_bytes()), Ok(t), "{t} {z}");
        }
    }
}

/// The strict JSON reader against serde_json: whatever it accepts must be valid JSON in which a
/// general parser, with duplicate keys refused, finds the very same values.
#[test]
fn z03_bank_json_reads_like_a_general_parser_does() {
    let rounds: u64 = std::env::var("FUZZ").ok().and_then(|x| x.parse::<u64>().ok()).unwrap_or(60) * 1000;
    let e = Env::default();
    let here = Address::from_str(&e, "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G");
    let want = Reference::new(&e, &here, pow_reference::ESCROW, 1);
    let rf = String::from_utf8(want.as_slice().to_vec()).unwrap();
    let mut g = Rng(99);
    let (mut accepted, mut bound) = (0, 0);
    for _ in 0..rounds {
        let mut s = document(&mut g, &rf);
        for _ in 0..g.below(3) { mutate(&mut g, &mut s); }
        if s.len() > 3000 { continue; }
        let input = format!("e30.{}", b64(&s)).into_bytes();
        let Ok(p) = uk::Payment::parse(&input) else { continue };
        accepted += 1;
        let text = match std::str::from_utf8(&s) { Ok(t) => t, Err(_) => continue }; // bytes inside a string we do not read
        let v: serde_json::Value = match serde_json::from_str(text) { Ok(v) => v, Err(x) => { assert!(serde_json::from_str::<serde_json::Value>(&plain(text)).is_ok(), "accepted what is not JSON: {x}\n{text}"); continue } };
        let at = |path: &[&str]| path.iter().try_fold(&v, |v, k| if *k == "0" { v.get(0) } else { v.get(*k) }).and_then(|x| x.as_str()).map(String::from);
        let i = |k: &str, f: &str| at(&["Data", "Initiation", k, f]);
        assert!(["AcceptedSettlementCompleted", "AcceptedCreditSettlementCompleted", "ACSC", "ACCC"].contains(&at(&["Data", "Status"]).unwrap().as_str()), "{text}");
        assert_eq!(i("InstructedAmount", "Currency").as_deref(), Some("GBP"));
        let amount: f64 = i("InstructedAmount", "Amount").unwrap().parse().unwrap();
        assert_eq!((amount * 100.0).round() as i128, p.minor, "{text}");
        let mut a = [0u8; 128];
        if let Ok(n) = p.creditor(&mut a) {
            assert_eq!(std::str::from_utf8(&a[..n]).unwrap(), format!("{}:{}", i("CreditorAccount", "SchemeName").unwrap(), i("CreditorAccount", "Identification").unwrap()), "{text}");
        }
        if let Ok(n) = p.debtor(&mut a) {
            let got = std::str::from_utf8(&a[..n]).unwrap();
            let one = i("DebtorAccount", "SchemeName").zip(i("DebtorAccount", "Identification")).map(|(x, y)| format!("{x}:{y}"));
            let two = at(&["Data", "Debtor", "SchemeName"]).zip(at(&["Data", "Debtor", "Identification"])).map(|(x, y)| format!("{x}:{y}"));
            assert!(one.is_some() || two.is_some());
            assert!(one.map_or(true, |x| x == got) && two.map_or(true, |x| x == got), "{text}");
        }
        if p.names_only(&want) == Ok(true) {
            bound += 1;
            let r3 = at(&["Data", "Initiation", "RemittanceInformation", "Reference"]).unwrap_or_default();
            let r4 = at(&["Data", "Initiation", "RemittanceInformation", "Structured", "0", "CreditorReferenceInformation", "Reference"]).unwrap_or_default();
            assert!(r3.contains(&rf) || r4.contains(&rf), "{text}");
        }
    }
    std::println!("{rounds} documents, {accepted} accepted, {bound} bound to the order");
    assert!(accepted > 1000 && bound > 500);
}
/// The contract is looser than serde_json only about the spelling of numbers and escapes in fields
/// it never reads. With those made plain, the document must be valid JSON.
fn plain(t: &str) -> String {
    let (mut o, mut it, mut quoted) = (String::new(), t.chars().peekable(), false);
    while let Some(c) = it.next() {
        match c {
            '\\' if quoted => { it.next(); o.push('e'); }
            '"' => { quoted = !quoted; o.push(c); }
            c if !quoted && (c.is_ascii_alphanumeric() || "+-.".contains(c)) => {
                while it.peek().map_or(false, |c| c.is_ascii_alphanumeric() || "+-.".contains(*c)) { it.next(); }
                o.push('0');
            }
            _ => o.push(c),
        }
    }
    o
}
fn document(g: &mut Rng, rf: &str) -> V<u8> {
    let w = |g: &mut Rng| *g.pick(&["", "", "", " ", "\n ", "\t"]);
    let junk = |g: &mut Rng| -> String { (*g.pick(&[r#""x""#, "1", "-2.5", "true", "null", "{}", "[]", r#"{"Status":"RJCT"}"#, r#"["ACSC",{"Data":{"Status":"ACSC"}}]"#, r#""a\"b""#, r#""BYB2""#])).into() };
    fn obj(g: &mut Rng, mut f: V<(String, String)>, w: &dyn Fn(&mut Rng) -> &'static str) -> String {
        for k in (1..f.len()).rev() { let j = g.below(k as u64 + 1) as usize; f.swap(k, j); }
        let x: V<String> = f.iter().map(|(k, v)| format!("{}\"{k}\"{}:{}{v}{}", w(g), w(g), w(g), w(g))).collect();
        format!("{{{}}}", x.join(","))
    }
    let q = |s: &str| format!("\"{s}\"");
    let acct = |g: &mut Rng, n: &str| {
        let name = *g.pick(&["Ann", r#"\",\"Identification\":\"9"#]);
        obj(g, std::vec![("SchemeName".into(), q("S")), ("Identification".into(), q(n)), ("Name".into(), q(name))], &w)
    };
    let ccy = if g.one_in(20) { "EUR" } else { "GBP" };
    let amount = *g.pick(&["250.00", "250", "0.5", "1234567.89"]);
    let mut init = std::vec![("InstructedAmount".into(), obj(g, std::vec![("Amount".into(), q(amount)), ("Currency".into(), q(ccy))], &w)), ("CreditorAccount".into(), acct(g, "111"))];
    let mut data = V::new();
    let r = if g.one_in(8) { format!("{rf} {rf}X") } else { rf.into() };
    let rem = if g.one_in(2) { obj(g, std::vec![("Reference".into(), q(&r)), ("Unstructured".into(), q("INV 7"))], &w) }
        else { format!("{{\"Structured\":[{{\"CreditorReferenceInformation\":{{\"Reference\":{}}}}}{}]}}", q(&r), if g.one_in(3) { ",{\"CreditorReferenceInformation\":{\"Reference\":\"other\"}}" } else { "" }) };
    init.push(("RemittanceInformation".into(), rem));
    if g.one_in(2) { init.push(("DebtorAccount".into(), acct(g, "222"))); }
    if g.one_in(2) { data.push(("Debtor".into(), acct(g, "222"))); }
    if g.one_in(3) { init.push(("Charges".into(), junk(g))); }
    data.push(("Status".into(), q(*g.pick(&["ACSC", "ACCC", "AcceptedSettlementCompleted", "AcceptedSettlementCompleted", "AcceptedSettlementInProcess"]))));
    data.push(("StatusUpdateDateTime".into(), q("2026-12-14T17:30:00Z")));
    data.push(("Initiation".into(), obj(g, init, &w)));
    if g.one_in(3) { data.push(("Extra".into(), junk(g))); }
    if g.one_in(12) { let d = data[g.below(data.len() as u64) as usize].clone(); data.push(d); }
    let mut top = std::vec![("Data".into(), obj(g, data, &w))];
    if g.one_in(2) { top.push(("Links".into(), junk(g))); }
    obj(g, top, &w).into_bytes()
}
fn mutate(g: &mut Rng, s: &mut V<u8>) {
    let n = s.len() as u64;
    let (a, b) = (g.below(n) as usize, g.below(n) as usize);
    match g.below(6) {
        0 => s[a] = *g.pick(b"\"{}[]:,\\ 0aZ.-"),
        1 => { s.remove(a); }
        2 => s.insert(a, *g.pick(b"\"{}[]:,\\ 0aZ.-")),
        3 => { let (a, b) = (a.min(b), a.max(b)); let x: V<u8> = s[a..b.min(a + 60)].to_vec(); let at = g.below(n) as usize; s.splice(at..at, x); }
        4 => { let (a, b) = (a.min(b), a.max(b)); s.drain(a..b.min(a + 20)); }
        _ => s.truncate(a.max(1)),
    }
    if s.is_empty() { s.push(b'{'); }
}
