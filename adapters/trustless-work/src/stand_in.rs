//! A stand-in for Trustless Work's escrow, for tests without their code: the calls and refusals
//! that the adapter meets, written from their public reference. With TW_WASM set to a build of
//! their contract, the same tests run on the real one (ci does).
use crate::trustless_work::Escrow;
use soroban_sdk::{contract, contracterror, contractimpl, token::TokenClient, Address, Env, Map, Symbol};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TwError {
    AlreadyInitialized = 2,
    NotReleaseSigner = 4,
    NotCompleted = 5,
    NotEnoughBalance = 6,
    NotPlatform = 7,
    NotApprover = 11,
    NotResolver = 12,
    InDispute = 13,
    NotInDispute = 14,
    OpenDispute = 16,
    AlreadyResolved = 24,
    NotARole = 26,
    AlreadyApproved = 29,
    PropertiesMismatch = 33,
    AlreadyReleased = 35,
    NotWholeBalance = 39,
    ResolverCannotDispute = 40,
}
use TwError::*;

#[contract]
pub struct StandIn;

fn load(e: &Env) -> Escrow {
    e.storage().persistent().get(&Symbol::new(e, "escrow")).unwrap()
}
fn save(e: &Env, x: &Escrow) {
    e.storage().persistent().set(&Symbol::new(e, "escrow"), x);
}
/// Pays `amount` out: 0.3% to Trustless Work, the platform's share, the rest to `to`.
fn pay(e: &Env, x: &Escrow, tw: &Address, to: &Address, amount: i128) {
    let (t, me) = (TokenClient::new(e, &x.trustline.address), e.current_contract_address());
    let (a, b) = (amount * 30 / 10_000, amount * x.platform_fee as i128 / 10_000);
    for (to, v) in [(tw, a), (&x.roles.platform, b), (to, amount - a - b)] {
        if v > 0 {
            t.transfer(&me, to, &v);
        }
    }
}

#[contractimpl]
impl StandIn {
    pub fn initialize_escrow(e: Env, escrow_properties: Escrow) -> Result<Escrow, TwError> {
        if e.storage().persistent().has(&Symbol::new(&e, "escrow")) {
            return Err(AlreadyInitialized);
        }
        save(&e, &escrow_properties);
        Ok(escrow_properties)
    }
    pub fn fund_escrow(e: Env, signer: Address, expected_escrow: Escrow, amount: i128) -> Result<(), TwError> {
        if load(&e) != expected_escrow {
            return Err(PropertiesMismatch);
        }
        signer.require_auth();
        TokenClient::new(&e, &expected_escrow.trustline.address).transfer(&signer, &e.current_contract_address(), &amount);
        Ok(())
    }
    pub fn get_escrow(e: Env) -> Escrow {
        load(&e)
    }
    /// Once there is money in the escrow, only new milestones can be added.
    pub fn update_escrow(e: Env, plataform_address: Address, escrow_properties: Escrow) -> Result<Escrow, TwError> {
        let old = load(&e);
        if plataform_address != old.roles.platform {
            return Err(NotPlatform);
        }
        plataform_address.require_auth();
        if TokenClient::new(&e, &old.trustline.address).balance(&e.current_contract_address()) > 0 {
            let mut same = escrow_properties.clone();
            same.milestones = old.milestones.clone();
            if same != old || old.milestones.iter().enumerate().any(|(i, m)| escrow_properties.milestones.get(i as u32) != Some(m)) {
                return Err(PropertiesMismatch);
            }
        }
        save(&e, &escrow_properties);
        Ok(escrow_properties)
    }
    pub fn approve_milestone(e: Env, milestone_index: u32, approver: Address) -> Result<(), TwError> {
        let mut x = load(&e);
        let mut m = x.milestones.get(milestone_index).unwrap();
        if approver != x.roles.approver {
            return Err(NotApprover);
        }
        if m.approved {
            return Err(AlreadyApproved);
        }
        approver.require_auth();
        m.approved = true;
        x.milestones.set(milestone_index, m);
        save(&e, &x);
        Ok(())
    }
    pub fn release_funds(e: Env, release_signer: Address, trustless_work_address: Address) -> Result<(), TwError> {
        let mut x = load(&e);
        if x.flags.released {
            return Err(AlreadyReleased);
        }
        if x.flags.resolved {
            return Err(AlreadyResolved);
        }
        if release_signer != x.roles.release_signer {
            return Err(NotReleaseSigner);
        }
        if x.milestones.iter().any(|m| !m.approved) {
            return Err(NotCompleted);
        }
        if x.flags.disputed {
            return Err(OpenDispute);
        }
        release_signer.require_auth();
        if TokenClient::new(&e, &x.trustline.address).balance(&e.current_contract_address()) < x.amount {
            return Err(NotEnoughBalance);
        }
        x.flags.released = true;
        save(&e, &x);
        pay(&e, &x, &trustless_work_address, &x.roles.receiver, x.amount);
        Ok(())
    }
    pub fn dispute_escrow(e: Env, signer: Address) -> Result<(), TwError> {
        let mut x = load(&e);
        if x.flags.disputed {
            return Err(InDispute);
        }
        if x.flags.resolved {
            return Err(AlreadyResolved);
        }
        let r = &x.roles;
        if signer == r.dispute_resolver {
            return Err(ResolverCannotDispute);
        }
        if ![&r.approver, &r.service_provider, &r.platform, &r.release_signer, &r.receiver].contains(&&signer) {
            return Err(NotARole);
        }
        signer.require_auth();
        x.flags.disputed = true;
        save(&e, &x);
        Ok(())
    }
    pub fn resolve_dispute(e: Env, dispute_resolver: Address, trustless_work_address: Address, distributions: Map<Address, i128>) -> Result<(), TwError> {
        let mut x = load(&e);
        if dispute_resolver != x.roles.dispute_resolver {
            return Err(NotResolver);
        }
        if !x.flags.disputed {
            return Err(NotInDispute);
        }
        if distributions.values().iter().sum::<i128>() != TokenClient::new(&e, &x.trustline.address).balance(&e.current_contract_address()) {
            return Err(NotWholeBalance);
        }
        dispute_resolver.require_auth();
        (x.flags.disputed, x.flags.resolved) = (false, true);
        save(&e, &x);
        for (to, v) in distributions.iter() {
            pay(&e, &x, &trustless_work_address, &to, v);
        }
        Ok(())
    }
}
