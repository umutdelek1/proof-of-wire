use sha2::{Digest, Sha256};

pub mod policy;

const DOMAIN: &[u8] = b"proof-of-wire:tw-terms\x00\x00\x02";

#[derive(Clone, Debug)]
pub struct Terms {
    pub network: [u8; 32],
    pub adapter: [u8; 32],
    pub escrow: [u8; 32],
    pub token: [u8; 32],
    pub platform: [u8; 32],
    pub seller: [u8; 33],
    pub buyer: [u8; 33],
    pub fee_recipient: [u8; 33],
    pub payee_commit: [u8; 32],
    pub payer_commit: [u8; 32],
    pub gross: u64,
    pub net: u64,
    pub fiat_minor: u64,
    pub fee_bps: u16,
    pub accept_by: u64,
    pub pay_from: u64,
    pub pay_by: u64,
    pub prove_by: u64,
    pub proof_policy: u32,
    pub mode: u8,
}

impl Terms {
    /// Only fixed-width, big-endian fields. Addresses carry a kind byte when either G or C is allowed.
    pub fn canonical_bytes(&self) -> Option<Vec<u8>> {
        let parties = [&self.seller, &self.buyer, &self.fee_recipient];
        if parties.iter().any(|party| party[0] > 1) {
            return None;
        }
        let mut bytes = Vec::from(DOMAIN);
        for field in [&self.network, &self.adapter, &self.escrow, &self.token, &self.platform] {
            bytes.extend(field);
        }
        for address in parties {
            bytes.extend(address);
        }
        bytes.extend(self.payee_commit);
        bytes.extend(self.payer_commit);
        bytes.extend(b"MXN");
        for amount in [self.gross, self.net, self.fiat_minor] {
            bytes.extend(amount.to_be_bytes());
        }
        bytes.extend(self.fee_bps.to_be_bytes());
        for time in [self.accept_by, self.pay_from, self.pay_by, self.prove_by] {
            bytes.extend(time.to_be_bytes());
        }
        bytes.extend(self.proof_policy.to_be_bytes());
        bytes.push(self.mode);
        Some(bytes)
    }

    pub fn digest(&self) -> Option<[u8; 32]> {
        Some(Sha256::digest(self.canonical_bytes()?).into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Terms {
        let address = |tag: u8, value: u8| {
            let mut bytes = [value; 33];
            bytes[0] = tag;
            bytes
        };
        Terms {
            network: [1; 32], adapter: [2; 32], escrow: [3; 32], token: [4; 32], platform: [5; 32],
            seller: address(0, 6), buyer: address(1, 7), fee_recipient: address(0, 8),
            payee_commit: [9; 32], payer_commit: [10; 32], gross: 100_000_000, net: 99_700_000,
            fiat_minor: 150_000, fee_bps: 30, accept_by: 100, pay_from: 101, pay_by: 200,
            prove_by: 3_800, proof_policy: 16, mode: 1,
        }
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn shared_golden_vector() {
        let (bytes, digest) = include_str!("../terms-vector.txt").trim().split_once('\n').unwrap();
        assert_eq!(hex(&fixture().canonical_bytes().unwrap()), bytes.trim_end());
        assert_eq!(hex(&fixture().digest().unwrap()), digest);
    }

    #[test]
    fn every_field_is_bound() {
        let terms = fixture();
        let digest = terms.digest();
        macro_rules! changes {
            ($($field:ident => $value:expr),+ $(,)?) => {$({
                let mut changed = terms.clone();
                changed.$field = $value;
                assert_ne!(changed.digest(), digest, stringify!($field));
            })+};
        }
        changes!(
            network => [2; 32], adapter => [3; 32], escrow => [4; 32], token => [5; 32], platform => [6; 32],
            seller => [0; 33], buyer => [1; 33], fee_recipient => [1; 33],
            payee_commit => [10; 32], payer_commit => [11; 32], gross => 100_010_000, net => 99_610_000,
            fiat_minor => 151_000, fee_bps => 31, accept_by => 101, pay_from => 102,
            pay_by => 201, prove_by => 3_801, proof_policy => 17, mode => 2,
        );
    }

    #[test]
    fn invalid_address_kind_has_no_digest() {
        let mut terms = fixture();
        terms.seller[0] = 2;
        assert!(terms.digest().is_none());
    }
}
