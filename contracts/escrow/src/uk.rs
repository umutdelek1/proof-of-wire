//! UK rail: a bank-signed Open Banking payment response (detached JWS, PS256).
//!
//! The signed bytes are the JWS signing input `b64url(header) "." b64url(body)` (OB v3.1.4+
//! and v4). The body is the bank's own JSON for the payment order; we read fields by their
//! full JSON path with a small strict parser, so a value the payer controls (a name, a
//! reference) can never stand in for a field, and a field that appears twice is an error.
//! Both v3.1 and v4 shapes are understood:
//!
//! | field     | v3.1                                         | v4                                                                  |
//! |-----------|----------------------------------------------|---------------------------------------------------------------------|
//! | status    | Data.Status = AcceptedSettlementCompleted / AcceptedCreditSettlementCompleted | Data.Status = ACSC / ACCC   |
//! | reference | Data.Initiation.RemittanceInformation.Reference | ...RemittanceInformation.Structured[0].CreditorReferenceInformation.Reference |
//! | payer     | Data.Initiation.DebtorAccount                | Data.Debtor (GET) or Data.Initiation.DebtorAccount (POST)           |
use crate::Error;

pub const MAX_JWS: usize = 4096;
const MAX_BODY: usize = 3072;
const MAXD: usize = 10;
const IDX: usize = usize::MAX; // path element "array index k" is (IDX, k)

const P_STATUS: &[&[u8]] = &[b"Data", b"Status"];
const P_TIME: &[&[u8]] = &[b"Data", b"StatusUpdateDateTime"];
const P_AMT: &[&[u8]] = &[b"Data", b"Initiation", b"InstructedAmount", b"Amount"];
const P_CCY: &[&[u8]] = &[b"Data", b"Initiation", b"InstructedAmount", b"Currency"];
const P_CR_S: &[&[u8]] = &[b"Data", b"Initiation", b"CreditorAccount", b"SchemeName"];
const P_CR_I: &[&[u8]] = &[b"Data", b"Initiation", b"CreditorAccount", b"Identification"];
const P_DA_S: &[&[u8]] = &[b"Data", b"Initiation", b"DebtorAccount", b"SchemeName"];
const P_DA_I: &[&[u8]] = &[b"Data", b"Initiation", b"DebtorAccount", b"Identification"];
const P_DB_S: &[&[u8]] = &[b"Data", b"Debtor", b"SchemeName"];
const P_DB_I: &[&[u8]] = &[b"Data", b"Debtor", b"Identification"];
const P_REF3: &[&[u8]] = &[b"Data", b"Initiation", b"RemittanceInformation", b"Reference"];
const P_REF4: &[&[u8]] = &[b"Data", b"Initiation", b"RemittanceInformation", b"Structured", b"[0]",
                           b"CreditorReferenceInformation", b"Reference"];
const PATHS: [&[&[u8]]; 12] = [P_STATUS, P_TIME, P_AMT, P_CCY, P_CR_S, P_CR_I, P_DA_S, P_DA_I, P_DB_S, P_DB_I, P_REF3, P_REF4];
const F_STATUS: usize = 0;
const F_TIME: usize = 1;
const F_AMT: usize = 2;
const F_CCY: usize = 3;
const F_CR_S: usize = 4;
const F_CR_I: usize = 5;
const F_DA_S: usize = 6;
const F_DA_I: usize = 7;
const F_DB_S: usize = 8;
const F_DB_I: usize = 9;
const F_REF3: usize = 10;
const F_REF4: usize = 11;

/// The fields the escrow binds, read from the bank-signed body.
pub struct Payment {
    body: [u8; MAX_BODY],
    f: [Option<(usize, usize)>; 12],
    remittance: (usize, usize),
    pub minor: i128,
    pub time: u64,
}

impl Payment {
    /// `signing_input` = the exact bytes the bank signed.
    pub fn parse(signing_input: &[u8]) -> Result<Payment, Error> {
        let dot = signing_input.iter().position(|&c| c == b'.').ok_or(Error::Malformed)?;
        let payload = &signing_input[dot + 1..]; // a second '.' fails base64url below
        if dot == 0 {
            return Err(Error::Malformed);
        }
        let mut p = Payment { body: [0u8; MAX_BODY], f: [None; 12], remittance: (0, 0), minor: 0, time: 0 };
        let n = b64url(payload, &mut p.body)?;
        let mut c = Ctx { b: &p.body[..n], out: [None; 12], path: [(0, 0); MAXD], seen: [0; 12], remittance: (0, 0) };
        let mut i = c.value(0, 0)?;
        i = ws(c.b, i);
        if i != n || c.b[0] != b'{' {
            return Err(Error::Malformed);
        }
        (p.f, p.remittance) = (c.out, c.remittance);
        // Settled, in pounds, at a parseable time.
        let st = p.get(F_STATUS)?;
        if !(st == b"AcceptedSettlementCompleted" || st == b"AcceptedCreditSettlementCompleted" || st == b"ACSC" || st == b"ACCC") {
            return Err(Error::NotSettled);
        }
        if p.get(F_CCY)? != b"GBP" {
            return Err(Error::WrongAmount);
        }
        p.minor = parse_pence(p.get(F_AMT)?)?;
        p.time = iso_time(p.get(F_TIME)?)?;
        Ok(p)
    }

