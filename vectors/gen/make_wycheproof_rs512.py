# Google Wycheproof (C2SP) RSA PKCS#1 v1.5 2048/SHA-512 vectors for the CEP verifier -> sha512_cases.txt
import json, os
W = os.path.join(os.environ.get('WYCHEPROOF', 'wycheproof'), 'testvectors_v1')
d = json.load(open(os.path.join(W, 'rsa_signature_2048_sha512_test.json')))
out = []
for g in d['testGroups']:
    n = int(g['publicKey']['modulus'], 16); e = int(g['publicKey']['publicExponent'], 16)
    if e != 65537 or n.bit_length() != 2048:
        continue
    for t in g['tests']:
        exp = {'valid': 1, 'invalid': 0}.get(t['result'])
        if exp is None or len(t['msg']) // 2 > 2048:
            continue
        out.append(f"v512 wyc512_{t['tcId']} {exp} {n.to_bytes(256, 'big').hex()} {pow(2, 4096, n).to_bytes(256, 'big').hex()} {t['sig'] or '-'} {t['msg'] or '-'}")
open('sha512_cases.txt', 'w').write('\n'.join(out) + '\n')
print(len(out), 'RS512 vectors')
