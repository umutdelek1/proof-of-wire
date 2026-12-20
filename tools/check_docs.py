#!/usr/bin/env python3
"""Check that the documents tell the truth about the repository.

Fails if a document links to a file or heading that does not exist, cites a test that does not
exist, gives a wrong test/Wycheproof/mutant/browser-e2e count, mismatches deployed contract
addresses or measured testnet CPU ratios, embeds brittle per-run tx links in README.md, or
disagrees with contract error codes.

    python3 tools/check_docs.py
"""
import ast
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = [ROOT / p for p in subprocess.check_output(["git", "ls-files", "*.md"], cwd=ROOT, text=True).split()]
bad = []


def read(path):
    return path.read_text(encoding="utf-8")


def strip_rust_comments(src):
    """Remove // and /* ... */ comments while keeping string/char literals intact."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if c == '"':
            j = i + 1
            while j < n:
                if src[j] == "\\":
                    j += 2
                    continue
                if src[j] == '"':
                    j += 1
                    break
                j += 1
            out.append(src[i:j])
            i = j
        elif c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            i = n if j == -1 else j
        elif c == "/" and i + 1 < n and src[i + 1] == "*":
            depth, j = 1, i + 2
            while j + 1 < n and depth:
                if src[j] == "/" and src[j + 1] == "*":
                    depth += 1
                    j += 2
                elif src[j] == "*" and src[j + 1] == "/":
                    depth -= 1
                    j += 2
                else:
                    j += 1
            out.append(" ")
            i = j
        else:
            out.append(c)
            i += 1
    return "".join(out)


def anchors(path):
    """The anchors GitHub makes from a document's headings."""
    text = re.sub(r"```.*?```", "", read(path), flags=re.S)
    heads = [re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", h) for h in re.findall(r"^#+ (.+)$", text, re.M)]
    return {re.sub(r"[^\w\- ]", "", h.lower()).strip().replace(" ", "-") for h in heads}


for doc in DOCS:
    name, text = doc.relative_to(ROOT), re.sub(r"```.*?```", "", read(doc), flags=re.S)
    for link in re.findall(r"\]\(([^)\s]+)\)", text):
        if re.match(r"[a-z]+:", link):
            continue
        path, _, anchor = link.partition("#")
        target = (doc.parent / path).resolve() if path else doc
        if not target.exists():
            bad.append(f"{name}: no file {link}")
        elif anchor and target.suffix == ".md" and anchor not in anchors(target):
            bad.append(f"{name}: no heading {link}")

# Active Rust tests by crate, ignoring commented-out tests and #[ignore] tests.
tests, names = {}, set()
for src in [
    *ROOT.glob("contracts/*/src/*.rs"),
    *ROOT.glob("examples/*/src/*.rs"),
    *ROOT.glob("adapters/*/src/*.rs"),
    *ROOT.glob("verifier/harness/src/*.rs"),
]:
    crate = src.parent.parent.name
    clean = strip_rust_comments(read(src))
    found = []
    for m in re.finditer(r"((?:#\[[^\]]*\]\s*)+)(?:pub(?:\([^)]*\))?\s+)?fn\s+(\w+)", clean):
        attrs, fn_name = m.group(1), m.group(2)
        if re.search(r"#\[\s*test\b", attrs) and not re.search(r"#\[\s*ignore\b", attrs):
            found.append(fn_name)
    tests[crate] = tests.get(crate, 0) + len(found)
    names |= {(crate, f.split("_")[0]) for f in found}

# Check test ID citations across all docs in actual test-citation contexts (inline backticks,
# Test/Tests table columns, and explicit prose citations), avoiding false positives on ordinary
# technical tokens such as x64 or u64.
KNOWN_TEST_PREFIXES = "".join(sorted({n[0] for _, n in names if re.fullmatch(r"[a-z]\d\d", n)}))
NON_TEST_TOKENS = {"u16", "u32", "u64", "i16", "i32", "i64", "f32", "f64", "x64", "x86"}
ANY_TEST_ID_RE = re.compile(r"(?<![A-Za-z0-9_/-])([a-z]\d\d)(?![A-Za-z0-9_=])")
KNOWN_TEST_ID_PAT = rf"[{KNOWN_TEST_PREFIXES}]\d\d"
KNOWN_TEST_ID_RE = re.compile(KNOWN_TEST_ID_PAT)
PAREN_TEST_LIST_RE = re.compile(
    rf"\(\s*(?:tests?\s+)?((?:{KNOWN_TEST_ID_PAT})(?:\s*(?:,|to)\s*{KNOWN_TEST_ID_PAT})*)(?=\s*(?:[,;)]|$))"
)
PROSE_TEST_RE = re.compile(r"\btests?\s+([a-z]\d\d(?:\s*(?:,|and|to)\s*[a-z]\d\d)*)\b")


def cited_test_ids(text):
    found = set()
    for span in re.findall(r"`([^`\n]+)`", text):
        s = span.strip()
        if re.fullmatch(KNOWN_TEST_ID_PAT, s):
            found.add(s)
        elif "cargo test" in s:
            found.update(ANY_TEST_ID_RE.findall(s))
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        if lines[i].lstrip().startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|[\s:\-|]+\|\s*$", lines[i + 1]):
            headers = [c.strip().lower() for c in re.split(r"(?<!\\)\|", lines[i].strip().strip("|"))]
            test_cols = [idx for idx, h in enumerate(headers) if h in ("test", "tests")]
            i += 2
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                if test_cols:
                    cols = [c.strip() for c in re.split(r"(?<!\\)\|", lines[i].strip().strip("|"))]
                    for idx in test_cols:
                        if idx < len(cols):
                            found.update(ANY_TEST_ID_RE.findall(cols[idx]))
                i += 1
            continue
        i += 1
    prose = re.sub(r"`[^`\n]+`", "", text)
    for grp in PROSE_TEST_RE.findall(prose):
        found.update(ANY_TEST_ID_RE.findall(grp))
    for grp in PAREN_TEST_LIST_RE.findall(prose):
        found.update(KNOWN_TEST_ID_RE.findall(grp))
    return sorted(found - NON_TEST_TOKENS)


for doc in DOCS:
    crate = doc.parent.name if doc.parent.parent.name in ("contracts", "adapters") else None
    text = re.sub(r"```.*?```", "", read(doc), flags=re.S)
    text = re.sub(r"\]\([^)]*\)", "]()", text)
    text = re.sub(r"https?://\S+", "", text)
    for t in cited_test_ids(text):
        if not any(n == t and crate in (None, c) for c, n in names):
            bad.append(f"{doc.relative_to(ROOT)}: no test {t}")

readme = read(ROOT / "README.md")
said = re.search(
    r"\*\*(\d+) tests pass:\*\* engine (\d+), escrow (\d+), mint (\d+), payment reference (\d+), "
    r"verifier harness (\d+), example for builders (\d+), Trustless Work adapter (\d+)",
    readme,
)
real = [tests[c] for c in ("engine", "escrow", "mint", "reference", "harness", "bank-approval", "trustless-work")]
if not said or [int(x) for x in said.groups()] != [sum(real), *real]:
    bad.append(f"README.md: the tests are {sum(real)}: {real}")
for n in re.findall(r"(\d+) (?:contract )?tests\b(?= \||,|$)", readme, re.M):
    if int(n) not in (sum(real), *real):
        bad.append(f"README.md: {n} tests?")
for path in ("contracts/engine", "contracts/escrow", "contracts/mint", "adapters/trustless-work"):
    crate = path.split("/")[1]
    for n in re.findall(r"(?:^- \*\*|: |^)(\d+) tests", read(ROOT / path / "README.md"), re.M):
        if int(n) != tests[crate]:
            bad.append(f"{path}/README.md: says {n} tests, there are {tests[crate]}")
# "N default tests" and "N default adapter tests" count the adapter's tests that run without TW_WASM.
for doc in ("README.md", "adapters/trustless-work/README.md"):
    for n in re.findall(r"(\d+) default (?:adapter )?tests", read(ROOT / doc)):
        if int(n) != tests["trustless-work"]:
            bad.append(f"{doc}: says {n} default adapter tests, there are {tests['trustless-work']}")

# Wycheproof vector counts (vectors/pss_cases.txt + vectors/sha512_cases.txt).
pss_lines = [l.strip() for l in read(ROOT / "vectors/pss_cases.txt").splitlines() if l.strip() and not l.startswith("#")]
sha512_lines = [l.strip() for l in read(ROOT / "vectors/sha512_cases.txt").splitlines() if l.strip() and not l.startswith("#")]
pss_names = [l.split()[1] for l in pss_lines]
sha512_names = [l.split()[1] for l in sha512_lines]
wyc_pss = sum(1 for n in pss_names if n.startswith("wycpss"))
wyc_v15 = sum(1 for n in pss_names if n.startswith("wycv15"))
wyc_512 = sum(1 for n in sha512_names if n.startswith("wyc512"))
wyc_total = wyc_pss + wyc_v15 + wyc_512
targeted_cases = sum(1 for n in pss_names if not n.startswith("wyc"))

wyc_readme = re.findall(r"(\d+) of (\d+) (?:Google )?Wycheproof vectors", readme)
if not wyc_readme or any((int(a), int(b)) != (wyc_total, wyc_total) for a, b in wyc_readme):
    bad.append(f"README.md: Wycheproof vector count mismatch (expected {wyc_total} of {wyc_total}, found {wyc_readme})")

engine_doc = read(ROOT / "contracts/engine/README.md")
for label, expected in (
    (r"PSS-2048-SHA256-MGF1-32: (\d+) vectors", wyc_pss),
    (r"PKCS#1 v1\.5 2048 SHA-256: (\d+) vectors", wyc_v15),
    (r"PKCS#1 v1\.5 2048 SHA-512: (\d+) vectors", wyc_512),
):
    m = re.search(label, engine_doc)
    if not m or int(m.group(1)) != expected:
        bad.append(f"contracts/engine/README.md: {label} expected {expected}")
m_eng = re.search(r"all (\d+) pass, along with (\d+) targeted cases", engine_doc)
if not m_eng or (int(m_eng.group(1)), int(m_eng.group(2))) != (wyc_total, targeted_cases):
    bad.append(f"contracts/engine/README.md: expected all {wyc_total} pass with {targeted_cases} targeted cases")

# Mutant count against tools/mutants.py BUGS list.
mutants_tree = ast.parse(read(ROOT / "tools/mutants.py"))
bugs_count = None
for node in mutants_tree.body:
    if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "BUGS" for t in node.targets):
        if isinstance(node.value, ast.List):
            bugs_count = len(node.value.elts)
