//! The part of Trustless Work's single-release escrow (v2) that the adapter calls, written from its
//! public reference: https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/blob/single-release-main-v2/docs/CONTRACT_REFERENCE.md
use soroban_sdk::{contractclient, contracttype, Address, Env, Map, String, Vec};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Escrow {
    pub engagement_id: String,
    pub title: String,
    pub roles: Roles,
    pub description: String,
    pub amount: i128,
    pub platform_fee: u32,
    pub milestones: Vec<Milestone>,
    pub flags: Flags,
    pub trustline: Trustline,
    pub receiver_memo: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Milestone {
    pub description: String,
    pub status: String,
    pub evidence: String,
    pub approved: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roles {
    pub approver: Address,
    pub service_provider: Address,
    pub platform: Address,
    pub release_signer: Address,
    pub dispute_resolver: Address,
    pub receiver: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Flags {
    pub disputed: bool,
    pub released: bool,
    pub resolved: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Trustline {
    pub address: Address,
}

#[contractclient(name = "TrustlessWorkClient")]
#[allow(dead_code)] // the last three are called by people, and by the tests
pub trait TrustlessWork {
    fn get_escrow(e: Env) -> Escrow;
    fn approve_milestone(e: Env, milestone_index: u32, approver: Address);
    fn release_funds(e: Env, release_signer: Address, trustless_work_address: Address);
    fn resolve_dispute(e: Env, dispute_resolver: Address, trustless_work_address: Address, distributions: Map<Address, i128>);
    fn initialize_escrow(e: Env, escrow_properties: Escrow) -> Escrow;
    fn fund_escrow(e: Env, signer: Address, expected_escrow: Escrow, amount: i128);
    fn update_escrow(e: Env, plataform_address: Address, escrow_properties: Escrow) -> Escrow;
    fn dispute_escrow(e: Env, signer: Address);
}
