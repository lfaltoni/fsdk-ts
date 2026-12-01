#!/usr/bin/env python3
"""Spec lock for the shared table spec (src/table/spec/). The one drift guard between fsdk-ts and foundation-sdk.

  --check               the folder hashes to its spec.lock and VERSION matches the lock (exit 1 and name the files if not)
  --write               recompute and write spec.lock (after a deliberate edit; bump VERSION first when the contract changed)
  --vendor-to <dir>     --check, then copy the folder (spec.lock included) to <dir> and check the copy
  --compare <dir>       both folders check clean and their locks are equal (fsdk-ts vs the vendored copy)
  --spec-dir <dir>      the folder to act on (default: src/table/spec next to this tool)

Hash: per file sha256 of the raw bytes; the folder hash is sha256 over "<posix path>\\0<file sha256>\\n" lines in sorted path
order. spec.lock is excluded; so are __pycache__ and .DS_Store. Stdlib only. Exit 0 ok, 1 drift, 2 usage.
"""
import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

LOCK = "spec.lock"
SKIP_DIRS = {"__pycache__"}
SKIP_FILES = {LOCK, ".DS_Store"}


def files_of(d: Path):
    out = []
    for p in d.rglob("*"):
        if p.is_file() and p.name not in SKIP_FILES and not (set(p.relative_to(d).parts) & SKIP_DIRS):
            out.append(p.relative_to(d).as_posix())
    return sorted(out)


def compute(d: Path) -> dict:
    per = {f: hashlib.sha256((d / f).read_bytes()).hexdigest() for f in files_of(d)}
    outer = hashlib.sha256()
    for f, h in per.items():
        outer.update(f"{f}\0{h}\n".encode())
    version = (d / "VERSION").read_text().strip() if (d / "VERSION").exists() else ""
    return {"spec_version": version, "sha256": outer.hexdigest(), "files": per}


def problems(d: Path) -> list:
    if not d.is_dir():
        return [f"{d}: not a folder"]
    if not (d / LOCK).exists():
        return [f"{d}: no {LOCK} (run --write)"]
    lock = json.loads((d / LOCK).read_text())
    now = compute(d)
    out = []
    if not now["spec_version"]:
        out.append(f"{d}: no VERSION file")
    if lock.get("spec_version") != now["spec_version"]:
        out.append(f"spec_version: lock says {lock.get('spec_version')!r}, VERSION says {now['spec_version']!r}")
    old = lock.get("files", {})
    for f in sorted(set(old) | set(now["files"])):
        if f not in now["files"]:
            out.append(f"removed: {f}")
        elif f not in old:
            out.append(f"added: {f}")
        elif old[f] != now["files"][f]:
            out.append(f"changed: {f}")
    if lock.get("sha256") != now["sha256"] and not out:
        out.append("folder hash differs from the lock")
    return out


def main(argv) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--vendor-to", metavar="DIR")
    ap.add_argument("--compare", metavar="DIR")
    ap.add_argument("--spec-dir", default=str(Path(__file__).resolve().parent.parent / "src" / "table" / "spec"))
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0
    d = Path(a.spec_dir)
    if not (a.check or a.write or a.vendor_to or a.compare):
        print("choose one of --check, --write, --vendor-to, --compare", file=sys.stderr)
        return 2
    if a.write:
        lock = compute(d)
        (d / LOCK).write_text(json.dumps(lock, indent=2) + "\n")
        print(f"wrote {d / LOCK} (spec_version {lock['spec_version']}, {len(lock['files'])} files)")
        return 0
    bad = problems(d)
    if bad:
        for p in bad:
            print(p, file=sys.stderr)
        return 1
    if a.check:
        print(f"ok: {d} matches {LOCK}")
    if a.vendor_to:
        dst = Path(a.vendor_to)
        shutil.copytree(d, dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
        bad = problems(dst)
        if bad:
            for p in bad:
                print(f"copy: {p}", file=sys.stderr)
            return 1
        print(f"ok: vendored {d} -> {dst}")
    if a.compare:
        other = Path(a.compare)
        bad = problems(other)
        if bad:
            for p in bad:
                print(f"{other}: {p}", file=sys.stderr)
            return 1
        if json.loads((d / LOCK).read_text()) != json.loads((other / LOCK).read_text()):
            print(f"locks differ: {d / LOCK} vs {other / LOCK}", file=sys.stderr)
            return 1
        print("ok: both folders check clean and their locks are equal")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
