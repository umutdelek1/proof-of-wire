use super::{tw_fee, Error, Terms};
use soroban_sdk::{address_payload::AddressPayload, contracttype, Address, Bytes, BytesN, Env, String};

pub const CONFIRM_OR_PROVE: u32 = 1;
pub const PROOF_REQUIRED: u32 = 2;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FundingTerms {
    pub payment: Terms,
    pub token: Address,
    pub gross: u64,
    pub accept_by: u64,
    pub mode: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Funding {
    pub terms: FundingTerms,
    pub digest: String,
    pub funded_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Decision { ProofAccepted, SellerConfirmed, RefundAwarded }

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Award {
    pub decision: Decision,
    pub to: Address,
    pub doc_hash: Option<BytesN<32>>,
    pub bank_key: Option<BytesN<32>>,
    pub ledger: u32,
}

pub fn digest(env: &Env, escrow: &Address, fee_to: &Address, terms: &FundingTerms) -> Result<String, Error> {
    let me = env.current_contract_address();
    let hashes = [&me, escrow, &terms.token, &me]; // The adapter is also the fixed platform.
    let parties = [&terms.payment.seller, &terms.payment.buyer, fee_to];
    let mut bytes = Bytes::from_slice(env, b"proof-of-wire:tw-terms\0\0\x02");
    bytes.extend_from_array(&env.ledger().network_id().to_array());
    for address in hashes {
        let Some(AddressPayload::ContractIdHash(hash)) = address.to_payload() else { return Err(Error::OtherTerms) };
        bytes.extend_from_array(&hash.to_array());
    }
    for party in parties {
        let (tag, hash) = match party.to_payload() {
            Some(AddressPayload::AccountIdPublicKeyEd25519(hash)) => (0, hash),
            Some(AddressPayload::ContractIdHash(hash)) => (1, hash),
            _ => return Err(Error::OtherTerms),
        };
        bytes.push_back(tag);
        bytes.extend_from_array(&hash.to_array());
    }
    let t = &terms.payment;
    bytes.extend_from_array(&t.payee_commit.to_array());
    bytes.extend_from_array(&t.payer_commit.to_array());
    bytes.extend_from_array(b"MXN");
    let fiat = u64::try_from(t.minor).map_err(|_| Error::OtherTerms)?;
    let fee = tw_fee(i128::from(terms.gross)) as u64;
    for amount in [terms.gross, terms.gross - fee, fiat] {
        bytes.extend_from_array(&amount.to_be_bytes());
    }
    bytes.extend_from_array(&30u16.to_be_bytes());
    for time in [terms.accept_by, t.from, t.until, t.prove_by] {
        bytes.extend_from_array(&time.to_be_bytes());
    }
    bytes.extend_from_array(&1u32.to_be_bytes()); // Scoped CEP policy v1.
    bytes.push_back(u8::try_from(terms.mode).map_err(|_| Error::OtherTerms)?);
    Ok(super::hex_digest(env, &bytes))
}
