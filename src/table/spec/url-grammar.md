# Table URL grammar (one grammar, both halves)

State lives in the query string, so a view is linkable and survives a reload. `<p>` is the table's prefix: empty for a page's only
table, `<id>.` for a second one (`b.sort=name`). Golden cases: `vectors/url-state.json`. Both halves read and write exactly this.

| Param | Value | Meaning | Default (not written) |
|---|---|---|---|
| `<p>q` | text | free-text search; every word must match | empty |
| `<p>sort` | `key` or `-key` | sort by a **sortable column** of this table, `-` = descending | none (page order) |
| `<p><column key>` | value | filter on a **filterable column** (the chips column included) | none |
| `<p>flag` | flag key | a hidden filter a status board window sets | none |
| `<p>cols` | `key,-key,...` | the columns changed from the defaults: `key` shown though hidden by default, `-key` hidden though shown | none |
| `<p>order` | `key,key,...` | column order (switch `reorder_cols`) | spec order |
| `<p>group` | column key | group by a `groupable` column (client only in v1) | none |
| `<p>page` | integer >= 1 | 1-based page | 1 |
| `<p>size` | one of the table's `page_sizes` | rows per page | the table's `page_size` |

**Reserved column keys** (a column may not use them, the schema rejects it): `q sort dir flag cols order group page size csv`.
`dir` is reserved only so an old `sort=key&dir=desc` link can never be mistaken for a filter; it is not read (no compatibility window).

## Reading (parse)

- Only this table's own params are read; foreign params and the other table's prefixed params are ignored.
- A `sort` whose key is no sortable column of this table (stale link, hand-typed, odd characters) is ignored: no error, page order.
- A filter param for a column that is not filterable is ignored.
- `page` that is not an integer >= 1 is 1 (ASCII digits `0-9` only: `²` or `٣` is not a number). `size` that is not listed in `page_sizes` is the table's `page_size` (never a huge page).
- Values are read as `application/x-www-form-urlencoded` (`+` is a space).

## Writing (serialize)

1. Remove this table's own params (`q sort flag cols order group page size` and its column keys, each with the prefix).
2. Append what is set, in this order: `q`, `sort`, `flag`, `cols`, `order`, `group`, `page`, `size`, then the filters in column order.
3. **Foreign params stay untouched, repeated ones included, in their original order, before the table's own.** Another table's
   prefixed params are foreign to this one.
4. Defaults are not written (no `page=1`, no default `size`, no empty values). A new sort or filter writes page 1, so `page` drops out.
5. The result is `?...`, or the empty string when nothing is left.

## Saved views

A saved view is a name for a query string. Its "own params" are the table's own names only (1.4.0): the grammar's state names
(`q sort flag cols order group page size`) and its column keys, each with the table's prefix. Every other param on the page (`tab=settings`,
`id=7`, another table's `b.q`) is the page's, never stored in a view and never touched by opening one. Opening a view removes the
table's own params from the URL, adds the view's, and keeps the rest; a view an older script saved with page params in it
has those params ignored on open (only own names are read back). A view carries no row data, so opening it as another subject shows
that subject's scope only (`exposure.view-replay`). Golden cases: `own_query` and `open_view` in `vectors/url-state.json`.
Browser storage keys: `dt-views:<path>:<prefix>` (an adopter of the earlier `lv-views:` script moves its keys once).