# Changelog

All notable changes to fsdk-ts. Entries use FSDK's markers: `BREAKING:` (removed or changed public API, with a
`Migration:`), `BEHAVIOUR:` (same signature, different observable behaviour). The first release number is Leo's call
(DIST-PLAN T1); until then everything sits under Unreleased.

## Compatibility

One row per fsdk-ts release (DIST-PLAN WP7). FSDK's release gate reads the newest row to pick the fsdk-ts tag for
its browser conformance run. Empty until the first release (its number is Leo's call, T1).

| fsdk-ts | tested with foundation-sdk | fsdkCompat | table spec (version, lock sha12) |
|---------|----------------------------|------------|----------------------------------|

## Unreleased

### Changed
- BREAKING: the main barrel (`'fsdk-ts'`) no longer re-exports the table module (`useServerTable`, `useAuditTable`,
  `auditColumns`, `extractAuditChanges` and the table types: `ServerTable*`, `UseServerTable*`, `AuditFieldChange`,
  `ColumnDef`, `SortingState`, `ExpandedState`, `TableInstance`, `TableRow`, `TableHeader`, `TableHeaderGroup`,
  `TableCell`). Migration: import them from `'fsdk-ts/table'`. Why: `'fsdk-ts'` pulled `@tanstack/react-table` (an
  optional peer) into every consumer; a consumer without it (fsdk-starter) fails to import the barrel. Known call
  sites to migrate: 0 (DIST-PLAN T-F1, re-checked when this landed).

### Added
- Subpath exports `fsdk-ts/table` and `fsdk-ts/package.json`.

### Fixed
- `react` is a peer dependency only (was also under `dependencies`, which lets npm nest a second React inside
  fsdk-ts when a consumer's range doesn't dedupe; two Reacts break hooks). Consumers already pin react themselves.
