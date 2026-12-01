#!/usr/bin/env python3
"""esc.no-innerhtml: fail when table script or UI code assigns markup from data.

Usage: python3 tools/check_no_innerhtml.py <file-or-folder> [...]
Exit 0 clean, 1 a forbidden pattern found (path:line printed), 2 usage error or a path that does not exist.

Forbidden (1.4.0 widened the 1.0 line regexes; the forms below were each walked past by them):
  - assigning markup: `.innerHTML =`, `.innerHTML +=`, `.outerHTML =`/`+=`, `["innerHTML"] =`, the property key
    `innerHTML:` (Object.assign, an object literal), also when the `=` is on the next line; clearing with an empty
    string literal is allowed
  - `insertAdjacentHTML(`, `createContextualFragment(`, `document.write(`/`writeln(`, `dangerouslySetInnerHTML`,
    `setHTMLUnsafe(`, `parseHTMLUnsafe(`
  - `srcdoc` (an attribute or `setAttribute("srcdoc", ...)`), `DOMParser`, `parseFromString(`
  - `eval(`, `new Function(`
  - a file the scanner cannot read as code (an unterminated string, comment or template): reported, never passed

How: a small lexer for JS/TS (comments dropped, string and template text blanked, regex literals skipped, so `"//"` or
`/["']/` cannot hide code) and then multi-line regexes over the code that is left. It is not a parser, stdlib only.
Must-fail and must-pass fixtures live in src/table/spec/fixtures/innerhtml/ and run in
src/__tests__/tableSpec/assets.test.ts. The runner scans the script(s) a harness names (`script_paths` in /capabilities);
an app that adds its own cell renderers names those files too.
"""
import re
import sys
from pathlib import Path

EXTS = {".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".htm", ".txt"}
CODE_NAME = re.compile(r"\.(?:m|c)?[jt]sx?(?:\.txt)?$")
KEEP = {"innerHTML", "outerHTML", "srcdoc"}   # a string that is exactly one of these stays readable (obj["innerHTML"])
ASSIGN = re.compile(r"(?:\.\s*|\[\s*[\"'`])(?:innerHTML|outerHTML)(?:[\"'`]\s*\])?\s*(\+?=)(?!=)([^;\n]*)")
KEY = re.compile(r"\b(?:innerHTML|outerHTML)\s*:")
OTHER = re.compile(
    r"insertAdjacentHTML\s*\(|createContextualFragment\s*\(|document\s*\.\s*write(?:ln)?\s*\(|dangerouslySetInnerHTML"
    r"|setHTMLUnsafe\s*\(|parseHTMLUnsafe\s*\(|\bsrcdoc\b|\bDOMParser\b|parseFromString\s*\(|\beval\s*\(|new\s+Function\s*\("
)
EMPTY = {'""', "''", "``"}
REGEX_AFTER = set("(,=:[!&|?{};+-*%<>~^") | {""}
REGEX_KEYWORDS = ("return", "typeof", "case", "do", "else", "in", "of", "void", "delete", "throw", "new", "yield", "await")


class Unreadable(Exception):
    pass


def lex(src: str) -> str:
    """The code of ``src``: comments gone, string/template text blanked (kept when it is exactly innerHTML, outerHTML or srcdoc),
    regex literals blanked; line breaks and offsets are kept so a hit's line number is the file's."""
    out: list[str] = []
    i, n = 0, len(src)
    stack: list[int] = []   # template literal nesting: brace depth inside each `${ }`
    last = ""               # last significant (non-space) character emitted, for the regex-or-divide decision
    word = ""

    def blank(s: str) -> str:
        return "".join(c if c == "\n" else "_" for c in s)

    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if c == "/" and nxt == "/":
            j = src.find("\n", i)
            j = n if j < 0 else j
            out.append(" " * (j - i))
            i = j
        elif c == "/" and nxt == "*":
            j = src.find("*/", i + 2)
            if j < 0:
                raise Unreadable("unterminated /* comment")
            out.append(blank(src[i:j + 2]).replace("_", " "))
            i = j + 2
        elif c in "\"'":
            j = i + 1
            while j < n and src[j] != c:
                if src[j] == "\\":
                    j += 1
                if j < n and src[j] == "\n":
                    raise Unreadable("a string runs past the end of its line")
                j += 1
            if j >= n:
                raise Unreadable("unterminated string")
            body = src[i + 1:j]
            out.append(c + (body if body in KEEP else blank(body)) + c)
            i, last, word = j + 1, c, ""
        elif c == "`" or (c == "}" and stack and stack[-1] == 0):
            if c == "}":
                stack.pop()
                out.append("}")
                i += 1
            else:
                out.append("`")
                i += 1
            j = i
            while j < n and src[j] != "`" and not (src[j] == "$" and j + 1 < n and src[j + 1] == "{"):
                if src[j] == "\\":
                    j += 1
                j += 1
            if j >= n:
                raise Unreadable("unterminated template literal")
            out.append(blank(src[i:j]))
            if src[j] == "`":
                out.append("`")
                i, last, word = j + 1, "`", ""
            else:
                out.append("${")
                stack.append(0)
                i, last, word = j + 2, "{", ""
        elif c == "/" and (last in REGEX_AFTER or word in REGEX_KEYWORDS):
            j, in_class = i + 1, False
            while j < n and (in_class or src[j] != "/"):
                if src[j] == "\\":
                    j += 1
                elif src[j] == "[":
                    in_class = True
                elif src[j] == "]":
                    in_class = False
                elif src[j] == "\n":
                    raise Unreadable("a regex literal runs past the end of its line")
                j += 1
            if j >= n:
                raise Unreadable("unterminated regex literal")
            out.append("/" + blank(src[i + 1:j]) + "/")
            i, last, word = j + 1, ")", ""
        else:
            if stack:
                if c == "{":
                    stack[-1] += 1
                elif c == "}":
                    stack[-1] -= 1
            out.append(c)
            if c.isalnum() or c in "_$":
                word = word + c if (word and (src[i - 1].isalnum() or src[i - 1] in "_$")) else c
                last = "a"
            elif not c.isspace():
                last, word = c, ""
            i += 1
    if stack:
        raise Unreadable("unterminated ${ } in a template literal")
    return "".join(out)


def hits(path: Path):
    text = path.read_text(encoding="utf-8", errors="replace")
    if CODE_NAME.search(path.name):
        try:
            text = lex(text)
        except Unreadable as e:
            yield 1, f"unreadable as code ({e}): the scanner will not pass what it cannot read"
            return
    lines = text.splitlines()
    seen: set[int] = set()

    def line_of(pos: int) -> int:
        return text.count("\n", 0, pos) + 1

    for m in ASSIGN.finditer(text):
        if m.group(1) == "=" and m.group(2).strip().rstrip(",").strip() in EMPTY:
            continue
        seen.add(line_of(m.start()))
    for m in KEY.finditer(text):
        seen.add(line_of(m.start()))
    for m in OTHER.finditer(text):
        seen.add(line_of(m.start()))
    for n in sorted(seen):
        yield n, (lines[n - 1].strip() if n - 1 < len(lines) else "")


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