if bugs_count is None:
    bad.append("tools/mutants.py: could not locate BUGS list")
else:
    for m in re.finditer(r"(\d+) planted in the latest changes, (\d+) caught", readme):
        if (int(m.group(1)), int(m.group(2))) != (bugs_count, bugs_count):
            bad.append(f"README.md: mutant count says {m.group(1)}/{m.group(2)}, tools/mutants.py has {bugs_count}")
    for m in re.finditer(r"plant (\d+) bugs", readme):
        if int(m.group(1)) != bugs_count:
            bad.append(f"README.md: says plant {m.group(1)} bugs, tools/mutants.py has {bugs_count}")

# Browser E2E test count against web/e2e/*.spec.ts.
def count_playwright_tests(src):
    base = len(re.findall(r"^\s*test\(", src, re.M))
    extra = sum(
        (len(m.group(1).split(",")) - 1) * len(re.findall(r"^\s+test\(", m.group(2), re.M))
        for m in re.finditer(r"^for\s*\([^)]*\[([^\]]+)\]\)\s*\{(.*?)^\}", src, re.M | re.S)
    )
    return base + extra


e2e_offline = count_playwright_tests(read(ROOT / "web/e2e/offline.spec.ts"))
e2e_testnet = count_playwright_tests(read(ROOT / "web/e2e/testnet.spec.ts"))
e2e_total = e2e_offline + e2e_testnet
for m in re.finditer(r"(\d+) browser tests(?:, (\d+) of them on live testnet)?", readme):
    if int(m.group(1)) != e2e_total or (m.group(2) is not None and int(m.group(2)) != e2e_testnet):
        bad.append(f"README.md: browser tests says {m.group(0)}, actual is {e2e_total} ({e2e_testnet} live testnet)")

