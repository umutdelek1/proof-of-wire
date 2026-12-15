# Synthetic ZATCA-style stamp: ECDSA secp256k1 over SHA-256, low-S (not real ZATCA data).
import json
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives import hashes, serialization
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
k = ec.generate_private_key(ec.SECP256K1())
msg = b'<Invoice>synthetic ZATCA-style e-invoice: seller 300000000000003, total 1150.00 SAR</Invoice>'
r, s = decode_dss_signature(k.sign(msg, ec.ECDSA(hashes.SHA256())))
s = min(s, N - s)
pub = k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
json.dump({'msg': msg.hex(), 'sig': r.to_bytes(32, 'big').hex() + s.to_bytes(32, 'big').hex(), 'pub': pub.hex()},
          open('ecdsa_vector.json', 'w'), indent=1)
