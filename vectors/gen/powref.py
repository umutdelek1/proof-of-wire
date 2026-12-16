# Payment references, same rule as contracts/reference/src/lib.rs, plus the fixed contract
# addresses the Rust tests register their contracts at (so receipts can be signed in advance).
import base64, hashlib

def _crc16(b):
    c = 0
    for x in b:
        c ^= x << 8
        for _ in range(8): c = ((c << 1) ^ 0x1021 if c & 0x8000 else c << 1) & 0xFFFF
    return c.to_bytes(2, 'little')

def contract_address(name):
    p = bytes([2 << 3]) + hashlib.sha256(name.encode()).digest()
    return base64.b32encode(p + _crc16(p)).decode()

def ref(prefix, contract, id_):
    v = int.from_bytes(hashlib.sha256(contract.encode()).digest()[:8], 'big') % 26 ** 10
    t = ''
    for _ in range(10): t = chr(65 + v % 26) + t; v //= 26
    return f'{prefix}{t}{id_}'

ESCROW, ESCROW2, MINT = (contract_address('pow test ' + n) for n in ('escrow', 'escrow 2', 'mint'))
BYB = lambda i, c=ESCROW: ref('BYB', c, i)
MNT = lambda i: ref('MNT', MINT, i)
RDM = lambda i: ref('RDM', MINT, i)

if __name__ == '__main__':
    print('zero contract:', ref('BYB', 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM', 1))
    print('ESCROW ', ESCROW, BYB(1)); print('ESCROW2', ESCROW2, BYB(1, ESCROW2)); print('MINT   ', MINT, MNT(1), RDM(1))
