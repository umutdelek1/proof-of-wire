//! Payment references that bind one bank payment to one thing in one contract.
//!
//! A reference is `<PREFIX><TAG><id>`, for example `BYBKQXMTFABCD12`:
//! * prefix: what it pays for (`BYB` escrow order, `MNT` mint deposit, `RDM` redemption payout);
//! * tag: ten letters derived from the contract's own address, so order 12 of one deployment
//!   is never order 12 of another;
//! * id: the number inside that contract.
//!
//! [`names_only`] accepts a payment only if it carries exactly one such reference, the expected
//! one. A payment that names two orders therefore pays for neither, and a payment that was
//! released without showing its receipt can never be shown for anything else.
//!
//! The tag stops accidents, not a deployer who searches for a contract address with the same
//! tag: ten letters are 47 bits, and whoever deploys *both* contracts needs far fewer tries.
//! So use only the published contract address, and run one mint per reserve account.
#![no_std]
use soroban_sdk::{Address, Bytes, Env};

pub const ESCROW: &[u8; 3] = b"BYB";
pub const DEPOSIT: &[u8; 3] = b"MNT";
pub const PAYOUT: &[u8; 3] = b"RDM";
const TAG: usize = 10;
const HEAD: usize = 3 + TAG;

pub struct Reference {
    buf: [u8; HEAD + 20],
    len: usize,
}

impl Reference {
    pub fn new(env: &Env, contract: &Address, prefix: &[u8; 3], id: u64) -> Reference {
        let mut buf = [0u8; HEAD + 20];
        buf[..3].copy_from_slice(prefix);
        buf[3..HEAD].copy_from_slice(&tag(env, contract));
        let (mut v, mut n) = (id, 1);
        while v >= 10 {
            v /= 10;
            n += 1;
        }
        v = id;
        for i in (0..n).rev() {
            buf[HEAD + i] = b'0' + (v % 10) as u8;
            v /= 10;
        }
        Reference { buf, len: HEAD + n }
    }
    pub fn as_slice(&self) -> &[u8] {
        &self.buf[..self.len]
    }
}

/// Ten letters: the first 8 bytes of sha256(contract id as `C...` text), modulo 26^10, in base 26.
fn tag(env: &Env, contract: &Address) -> [u8; TAG] {
    let mut text = [0u8; 56];
    contract.to_string().copy_into_slice(&mut text);
    let h = env.crypto().sha256(&Bytes::from_array(env, &text)).to_array();
    let mut v = 0u64;
    for b in &h[..8] {
        v = v << 8 | *b as u64;
    }
    let mut t = [0u8; TAG];
    for c in t.iter_mut().rev() {
        *c = b'A' + (v % 26) as u8;
        v /= 26;
    }
    t
}

/// True if the texts name `want` and nothing that even looks like another reference. The wanted
/// one must stand alone as a word; repeating it is harmless. Anything else that starts like a
/// reference, in any case or inside a longer word, refuses the payment. Spelling tricks (a dash
/// or a space inside a second reference) still pass, so a seller should release only for the
/// exact reference, alone.
pub fn names_only(texts: &[&[u8]], want: &Reference) -> bool {
    let want = want.as_slice();
    let mut hit = false;
    for t in texts {
        for i in 0..t.len() {
            if !looks_like_reference(&t[i..]) {
                continue;
            }
            let end = i + want.len();
            let alone = (i == 0 || !t[i - 1].is_ascii_alphanumeric()) && t.get(end).map_or(true, |c| !c.is_ascii_alphanumeric());
            if !alone || t.get(i..end) != Some(want) {
                return false;
            }
            hit = true;
        }
    }
    hit
}

/// A prefix and a tag's worth of letters.
fn looks_like_reference(t: &[u8]) -> bool {
    t.len() >= HEAD
        && [ESCROW, DEPOSIT, PAYOUT].iter().any(|p| t[..3].eq_ignore_ascii_case(*p))
        && t[3..HEAD].iter().all(|c| c.is_ascii_alphabetic())
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;

    const C1: &str = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

    fn re(e: &Env, p: &[u8; 3], id: u64) -> Reference {
        Reference::new(e, &Address::from_str(e, C1), p, id)
    }

    #[test]
    fn format_matches_the_published_rule() {
        let e = Env::default();
        // Computed independently in vectors/gen/powref.py and web/src/bank.ts.
        assert_eq!(re(&e, ESCROW, 1).as_slice(), b"BYBAVLCFMLXJR1");
        assert_eq!(re(&e, DEPOSIT, 0).as_slice().last(), Some(&b'0'));
        let max = re(&e, PAYOUT, u64::MAX);
        assert!(max.as_slice().ends_with(b"18446744073709551615"));
        assert_eq!(max.as_slice().len(), HEAD + 20);
        assert!(re(&e, ESCROW, 120).as_slice().ends_with(b"120"));
    }

    #[test]
    fn exactly_one_reference_and_the_right_one() {
        let e = Env::default();
        let want = re(&e, ESCROW, 1);
        let s = std::string::String::from_utf8(want.as_slice().to_vec()).unwrap();
        let t = &s[3..13];
        let one = |x: &str| names_only(&[x.as_bytes()], &want);
        let oks = [
            s.clone(), std::format!("PAGO {s}"), std::format!("{s}. GRACIAS"), std::format!("({s})/BYB2 MNT1 BYBLOS99"), std::format!("{s} {s}"),
            std::format!("{s} BYBABCDEFGHI"), std::format!("{s} MNTABCDEFGHI1"), // one letter short of a tag
        ];
        for ok in oks {
            assert!(one(&ok), "{ok}");
        }
        let bad = [
            std::string::String::new(), "BYB1".into(), s.to_lowercase(), std::format!("X{s}"), std::format!("{s}X"), std::format!("{s}0"),
            std::format!("BYB{t}01"), std::format!("BYB{t}"), std::format!("BYB {t}1"),
            std::format!("{s} BYB{t}2"), std::format!("BYB{t}2 {s}"), std::format!("{s} MNT{t}1"), std::format!("{s} RDM{t}1"),
            std::format!("{s} BYBZZZZZZZZZZ1"), std::format!("MNT{t}1"),
            // look-alikes a person would read as a second order
            std::format!("{s} BYB{t}2X"), std::format!("{s} XBYB{t}2"), std::format!("{s} {}", std::format!("BYB{t}2").to_lowercase()),
            std::format!("{s} BYB{t}"), std::format!("{s} X{s}"),
        ];
        for b in bad {
            assert!(!one(&b), "{b}");
        }
        let other = std::format!("BYB{t}2");
        assert!(names_only(&[s.as_bytes(), b"INV 7"], &want));
        assert!(names_only(&[b"", s.as_bytes()], &want));
        assert!(!names_only(&[s.as_bytes(), other.as_bytes()], &want)); // counted across all texts
        assert!(!names_only(&[], &want));
    }
}
