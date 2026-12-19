// RSA-2048 signature verifier (e = 65537) in C without dependencies, built to a raw Soroban WASM:
// PKCS#1 v1.5 with SHA-512 or SHA-256, and PSS with SHA-256. Public inputs only, so no constant-time care.
typedef unsigned int u32;
typedef unsigned long long u64;
typedef unsigned char u8;

#define LIMBS 64            // 64 x 32 bit = 2048 bit
#define KBYTES 256

// Buffers filled from the host
u8 N_BE[KBYTES];            // modulus (big-endian)
u8 R2_BE[KBYTES];           // R^2 mod N (precomputed, stored with the key)
u8 SIG_BE[KBYTES];          // signature
u8 MSG[2048];               // signed text


// ---------------- SHA-512 ----------------
static const u64 K[80] = {
0x428a2f98d728ae22ULL,0x7137449123ef65cdULL,0xb5c0fbcfec4d3b2fULL,0xe9b5dba58189dbbcULL,0x3956c25bf348b538ULL,
0x59f111f1b605d019ULL,0x923f82a4af194f9bULL,0xab1c5ed5da6d8118ULL,0xd807aa98a3030242ULL,0x12835b0145706fbeULL,
0x243185be4ee4b28cULL,0x550c7dc3d5ffb4e2ULL,0x72be5d74f27b896fULL,0x80deb1fe3b1696b1ULL,0x9bdc06a725c71235ULL,
0xc19bf174cf692694ULL,0xe49b69c19ef14ad2ULL,0xefbe4786384f25e3ULL,0x0fc19dc68b8cd5b5ULL,0x240ca1cc77ac9c65ULL,
0x2de92c6f592b0275ULL,0x4a7484aa6ea6e483ULL,0x5cb0a9dcbd41fbd4ULL,0x76f988da831153b5ULL,0x983e5152ee66dfabULL,
0xa831c66d2db43210ULL,0xb00327c898fb213fULL,0xbf597fc7beef0ee4ULL,0xc6e00bf33da88fc2ULL,0xd5a79147930aa725ULL,
0x06ca6351e003826fULL,0x142929670a0e6e70ULL,0x27b70a8546d22ffcULL,0x2e1b21385c26c926ULL,0x4d2c6dfc5ac42aedULL,
0x53380d139d95b3dfULL,0x650a73548baf63deULL,0x766a0abb3c77b2a8ULL,0x81c2c92e47edaee6ULL,0x92722c851482353bULL,
0xa2bfe8a14cf10364ULL,0xa81a664bbc423001ULL,0xc24b8b70d0f89791ULL,0xc76c51a30654be30ULL,0xd192e819d6ef5218ULL,
0xd69906245565a910ULL,0xf40e35855771202aULL,0x106aa07032bbd1b8ULL,0x19a4c116b8d2d0c8ULL,0x1e376c085141ab53ULL,
0x2748774cdf8eeb99ULL,0x34b0bcb5e19b48a8ULL,0x391c0cb3c5c95a63ULL,0x4ed8aa4ae3418acbULL,0x5b9cca4f7763e373ULL,
0x682e6ff3d6b2b8a3ULL,0x748f82ee5defb2fcULL,0x78a5636f43172f60ULL,0x84c87814a1f0ab72ULL,0x8cc702081a6439ecULL,
0x90befffa23631e28ULL,0xa4506cebde82bde9ULL,0xbef9a3f7b2c67915ULL,0xc67178f2e372532bULL,0xca273eceea26619cULL,
0xd186b8c721c0c207ULL,0xeada7dd6cde0eb1eULL,0xf57d4f7fee6ed178ULL,0x06f067aa72176fbaULL,0x0a637dc5a2c898a6ULL,
0x113f9804bef90daeULL,0x1b710b35131c471bULL,0x28db77f523047d84ULL,0x32caab7b40c72493ULL,0x3c9ebe0a15c9bebcULL,
0x431d67c49c100d4cULL,0x4cc5d4becb3e42b6ULL,0x597f299cfc657e2aULL,0x5fcb6fab3ad6faecULL,0x6c44198c4a475817ULL};
#define ROR(x,n) (((x)>>(n))|((x)<<(64-(n))))