    fn get(&self, k: usize) -> Result<&[u8], Error> {
        let (s, e) = self.f[k].ok_or(Error::Malformed)?;
        let v = &self.body[s..e];
        if v.contains(&b'\\') {
            return Err(Error::Malformed); // escaped bound fields are refused, not decoded
        }
        Ok(v)
    }
    fn opt(&self, k: usize) -> Result<Option<&[u8]>, Error> {
        if self.f[k].is_none() { Ok(None) } else { self.get(k).map(Some) }
    }

    /// "SchemeName:Identification" of the creditor (the seller's account).
    pub fn creditor(&self, out: &mut [u8; 128]) -> Result<usize, Error> {
        account(self.get(F_CR_S)?, self.get(F_CR_I)?, out)
    }

    /// The payer's account. `Data.Debtor` (GET responses) and `Initiation.DebtorAccount`
    /// (POST responses) are both accepted; if both are present they must agree.
    pub fn debtor(&self, out: &mut [u8; 128]) -> Result<usize, Error> {
        let a = match (self.opt(F_DB_S)?, self.opt(F_DB_I)?) {
            (Some(s), Some(i)) => Some(account(s, i, out)?),
            (None, None) => None,
            _ => return Err(Error::Malformed),
        };
        let mut tmp = [0u8; 128];
        let b = match (self.opt(F_DA_S)?, self.opt(F_DA_I)?) {
            (Some(s), Some(i)) => Some(account(s, i, &mut tmp)?),
            (None, None) => None,
            _ => return Err(Error::Malformed),
        };
        match (a, b) {
            (Some(n), Some(m)) if out[..n] == tmp[..m] => Ok(n),
            (Some(n), None) => Ok(n),
            (None, Some(m)) => {
                out[..m].copy_from_slice(&tmp[..m]);
                Ok(m)
            }
            (None, None) => Err(Error::WrongPayer), // no payer named: cannot rule out a third party
            _ => Err(Error::Malformed),
        }
    }

    /// The payment reference (v3.1 or v4 location) names `want`, and nothing in the whole
    /// RemittanceInformation, free text included, looks like another reference.
    pub fn names_only(&self, want: &pow_reference::Reference) -> Result<bool, Error> {
        let texts = [self.opt(F_REF3)?.unwrap_or(b""), self.opt(F_REF4)?.unwrap_or(b"")];
        let all = &self.body[self.remittance.0..self.remittance.1];
        Ok(pow_reference::names_only(&texts, want) && pow_reference::names_only(&[all], want))
    }
}

fn account(scheme: &[u8], id: &[u8], out: &mut [u8; 128]) -> Result<usize, Error> {
    let n = scheme.len() + 1 + id.len();
    if scheme.is_empty() || id.is_empty() || n > out.len() {
        return Err(Error::Malformed);
    }
    out[..scheme.len()].copy_from_slice(scheme);
    out[scheme.len()] = b':';
    out[scheme.len() + 1..n].copy_from_slice(id);
    Ok(n)
}

// ------------------------------------------------------------- strict JSON walk

struct Ctx<'a> {
    b: &'a [u8],
    out: [Option<(usize, usize)>; 12],
    path: [(usize, usize); MAXD],
    /// Bit d of seen[k]: the key at depth d of PATHS[k] has been read.
    seen: [u8; 12],
    /// Where the RemittanceInformation value starts and ends.
    remittance: (usize, usize),
}

fn ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && matches!(b[i], b' ' | b'\t' | b'\n' | b'\r') {
        i += 1;
    }
    i
}

/// A JSON string starting at `i` (the opening quote): returns (content start, end, next index).
fn string(b: &[u8], i: usize) -> Result<(usize, usize, usize), Error> {
    if b.get(i) != Some(&b'"') {
        return Err(Error::Malformed);
    }
    let mut j = i + 1;
    while j < b.len() {
        match b[j] {
            b'"' => return Ok((i + 1, j, j + 1)),
            b'\\' => j += 2,
            c if c < 0x20 => return Err(Error::Malformed),
            _ => j += 1,
        }
    }
    Err(Error::Malformed)
}

