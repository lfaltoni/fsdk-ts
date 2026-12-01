import { describe, expect, it } from 'vitest';
import { readJson } from './helpers';

/** The fixture's own arithmetic: what a correctly scoped list would show subject `as`. Test code, not the shipped scope. */
const fx = readJson('fixtures/two-tenant.json');
const rowsFor = (as: string, unscoped = false) => fx.rows.filter((r: any) => unscoped || r.owner === as);
const facets = (rows: any[]) => {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.cells.status.value] = (out[r.cells.status.value] ?? 0) + 1;
  return out;
};

describe('fixtures/two-tenant.json (exposure.* rows)', () => {
  it('has two tenants, rows owned by each, and a harness param + mutant flag', () => {
    expect(fx.tenants).toEqual(['A', 'B']);
    expect(rowsFor('A').length).toBeGreaterThan(2);
    expect(rowsFor('B').length).toBeGreaterThan(2);
    expect(fx.harness).toEqual({ param: 'as', mutant_flag: 'unscoped=1' });
    expect(new Set(fx.rows.map((r: any) => r.id)).size).toBe(fx.rows.length);
  });

  it('exposure.page-scope / json-scope: expected rows for A hold no B row, and vice versa', () => {
    for (const [as, other] of [['A', 'B'], ['B', 'A']]) {
      const ids = fx.expect[as].row_ids;
      expect(ids).toEqual(rowsFor(as).map((r: any) => r.id));
      for (const id of ids) expect(fx.rows.find((r: any) => r.id === id).owner).toBe(as);
      expect(ids.some((id: string) => fx.rows.find((r: any) => r.id === id).owner === other)).toBe(false);
      expect(fx.expect[as].total).toBe(ids.length);
    }
  });

  it('exposure.csv-scope: the expected CSV for A names no B row', () => {
    for (const [as, other] of [['A', 'B'], ['B', 'A']]) {
      const csvIds: string[] = fx.expect[as].csv_row_ids;
      expect(csvIds).toEqual(fx.expect[as].row_ids);
      const otherIds = rowsFor(other).map((r: any) => r.id);
      expect(csvIds.filter((id) => otherIds.includes(id))).toEqual([]);
      const otherNames = rowsFor(other).map((r: any) => r.cells.name);
      for (const n of otherNames) expect(fx.expect[as].csv_text_must_not_contain).toContain(n);
    }
  });

  it('exposure.facet-scope: expected counts equal the owner-only counts, and differ from the unscoped ones', () => {
    for (const as of ['A', 'B']) {
      expect(fx.expect[as].facets.status).toEqual(facets(rowsFor(as)));
      expect(fx.expect[as].facets.status).not.toEqual(facets(rowsFor(as, true)));
    }
  });

  it('the unscoped=1 mutant is detectable: its results differ from the scoped expectation on every scope row', () => {
    const m = fx.mutants.find((x: any) => x.flag === 'unscoped=1');
    expect(m.must_fail.sort()).toEqual(['exposure.csv-scope', 'exposure.facet-scope', 'exposure.json-scope', 'exposure.page-scope']);
    const unscoped = rowsFor('A', true);
    expect(unscoped.length).toBeGreaterThan(fx.expect.A.row_ids.length);
    expect(unscoped.some((r: any) => r.owner === 'B')).toBe(true);
  });

  it('exposure.page-bounds: a page past the last is empty; a huge size is capped to the largest listed size', () => {
    const p = fx.page_bounds;
    const sizes: number[] = fx.table.page_sizes;
    expect(p.huge_size_requested).toBeGreaterThan(Math.max(...sizes));
    expect(p.expect_size).toBe(Math.max(...sizes) > fx.expect.A.total ? fx.expect.A.total : Math.max(...sizes));
    expect(p.past_last_page).toBeGreaterThan(Math.ceil(fx.expect.A.total / fx.table.page_size));
    expect(p.expect_ids_past_last).toEqual([]);
    expect(p.expect_total_past_last).toBe(fx.expect.A.total);
    expect(p.expect_ids_huge_size.every((id: string) => fx.expect.A.row_ids.includes(id))).toBe(true);
  });

  it('exposure.hidden-col-not-sent: a role-gated column is absent from every channel for a role without it', () => {
    const h = fx.hidden_col;
    const col = fx.table.columns.find((c: any) => c.key === h.column);
    expect(col, 'gated column is in the spec').toBeDefined();
    expect(h.as_role).not.toBe(h.requires_role);
    expect(h.expect_columns_sent).not.toContain(h.column);
    expect(h.expect_channels_without_column).toEqual(['page', 'json', 'csv', 'facets']);
    expect(h.must_not_contain_values.length).toBeGreaterThan(0);
    for (const v of h.must_not_contain_values) expect(fx.rows.some((r: any) => String(r.cells[h.column].v) === String(v))).toBe(true);
  });

  it('exposure.view-replay: a view saved as A, opened as B, shows B rows only', () => {
    const v = fx.view_replay;
    expect(v.saved_as).toBe('A');
    expect(v.opened_as).toBe('B');
    expect(v.query).toBeTypeOf('string');
    const bIds = rowsFor('B').map((r: any) => r.id);
    expect(v.expect_ids.length).toBeGreaterThan(0);
    for (const id of v.expect_ids) expect(bIds).toContain(id);
    expect(v.expect_ids.some((id: string) => rowsFor('A').map((r: any) => r.id).includes(id))).toBe(false);
  });
});