# The verifier's size, in kilobytes of 1,000 bytes, rounded to one decimal.
wasm_kb = f"{(ROOT / 'verifier/cepverify256.wasm').stat().st_size / 1000:.1f}"
for doc in ("README.md", "docs/ARCHITECTURE.md", "web/public/llms.txt"):
    for n in re.findall(r"(\d+(?:\.\d)?) KB of WASM", read(ROOT / doc)):
        if n != wasm_kb:
            bad.append(f"{doc}: says {n} KB of WASM, verifier/cepverify256.wasm is {wasm_kb} KB")

# The figures on the site's home page.
home = read(ROOT / "web/src/views/home.ts")
for shown, label, expected in (
    (r"\['(\d+)', m\('contract tests'\)", "contract tests", str(sum(real))),
    (r"\['(\d+) / (\d+)', m\('planted bugs caught'\)", "planted bugs", f"{bugs_count}/{bugs_count}"),
    (r"\['(\d+)', m\('Wycheproof vectors passed'\)", "Wycheproof vectors", str(wyc_total)),
):
    m = re.search(shown, home)
    if not m or "/".join(m.groups()) != expected:
        bad.append(f"web/src/views/home.ts: {label} should read {expected}")

# Contract addresses per row in README.md + no stale contract addresses + no hardcoded tx links.
testnet_json = json.loads(read(ROOT / "deploy/testnet.json"))
contracts = testnet_json["contracts"]
for label, key in (("PoW Engine", "engine"), ("RSA verifier", "verifier"), ("PoW Escrow", "escrow"), ("PoW Mint", "mint")):
    addr = contracts[key]
    pat = rf"^\|\s*{re.escape(label)}\s*\|\s*\[`{addr}`\]\(https://stellar\.expert/explorer/testnet/contract/{addr}\)\s*\|$"
    if not re.search(pat, readme, re.M):
        bad.append(f"README.md: row '{label}' does not match {key} address {addr}")
