#![cfg(test)]
//! Edge-case, pull-payment, error-code separation, and known-limit tests for `pow_escrow`.
extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::xdr::{ContractEventBody, ScVal};
use soroban_sdk::{contract, contractimpl, Address, Env, InvokeError};

#[contract]
struct TransferProbe;

#[contractimpl]
impl TransferProbe {
    pub fn catches_deauthorized(env: Env, token: Address, recipient: Address) -> bool {
        let r = TokenClient::new(&env, &token).try_transfer(&env.current_contract_address(), &recipient, &1);
        // A SAC error comes back as a host error value; the call does not abort the caller.
        r == Err(Ok(soroban_sdk::Error::from_contract_error(11)))
    }
}

#[test]
fn nested_try_transfer_catches_sac_deauthorized_error() {
    let env = Env::default();
    env.mock_all_auths();
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let admin = StellarAssetClient::new(&env, &asset.address());
    let recipient = Address::generate(&env);
    let probe = TransferProbeClient::new(&env, &env.register(TransferProbe, ()));
    admin.mint(&probe.address, &1);
    admin.set_authorized(&recipient, &false);

    assert!(probe.catches_deauthorized(&asset.address(), &recipient));
    assert_eq!(TokenClient::new(&env, &asset.address()).balance(&probe.address), 1);
}

const T_OPEN: u64 = 1_797_267_600; // Mon 14 Dec 2026 11:00 Mexico City
const T_TAKE: u64 = T_OPEN + 60;
const DEADLINE: u64 = T_OPEN + 3600;
const T_CLAIM: u64 = T_OPEN + 2100; // 11:35; payments are at 11:30
const WINDOW: u64 = 7200;
const REVEAL: u64 = 3600;
const AMT: i128 = 100_0000000;
const BOND: i128 = AMT / 5;
const CBOND: i128 = AMT / 50;
const HERE: &str = "CDPON5UQX6O6Y365VDW3JQVIQB3XDWJEUDKF4BDY74FFJ37VR57I2F4G";
const SALT: [u8; 32] = [9u8; 32];
const SELLER: &str = "012180000000000111";
const BUYER: &str = "646180000000000222";
const MXN: i128 = 150_000;

// Deterministic RSA-2048 test key and RS512-signed CEP dated "31022027" 11:30:00 MX for E4.
const E4_N_HEX: &str = "93d07f2e50a74bc530ce9ccb7346b176a4d8873b527b2e5cf4c0c57d298df2b767bb55c1543a75589d7da63d8189e1540d9afd7d8e9dd0abc64eb2b60dcad42fbfdb01366cb2a5e6279ab48bd8b25909dcbf7ac139c7e79507936de4bc9ccdcd3b3605fdc21606852a9316aadfa7350ef1655adcacdba06394881b4cde32642566be131933837197588106ce28c6b2fcdc042294613eb97f0b6c2cdd09ee4cbc1c0fcce6c80fc732b9a3749ca0923ac72b6c7ba215db9af7fb9842147f6b878c5d301bcde2608d94cfd351c380aa8295a2bd31e73df84605a4bb573c72cad475a60db096ee1327e66918d61351ca70c4fb90f709756d5959b5bd91d5934ba7a5";
const E4_R2_HEX: &str = "41f1cabcd2cf509eed1cb2e9c9f28b92760274babdd02dc2a9bb301db38cfb20fe7c0002b331020d0a59d9e4f8d7d90277c8b9e005fa04d8e6609c84bd522e01e489fb1271f7fc3c7a8d2317b6e4d39c0f0912645e72f9fa62e3851d0d98f15e883bbe765937a61a9b9c1697e67f11456d7aede212db806a9d05cc9db098a2a67879860e972f95b7f42b53b5e6078357a7c30c6bd9d0e83eef7825400b00305d4d5588d11cc519b3fc964a355507a1030ebebacddd994f80dc81708a0770131a73d3c9195400f7125407ff55c0ff924d7a2145adda9101694b3bc7d370ec961e53f095d97a64e68148f4892538ce6ac919af37ba37d13373bcb97c7513059223";
const E4_ESC_MSG: &str = "||30|31022027|31022027|113000|40012|BANCOA|ORDENANTE SINTETICO|40|646180000000000222|XAXX010101000|BANCOB|BENEFICIARIO SINTETICO|40|012180000000000111|XAXX010101000|PAGO BYBSBZCPFXXAD1|0.00|1500.00|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|NA|00000100000100099999||";
const E4_ESC_SIG_HEX: &str = "5c2f6f94f11a54eaa4afc9ef30dbd4422467b45e6fb30457ca236e114ff118889dbae7ad19af9ecde93ea0e48d480cdef54b8ef71b3bbc5d1b348ff4a324b7b6dde5c1ae9a6d1091366af1356f99599ac6fe50f2e380e9955f5425958cc77608f33e2be0d123304ab7e85868af1a3cb69205575c272e27051c6f7c6637a127a2075b50114858d01495bfcec0093d6ae16ac68a497d556aec409c77b7b34b77c4e21e61b3e917928448c759b49f9a036355de398f1779204905834caa398450859e809c91dcc81035525f38ffd7db98ce01108dccdcc89be0021f87c54e94dfea66c7faa9c5e5ec4a355812a5c27850c7ca0e3fbe210fd70c0c46116c3f1eee35";

