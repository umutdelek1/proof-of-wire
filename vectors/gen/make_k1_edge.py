# Targeted secp256k1 vectors (pure Python EC math, synthetic key):
#  sa_rid1      : valid low-S signature whose public key is recovered only with recovery id 1
#  sa_near_half : valid low-S signature with s just below n/2 (catches an off-by-carry n/2)
import hashlib, secrets
P = 2**256 - 2**32 - 977; N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)
def add(a, b):
    if a is None: return b
    if b is None: return a
    if a[0] == b[0] and (a[1] + b[1]) % P == 0: return None
    l = (3*a[0]*a[0]) * pow(2*a[1], -1, P) if a == b else (b[1]-a[1]) * pow(b[0]-a[0], -1, P)
    x = (l*l - a[0] - b[0]) % P; return (x, (l*(a[0]-x) - a[1]) % P)
def mul(k, p):
    r = None
    while k:
        if k & 1: r = add(r, p)
        p = add(p, p); k >>= 1
    return r
d = secrets.randbelow(N - 1) + 1; Q = mul(d, G)
pub = (b'\x04' + Q[0].to_bytes(32, 'big') + Q[1].to_bytes(32, 'big')).hex()
msg = b'<Invoice>synthetic ZATCA-style edge case</Invoice>'; e = int.from_bytes(hashlib.sha256(msg).digest(), 'big')
wrong_half = int.from_bytes(bytes(b >> 1 for b in N.to_bytes(32, 'big')), 'big')
def sign():
    k = secrets.randbelow(N - 1) + 1; R = mul(k, G); r = R[0] % N
    s = pow(k, -1, N) * (e + r*d) % N; rid = R[1] & 1
    if s > N // 2: s = N - s; rid ^= 1
    return r, s, rid
out = {}
while 'sa_rid1' not in out:
    r, s, rid = sign()
    if rid == 1: out['sa_rid1'] = (r, s)
tries = 0
while 'sa_near_half' not in out:
    r, s, rid = sign(); tries += 1
    if wrong_half < s <= N // 2: out['sa_near_half'] = (r, s)
with open('engine_vectors.txt', 'a') as f:
    for name, (r, s) in out.items():
        f.write(f"{name} 3 {pub} - {r.to_bytes(32,'big').hex()}{s.to_bytes(32,'big').hex()} {msg.hex()}\n")
print('ok, near-half tries', tries)
