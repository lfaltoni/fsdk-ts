# src/table/spec: the shared table spec

## What this is
The contract for one data table, as data: the column and table schema, the feature switches, the URL grammar, the words, golden
vectors and fixtures, and the default look. It is **language-neutral**: fsdk-ts (TypeScript) and foundation-sdk (Python) read the same
files, so a table spec written once behaves the same in both. Nothing in this folder is code that runs in an app.

## What lives here
| Path | What |
|---|---|
| `column-spec.schema.json` | JSON Schema 2020-12 for a table, its columns and cells (snake_case on purpose). Reserved keys, `cls` charset, link `url` scheme rule. |
| `words.schema.json` | the words a table needs; the app supplies them (SE `ui.yaml` `list_view` pattern). |
| `features.json` | the conformance checklist: one entry per feature switch, escaping row (`esc.*`), data-exposure row (`exposure.*`) and wrong-behaviour fixture, each with its named must-fail mutant. |
| `url-grammar.md` | the one URL grammar, read and written the same way by both halves. |
| `vectors/` | golden cases `{id, covers, input, expect}`: `normalize-cell.json`, `compare.json`, `option-order.json`, `shown-cols.json`, `url-state.json`, `csv-cell.json`, `sort-whitelist.json`, `like-escape.json`, `url-scheme.json`, `cls-charset.json`, `attr-name.json` (1.4.0: the row `data-<name>` rule). |
| `fixtures/specs/` | specs that must be accepted. |
| `fixtures/bad-specs/` | specs that must be rejected; each has `reason`, the `guard` that rejects it, and `error_contains`. |
| `fixtures/xss-cells.json` | markup and URL attack strings both harnesses draw. |
| `fixtures/two-tenant.json` | rows owned by tenant A and B, the `as=A\|B` param and the `unscoped=1` mutant flag, for the `exposure.*` rows. |
| `fixtures/rows-column-flags.json` | 1.4.0: rows with a `searchable:false` and a `csv:false` column, for the column-flag drives. |
| `fixtures/rows-basic.json` | client-mode rows with the expected orders, searches and counts. |
| `fixtures/innerhtml/` | must-fail and safe samples for `tools/check_no_innerhtml.py` (`.txt` so nothing loads them). |
| `datatable.css` | the default look (1.4.0: it hides `.is-hidden` rows and `.hide-sm` columns itself) (`--dt-*` tokens), taken from the SE dashboard list view. |
| `VERSION`, `spec.lock` | the contract version and the hash of this folder. |
| `README.md` | this file. |

## Who writes it
fsdk-ts owns this folder. A change lands here first, then foundation-sdk vendors it (`python3 tools/sync_table_spec.py --vendor-to
<foundation-sdk>/foundation/ui/spec`). Edit a file, bump `VERSION` if the contract changed, run `python3 tools/sync_table_spec.py
--write`. Never hand-edit the vendored copy.

## Contract it follows
- **spec.lock is the drift guard.** `python3 tools/sync_table_spec.py --check` fails on any added, removed or changed byte (it runs in the
  tests and, later, pre-commit); `--compare <dir>` asserts the vendored copy has the same lock.
- **Spec JSON is snake_case**; only hook options and returns in TypeScript are camelCase.
- **Every vector case names the `features.json` entry it covers** (`covers`), and an entry that lists a vector file has at least one case.
- **Escaping and exposure rows are must-fail:** each names a mutant that has to turn its drive red; a mutant that does not fail is a blind drive.
- Shipped in the npm package through `files: ["src"]`; no runtime dependency, nothing here is imported by `src/index.ts`.
- Tests: `src/__tests__/tableSpec/` (vitest), run with `npx vitest run --maxWorkers=2`.
