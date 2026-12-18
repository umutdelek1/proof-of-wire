#!/usr/bin/env bash
# Regenerates every test vector. All keys are fresh and synthetic, except irp_vector.json
# (a public NIC/IRP sandbox e-invoice JWT). Needs: python3 + cryptography, git.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d wycheproof ]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/C2SP/wycheproof.git wycheproof
  (cd wycheproof && git sparse-checkout set testvectors_v1)
fi
export WYCHEPROOF="$PWD/wycheproof"
for g in make_vectors make_cep_cases make_opt_cases make_opt_k1 make_mint_cases make_mint_k1 make_uk_cases make_attack_cases \
         make_ecdsa_vector make_pss_cases make_wycheproof_rs512 make_engine_vectors make_k1_edge make_tw_cases; do
  echo "== $g"; python3 "gen/$g.py"
done