impl<'a> Ctx<'a> {
    fn value(&mut self, i: usize, depth: usize) -> Result<usize, Error> {
        let i = ws(self.b, i);
        match self.b.get(i) {
            Some(b'{') => self.object(i + 1, depth),
            Some(b'[') => self.array(i + 1, depth),
            Some(b'"') => {
                let (s, e, j) = string(self.b, i)?;
                self.record(depth, s, e)?;
                Ok(j)
            }
            Some(_) => self.scalar(i),
            None => Err(Error::Malformed),
        }
    }

    fn object(&mut self, i: usize, depth: usize) -> Result<usize, Error> {
        if depth >= MAXD {
            return Err(Error::Malformed);
        }
        let mut i = ws(self.b, i);
        if self.b.get(i) == Some(&b'}') {
            return Ok(i + 1);
        }
        loop {
            let (ks, ke, j) = string(self.b, i)?;
            i = ws(self.b, j);
            if self.b.get(i) != Some(&b':') {
                return Err(Error::Malformed);
            }
            self.path[depth] = (ks, ke);
            self.once(depth)?;
            let from = i + 1;
            i = self.value(from, depth + 1)?;
            if depth == 2 && self.matches(P_REF3, 3) {
                self.remittance = (from, i);
            }
            i = ws(self.b, i);
            match self.b.get(i) {
                Some(b',') => i = ws(self.b, i + 1),
                Some(b'}') => return Ok(i + 1),
                _ => return Err(Error::Malformed),
            }
        }
    }

    fn array(&mut self, i: usize, depth: usize) -> Result<usize, Error> {
        if depth >= MAXD {
            return Err(Error::Malformed);
        }
        let mut i = ws(self.b, i);
        if self.b.get(i) == Some(&b']') {
            return Ok(i + 1);
        }
        let mut k = 0usize;
        loop {
            self.path[depth] = (IDX, k);
            i = ws(self.b, self.value(i, depth + 1)?);
            k += 1;
            match self.b.get(i) {
                Some(b',') => i += 1,
                Some(b']') => return Ok(i + 1),
                _ => return Err(Error::Malformed),
            }
        }
    }

    fn scalar(&self, i: usize) -> Result<usize, Error> {
        let mut j = i;
        while j < self.b.len() && (self.b[j].is_ascii_alphanumeric() || matches!(self.b[j], b'.' | b'+' | b'-')) {
            j += 1;
        }
        let t = &self.b[i..j];
        let num = t.first().map(|c| c.is_ascii_digit() || *c == b'-') == Some(true);
        if j == i || !(num || t == b"true" || t == b"false" || t == b"null") {
            return Err(Error::Malformed);
        }
        Ok(j)
    }

    /// Does `path[..n]` match the first `n` steps of `want`?
    fn matches(&self, want: &[&[u8]], n: usize) -> bool {
        want[..n].iter().zip(&self.path[..n]).all(|(seg, &(a, z))| {
            if a == IDX {
                seg.len() == 3 && seg[0] == b'[' && seg[2] == b']' && (seg[1] - b'0') as usize == z
            } else {
                &self.b[a..z] == *seg
            }
        })
    }

    /// A key on the way to a wanted field may appear once, whatever its value: two
    /// "Initiation" objects must not be merged into one payment.
    fn once(&mut self, depth: usize) -> Result<(), Error> {
        for (k, want) in PATHS.iter().enumerate() {
            if want.len() > depth && self.matches(want, depth + 1) {
                if self.seen[k] >> depth & 1 == 1 {
                    return Err(Error::Malformed);
                }
                self.seen[k] |= 1 << depth;
            }
        }
        Ok(())
    }

    /// A string value at `path[..depth]`: keep it if that is one of the wanted paths.
    fn record(&mut self, depth: usize, s: usize, e: usize) -> Result<(), Error> {
        for (k, want) in PATHS.iter().enumerate() {
            if want.len() == depth && self.matches(want, depth) {
                self.out[k] = Some((s, e)); // `once` already refused a second copy
            }
        }
        Ok(())
    }
}

// ------------------------------------------------------------------ values

/// OB amounts: `^\d{1,13}$|^\d{1,13}\.\d{1,5}$`, in pounds -> pence (fractions of a penny refused).
fn parse_pence(x: &[u8]) -> Result<i128, Error> {
    let (int, frac) = match x.iter().position(|&c| c == b'.') {
        Some(p) => (&x[..p], &x[p + 1..]),
        None => (x, &x[x.len()..]),
    };
    let dot = int.len() < x.len();
    if int.is_empty() || int.len() > 13 || (dot && (frac.is_empty() || frac.len() > 5)) {
        return Err(Error::Malformed);
    }
    let mut v: i128 = 0;
    for c in int {
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        v = v * 10 + (c - b'0') as i128;
    }
    let mut pence = 0i128;
    for (k, c) in frac.iter().enumerate() {
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        if k < 2 {
            pence = pence * 10 + (c - b'0') as i128;
        } else if *c != b'0' {
            return Err(Error::WrongAmount);
        }
    }
    if frac.len() == 1 {
        pence *= 10;
    }
    Ok(v * 100 + pence)
}

