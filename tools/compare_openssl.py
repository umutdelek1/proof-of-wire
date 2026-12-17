#!/usr/bin/env python3
"""Compares our RSA verifier with OpenSSL on valid, forged and badly padded signatures.

Builds verifier/cepverify256.c for this machine (with address and undefined-behaviour checks when
--sanitize is given) and asks both the same question. Any difference fails the run.

    pip install cryptography            # it wraps OpenSSL
    python3 tools/compare_openssl.py 20000
    python3 tools/compare_openssl.py 20000 --sanitize
"""
import ctypes, hashlib, os, pathlib, random, subprocess, sys, tempfile
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

SOURCE = pathlib.Path(__file__).resolve().parent.parent / "verifier" / "cepverify256.c"
RS512, RS256, PS256 = 0, 1, 2
WRAPPER = '''
#include "%s"
u64 bytes_copy_to_linear_memory(u64 a, u64 b, u64 c, u64 d) { return 0; }
u64 bytes_len(u64 b) { return 0; }
static void cp(u8 *d, const u8 *s, u32 n) { for (u32 i = 0; i < n; i++) d[i] = s[i]; }
int check(int scheme, const u8 *n, const u8 *r2, const u8 *sig, const u8 *m, u32 len) {
    cp(N_BE, n, 256); cp(R2_BE, r2, 256); cp(SIG_BE, sig, 256);
    if (scheme == 0) { cp(MSG, m, len); return verify_core(len); }
    cp(DG256, m, 32);
    return scheme == 1 ? verify_core256() : verify_core_pss256();
}
''' % SOURCE
INFO = {RS512: (bytes.fromhex("3051300d060960864801650304020305000440"), hashlib.sha512, hashes.SHA512()),
        RS256: (bytes.fromhex("3031300d060960864801650304020105000420"), hashlib.sha256, hashes.SHA256())}


def build(sanitize):
    lib = pathlib.Path(tempfile.mkdtemp()) / "verifier.so"
    src = lib.with_suffix(".c")
    src.write_text(WRAPPER)
    flags = ["-fsanitize=address,undefined", "-fno-sanitize-recover=undefined"] if sanitize else []
    subprocess.run(["cc", "-O2", "-w", "-shared", "-fPIC", *flags, "-o", lib, src], check=True)
    return ctypes.CDLL(str(lib))


def pss(R, digest, salt, damage):
    h = hashlib.sha256(b"\0" * 8 + digest + salt).digest()
    db = b"\0" * (256 - len(salt) - 34) + b"\1" + salt
    if damage == 1:
        i = R.randrange(len(db)); db = db[:i] + bytes([db[i] ^ (1 << R.randrange(8))]) + db[i + 1:]
    if damage == 2:
        i = R.randrange(32); h = h[:i] + bytes([h[i] ^ (1 << R.randrange(8))]) + h[i + 1:]
    mask = b"".join(hashlib.sha256(h + c.to_bytes(4, "big")).digest() for c in range(7))[:223]
    em = bytearray(bytes(a ^ b for a, b in zip(db, mask)) + h + b"\xbc")
    if damage != 3:
        em[0] &= 0x7F
    if damage == 4:
        em[255] = R.randrange(256)
    return bytes(em)


def pkcs1(R, scheme, msg, damage):
    prefix, h, _ = INFO[scheme]
    t = prefix + h(msg).digest()
    if damage == 1:    # garbage before the digest info
        t = t[:R.randrange(len(t))] + t
    if damage == 2:    # digest info without its NULL parameter
        p = prefix.replace(b"\x05\x00", b"")
        t = bytes([p[0], p[1] - 2, p[2], p[3] - 2]) + p[4:] + h(msg).digest()
    if damage == 3:    # short padding, garbage after the digest (Bleichenbacher 2006)
        return (b"\0\1" + b"\xff" * 8 + b"\0" + t + R.randbytes(256))[:256]
    if damage == 4:    # encryption padding
        return (b"\0\2" + R.randbytes(253 - len(t)) + b"\0" + t)[:256]
    em = bytearray(b"\0\1" + b"\xff" * (253 - len(t)) + b"\0" + t)
    if damage == 5:
        em[R.randrange(256)] ^= 1 << R.randrange(8)
    return bytes(em[:256]).rjust(256, b"\0")


def openssl(key, scheme, sig, msg):
    try:
        if scheme == PS256:
            key.verify(sig, msg, padding.PSS(padding.MGF1(hashes.SHA256()), 32), hashes.SHA256())
        else:
            key.verify(sig, msg, padding.PKCS1v15(), INFO[scheme][2])
        return 1
    except InvalidSignature:
        return 0


def main():
    cases = int(next((a for a in sys.argv[1:] if a.isdigit()), 2000))
    sanitize = "--sanitize" in sys.argv
    if sanitize and "libasan" not in os.environ.get("LD_PRELOAD", ""):
        asan = subprocess.run(["cc", "-print-file-name=libasan.so"], capture_output=True, text=True).stdout.strip()
        os.execve(sys.executable, [sys.executable, *sys.argv], {**os.environ, "LD_PRELOAD": asan, "ASAN_OPTIONS": "detect_leaks=0"})
    ours, R = build(sanitize), random.Random(5)
    keys = [rsa.generate_private_key(65537, 2048) for _ in range(6)]
    valid = wrong = 0
    for case in range(cases):
        key = R.choice(keys)
        n, d = key.public_key().public_numbers().n, key.private_numbers().d
        scheme, damage = R.randrange(3), R.choice([0, 0, 0, 1, 2, 3, 4, 5])
        msg = R.randbytes(R.choice([0, 1, 55, 56, 63, 64, 111, 112, 119, 120, 127, 128, 239, 240, 255, 256, R.randrange(2049), 2048]))
        if scheme == PS256:
            salt = R.randbytes(R.choice([32, 32, 32, 32, 0, 20, 31, 33, 64]))
            em = pss(R, hashlib.sha256(msg).digest(), salt, damage)
        else:
            em = pkcs1(R, scheme, msg, damage)
        m = int.from_bytes(em, "big")
        s = pow(m, d, n) if m < n else R.randrange(n)
        edge = R.randrange(12)
        if edge == 0:
            s = R.choice([0, 1, n - 1, n, n + 1, (1 << 2048) - 1])
        if edge == 1 and s + n < 1 << 2048:    # the same signature plus the modulus must not pass
            s += n
        sig = s.to_bytes(256, "big")
        want = openssl(key.public_key(), scheme, sig, msg)
        signed = msg if scheme == RS512 else hashlib.sha256(msg).digest()
        got = ours.check(scheme, n.to_bytes(256, "big"), pow(2, 4096, n).to_bytes(256, "big"), sig, signed, len(msg))
        valid += want
        if got != want:
            wrong += 1
            print(f"case {case}: scheme {scheme}, damage {damage}, edge {edge}: ours {got}, OpenSSL {want}")
    print(f"{cases} signatures, {valid} valid, {wrong} differences")
    sys.exit(1 if wrong or not valid else 0)


main()
