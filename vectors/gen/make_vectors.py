# Synthetic CEP-shaped vectors: fresh RSA-2048 key, no real personal data.
import json
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
n = key.public_key().public_numbers().n
r2 = ((1 << 2048) ** 2) % n
base = '||1|14122026|14122026|113000|SINTETICO|BANCO DEMO A|CUENTA 000000000000000000|BANCO DEMO B|CUENTA 111111111111111111|MONTO 1500.00|IVA 0.00|CONCEPTO ESCROW-ID-42|'
vecs = []
for size in (300, 600, 1200, 1900):
    msg = (base * (size // len(base) + 1))[:size].encode()
    sig = key.sign(msg, padding.PKCS1v15(), hashes.SHA512())
    vecs.append({'size': size, 'msg': msg.hex(), 'sig': sig.hex()})
json.dump({'n': n.to_bytes(256, 'big').hex(), 'r2': r2.to_bytes(256, 'big').hex(), 'vecs': vecs}, open('vectors.json', 'w'))
