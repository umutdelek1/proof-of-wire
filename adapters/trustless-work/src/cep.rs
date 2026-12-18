//! Reads a SPEI receipt (CEP): the same rules as `Parsed` in contracts/escrow/src/lib.rs, where the
//! random tests for them are.
use crate::Error;
use soroban_sdk::{Bytes, BytesN, Env};

const MX_OFFSET: u64 = 6 * 3600;
const MAX_MSG: usize = 2048;
const N_FIELDS: usize = 46;

pub fn commit(env: &Env, salt: &BytesN<32>, clabe: &[u8]) -> BytesN<32> {
    let mut pre = Bytes::from_array(env, &salt.to_array());
    pre.extend_from_slice(clabe);
    env.crypto().sha256(&pre).to_bytes()
}

pub struct Parsed {
    buf: [u8; MAX_MSG],
    s: [usize; N_FIELDS + 1],
}

impl Parsed {
    pub fn new(msg: &Bytes) -> Result<Parsed, Error> {
        let len = msg.len() as usize;
        if len == 0 || len > MAX_MSG {
            return Err(Error::Malformed);
        }
        let mut buf = [0u8; MAX_MSG];
        msg.copy_into_slice(&mut buf[..len]);
        // Exactly 46 separators, the last one ending the string, as in the public sample CEPs we checked. A '|' typed
        // into the payment concept would shift the fields after it, so extra ones are refused.
        let mut s = [0usize; N_FIELDS + 1];
        let mut k = 0;
        for i in 0..len {
            if buf[i] == b'|' {
                if k == N_FIELDS {
                    return Err(Error::Malformed);
                }
                k += 1;
                s[k] = i + 1;
            }
        }
        if k != N_FIELDS || s[k] != len {
            return Err(Error::Malformed);
        }
        Ok(Parsed { buf, s })
    }
    fn get(&self, i: usize) -> &[u8] {
        &self.buf[self.s[i]..self.s[i + 1] - 1]
    }
    pub fn payer(&self) -> &[u8] {
        self.get(10)
    }
    pub fn beneficiary(&self) -> &[u8] {
        self.get(15)
    }
    pub fn concept(&self) -> &[u8] {
        self.get(17)
    }
    pub fn minor(&self) -> Result<i128, Error> {
        parse_minor(self.get(19))
    }
    /// Calendar date and time of the credit. Field 3 is the operation date, which is already the
    /// next business day for a payment made in the evening.
    pub fn time(&self) -> Result<u64, Error> {
        cep_timestamp(self.get(4), self.get(5))
    }
}

fn parse_minor(x: &[u8]) -> Result<i128, Error> {
    let n = x.len();
    if n < 4 || n > 16 || x[n - 3] != b'.' {
        return Err(Error::Malformed);
    }
    let mut v: i128 = 0;
    for (i, c) in x.iter().enumerate() {
        if i == n - 3 {
            continue;
        }
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        v = v * 10 + (c - b'0') as i128;
    }
    Ok(v)
}

fn digits(x: &[u8]) -> Result<u64, Error> {
    let mut v = 0u64;
    for c in x {
        if !c.is_ascii_digit() {
            return Err(Error::Malformed);
        }
        v = v * 10 + (c - b'0') as u64;
    }
    Ok(v)
}

fn cep_timestamp(fecha: &[u8], hora: &[u8]) -> Result<u64, Error> {
    if fecha.len() != 8 || hora.len() != 6 {
        return Err(Error::Malformed);
    }
    let (d, m, y) = (digits(&fecha[0..2])?, digits(&fecha[2..4])?, digits(&fecha[4..8])?);
    let (hh, mm, ss) = (digits(&hora[0..2])?, digits(&hora[2..4])?, digits(&hora[4..6])?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || y < 2020 || hh > 23 || mm > 59 || ss > 59 {
        return Err(Error::Malformed);
    }
    let (y, m) = (y as i64 - if m <= 2 { 1 } else { 0 }, m as i64);
    let era = y / 400;
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = (era * 146097 + doe - 719468) as u64;
    Ok(days * 86400 + hh * 3600 + mm * 60 + ss + MX_OFFSET)
}