known_contracts = set(contracts.values())
for addr in sorted(set(re.findall(r"\b(C[A-Z2-7]{55})\b", readme))):
    if addr not in known_contracts:
        bad.append(f"README.md: unknown or stale contract address {addr}")

# README links to the recorded TESTNET.md files rather than embedding per-run tx hashes.
for tx in sorted(set(re.findall(r"https://stellar\.expert/explorer/testnet/tx/([0-9a-f]{64})", readme))):
    bad.append(f"README.md: hardcoded tx link {tx}; link to the recorded TESTNET.md instead")
for record in ("deploy/TESTNET.md", "adapters/trustless-work/TESTNET.md", "examples/shared-registry/TESTNET.md"):
    if not re.search(rf"\]\({re.escape(record)}(?:#[^)\s]+)?\)", readme):
        bad.append(f"README.md: missing link to {record}")

# Measured CPU numbers and ratios in README.md match deploy/testnet.json.
def matches_rounded(reported_str, exact):
    decimals = len(reported_str.partition(".")[2])
    return abs(float(reported_str) - exact) <= 0.5 * (10 ** -decimals) + 1e-9


flows_by_order = {f["order_id"]: f for f in testnet_json.get("flows", []) if "order_id" in f}
opt_flow, spei_flow, uk_flow = flows_by_order.get(1), flows_by_order.get(2), flows_by_order.get(4)
if not (opt_flow and spei_flow and uk_flow):
    bad.append("deploy/testnet.json: missing escrow flows 1, 2, or 4 for CPU ratio check")