fn hex(s: &str) -> std::vec::Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

struct E {
    e: Env,
    c: PowEscrowClient<'static>,
    t: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    engine: pow_engine::PowEngineClient<'static>,
    seller: Address,
    buyer: Address,
    mx: BytesN<32>,
    j: serde_json::Value,
}

fn world_with_flags(now: u64, flags: &[IssuerFlags]) -> E {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(now - 86_400);
    let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("../../vectors/attack_cases.json").unwrap()).unwrap();
    let verifier = e.register(std::fs::read("../../verifier/cepverify256.wasm").unwrap().as_slice(), ());
    let engine = pow_engine::PowEngineClient::new(
        &e,
        &e.register(pow_engine::PowEngine, (Address::generate(&e), Address::generate(&e), verifier, 0u64)),
    );
    let b = |k: &str| Bytes::from_slice(&e, &hex(j[k].as_str().unwrap()));
    let mx = engine.propose_key(&pow_engine::RS512, &Symbol::new(&e, "MX_BANXICO"), &b("mx_n"), &b("mx_r2"));
    let sac_obj = e.register_stellar_asset_contract_v2(Address::generate(&e));
    for f in flags {
        sac_obj.issuer().set_flag(*f);
    }
    let sac_addr = sac_obj.address();
    let sac = StellarAssetClient::new(&e, &sac_addr);
    let (seller, buyer) = (Address::generate(&e), Address::generate(&e));
    sac.mint(&seller, &(10 * AMT));
    sac.mint(&buyer, &AMT);
    let p = Params {
        engine: engine.address.clone(),
        issuer: Symbol::new(&e, "MX_BANXICO"),
        uk_issuer: Symbol::new(&e, "GB_OB"),
        window: WINDOW,
        reveal: REVEAL,
        buyer_bond_bps: 2000,
        challenge_bond_bps: 200,
    };
    let c = PowEscrowClient::new(&e, &e.register_at(&Address::from_str(&e, HERE), PowEscrow, (p,)));
    e.ledger().set_timestamp(now);
    E { t: TokenClient::new(&e, &sac_addr), sac, c, engine, seller, buyer, mx, j, e }
}

