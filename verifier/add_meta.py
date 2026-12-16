# Give a raw C-built WASM exactly one valid Soroban `contractenvmetav0` custom section:
# ScEnvMetaEntry::InterfaceVersion { protocol: 22, pre_release: 0 } (XDR).
# Any section of that name the compiler produced (empty or partial, depending on the
# clang/wasm-ld version) is removed first, then the result is checked.
import sys

NAME = b'contractenvmetav0'
BODY = bytes([0, 0, 0, 0, 0, 0, 0, 22, 0, 0, 0, 0])


def leb(n):
    out = bytearray()
    while True:
        b = n & 0x7f
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def read_leb(d, i):
    r = s = 0
    while True:
        b = d[i]
        i += 1
        r |= (b & 0x7f) << s
        s += 7
        if b < 0x80:
            return r, i


def sections(d):
    assert d[:8] == b'\0asm\x01\0\0\0', 'not a wasm module'
    i, out = 8, []
    while i < len(d):
        sid = d[i]
        n, j = read_leb(d, i + 1)
        name, payload = None, d[j:j + n]
        if sid == 0:
            ln, k = read_leb(d, j)
            name, payload = d[k:k + ln], d[k + ln:j + n]
        out.append((sid, name, payload, d[i:j + n]))
        i = j + n
    return out


p = sys.argv[1]
d = open(p, 'rb').read()
kept = b''.join(raw for sid, name, _, raw in sections(d) if not (sid == 0 and name == NAME))
sec = leb(len(NAME)) + NAME + BODY
d = d[:8] + kept + b'\x00' + leb(len(sec)) + sec
metas = [pl for sid, name, pl, _ in sections(d) if sid == 0 and name == NAME]
assert metas == [BODY], metas
open(p, 'wb').write(d)
print(f'{p}: contractenvmetav0 ok ({len(d)} bytes)')
