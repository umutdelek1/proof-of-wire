# The 'valid' synthetic CEP bytes signed with a secp256k1 key: lets a test register a
# mislabelled "MX_BANXICO" EC key in the engine and check the escrow refuses its proof.
import json, hashlib, secrets, sys
sys.path.insert(0, '.')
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
j = json.load(open('mint_cases.json')); msg = bytes.fromhex(j['cases']['dep_valid']['msg'])
d = secrets.randbelow(N - 1) + 1; Q = mul(d, G); e = int.from_bytes(hashlib.sha256(msg).digest(), 'big')
k = secrets.randbelow(N - 1) + 1; r = mul(k, G)[0] % N; s = pow(k, -1, N) * (e + r*d) % N
s = min(s, N - s)
json.dump({'pub': (b'\x04' + Q[0].to_bytes(32, 'big') + Q[1].to_bytes(32, 'big')).hex(),
           'sig': r.to_bytes(32, 'big').hex() + s.to_bytes(32, 'big').hex()}, open('mint_k1.json', 'w'), indent=1)
print('ok')