impl E {
    fn salt(&self) -> BytesN<32> {
        BytesN::from_array(&self.e, &SALT)
    }
    fn cm(&self, acct: &str) -> BytesN<32> {
        commit(&self.e, &self.salt(), acct.as_bytes())
    }
    fn doc(&self, n: &str) -> (Bytes, Bytes) {
        let f = |k: &str| Bytes::from_slice(&self.e, &hex(self.j["cases"][n][k].as_str().unwrap()));
        (f("msg"), f("sig"))
    }
    fn h(&self, n: &str) -> BytesN<32> {
        self.e.crypto().sha256(&self.doc(n).0).to_bytes()
    }
    fn at(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
    }
    fn open(&self, strict: bool, deadline: u64) -> u64 {
        self.c.open(&self.seller, &self.t.address, &AMT, &MXN, &RAIL_SPEI, &self.cm(SELLER), &deadline, &strict)
    }
    fn claimed(&self, n: &str) -> u64 {
        let id = self.open(false, DEADLINE);
        self.at(T_TAKE);
        self.c.take(&id, &self.buyer, &self.cm(BUYER));
        self.at(T_CLAIM);
        self.c.claim(&id, &self.h(n));
        id
    }
    fn bal(&self, a: &Address) -> i128 {
        self.t.balance(a)
    }
    fn event_names(&self) -> std::vec::Vec<std::string::String> {
        self.e
            .events()
            .all()
            .filter_by_contract(&self.c.address)
            .events()
            .iter()
            .map(|ev| {
                let ContractEventBody::V0(b) = &ev.body;
                match &b.topics[0] {
                    ScVal::Symbol(s) => s.0.to_utf8_string_lossy(),
                    o => panic!("{o:?}"),
                }
            })
            .collect()
    }
}

/// E1: Revocable asset where the issuer deauthorizes the buyer after claim/challenge.
/// Pull-payment model: orders still close cleanly, unpaid funds accumulate under `owed`,
/// and the buyer pulls them via `withdraw` once re-authorized.
#[test]
fn e01_deauthorized_buyer_settles_to_owed_and_withdraws_after_reauth() {
    // Part A: challenged order. Buyer proves while deauthorized -> Released, owed recorded, withdraws after reauth.
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.c.challenge(&id);
    assert_eq!(w.c.get(&id).status, Status::Challenged);
    assert_eq!((w.bal(&w.seller), w.bal(&w.buyer), w.bal(&w.c.address)), (9 * AMT - CBOND, AMT - BOND, AMT + BOND + CBOND));

    w.sac.set_authorized(&w.buyer, &false);
    assert!(!w.sac.authorized(&w.buyer));

    let (m, s) = w.doc("plain");
    assert_eq!(w.c.try_prove(&id, &w.mx, &m, &s, &w.salt()), Ok(Ok(())));
    let names = w.event_names();
    assert_eq!(names, std::vec!["owed", "released"]);
    assert_eq!(w.c.get(&id).status, Status::Released);
    assert!(w.c.proven(&id));
    assert!(w.engine.used(&w.c.address, &w.h("plain")));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND + CBOND);
    assert_eq!(w.bal(&w.buyer), AMT - BOND);
    assert_eq!(w.bal(&w.c.address), AMT + BOND + CBOND);

    // Re-authorize buyer -> withdraw pays the full owed balance and clears the record.
    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), AMT + BOND + CBOND);
    assert_eq!(w.event_names(), std::vec!["withdrawn"]);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), 0);
    assert_eq!(w.bal(&w.buyer), 2 * AMT + CBOND);
    assert_eq!(w.bal(&w.c.address), 0);

    // Part B1: unchallenged, non-strict order settled by `prove` while buyer is unauthorized.
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    let (m, s) = w.doc("plain");
    assert_eq!(w.c.try_prove(&id, &w.mx, &m, &s, &w.salt()), Ok(Ok(())));
    assert_eq!(w.c.get(&id).status, Status::Released);
    assert!(w.c.proven(&id));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);
    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), AMT + BOND);
    assert_eq!(w.bal(&w.buyer), 2 * AMT);
    assert_eq!(w.bal(&w.c.address), 0);

    // Part B2: unchallenged, non-strict order settled by `confirm` while buyer is unauthorized.
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    assert_eq!(w.c.try_confirm(&id), Ok(Ok(())));
    assert_eq!(w.c.get(&id).status, Status::Released);
    assert!(!w.c.proven(&id));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);
    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), AMT + BOND);
    assert_eq!(w.bal(&w.buyer), 2 * AMT);
    assert_eq!(w.bal(&w.c.address), 0);

    // Part B3: unchallenged, non-strict order settled by `finalize` while buyer is unauthorized.
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    w.at(T_CLAIM + WINDOW + 1);
    assert_eq!(w.c.try_finalize(&id), Ok(Ok(Status::Released)));
    assert_eq!(w.c.get(&id).status, Status::Released);
    assert!(!w.c.proven(&id));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);
    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), AMT + BOND);
    assert_eq!(w.bal(&w.buyer), 2 * AMT);
    assert_eq!(w.bal(&w.c.address), 0);
}

