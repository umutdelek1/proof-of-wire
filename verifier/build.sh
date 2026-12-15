#!/usr/bin/env bash
# Builds the dependency-free RSA verifiers (PKCS#1 v1.5 SHA-512/SHA-256 and PSS) to raw Soroban WASM.
# Needs clang with the wasm32 target and wasm-ld (Debian/Ubuntu: apt install clang lld).
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v wasm-ld >/dev/null; then   # Ubuntu ships it as wasm-ld-<version>
  mkdir -p .bin && ln -sf "$(ls /usr/bin/wasm-ld-* | head -1)" .bin/wasm-ld && export PATH="$PWD/.bin:$PATH"
fi
for f in cepverify cepverify256; do
  clang --target=wasm32 -mcpu=mvp -O2 -nostdlib -fno-builtin -Wl,--no-entry \
        -Wl,--export-memory -Wl,--allow-undefined -o "$f.wasm" "$f.c"
  python3 add_meta.py "$f.wasm"
  echo "$f.wasm $(wc -c < "$f.wasm") bytes"
done