/// ISO 8601 `YYYY-MM-DDTHH:MM:SS[.fff](Z|±HH:MM)` -> unix seconds (UTC).
fn iso_time(t: &[u8]) -> Result<u64, Error> {
    if t.len() < 20 || t[4] != b'-' || t[7] != b'-' || t[10] != b'T' || t[13] != b':' || t[16] != b':' {
        return Err(Error::Malformed);
    }
    let d = |a: usize, b: usize| crate::digits(&t[a..b]);
    let (y, mo, dd, hh, mi, ss) = (d(0, 4)?, d(5, 7)?, d(8, 10)?, d(11, 13)?, d(14, 16)?, d(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&dd) || y < 2020 || hh > 23 || mi > 59 || ss > 59 {
        return Err(Error::Malformed);
    }
    let mut i = 19;
    if t[i] == b'.' {
        i += 1;
        let s = i;
        while i < t.len() && t[i].is_ascii_digit() {
            i += 1;
        }
        if i == s {
            return Err(Error::Malformed);
        }
    }
    let rest = &t[i..];
    let off: i64 = if rest == b"Z" {
        0
    } else if rest.len() == 6 && (rest[0] == b'+' || rest[0] == b'-') && rest[3] == b':' {
        let (oh, om) = (crate::digits(&rest[1..3])? as i64, crate::digits(&rest[4..6])? as i64);
        if oh > 14 || om > 59 {
            return Err(Error::Malformed);
        }
        let o = oh * 3600 + om * 60;
        if rest[0] == b'+' { o } else { -o }
    } else {
        return Err(Error::Malformed);
    };
    let (yy, m) = (y as i64 - if mo <= 2 { 1 } else { 0 }, mo as i64);
    let era = yy / 400;
    let yoe = yy - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + dd as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let local = days * 86400 + (hh * 3600 + mi * 60 + ss) as i64;
    Ok((local - off) as u64)
}

fn b64url(src: &[u8], out: &mut [u8]) -> Result<usize, Error> {
    if src.is_empty() || src.len() % 4 == 1 || src.len() / 4 * 3 + 3 > out.len() {
        return Err(Error::Malformed);
    }
    let (mut acc, mut bits, mut o) = (0u32, 0u32, 0usize);
    for &c in src {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return Err(Error::Malformed),
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out[o] = (acc >> bits) as u8;
            o += 1;
        }
    }
    Ok(o)
}

#[cfg(test)]
pub fn time_for_test(t: &[u8]) -> Result<u64, Error> {
    iso_time(t)
}
#[cfg(test)]
pub fn parse_for_test(si: &[u8]) -> Result<Payment, Error> {
    Payment::parse(si)
}

#[cfg(test)]
mod t {
    use super::*;
    #[test]
    fn pence_parsing() {
        for (s, v) in [("250.00", 25_000), ("250", 25_000), ("250.5", 25_050), ("250.50000", 25_050), ("0.01", 1), ("1234567890123.99", 123_456_789_012_399)] {
            assert_eq!(parse_pence(s.as_bytes()), Ok(v), "{s}");
        }
        assert_eq!(parse_pence(b"250.001"), Err(Error::WrongAmount));
        for s in ["", ".50", "250.", "25O.00", "1.123456", "12345678901234", "-1.00", "1,00", "1.0.0"] {
            assert!(parse_pence(s.as_bytes()).is_err(), "{s}");
        }
    }
    #[test]
    fn iso_times() {
        let t = 1_797_269_400; // 2026-12-14T17:30:00Z
        for s in ["2026-12-14T17:30:00Z", "2026-12-14T17:30:00+00:00", "2026-12-14T18:30:00+01:00",
                  "2026-12-14T12:30:00-05:00", "2026-12-14T17:30:00.911Z", "2026-12-15T03:00:00+09:30"] {
            assert_eq!(iso_time(s.as_bytes()), Ok(t), "{s}");
        }
        for s in ["2026-12-14 17:30:00Z", "2026-12-14T17:30:00", "2026-13-14T17:30:00Z", "2026-12-14T24:00:00Z",
                  "2026-12-14T17:30:00.Z", "2026-12-14T17:30:00+0100", "2019-12-14T17:30:00Z", "2026-12-14T17:30:00+15:00"] {
            assert!(iso_time(s.as_bytes()).is_err(), "{s}");
        }
    }
    #[test]
    fn leap_and_month_boundaries() {
        assert_eq!(iso_time(b"2028-02-29T00:00:00Z"), Ok(1_835_395_200));
        assert_eq!(iso_time(b"2027-01-01T00:00:00Z"), Ok(1_798_761_600));
    }
}