/// E2: Clawback-enabled asset, partial clawback leaves escrow short for the second order.
/// Error codes start at 101+, so SAC BalanceError (10) is never misread as `Error::PaymentBeforeTake` (110).
#[test]
fn e02_clawback_shortfall_distinguished_from_contract_errors() {
    assert_eq!(Error::NotFound as u32, 101);
    assert_eq!(Error::PaymentBeforeTake as u32, 110);
    assert_eq!(Error::PaymentTooLate as u32, 111);
    assert_eq!(Error::NotSettled as u32, 118);
    assert_eq!(Error::NothingOwed as u32, 119);

    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag, IssuerFlags::ClawbackEnabledFlag]);
    let o1 = w.open(false, DEADLINE);
    let o2 = w.open(false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&o1, &w.buyer, &w.cm(BUYER));
    w.c.take(&o2, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);
    w.c.claim(&o1, &w.h("plain"));
    w.c.claim(&o2, &w.h("second"));
    assert_eq!(w.bal(&w.c.address), 2 * (AMT + BOND)); // 240 USDC pooled in escrow

    // Issuer claws back 50 USDC from the escrow contract; 190 USDC remains.
    let clawed = 50_0000000i128;
    w.sac.clawback(&w.c.address, &clawed);
    assert_eq!(w.bal(&w.c.address), 2 * (AMT + BOND) - clawed); // 190 USDC

    // Earlier order o1 settles in full (120 USDC) using pooled balance, leaving 70 USDC < 120 USDC for o2.
    let (m1, s1) = w.doc("plain");
    assert_eq!(w.c.try_prove(&o1, &w.mx, &m1, &s1, &w.salt()), Ok(Ok(())));
    assert_eq!(w.c.get(&o1).status, Status::Released);
    assert_eq!(w.bal(&w.c.address), AMT + BOND - clawed); // 70 USDC

    // Later order o2 closes cleanly under pull-payment: shortfall turns into an owed balance.
    let (m2, s2) = w.doc("second");
    assert_eq!(w.c.try_prove(&o2, &w.mx, &m2, &s2, &w.salt()), Ok(Ok(())));
    assert_eq!(w.c.get(&o2).status, Status::Released);
    assert!(w.c.proven(&o2));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);

    // Attempting to withdraw more than the contract holds fails with SAC BalanceError (10),
    // which is distinct from PowEscrow::Error::PaymentBeforeTake (110), and preserves the owed balance.
    let w_res = w.c.try_withdraw(&w.buyer, &w.t.address);
    assert_eq!(w_res, Err(Err(InvokeError::Contract(10))));
    assert_ne!(w_res, Err(Ok(Error::PaymentBeforeTake)));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);

    // Incoming insufficient balance on `open` also surfaces as SAC code 10, never `PaymentBeforeTake`.
    let broke = Address::generate(&w.e);
    let open_res = w.c.try_open(&broke, &w.t.address, &AMT, &MXN, &RAIL_SPEI, &w.cm(SELLER), &(T_CLAIM + 3600), &false);
    assert_eq!(open_res, Err(Err(InvokeError::Contract(10))));
    assert_ne!(open_res, Err(Ok(Error::PaymentBeforeTake)));
}

