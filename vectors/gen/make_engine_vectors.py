# One line per vector: name scheme material r2 sig msg (hex; '-' empty)
# scheme: 0 RS512 raw (MX CEP), 1 RS256 (IN IRP JWT), 2 PS256 (UK OB JWS), 3 ES256K (ZATCA-style), 4 ES256 (P-256)
import json
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives import hashes, serialization
L = []
c = json.load(open('cep_cases.json')); v = c['cases']['valid']
L.append(('mx_cep', 0, c['n'], c['r2'], v['sig'], v['msg']))
i = json.load(open('irp_vector.json'))
L.append(('in_irp', 1, i['n'], i['r2'], i['sig'], i['msg']))
for line in open('pss_cases.txt'):
    f = line.split()
    if f[1] == 'uk_valid': L.append(('uk_ob', 2, f[3], f[4], f[5], f[6])); break
e = json.load(open('ecdsa_vector.json'))
L.append(('sa_zatca', 3, e['pub'], '-', e['sig'], e['msg']))
NK = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
r, s = bytes.fromhex(e['sig'][:64]), int(e['sig'][64:], 16)
L.append(('sa_zatca_highs', 3, e['pub'], '-', r.hex() + (NK - s).to_bytes(32, 'big').hex(), e['msg']))
# ES256 (P-256): Brazil Open Finance / Australia CDR style, synthetic
k = ec.generate_private_key(ec.SECP256R1()); NR = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
pub = k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
msg = b'eyJhbGciOiJFUzI1NiJ9.' + b'{"Data":{"Status":"ACSC","Amount":"120.00","Currency":"BRL","synthetic":true}}'
rr, ss = decode_dss_signature(k.sign(msg, ec.ECDSA(hashes.SHA256())))
if ss > NR // 2: ss = NR - ss
L.append(('es256', 4, pub.hex(), '-', rr.to_bytes(32, 'big').hex() + ss.to_bytes(32, 'big').hex(), msg.hex()))
L.append(('es256_highs', 4, pub.hex(), '-', rr.to_bytes(32, 'big').hex() + (NR - ss).to_bytes(32, 'big').hex(), msg.hex()))
open('engine_vectors.txt', 'w').write(''.join(f"{a} {b} {c_} {d} {e_} {f_}\n" for a, b, c_, d, e_, f_ in L))
print(len(L))
