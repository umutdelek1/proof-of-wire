#!/usr/bin/env python3
"""Check that the documents tell the truth about the repository.

Fails if a document links to a file or heading that does not exist, names a test that does not
exist, gives a wrong number of tests, or leaves out a deployed contract address.

    python3 tools/check_docs.py
"""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = [ROOT / p for p in subprocess.check_output(["git", "ls-files", "*.md"], cwd=ROOT, text=True).split()]
bad = []


def anchors(path):
    """The anchors GitHub makes from a document's headings."""
    text = re.sub(r"```.*?```", "", path.read_text(), flags=re.S)
    heads = [re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", h) for h in re.findall(r"^#+ (.+)$", text, re.M)]
    return {re.sub(r"[^\w\- ]", "", h.lower()).strip().replace(" ", "-") for h in heads}


for doc in DOCS:
    name, text = doc.relative_to(ROOT), re.sub(r"```.*?```", "", doc.read_text(), flags=re.S)
    for link in re.findall(r"\]\(([^)\s]+)\)", text):
        if re.match(r"[a-z]+:", link):
            continue
        path, _, anchor = link.partition("#")
        target = (doc.parent / path).resolve() if path else doc
        if not target.exists():
            bad.append(f"{name}: no file {link}")
        elif anchor and target.suffix == ".md" and anchor not in anchors(target):
            bad.append(f"{name}: no heading {link}")

# Tests by crate, as `cargo test` counts them.
tests, names = {}, set()
for src in [*ROOT.glob("contracts/*/src/*.rs"), *ROOT.glob("examples/*/src/*.rs"), *ROOT.glob("adapters/*/src/*.rs"), *ROOT.glob("verifier/harness/src/*.rs")]:
    crate = src.parent.parent.name
    found = re.findall(r"#\[test\]\s*(?:#\[[^\]]*\]\s*)*(?:pub )?fn (\w+)", src.read_text())
    tests[crate] = tests.get(crate, 0) + len(found)
    names |= {(crate, f.split("_")[0]) for f in found}

readme = (ROOT / "README.md").read_text()
for doc in DOCS:
    crate = doc.parent.name if doc.parent.parent.name in ("contracts", "adapters") else None
    for t in re.findall(r"`([a-z]\d\d)`", doc.read_text()):
        if not any(n == t and crate in (None, c) for c, n in names):
            bad.append(f"{doc.relative_to(ROOT)}: no test {t}")

said = re.search(r"\*\*(\d+) tests pass:\*\* engine (\d+), escrow (\d+), mint (\d+), payment reference (\d+), verifier harness (\d+), example for builders (\d+), Trustless Work adapter (\d+)", readme)
real = [tests[c] for c in ("engine", "escrow", "mint", "reference", "harness", "bank-approval", "trustless-work")]
if not said or [int(x) for x in said.groups()] != [sum(real), *real]:
    bad.append(f"README.md: the tests are {sum(real)}: {real}")
for n in re.findall(r"(\d+) (?:contract )?tests\b(?= \||,|$)", readme, re.M):
    if int(n) not in (sum(real), *real):
        bad.append(f"README.md: {n} tests?")
for path in ("contracts/engine", "contracts/escrow", "contracts/mint", "adapters/trustless-work"):
    crate = path.split("/")[1]
    for n in re.findall(r"(?:^- \*\*|: |^)(\d+) tests", (ROOT / path / "README.md").read_text(), re.M):
        if int(n) != tests[crate]:
            bad.append(f"{path}/README.md: says {n} tests, there are {tests[crate]}")

contracts = json.loads((ROOT / "deploy/testnet.json").read_text())["contracts"]
for c in ("engine", "verifier", "escrow", "mint"):
    if contracts[c] not in readme:
        bad.append(f"README.md: the address of {c} is not {contracts[c]}")

print("\n".join(bad) or f"{len(DOCS)} documents, {sum(real)} tests: all as written")
sys.exit(bool(bad))