/// E3: Order A settled by prove(R) with hash H; order B claimed with cep_hash = H then confirmed by seller.
/// `proven(id)` distinguishes them: true for A, false for B.
#[test]
fn e03_reused_cep_hash_confirmed_on_second_order_not_marked_proven() {
    let w = world_with_flags(T_OPEN, &[]);
    let o_a = w.open(false, DEADLINE);
    let o_b = w.open(false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&o_a, &w.buyer, &w.cm(BUYER));
    w.c.take(&o_b, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);

    let h = w.h("plain");
    let (m, s) = w.doc("plain");
    w.c.claim(&o_a, &h);
    assert_eq!(w.c.try_prove(&o_a, &w.mx, &m, &s, &w.salt()), Ok(Ok(())));
    assert_eq!(w.c.get(&o_a).status, Status::Released);
    assert!(w.c.proven(&o_a));
    assert!(w.engine.used(&w.c.address, &h));

    // Order B claims with the already-used hash H and is confirmed by its seller.
    assert_eq!(w.c.try_claim(&o_b, &h), Ok(Ok(())));
    assert_eq!(w.c.try_confirm(&o_b), Ok(Ok(())));

    let b = w.c.get(&o_b);
    assert_eq!(b.status, Status::Released);
    assert_eq!(b.claim_hash, Some(h.clone()));
    assert!(w.engine.used(&w.c.address, &h));
    assert!(!w.c.proven(&o_b));
    assert_eq!(w.bal(&w.buyer), 3 * AMT);
    assert_eq!(w.bal(&w.seller), 8 * AMT);
    assert_eq!(w.bal(&w.c.address), 0);
}

/// E4 (Escrow, known limit): Receipt dated "31022027" (31 February 2027) rolls over to 2027-03-03.
#[test]
fn known_limit_feb_31_accepted_as_march_3() {
    let ts_feb31 = cep_timestamp(b"31022027", b"113000");
    let ts_mar03 = cep_timestamp(b"03032027", b"113000");
    assert_eq!(ts_feb31, Ok(1_804_095_000));
    assert_eq!(ts_feb31, ts_mar03);

    let mar03_1100 = 1_804_095_000 - 1800; // 2027-03-03 11:00 MX
    let w = world_with_flags(mar03_1100, &[]);
    let key = w.engine.propose_key(
        &pow_engine::RS512,
        &Symbol::new(&w.e, "MX_BANXICO"),
        &Bytes::from_slice(&w.e, &hex(E4_N_HEX)),
        &Bytes::from_slice(&w.e, &hex(E4_R2_HEX)),
    );
    let msg = Bytes::from_slice(&w.e, E4_ESC_MSG.as_bytes());
    let sig = Bytes::from_slice(&w.e, &hex(E4_ESC_SIG_HEX));
    let h = w.e.crypto().sha256(&msg).to_bytes();

    let id = w.open(false, mar03_1100 + 3600);
    w.at(mar03_1100 + 60);
    w.c.take(&id, &w.buyer, &w.cm(BUYER));
    w.at(mar03_1100 + 2100); // 2027-03-03 11:35 MX
    w.c.claim(&id, &h);
    assert_eq!(w.c.try_prove(&id, &key, &msg, &sig, &w.salt()), Ok(Ok(())));
    assert_eq!(w.c.get(&id).status, Status::Released);
    assert!(w.c.proven(&id));
    assert_eq!(w.bal(&w.buyer), 2 * AMT);

    let feb28_1100 = cep_timestamp(b"28022027", b"110000").unwrap();
    let w2 = world_with_flags(feb28_1100, &[]);
    let key2 = w2.engine.propose_key(
        &pow_engine::RS512,
        &Symbol::new(&w2.e, "MX_BANXICO"),
        &Bytes::from_slice(&w2.e, &hex(E4_N_HEX)),
        &Bytes::from_slice(&w2.e, &hex(E4_R2_HEX)),
    );
    let msg2 = Bytes::from_slice(&w2.e, E4_ESC_MSG.as_bytes());
    let sig2 = Bytes::from_slice(&w2.e, &hex(E4_ESC_SIG_HEX));
    let h2 = w2.e.crypto().sha256(&msg2).to_bytes();
    let id2 = w2.open(false, feb28_1100 + 3600);
    w2.at(feb28_1100 + 60);
    w2.c.take(&id2, &w2.buyer, &w2.cm(BUYER));
    w2.at(feb28_1100 + 2100);
    w2.c.claim(&id2, &h2);
    assert_eq!(w2.c.try_prove(&id2, &key2, &msg2, &sig2, &w2.salt()), Err(Ok(Error::PaymentTooLate)));
}

