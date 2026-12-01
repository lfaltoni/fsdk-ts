import { describe, expect, it } from 'vitest';
import { checkSpec, readJson } from './helpers';

describe('data fixtures carry specs the schema accepts, and expectations that follow the vectors', () => {
  it('rows-basic.json: its table is an accepted spec; every cell key is a column; every row has an id', () => {
    const fx = readJson('fixtures/rows-basic.json');
    expect(checkSpec(fx.table)).toEqual([]);
    const keys = fx.table.columns.map((c: any) => c.key);
    for (const r of fx.rows) {
      expect(typeof r.id).toBe('string');
      for (const k of Object.keys(r.cells)) expect(keys).toContain(k);
    }
    expect(new Set(fx.rows.map((r: any) => r.id)).size).toBe(fx.rows.length);
  });

  it('rows-basic.json: the expected orders are what the sort strings give (9 < 10 < 100, empties last both ways)', () => {
    const fx = readJson('fixtures/rows-basic.json');
    const sortStr = (col: string, r: any): string => {
      const v = r.cells[col].v;
      if (col === 'bookings') return v == null ? '' : String(v);
      return v ? String(v).slice(0, 10) : '';
    };
    const order = (col: string, dir: number) =>
      fx.rows.map((r: any, i: number) => ({ id: r.id, s: sortStr(col, r), i })).sort((a: any, b: any) => {
        if (a.s === '' && b.s !== '') return 1;
        if (b.s === '' && a.s !== '') return -1;
        const na = Number(a.s), nb = Number(b.s);
        const c = a.s !== '' && b.s !== '' && !isNaN(na) && !isNaN(nb) ? na - nb : a.s.localeCompare(b.s, undefined, { numeric: true });
        return c ? c * dir : a.i - b.i;
      }).map((x: any) => x.id);
    for (const col of ['bookings', 'joined']) for (const [name, dir] of [['asc', 1], ['desc', -1]] as const)
      expect(fx.expect.order[col][name], `${col} ${name}`).toEqual(order(col, dir));
  });

  it('rows-basic.json: chip counts and groups add up, and the wrong-behaviour rows are present', () => {
    const fx = readJson('fixtures/rows-basic.json');
    const n = fx.rows.length;
    expect(Object.values(fx.expect.chip_counts.status).reduce((a: any, b: any) => a + b, 0)).toBe(n);
    expect(Object.values(fx.expect.group_by_status).flat().length).toBe(n);
    const names = fx.rows.map((r: any) => r.cells.name.v);
    expect(names.some((x: string) => x.includes('%'))).toBe(true);        // esc.like
    expect(names.some((x: string) => x.includes('_'))).toBe(true);        // esc.like
    expect(names.some((x: string) => x.startsWith('='))).toBe(true);      // esc.csv-formula
    expect(fx.rows.some((r: any) => r.cells.bookings.v === null)).toBe(true);  // empty last
    expect(fx.rows.some((r: any) => r.cells.notes === 'secret-note')).toBe(true);   // hidden column's word
  });

  it('two-tenant.json: its table is an accepted spec in server mode', () => {
    const fx = readJson('fixtures/two-tenant.json');
    expect(checkSpec(fx.table)).toEqual([]);
    expect(fx.table.mode).toBe('server');
  });

  it('xss-cells.json bad_cls: the schema pattern agrees with every verdict', () => {
    const pattern = new RegExp(readJson('column-spec.schema.json').$defs.column.properties.cls.pattern);
    for (const c of readJson('fixtures/xss-cells.json').bad_cls) expect(pattern.test(c.cls) === (c.expect === 'accept'), c.id).toBe(true);
  });
});
