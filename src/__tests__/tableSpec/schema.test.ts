import { describe, expect, it } from 'vitest';
import {
  SEMANTIC_GUARDS, checkCell, checkSpec, listJson, makeAjv, read, readJson, withoutKeyword,
} from './helpers';

const RESERVED = ['q', 'sort', 'dir', 'flag', 'cols', 'order', 'group', 'page', 'size', 'csv'];

describe('column-spec.schema.json', () => {
  it('is valid JSON Schema 2020-12 and compiles under ajv strict mode', () => {
    const ajv = makeAjv();
    expect(ajv.getSchema('https://fsdk.invalid/table/column-spec.schema.json')).toBeTypeOf('function');
    expect(readJson('column-spec.schema.json').$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  });

  it('keeps the spec snake_case (a builder must not "fix" it)', () => {
    const col = readJson('column-spec.schema.json').$defs.column.properties;
    for (const k of ['sort_key', 'first_dir', 'hidden_default', 'hide_below']) expect(col).toHaveProperty(k);
    const top = readJson('column-spec.schema.json').properties;
    for (const k of ['row_key', 'page_size', 'client_row_cap', 'default_sort']) expect(top).toHaveProperty(k);
  });

  it('reserves exactly the URL grammar keys as column keys', () => {
    const not = readJson('column-spec.schema.json').$defs.column.properties.key.not;
    expect([...not.enum].sort()).toEqual([...RESERVED].sort());
  });

  it('reserves media and a server group-by (no such type, group refused in server mode)', () => {
    const types = readJson('column-spec.schema.json').$defs.column.properties.type.enum;
    expect(types).toEqual(['text', 'link', 'badge', 'date', 'days', 'count', 'custom']);
    expect(types).not.toContain('media');
  });
});

describe('fixtures/specs: accepted specs', () => {
  const files = listJson('fixtures/specs');
  it('has at least the five shapes (minimal, compact, static, full server, two tables)', () => {
    for (const f of ['minimal.json', 'compact.json', 'static.json', 'full-server.json', 'two-tables.json'])
      expect(files).toContain(f);
  });
  for (const f of files) {
    it(`accepts ${f}`, () => {
      const spec = readJson('fixtures/specs', f);
      expect(checkSpec(spec)).toEqual([]);
    });
  }
});

describe('fixtures/bad-specs: every one rejected, for its stated reason', () => {
  const files = listJson('fixtures/bad-specs');
  it('covers at least these rules', () => {
    const need = [
      'duplicate-key', 'reserved-key-q', 'reserved-key-dir', 'reserved-key-csv', 'key-with-dot', 'key-with-quote',
      'unknown-type', 'media-type', 'custom-without-renderer', 'unknown-width', 'two-chips-columns', 'cls-quote',
      'cls-handler', 'cls-uppercase', 'reorder-rows-without-row-key', 'server-without-default-sort',
      'default-sort-unknown-key', 'group-in-server-mode', 'group-without-groupable', 'views-without-url-state',
      'static-with-search', 'unknown-feature', 'unknown-top-level', 'unknown-column-property', 'bad-mode',
      'page-size-zero', 'page-size-not-listed', 'row-cap-negative', 'table-id-dot', 'bad-first-dir', 'no-columns',
      'column-without-label', 'preset-unknown', 'words-missing-key', 'group-id-uppercase',
    ];
    for (const n of need) expect(files, `missing bad spec ${n}.json`).toContain(`${n}.json`);
  });
  for (const f of files) {
    const bad = readJson('fixtures/bad-specs', f);
    it(`${f}: has reason, guard, error_contains`, () => {
      expect(bad.reason, 'reason').toBeTypeOf('string');
      expect(bad.reason.length).toBeGreaterThan(10);
      expect(bad.guard).toMatch(/^(schema:\/|semantic:)/);
      expect(bad.error_contains).toBeTypeOf('string');
      expect(bad.spec).toBeTypeOf('object');
    });
    it(`${f}: rejected, and the error names the stated place`, () => {
      const errs = checkSpec(bad.spec);
      expect(errs.length, `accepted but must be rejected: ${bad.reason}`).toBeGreaterThan(0);
      expect(errs.join('\n')).toContain(bad.error_contains);
    });
    it(`${f}: depends on its guard (switch the guard off and it is accepted)`, () => {
      const [kind, ref] = [bad.guard.slice(0, bad.guard.indexOf(':')), bad.guard.slice(bad.guard.indexOf(':') + 1)];
      let errs: string[];
      if (kind === 'schema') errs = checkSpec(bad.spec, { schema: withoutKeyword(readJson('column-spec.schema.json'), ref) });
      else {
        expect(SEMANTIC_GUARDS as readonly string[]).toContain(ref);
        errs = checkSpec(bad.spec, { disable: [ref] });
      }
      expect(errs, 'a second guard also rejects it, or the guard pointer is wrong').toEqual([]);
    });
  }
});

describe('cells: url scheme and cls charset (esc.url-scheme, esc.cls-charset)', () => {
  const xss = readJson('fixtures/xss-cells.json');
  it('lists the attack strings the plan names', () => {
    const urls = xss.cells.map((c: any) => c.cell.url).filter(Boolean);
    for (const u of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', '//evil.example/x', 'JaVaScRiPt:alert(1)'])
      expect(urls).toContain(u);
    const texts = JSON.stringify(xss);
    expect(texts).toContain('<script>');
    expect(texts).toContain('"><img onerror=');
  });
  for (const c of readJson('fixtures/xss-cells.json').cells) {
    it(`cell ${c.id}: ${c.expect}`, () => {
      const errs = checkCell(c.cell);
      if (c.expect === 'reject') expect(errs.length, `accepted: ${c.why}`).toBeGreaterThan(0);
      else expect(errs).toEqual([]);
    });
  }
  it('the url pattern is what rejects them (guard off: every rejected url is accepted)', () => {
    const mutant = withoutKeyword(readJson('column-spec.schema.json'), '/$defs/cell/properties/url/pattern');
    for (const c of xss.cells.filter((x: any) => x.expect === 'reject' && x.cell.url !== undefined))
      expect(checkCell(c.cell, mutant), c.id).toEqual([]);
  });
  it('text that merely looks dangerous is data, not rejected (it is escaped at render)', () => {
    const c = xss.cells.find((x: any) => x.id === 'script-in-v');
    expect(c.expect).toBe('accept');
  });
});

describe('1.2.0: an optional group id (the group body anchor)', () => {
  const spec = (id?: string) => ({
    columns: [{ key: 'name', label: 'Name', type: 'link' }, { key: 's', label: 'S', type: 'badge', groupable: true }],
    groups: [{ key: 'open', label: 'Open', ...(id === undefined ? {} : { id }) }],
  });
  it('is optional and accepts [a-z][a-z0-9_-]*', () => {
    for (const id of [undefined, 'grp-open', 'a', 'a_b-9']) expect(checkSpec(spec(id)), String(id)).toEqual([]);
  });
  it('rejects uppercase, a leading digit, spaces and quotes', () => {
    for (const id of ['Open', '9a', 'a b', 'a"b', '', '-a']) expect(checkSpec(spec(id)).length, id).toBeGreaterThan(0);
  });
  it('VERSION is 1.3.0', () => { expect(read('VERSION').trim()).toBe('1.3.0'); });
});
