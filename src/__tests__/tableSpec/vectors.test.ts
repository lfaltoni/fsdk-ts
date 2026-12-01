import { describe, expect, it } from 'vitest';
import { checkCell, readJson } from './helpers';
import { compare, csvCell, likeEscape, resolveSort } from './refs';

const cases = (name: string): any[] => readJson('vectors', `${name}.json`).cases;
const ids = (name: string) => cases(name).map((c) => c.id);

describe('vectors checked against their reference', () => {
  it('csv-cell: every case equals SE csvCell, formulas get a leading quote (esc.csv-formula)', () => {
    for (const c of cases('csv-cell')) expect(csvCell(c.input.text), c.id).toBe(c.expect);
    for (const lead of ['=', '+', '-', '@'])
      expect(cases('csv-cell').some((c) => c.input.text.startsWith(lead) && c.expect.replace(/^"/, '').startsWith("'")), lead).toBe(true);
    expect(cases('csv-cell').some((c) => /^[\t\r]/.test(c.input.text) && c.expect.includes("'="))).toBe(true);
  });
  it('csv-cell: a plain negative number is not a formula', () => {
    expect(cases('csv-cell').find((c) => c.input.text === '-5')?.expect).toBe('-5');
  });

  it('compare: 9 < 10 < 100, empty last in both directions, ties fall back to page order', () => {
    for (const c of cases('compare')) {
      const { a, b, dir, ai, bi } = c.input;
      expect(compare(a, b, dir, ai, bi), c.id).toBe(c.expect);
    }
    const need = ['9-lt-10', '10-lt-100', 'empty-last-asc', 'empty-last-desc', 'tie-page-order'];
    for (const n of need) expect(ids('compare'), n).toContain(n);
  });

  it('like-escape: %, _ and backslash are literal (esc.like)', () => {
    for (const c of cases('like-escape')) expect(likeEscape(c.input.term), c.id).toBe(c.expect);
    for (const n of ['percent', 'underscore', 'backslash', 'plain']) expect(ids('like-escape')).toContain(n);
  });

  it('sort-whitelist: unknown or injected sort falls back to the default key AND direction', () => {
    for (const c of cases('sort-whitelist')) {
      const { param, whitelist, default: def } = c.input;
      expect(resolveSort(param, whitelist, def), c.id).toEqual(c.expect);
    }
    for (const n of ['unknown-key', 'unknown-key-desc-prefix', 'injected-order-by', 'empty', 'valid-desc'])
      expect(ids('sort-whitelist')).toContain(n);
    const dropped = cases('sort-whitelist').find((c) => c.id === 'unknown-key-desc-prefix');
    expect(dropped.expect).toEqual({ key: dropped.input.default.key, dir: dropped.input.default.dir });
  });

  it('url-scheme: every case agrees with the schema pattern the cell url uses (esc.url-scheme)', () => {
    for (const c of cases('url-scheme')) {
      const errs = checkCell({ v: 'x', url: c.input.url });
      expect(errs.length === 0, `${c.id} (${c.input.url})`).toBe(c.expect.ok);
    }
    for (const n of ['javascript', 'javascript-mixed-case', 'data', 'protocol-relative', 'backslash-host', 'relative', 'https', 'http-upper', 'relative-with-colon-in-query', 'tab-in-scheme', 'mailto', 'tel', 'mailto-upper', 'mailto-space', 'mailtox', 'vbscript-mixed'])
      expect(ids('url-scheme'), n).toContain(n);
  });

  it('cls-charset: every case agrees with the schema pattern (esc.cls-charset)', () => {
    for (const c of cases('cls-charset')) {
      const pattern = new RegExp(readJson('column-spec.schema.json').$defs.column.properties.cls.pattern);
      expect(pattern.test(c.input.cls), `${c.id} (${JSON.stringify(c.input.cls)})`).toBe(c.expect.ok);
    }
    for (const n of ['plain', 'num', 'quote', 'lt', 'handler', 'uppercase', 'empty']) expect(ids('cls-charset')).toContain(n);
  });
});

describe('vectors checked for content (no shipped implementation to run yet; WP5 runs them)', () => {
  it('normalize-cell: numbers as numbers, ISO dates by first 10 chars, text lowercased, empty last either way', () => {
    const c = cases('normalize-cell');
    for (const n of ['count-number', 'count-none', 'date-iso-datetime', 'date-raw', 'text-lower', 'badge-label-sort', 'days-none', 'fs-dedupe', 'plain-int-value'])
      expect(c.map((x) => x.id), n).toContain(n);
    expect(c.find((x) => x.id === 'count-number').expect.sort).toBe(7);
    expect(c.find((x) => x.id === 'date-iso-datetime').expect.sort).toBe('2026-03-04');
    expect(c.find((x) => x.id === 'count-none').expect.sort).toBe('');
  });
  it('option-order: badge values by the ui order, unknown ones after by count; other columns by count then label', () => {
    for (const n of ['badge-ui-order', 'badge-unknown-after', 'text-by-count-then-label']) expect(ids('option-order')).toContain(n);
  });
  it('shown-cols: hidden_default off, +key shows, -key hides, first column always shows, unknown ignored', () => {
    for (const n of ['defaults', 'show-hidden', 'hide-shown', 'first-column-cannot-hide', 'unknown-ignored', 'empty-param']) expect(ids('shown-cols')).toContain(n);
  });
  it('url-state: stale sort ignored, foreign params kept, two tables with prefixes, page dropped on sort', () => {
    for (const n of ['parse-sort-desc', 'parse-stale-sort-ignored', 'parse-filter-and-chip', 'parse-prefixed-table', 'parse-all-params',
      'write-keeps-foreign', 'write-keeps-repeated-foreign', 'write-replaces-own', 'write-other-table-untouched', 'write-sort-drops-page', 'write-defaults-omitted', 'parse-size-not-listed-ignored'])
      expect(ids('url-state'), n).toContain(n);
  });
  it('url-state: only the table\'s own params are rewritten', () => {
    const w = cases('url-state').find((c) => c.id === 'write-other-table-untouched');
    expect(w.input.search).toContain('b.sort=');
    expect(w.expect.search).toContain('b.sort=');
  });
});
