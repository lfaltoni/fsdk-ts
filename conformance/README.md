# conformance/: the shared-table conformance runner (L2)

## What this is
One drive for both halves of the shared table (TABLE-PLAN §6): it reads `src/table/spec/features.json`, opens a **harness** page per
entry in headless Chromium, does the entry's steps the way a person would, and checks every `read` against the fixture's `expect`
block and the reference rules in `lib.mjs`. Then it runs every **mutant** the entries name and fails when one does not turn its entry
red (a blind drive). Generalised from the SE dashboard's `tools/table_drive.js`. Node only; not published (not in `files`).

## What lives here
| File | What |
|---|---|
| `lib.mjs` | pure core: the run plan (run / pending / n/a), the mutant matrix, the judge, reference expectations (comparator, visible rows, URL params, chrome words, CSV records) |
| `lib.test.mjs` | its vitest tests (in `npm run test:ci`; `vitest.config.ts` includes `conformance/**/*.test.mjs`) |
| `drive.mjs` | the browser drive (puppeteer-core, a devDependency) |
| `run.mjs` | the sibling run: both spec locks equal, the FSDK script passes the innerHTML scanner |

## Who runs it
- **foundation-sdk** pre-push (`tools/run_ui_browser.sh` -> `tests/test_ui/test_conformance_browser.py`): starts its harness
  (`tests/test_ui/harness.py`) on `127.0.0.1:<OS-picked port>` and runs `node <fsdk-ts>/conformance/drive.mjs --harness <url>`.
- **fsdk-ts** (WP6): the React harness implements the same protocol; the same drive runs against it.
- By hand: `node conformance/drive.mjs --harness http://127.0.0.1:<port> [--only id,id] [--no-mutants] [--out file]`;
  `node conformance/run.mjs --foundation-sdk <dir>`.

Exit codes: 0 conformant; 1 a check or mutant failed; 2 usage or plan error (spec drift, a mutant nobody offers); 3 no headless
Chromium / puppeteer-core. Chromium: `CHROME`, else the newest `~/.cache/ms-playwright/chromium_headless_shell-*`. Never a visible
browser, never a fixed port.

## Contract it follows: the harness protocol
A harness is an HTTP server with three routes. Harness params are `h.<name>` (the `.` makes them foreign to every table, so the
tables keep them untouched); every other query param is the table's own URL state and is left to the page script.

| Route | Returns |
|---|---|
| `GET /capabilities` | JSON `{impl, spec_version, spec_sha256, modes, pending: {entry id: reason naming a WP}, mutants: [names], mutant_na: {name: reason}, words: {the words it draws with}, script_paths: [local paths of its table script(s), for the innerHTML scan]}` |
| `GET /table` | a page with the fixture's table. `h.fixture` (path under the spec folder), `h.rows=empty`, `h.words=sentinel` (every word `«key»`), `h.as=A\|B` (the subject; the harness scopes rows like the app would), `h.role=member` (drops `hidden_col.column`), `h.client_row_cap=N`, `h.env=production`, `h.two=<spec>` (a second table with prefix `b.`), `h.mutant=<name>` |
| `GET /xss` | the `fixtures/xss-cells.json` page: `h.part=cells` (one row per cell, `data-dt-id` = the case id) or `h.part=bad_cls` (one column `c_<id>` per case, class set past validation) |

Rules the runner enforces (`lib.mjs`):
- `spec_sha256` must equal the runner's `spec.lock` (else exit 2: the halves read different specs).
- Every entry is **run**, **pending** (the reason must name the WP that builds it) or **n/a** (it applies to no mode the harness offers).
- Every run entry's `must_fail` mutant is offered (or excused in `mutant_na` with a reason); a switch-off mutant must fail its entry
  and **pass** every run entry whose steps do not drive that switch; the global `no-script` mutant must fail every run entry that interacts.
- `innerhtml-fixture` is the runner's own mutant (the scanner must report every must-fail fixture).