#[test]
fn withdraw_requires_recipient_auth_only() {
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    w.c.confirm(&id);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);
    w.sac.set_authorized(&w.buyer, &true);

    // Clear mock_all_auths and verify real auth enforcement.
    w.e.set_auths(&[]);
    assert!(w.c.try_withdraw(&w.buyer, &w.t.address).is_err());
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);

    // Another address signing for buyer's withdrawal is rejected.
    let inv = MockAuthInvoke {
        contract: &w.c.address,
        fn_name: "withdraw",
        args: (w.buyer.clone(), w.t.address.clone()).into_val(&w.e),
        sub_invokes: &[],
    };
    let seller_sig = MockAuth { address: &w.seller, invoke: &inv };
    assert!(w.c.mock_auths(&[seller_sig]).try_withdraw(&w.buyer, &w.t.address).is_err());
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);

    // Recipient's own auth succeeds.
    let buyer_sig = MockAuth { address: &w.buyer, invoke: &inv };
    assert_eq!(w.c.mock_auths(&[buyer_sig]).try_withdraw(&w.buyer, &w.t.address), Ok(Ok(AMT + BOND)));
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), 0);
    assert_eq!(w.bal(&w.buyer), 2 * AMT);
}

#[test]
fn withdraw_twice_returns_nothing_owed() {
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), 0);
    assert_eq!(w.c.try_withdraw(&w.buyer, &w.t.address), Err(Ok(Error::NothingOwed)));

    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    w.c.confirm(&id);
    w.sac.set_authorized(&w.buyer, &true);

    assert_eq!(w.c.try_withdraw(&w.buyer, &w.t.address), Ok(Ok(AMT + BOND)));
    assert_eq!(w.c.try_withdraw(&w.buyer, &w.t.address), Err(Ok(Error::NothingOwed)));
}

#[test]
fn deauthorized_seller_settlements_record_owed_and_withdraw_after_reauth() {
    // 1) Refund of untaken order after deadline
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.open(false, DEADLINE);
    w.sac.set_authorized(&w.seller, &false);
    w.at(DEADLINE);
    assert_eq!(w.c.try_refund(&id), Ok(Ok(())));
    assert_eq!(w.c.get(&id).status, Status::Refunded);
    assert_eq!(w.c.owed(&w.seller, &w.t.address), AMT);
    w.sac.set_authorized(&w.seller, &true);
    assert_eq!(w.c.withdraw(&w.seller, &w.t.address), AMT);
    assert_eq!(w.bal(&w.seller), 10 * AMT);
    assert_eq!(w.c.owed(&w.seller, &w.t.address), 0);

    // 2) Refund of taken but unclaimed order after deadline + GRACE
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.open(false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&id, &w.buyer, &w.cm(BUYER));
    w.sac.set_authorized(&w.seller, &false);
    w.at(DEADLINE + GRACE + 1);
    assert_eq!(w.c.try_refund(&id), Ok(Ok(())));
    assert_eq!(w.c.get(&id).status, Status::Refunded);
    assert_eq!(w.c.owed(&w.seller, &w.t.address), AMT + BOND);
    w.sac.set_authorized(&w.seller, &true);
    assert_eq!(w.c.withdraw(&w.seller, &w.t.address), AMT + BOND);
    assert_eq!(w.bal(&w.seller), 10 * AMT + BOND);

    // 3) Finalize of unanswered challenge
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.c.challenge(&id);
    w.sac.set_authorized(&w.seller, &false);
    w.at(T_CLAIM + REVEAL + 1);
    assert_eq!(w.c.try_finalize(&id), Ok(Ok(Status::Refunded)));
    assert_eq!(w.c.owed(&w.seller, &w.t.address), AMT + BOND + CBOND);
    w.sac.set_authorized(&w.seller, &true);
    assert_eq!(w.c.withdraw(&w.seller, &w.t.address), AMT + BOND + CBOND);
    assert_eq!(w.bal(&w.seller), 10 * AMT + BOND);
    assert_eq!(w.bal(&w.c.address), 0);
}