else:
    opt_finalize = next((s["cpu_instructions"] for s in opt_flow["steps"] if s["fn"] == "finalize" and s.get("ok")), None)
    spei_prove = next((s["cpu_instructions"] for s in spei_flow["steps"] if s["fn"] == "prove" and s.get("ok")), None)
    uk_prove = next((s["cpu_instructions"] for s in uk_flow["steps"] if s["fn"] == "prove" and s.get("ok")), None)
    opt_total = sum(s["cpu_instructions"] for s in opt_flow["steps"] if isinstance(s.get("cpu_instructions"), (int, float)))
    spei_total = sum(s["cpu_instructions"] for s in spei_flow["steps"] if isinstance(s.get("cpu_instructions"), (int, float)))
    if not (opt_finalize and spei_prove and uk_prove and opt_total and spei_total):
        bad.append("deploy/testnet.json: missing cpu_instructions in escrow flows 1, 2, or 4")
    else:
        cost_para = re.search(r"<!-- testnet:cost:start -->(.*?)<!-- testnet:cost:end -->", readme, re.S)
        cost_m = cost_para and re.search(
            r"\[?(\d+(?:\.\d+)?)M CPU\]?.*?about\s+(\d+(?:\.\d+)?)×\s+"
            r"the\s+\[?(\d+(?:\.\d+)?)M CPU\]?.*?\((\d+(?:\.\d+)?)×\s+across the whole order,\s+"
            r"(\d+(?:\.\d+)?)M vs (\d+(?:\.\d+)?)M\)\.\s+A UK dispute took\s+\[?(\d+(?:\.\d+)?)M CPU\]?",
            cost_para.group(1),
            re.S,
        )
        if not cost_m:
            bad.append("README.md: could not locate measured testnet CPU / ratio sentence")
        else:
            checks = (
                ("SPEI prove CPU", cost_m.group(1), spei_prove / 1e6, "M"),
                ("SPEI prove/finalize ratio", cost_m.group(2), spei_prove / opt_finalize, "×"),
                ("optimistic finalize CPU", cost_m.group(3), opt_finalize / 1e6, "M"),
                ("full-order CPU ratio", cost_m.group(4), spei_total / opt_total, "×"),
                ("disputed order total CPU", cost_m.group(5), spei_total / 1e6, "M"),
                ("optimistic order total CPU", cost_m.group(6), opt_total / 1e6, "M"),
                ("UK prove CPU", cost_m.group(7), uk_prove / 1e6, "M"),
            )
            for label, got, exact, unit in checks:
                if not matches_rounded(got, exact):
                    bad.append(f"README.md: {label} says {got}{unit}, deploy/testnet.json measures {exact:.2f}{unit}")

# Error codes in docs/ARCHITECTURE.md match contracts/escrow/src/lib.rs and contracts/mint/src/lib.rs.
def parse_rust_errors(path):
    clean = strip_rust_comments(read(path))
    m = re.search(r"pub enum Error\s*\{(.*?)\}", clean, re.S)
    return {k: int(v) for k, v in re.findall(r"(\w+)\s*=\s*(\d+)", m.group(1))} if m else {}


escrow_errs = parse_rust_errors(ROOT / "contracts/escrow/src/lib.rs")
mint_errs = parse_rust_errors(ROOT / "contracts/mint/src/lib.rs")
arch = read(ROOT / "docs/ARCHITECTURE.md")
err_sec = re.search(r"^## Errors\s*(.*?)^## ", arch, re.M | re.S)
if not err_sec:
    bad.append("docs/ARCHITECTURE.md: missing ## Errors section")
else:
    doc_escrow, doc_mint = {}, {}
    for line in err_sec.group(1).splitlines():
        if not line.startswith("|") or line.startswith("|---") or line.startswith("| Name"):
            continue
        cols = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cols) < 4:
            continue
        names_col = re.findall(r"`(\w+)`", cols[0])
        esc_nums = [int(x) for x in re.findall(r"\d+", cols[1])]
        mnt_nums = [int(x) for x in re.findall(r"\d+", cols[2])]
        if len(names_col) == 1:
            if esc_nums:
                doc_escrow[names_col[0]] = esc_nums[0]
            if mnt_nums:
                doc_mint[names_col[0]] = mnt_nums[0]
        elif len(names_col) == 2 and len(esc_nums) == 2 and not mnt_nums:
            doc_escrow[names_col[0]], doc_escrow[names_col[1]] = esc_nums
        elif len(names_col) == 2 and len(esc_nums) == 1 and len(mnt_nums) == 1:
            doc_escrow[names_col[0]] = esc_nums[0]
            doc_mint[names_col[1]] = mnt_nums[0]
    if doc_escrow != escrow_errs:
        bad.append(f"docs/ARCHITECTURE.md: escrow error codes mismatch (doc={doc_escrow}, rust={escrow_errs})")
    if doc_mint != mint_errs:
        bad.append(f"docs/ARCHITECTURE.md: mint error codes mismatch (doc={doc_mint}, rust={mint_errs})")

print("\n".join(bad) or f"{len(DOCS)} documents, {sum(real)} tests, {wyc_total} Wycheproof vectors, {bugs_count} mutants: all as written")
sys.exit(bool(bad))
