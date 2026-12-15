# Append Soroban contractenvmetav0 custom section: InterfaceVersion{protocol:22, pre_release:0}
import sys
def leb(n):
    out = bytearray()
    while True:
        b = n & 0x7f; n >>= 7
        if n: out.append(b | 0x80)
        else: out.append(b); return bytes(out)
p = sys.argv[1]; d = open(p, 'rb').read()
if b'contractenvmetav0' not in d:
    name = b'contractenvmetav0'; body = leb(len(name)) + name + bytes([0,0,0,0, 0,0,0,22, 0,0,0,0])
    open(p, 'wb').write(d + b'\x00' + leb(len(body)) + body)