#[test]
fn multiple_unpaid_settlements_accumulate_owed() {
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let o1 = w.open(false, DEADLINE);
    let o2 = w.open(false, DEADLINE);
    w.at(T_TAKE);
    w.c.take(&o1, &w.buyer, &w.cm(BUYER));
    w.c.take(&o2, &w.buyer, &w.cm(BUYER));
    w.at(T_CLAIM);
    w.c.claim(&o1, &w.h("plain"));
    w.c.claim(&o2, &w.h("second"));
    w.c.challenge(&o2);

    w.sac.set_authorized(&w.buyer, &false);
    w.c.confirm(&o1); // AMT + BOND
    let (m2, s2) = w.doc("second");
    w.c.prove(&o2, &w.mx, &m2, &s2, &w.salt()); // AMT + BOND + CBOND

    let total_owed = 2 * (AMT + BOND) + CBOND;
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), total_owed);
    assert_eq!(w.bal(&w.c.address), total_owed);

    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), total_owed);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), 0);
    assert_eq!(w.bal(&w.c.address), 0);
    assert_eq!(w.bal(&w.buyer), 3 * AMT + CBOND);
}

#[test]
fn failed_withdraw_while_deauthorized_preserves_owed() {
    let w = world_with_flags(T_OPEN, &[IssuerFlags::RevocableFlag]);
    let id = w.claimed("plain");
    w.sac.set_authorized(&w.buyer, &false);
    w.c.confirm(&id);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);

    // Still deauthorized: withdraw fails with SAC BalanceDeauthorizedError (11), not PaymentTooLate (111).
    let res = w.c.try_withdraw(&w.buyer, &w.t.address);
    assert_eq!(res, Err(Err(InvokeError::Contract(11))));
    assert_ne!(res, Err(Ok(Error::PaymentTooLate)));
    // Owed record and contract balance are untouched.
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), AMT + BOND);
    assert_eq!(w.bal(&w.c.address), AMT + BOND);

    w.sac.set_authorized(&w.buyer, &true);
    assert_eq!(w.c.withdraw(&w.buyer, &w.t.address), AMT + BOND);
    assert_eq!(w.c.owed(&w.buyer, &w.t.address), 0);
    assert_eq!(w.bal(&w.c.address), 0);
}

#[test]
fn proven_is_true_only_for_bank_document_release() {
    let w = world_with_flags(T_OPEN, &[]);
    assert!(!w.c.proven(&999));

    // Confirm -> false
    let o_confirm = w.claimed("plain");
    assert!(!w.c.proven(&o_confirm));
    w.c.confirm(&o_confirm);
    assert!(!w.c.proven(&o_confirm));

    // Optimistic finalize -> false
    let w = world_with_flags(T_OPEN, &[]);
    let o_fin = w.claimed("plain");
    w.at(T_CLAIM + WINDOW + 1);
    assert_eq!(w.c.finalize(&o_fin), Status::Released);
    assert!(!w.c.proven(&o_fin));

    // Refund -> false
    let w = world_with_flags(T_OPEN, &[]);
    let o_ref = w.open(false, DEADLINE);
    w.at(DEADLINE);
    w.c.refund(&o_ref);
    assert!(!w.c.proven(&o_ref));

    // Challenged timeout refund -> false
    let w = world_with_flags(T_OPEN, &[]);
    let o_ch_ref = w.claimed("plain");
    w.c.challenge(&o_ch_ref);
    w.at(T_CLAIM + REVEAL + 1);
    assert_eq!(w.c.finalize(&o_ch_ref), Status::Refunded);
    assert!(!w.c.proven(&o_ch_ref));

    // Unchallenged prove -> true
    let w = world_with_flags(T_OPEN, &[]);
    let o_prove = w.claimed("plain");
    let (m, s) = w.doc("plain");
    w.c.prove(&o_prove, &w.mx, &m, &s, &w.salt());
    assert!(w.c.proven(&o_prove));

    // Challenged prove -> true
    let w = world_with_flags(T_OPEN, &[]);
    let o_ch_prove = w.claimed("plain");
    w.c.challenge(&o_ch_prove);
    let (m, s) = w.doc("plain");
    w.c.prove(&o_ch_prove, &w.mx, &m, &s, &w.salt());
    assert!(w.c.proven(&o_ch_prove));
}
