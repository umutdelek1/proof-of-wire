#!/usr/bin/env python3
"""Plants one bug at a time in a copy of the contracts and checks that a test fails.

    python3 tools/mutants.py --check    # only check that every bug still fits the code (instant)
    python3 tools/mutants.py            # run them all, about 25 minutes
"""
import pathlib, re, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
E, S, M = (f"contracts/{c}/src/lib.rs" for c in ("engine", "escrow", "mint"))
BUGS = [
    (E, "material.get(255).unwrap() & 1 == 1", "true"),
    (E, "        c.admin.require_auth();\n", ""),
    (E, "            c.guardian.require_auth();\n", ""),
    (E, "if c.guardian != c.admin {", "if true {"),
    (E, "        KeyProposed { issuer, key_id: key_id.clone(), scheme, active_from }.publish(&env);\n", ""),
    (E, "        KeyRevoked { by, key_id }.publish(&env);\n", ""),
    (E, "if s == [0u8; 32] || s >= *n", "if s == [0u8; 32]"),
    (E, "if s == [0u8; 32] || s >= *n", "if s >= *n"),
    (E, "        env.deployer().extend_ttl(verifier, max - 1, max);\n", ""),
    (E, "s.set(&DataKey::Delay, &key_delay)", "s.set(&DataKey::Delay, &0u64)"),
    (S, "amount * p.buyer_bond_bps < 10_000 || amount * p.challenge_bond_bps < 10_000", "amount * p.buyer_bond_bps < 10_000"),
    (S, "amount > MAX_AMOUNT || ", ""),
    (S, "!time.contains(&params.window) || ", ""),
    (S, "!time.contains(&params.reveal) || ", ""),
    (S, "!bps.contains(&params.buyer_bond_bps) || ", ""),
    (S, "== Self::load(&env, id)?.payee_commit)", "!= Self::load(&env, id)?.payee_commit)"),
    (M, "h + 24 >= hour", "h + 23 >= hour"),
    (M, "            if h == hour {\n                this_hour += v;\n            } else {", "            if h != hour {"),
    (M, "            sum += v;\n", ""),
    (M, "            && cfg.sac != cfg.bond_token\n", ""),
    (M, "(1..=MAX_SLA)", "(1..=u64::MAX)"),
    (M, ".all(|t| t.executable()", ".any(|t| t.executable()"),
    (M, "        Redeemed { rid: id, account, centavos, deadline: now + cfg.sla }.publish(&env);\n", ""),
    (M, "if sum > cfg.daily_cap", "if sum > cfg.daily_cap + 1"),
    (M, "env.storage().persistent().set(&paid, &account);", ""),
    (M, "if user != admin {", "if true {"),
]

stale = [(f, old) for f, old, _ in BUGS if (ROOT / f).read_text().count(old) != 1]
for f, old in stale:
    print(f"no longer fits {f}: {old.strip()[:70]}")
if stale or "--check" in sys.argv:
    print(f"{len(BUGS) - len(stale)} of {len(BUGS)} bugs fit the code")
    sys.exit(bool(stale))

work = pathlib.Path(tempfile.mkdtemp()) / "repo"
shutil.copytree(ROOT, work, ignore=shutil.ignore_patterns("target", "node_modules", ".git", "wycheproof"))
caught = 0
for f, old, new in BUGS:
    path, package = work / f, "pow_" + f.split("/")[1]
    good = path.read_text()
    path.write_text(good.replace(old, new))
    run = subprocess.run(["cargo", "test", "--release", "-p", package], cwd=work, capture_output=True, text=True)
    path.write_text(good)
    log = run.stdout + run.stderr
    verdict = "does not compile" if "could not compile" in log else "caught" if run.returncode else "SURVIVED"
    caught += verdict == "caught"
    print(f"{verdict}: {package}: {old.strip()[:60]!r}", *re.findall(r"^    (\S+::\S+)$", log, re.M)[:2], flush=True)
print(f"caught {caught} of {len(BUGS)}")
sys.exit(caught != len(BUGS))
