#!/usr/bin/env python3
"""esc.no-innerhtml: fail when table script or UI code assigns markup from data.

Usage: python3 tools/check_no_innerhtml.py <file-or-folder> [...]
Exit 0 clean, 1 a forbidden pattern found (path:line printed), 2 usage error or a path that does not exist.

Forbidden: `.innerHTML =`, `.innerHTML +=`, `.outerHTML =`/`+=` (clearing with an empty string literal is allowed),
`insertAdjacentHTML(`, `createContextualFragment(`, `document.write(`/`writeln(`, `dangerouslySetInnerHTML`.
A line-based check on purpose: no parser, stdlib only, readable. Its must-fail fixtures live in
src/table/spec/fixtures/innerhtml/ and are run by src/__tests__/tableSpec/assets.test.ts.
"""
import re
import sys
from pathlib import Path

EXTS = {".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".htm", ".txt"}
ASSIGN = re.compile(r"\.(?:innerHTML|outerHTML)\s*(\+?=)(?!=)(.*)$")
OTHER = re.compile(r"insertAdjacentHTML\s*\(|createContextualFragment\s*\(|document\.write(?:ln)?\s*\(|dangerouslySetInnerHTML")
EMPTY = {'""', "''", "``"}


def hits(path: Path):
    for n, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        code = line.split("//", 1)[0] if "//" in line and "://" not in line else line
        m = ASSIGN.search(code)
        if m and not (m.group(1) == "=" and m.group(2).strip().rstrip(";").strip() in EMPTY):
            yield n, line.strip()
        elif OTHER.search(code):
            yield n, line.strip()


def main(argv):
    if not argv:
        print("usage: check_no_innerhtml.py <file-or-folder> [...]", file=sys.stderr)
        return 2
    found = 0
    for arg in argv:
        p = Path(arg)
        if not p.exists():
            print(f"no such path: {arg}", file=sys.stderr)
            return 2
        files = [p] if p.is_file() else sorted(f for f in p.rglob("*") if f.is_file() and f.suffix in EXTS)
        for f in files:
            for n, text in hits(f):
                print(f"{f}:{n}: {text}")
                found += 1
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