static void sha512_block(u64 h[8], const u8 *p) {
    u64 w[80];
    for (int i = 0; i < 16; i++) {
        u64 v = 0;
        for (int j = 0; j < 8; j++) v = (v << 8) | p[i*8+j];
        w[i] = v;
    }
    for (int i = 16; i < 80; i++) {
        u64 s0 = ROR(w[i-15],1) ^ ROR(w[i-15],8) ^ (w[i-15] >> 7);
        u64 s1 = ROR(w[i-2],19) ^ ROR(w[i-2],61) ^ (w[i-2] >> 6);
        w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    u64 a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
    for (int i = 0; i < 80; i++) {
        u64 S1 = ROR(e,14) ^ ROR(e,18) ^ ROR(e,41);
        u64 ch = (e & f) ^ (~e & g);
        u64 t1 = hh + S1 + ch + K[i] + w[i];
        u64 S0 = ROR(a,28) ^ ROR(a,34) ^ ROR(a,39);
        u64 mj = (a & b) ^ (a & c) ^ (b & c);
        u64 t2 = S0 + mj;
        hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
    }
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=hh;
}

static void sha512(const u8 *m, u32 len, u8 out[64]) {
    u64 h[8] = {0x6a09e667f3bcc908ULL,0xbb67ae8584caa73bULL,0x3c6ef372fe94f82bULL,0xa54ff53a5f1d36f1ULL,
                0x510e527fade682d1ULL,0x9b05688c2b3e6c1fULL,0x1f83d9abfb41bd6bULL,0x5be0cd19137e2179ULL};
    u32 i = 0;
    for (; i + 128 <= len; i += 128) sha512_block(h, m + i);
    u8 blk[256];
    u32 r = len - i;
    for (u32 j = 0; j < 256; j++) blk[j] = 0;
    for (u32 j = 0; j < r; j++) blk[j] = m[i+j];
    blk[r] = 0x80;
    u32 total = (r + 17 <= 128) ? 128 : 256;
    u64 bits = (u64)len * 8;
    for (int j = 0; j < 8; j++) blk[total-1-j] = (u8)(bits >> (8*j));
    sha512_block(h, blk);
    if (total == 256) sha512_block(h, blk + 128);
    for (int k = 0; k < 8; k++)
        for (int j = 0; j < 8; j++) out[k*8+j] = (u8)(h[k] >> (56 - 8*j));
}

// ---------------- Montgomery ----------------
static void from_be(u32 x[LIMBS], const u8 *b) {
    for (int i = 0; i < LIMBS; i++) {
        const u8 *p = b + KBYTES - 4*(i+1);
        x[i] = ((u32)p[0]<<24)|((u32)p[1]<<16)|((u32)p[2]<<8)|p[3];
    }
}
static void to_be(u8 *b, const u32 x[LIMBS]) {
    for (int i = 0; i < LIMBS; i++) {
        u8 *p = b + KBYTES - 4*(i+1);
        p[0]=x[i]>>24; p[1]=x[i]>>16; p[2]=x[i]>>8; p[3]=x[i];
    }
}
static int geq(const u32 *a, const u32 *n) {
    for (int i = LIMBS-1; i >= 0; i--) { if (a[i] != n[i]) return a[i] > n[i]; }
    return 1;
}
static void sub_n(u32 *a, const u32 *n) {
    u64 br = 0;
    for (int i = 0; i < LIMBS; i++) {
        u64 t = (u64)a[i] - n[i] - br;
        a[i] = (u32)t; br = (t >> 63) & 1;
    }
}
// CIOS Montgomery product: r = a*b*R^-1 mod n
static void mont_mul(u32 *r, const u32 *a, const u32 *b, const u32 *n, u32 n0inv) {
    u32 t[LIMBS+2];
    for (int i = 0; i < LIMBS+2; i++) t[i] = 0;
    for (int i = 0; i < LIMBS; i++) {
        u64 c = 0;
        for (int j = 0; j < LIMBS; j++) {
            u64 s = (u64)t[j] + (u64)a[j]*b[i] + c;
            t[j] = (u32)s; c = s >> 32;
        }
        u64 s = (u64)t[LIMBS] + c; t[LIMBS] = (u32)s; t[LIMBS+1] = (u32)(s >> 32);
        u32 m = t[0] * n0inv;
        s = (u64)t[0] + (u64)m*n[0]; c = s >> 32;
        for (int j = 1; j < LIMBS; j++) {
            s = (u64)t[j] + (u64)m*n[j] + c;
            t[j-1] = (u32)s; c = s >> 32;
        }
        s = (u64)t[LIMBS] + c; t[LIMBS-1] = (u32)s;
        t[LIMBS] = t[LIMBS+1] + (u32)(s >> 32);
    }
    for (int i = 0; i < LIMBS; i++) r[i] = t[i];
    if (t[LIMBS] || geq(r, n)) sub_n(r, n);
}

static const u8 DI512[19] = {0x30,0x51,0x30,0x0d,0x06,0x09,0x60,0x86,0x48,0x01,0x65,0x03,0x04,0x02,0x03,0x05,0x00,0x04,0x40};

static int valid_modulus(void) {
    return (N_BE[0] & 0x80) && (N_BE[KBYTES - 1] & 1);
}

static u32 neg_word_inverse(u32 n0) {
    // -n^-1 mod 2^32 for odd n.
    u32 inv = 1;
    for (int i = 0; i < 5; i++) inv *= 2 - n0*inv;
    return (u32)(0 - inv);
}

// The canonical R^2 residue reduces to R mod n in one Montgomery multiplication.
static int check_rsa_key_core(void) {
    if (!valid_modulus()) return 0;
    u32 n[LIMBS], r2[LIMBS], reduced[LIMBS], one[LIMBS], expected[LIMBS];
    from_be(n, N_BE);
    from_be(r2, R2_BE);
    if (geq(r2, n)) return 0;
    for (int i = 0; i < LIMBS; i++) { one[i] = 0; expected[i] = 0; }
    one[0] = 1;
    sub_n(expected, n);  // wraps to R - n, which equals R mod n for this modulus width
    mont_mul(reduced, r2, one, n, neg_word_inverse(n[0]));
    for (int i = 0; i < LIMBS; i++) {
        if (reduced[i] != expected[i]) return 0;
    }
    return 1;
}

// sig^65537 mod n into em (big-endian), for an odd 2048-bit modulus.
static int rsa_em(u8 em[KBYTES]) {
    if (!valid_modulus()) return 0;
    u32 n[LIMBS], r2[LIMBS], s[LIMBS], x[LIMBS], sm[LIMBS], one[LIMBS];
    from_be(n, N_BE); from_be(r2, R2_BE); from_be(s, SIG_BE);
    if (geq(s, n)) return 0;
    u32 n0inv = neg_word_inverse(n[0]);
    mont_mul(sm, s, r2, n, n0inv);          // s * R mod n
    for (int i = 0; i < LIMBS; i++) x[i] = sm[i];
    for (int i = 0; i < 16; i++) mont_mul(x, x, x, n, n0inv);   // s^(2^16)
    mont_mul(x, x, sm, n, n0inv);           // s^65537
    for (int i = 0; i < LIMBS; i++) one[i] = 0; one[0] = 1;
    mont_mul(x, x, one, n, n0inv);          // leave Montgomery form
    to_be(em, x);
    return 1;
}

static const u8 DI256[19] = {0x30,0x31,0x30,0x0d,0x06,0x09,0x60,0x86,0x48,0x01,0x65,0x03,0x04,0x02,0x01,0x05,0x00,0x04,0x20};
u8 DG256[32];

// RSA-2048 PKCS#1 v1.5 over a SHA-256 digest computed by the host (DKIM rsa-sha256,
// India IRP RS256 JWT, Mexico CFDI sello). 1 = valid.
static int verify_core256(void) {
    u8 em[KBYTES];
    if (!rsa_em(em)) return 0;
    u32 ps = KBYTES - 3 - 19 - 32;
    if (em[0] != 0 || em[1] != 1) return 0;
    for (u32 i = 0; i < ps; i++) if (em[2+i] != 0xff) return 0;
    if (em[2+ps] != 0) return 0;
    for (int i = 0; i < 19; i++) if (em[3+ps+i] != DI256[i]) return 0;
    for (int i = 0; i < 32; i++) if (em[3+ps+19+i] != DG256[i]) return 0;
    return 1;
}

// 1 = valid, 0 = invalid
static int verify_core(u32 msg_len) {
    u8 em[KBYTES];
    if (!rsa_em(em)) return 0;
    // Expected EM = 00 01 FF..FF 00 || DigestInfo || SHA512(msg)
    u8 dg[64];
    sha512(MSG, msg_len, dg);
    u32 ps = KBYTES - 3 - 19 - 64;
    if (em[0] != 0 || em[1] != 1) return 0;
    for (u32 i = 0; i < ps; i++) if (em[2+i] != 0xff) return 0;
    if (em[2+ps] != 0) return 0;
    for (int i = 0; i < 19; i++) if (em[3+ps+i] != DI512[i]) return 0;
    for (int i = 0; i < 64; i++) if (em[3+ps+19+i] != dg[i]) return 0;
    return 1;
}

// ---------------- SHA-256 (for MGF1 and PSS) ----------------
static const u32 K256[64] = {
0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
#define R32(x,n) (((x)>>(n))|((x)<<(32-(n))))
static void sha256_block(u32 h[8], const u8 *p) {
    u32 w[64];
    for (int i = 0; i < 16; i++) w[i] = ((u32)p[4*i]<<24)|((u32)p[4*i+1]<<16)|((u32)p[4*i+2]<<8)|p[4*i+3];
    for (int i = 16; i < 64; i++) {
        u32 s0 = R32(w[i-15],7) ^ R32(w[i-15],18) ^ (w[i-15] >> 3);
        u32 s1 = R32(w[i-2],17) ^ R32(w[i-2],19) ^ (w[i-2] >> 10);
        w[i] = w[i-16] + s0 + w[i-7] + s1;
    }
    u32 a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
    for (int i = 0; i < 64; i++) {
        u32 t1 = hh + (R32(e,6)^R32(e,11)^R32(e,25)) + ((e&f)^(~e&g)) + K256[i] + w[i];
        u32 t2 = (R32(a,2)^R32(a,13)^R32(a,22)) + ((a&b)^(a&c)^(b&c));
        hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
    }
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=hh;
}
// Short inputs only (len <= 119): the MGF1 block is 36 bytes, M' is 72.
static void sha256_short(const u8 *m, u32 len, u8 out[32]) {
    u32 h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    u8 blk[128];
    for (u32 j = 0; j < 128; j++) blk[j] = 0;
    for (u32 j = 0; j < len; j++) blk[j] = m[j];
    blk[len] = 0x80;
    u32 total = (len + 9 <= 64) ? 64 : 128;
    u64 bits = (u64)len * 8;
    for (int j = 0; j < 8; j++) blk[total-1-j] = (u8)(bits >> (8*j));
    sha256_block(h, blk);
    if (total == 128) sha256_block(h, blk + 64);
    for (int k = 0; k < 8; k++) { out[4*k]=h[k]>>24; out[4*k+1]=h[k]>>16; out[4*k+2]=h[k]>>8; out[4*k+3]=h[k]; }
}

// RSASSA-PSS (RFC 8017 §9.1.2) — JWS "PS256": SHA-256, MGF1-SHA-256, salt = 32 bytes.
// UK Open Banking x-jws-signature, FAPI. The modulus must be exactly 2048 bits (emBits = 2047, emLen = 256).
#define HLEN 32
#define SLEN 32
#define DBLEN (KBYTES - HLEN - 1)      // 223
static int verify_core_pss256(void) {
    u8 em[KBYTES];
    if (!rsa_em(em)) return 0;
    if (em[KBYTES-1] != 0xbc) return 0;            // trailer
    if (em[0] & 0x80) return 0;                    // 8*emLen - emBits = 1 bit must be zero
    const u8 *H = em + DBLEN;
    u8 db[DBLEN];
    u8 seed[HLEN+4], blk[HLEN];
    for (int i = 0; i < HLEN; i++) seed[i] = H[i];
    for (u32 c = 0, off = 0; off < DBLEN; c++, off += HLEN) {       // MGF1
        seed[HLEN]=c>>24; seed[HLEN+1]=c>>16; seed[HLEN+2]=c>>8; seed[HLEN+3]=c;
        sha256_short(seed, HLEN+4, blk);
        for (u32 j = 0; j < HLEN && off + j < DBLEN; j++) db[off+j] = em[off+j] ^ blk[j];
    }
    db[0] &= 0x7f;
    u32 ps = DBLEN - SLEN - 1;                     // 190 zero bytes
    for (u32 i = 0; i < ps; i++) if (db[i] != 0) return 0;
    if (db[ps] != 0x01) return 0;
    u8 mp[8 + HLEN + SLEN];                        // M' = 0x00*8 || mHash || salt
    for (int i = 0; i < 8; i++) mp[i] = 0;
    for (int i = 0; i < HLEN; i++) mp[8+i] = DG256[i];
    for (int i = 0; i < SLEN; i++) mp[8+HLEN+i] = db[ps+1+i];
    u8 h2[HLEN];
    sha256_short(mp, sizeof(mp), h2);
    u8 diff = 0;
    for (int i = 0; i < HLEN; i++) diff |= h2[i] ^ H[i];
    return diff == 0;
}

// ---------------- Soroban ABI glue ----------------
// Val encoding: U32Val = (v << 32) | 4 ; True = 1 ; False = 0.
#define U32VAL(v) ((((u64)(v)) << 32) | 4ULL)
__attribute__((import_module("b"), import_name("1")))
extern u64 bytes_copy_to_linear_memory(u64 b, u64 b_pos, u64 lm_pos, u64 len);
__attribute__((import_module("b"), import_name("8")))
extern u64 bytes_len(u64 b);

// contractenvmetav0: ScEnvMetaEntry::InterfaceVersion { protocol: 22, pre_release: 0 } (XDR)
__attribute__((used, section(".custom_section.contractenvmetav0")))
static const u8 ENV_META[12] = {0,0,0,0, 0,0,0,22, 0,0,0,0};

static int copy_in(u64 obj, u8 *dst, u32 maxlen, u32 *out_len) {
    u32 len = (u32)(bytes_len(obj) >> 32);
    if (len > maxlen) return 0;
    bytes_copy_to_linear_memory(obj, U32VAL(0), U32VAL((u32)(unsigned long)dst), U32VAL(len));
    *out_len = len;
    return 1;
}

// check_rsa_key(n: Bytes[256], r2: Bytes[256]) -> bool
__attribute__((export_name("check_rsa_key")))
u64 check_rsa_key(u64 n, u64 r2) {
    u32 l;
    if (!copy_in(n, N_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(r2, R2_BE, KBYTES, &l) || l != KBYTES) return 0;
    return check_rsa_key_core() ? 1 : 0;
}

// verify(n: Bytes[256], r2: Bytes[256], sig: Bytes[256], msg: Bytes) -> bool
__attribute__((export_name("verify")))
u64 verify(u64 n, u64 r2, u64 sig, u64 msg) {
    u32 l;
    if (!copy_in(n, N_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(r2, R2_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(sig, SIG_BE, KBYTES, &l) || l != KBYTES) return 0;
    u32 ml;
    if (!copy_in(msg, MSG, sizeof(MSG), &ml)) return 0;
    return verify_core(ml) ? 1 : 0;
}

// verify256(n, r2, sig, digest: Bytes[32]) -> bool
__attribute__((export_name("verify256")))
u64 verify256(u64 n, u64 r2, u64 sig, u64 digest) {
    u32 l;
    if (!copy_in(n, N_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(r2, R2_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(sig, SIG_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(digest, DG256, 32, &l) || l != 32) return 0;
    return verify_core256() ? 1 : 0;
}

// verify_pss256(n, r2, sig, digest: Bytes[32]) -> bool   (JWS PS256)
__attribute__((export_name("verify_pss256")))
u64 verify_pss256(u64 n, u64 r2, u64 sig, u64 digest) {
    u32 l;
    if (!copy_in(n, N_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(r2, R2_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(sig, SIG_BE, KBYTES, &l) || l != KBYTES) return 0;
    if (!copy_in(digest, DG256, 32, &l) || l != 32) return 0;
    return verify_core_pss256() ? 1 : 0;
}
