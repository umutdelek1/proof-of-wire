# Wycheproof (C2SP) RSA-PSS-2048/SHA-256/MGF1/salt32 + RSA PKCS#1 v1.5 2048/SHA-256 vectors,
# plus a synthetic UK-OB-style detached JWS (PS256). Output: one case per line for the harness:
#   kind id expect n r2 sig msg   (hex; kind = pss | v15)
import json, base64, hashlib, sys
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes
import os
W = os.path.join(os.environ.get('WYCHEPROOF', 'wycheproof'), 'testvectors_v1') + '/'
out = []
def r2of(n): return pow(2, 2*2048, n)
def h(x, L=256): return x.to_bytes(L, 'big').hex()
skipped = 0
for fname, kind in [('rsa_pss_2048_sha256_mgf1_32_test.json', 'pss'), ('rsa_signature_2048_sha256_test.json', 'v15')]:
    d = json.load(open(W + fname))
    for g in d['testGroups']:
        pk = g['publicKey']; n = int(pk['modulus'], 16); e = int(pk['publicExponent'], 16)
        if e != 65537 or n.bit_length() != 2048: skipped += len(g['tests']); continue
        for t in g['tests']:
            exp = {'valid': 1, 'invalid': 0}.get(t['result'])
            if exp is None: skipped += 1; continue          # 'acceptable' left out
            out.append(f"{kind} wyc{kind}{t['tcId']} {exp} {h(n)} {h(r2of(n))} {t['sig'] or '-'} {t['msg'] or '-'}")
# synthetic UK Open Banking style detached JWS, PS256 (fake bank key, fake payment)
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
n = key.public_key().public_numbers().n
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=')
hdr = b64(json.dumps({"alg": "PS256", "kid": "synthetic-bank-signing-key", "typ": "JOSE",
      "http://openbanking.org.uk/iat": 1765800000, "http://openbanking.org.uk/iss": "0015800001041RHAAY/synthetic",
      "http://openbanking.org.uk/tan": "openbanking.org.uk", "crit": ["http://openbanking.org.uk/iat",
      "http://openbanking.org.uk/iss", "http://openbanking.org.uk/tan"]}, separators=(',', ':')).encode())
body = json.dumps({"Data": {"DomesticPaymentId": "SYN-58923", "Status": "AcceptedSettlementCompleted",
      "Initiation": {"InstructedAmount": {"Amount": "250.00", "Currency": "GBP"},
      "CreditorAccount": {"SchemeName": "UK.OBIE.SortCodeAccountNumber", "Identification": "00000000000000"},
      "RemittanceInformation": {"Reference": "ESC-42"}}}}, separators=(',', ':')).encode()
sin = hdr + b'.' + b64(body)
pss = lambda s: padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=s)
good = key.sign(sin, pss(32), hashes.SHA256())
other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
syn = [
 ('pss', 'uk_valid', 1, n, good, sin),
 ('pss', 'uk_amount_changed', 0, n, good, sin.replace(b64(body), b64(body.replace(b'250.00', b'950.00')))),
 ('pss', 'uk_salt20', 0, n, key.sign(sin, pss(20), hashes.SHA256()), sin),
 ('pss', 'uk_salt0', 0, n, key.sign(sin, pss(0), hashes.SHA256()), sin),
 ('pss', 'uk_rs256_as_ps256', 0, n, key.sign(sin, padding.PKCS1v15(), hashes.SHA256()), sin),
 ('v15', 'uk_ps256_as_rs256', 0, n, good, sin),
 ('pss', 'uk_other_bank_key', 0, n, other.sign(sin, pss(32), hashes.SHA256()), sin),
 ('pss', 'uk_sig_eq_n', 0, n, n.to_bytes(256, 'big'), sin),
 ('pss', 'uk_sig_zero', 0, n, bytes(256), sin),
]
for kind, i, exp, n_, sig, msg in syn:
    out.append(f"{kind} {i} {exp} {h(n_)} {h(r2of(n_))} {sig.hex()} {msg.hex()}")
open('pss_cases.txt', 'w').write('\n'.join(out) + '\n')
from collections import Counter
print(len(out), 'cases', Counter((l.split()[0], l.split()[2]) for l in out), 'skipped', skipped, file=sys.stderr)

# --- targeted cases for mutation survivors ---
import hashlib, os
def mgf1(seed, L):
    o = b''; c = 0
    while len(o) < L: o += hashlib.sha256(seed + c.to_bytes(4, 'big')).digest(); c += 1
    return o[:L]
extra = []
# (1) 2047-bit key, genuine PSS signature that a decoder WITHOUT the 2048-bit check would accept
while True:
    k7 = rsa.generate_private_key(public_exponent=65537, key_size=2047)
    if k7.public_key().public_numbers().n.bit_length() == 2047: break
n7 = k7.public_key().public_numbers().n
while True:
    s7 = k7.sign(sin, pss(32), hashes.SHA256())
    em = pow(int.from_bytes(s7, 'big'), 65537, n7).to_bytes(256, 'big')
    db = bytes(a ^ b for a, b in zip(em[:223], mgf1(em[223:255], 223)))
    if db[0] & 0x7f == 0: break
extra.append(('pss', 'k2047_genuine_but_not_2048', 0, n7, s7, sin))
# (2) EM with top bit set but otherwise valid PSS: raw-signed with the bank key (non-canonical encoding)
pn = key.private_numbers(); d = pn.d
mh = hashlib.sha256(sin).digest()
while True:
    salt = os.urandom(32)
    Hh = hashlib.sha256(b'\0' * 8 + mh + salt).digest()
    DB = b'\0' * 190 + b'\x01' + salt
    masked = bytearray(a ^ b for a, b in zip(DB, mgf1(Hh, 223)))
    masked[0] |= 0x80
    emv = int.from_bytes(bytes(masked) + Hh + b'\xbc', 'big')
    if emv < n: break
extra.append(('pss', 'em_top_bit_set', 0, n, pow(emv, d, n).to_bytes(256, 'big'), sin))
# (3) truncated digest right after a valid call (stale-buffer check); harness cuts digest to 31 bytes
extra.append(('pss', 'uk_valid', 1, n, good, sin))
extra.append(('pssdg31', 'digest_31_bytes', 0, n, good, sin))
with open('pss_cases.txt', 'a') as fh:
    for kind, i, exp, n_, sig, msg in extra:
        fh.write(f"{kind} {i} {exp} {h(n_)} {h(r2of(n_))} {sig.hex()} {msg.hex()}\n")
print('extra', len(extra), file=sys.stderr)
