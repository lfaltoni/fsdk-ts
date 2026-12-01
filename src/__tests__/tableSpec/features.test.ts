import { describe, expect, it } from 'vitest';
import { exists, listJson, readJson } from './helpers';

const SWITCHES = ['sort', 'search', 'filters', 'chips', 'columns', 'reorder_cols', 'reorder_rows', 'group', 'csv', 'views',
  'url_state', 'paging', 'empty'];
const ESC = ['esc.autoescape', 'esc.url-scheme', 'esc.cls-charset', 'esc.no-innerhtml', 'esc.csv-formula', 'esc.like', 'esc.attr-name'];
const EXPOSURE = ['exposure.page-scope', 'exposure.json-scope', 'exposure.csv-scope', 'exposure.facet-scope',
  'exposure.page-bounds', 'exposure.hidden-col-not-sent', 'exposure.view-replay'];
const BEHAVIOUR = ['behaviour.numeric-order', 'behaviour.empty-last', 'behaviour.injected-sort', 'behaviour.stale-link',
  'behaviour.hidden-col-not-searched', 'behaviour.foreign-params', 'behaviour.two-tables', 'behaviour.search-all-words',
  'behaviour.sentinel-words', 'behaviour.over-cap', 'behaviour.reset-paths', 'behaviour.odd-sort-param', 'behaviour.filtered-rows-hidden', 'behaviour.csv-column-off',
  'behaviour.searchable-off', 'behaviour.views-foreign-params', 'behaviour.swap-reapplies', 'behaviour.row-noclick'];

const features = readJson('features.json');
const entries: any[] = features.entries;
const byId = new Map(entries.map((e) => [e.id, e]));

describe('features.json', () => {
  it('has one entry per section 3 switch, esc row, exposure row and wrong-behaviour fixture, no duplicates', () => {
    expect(byId.size).toBe(entries.length);
    for (const id of [...SWITCHES.map((s) => `switch.${s}`), ...ESC, ...EXPOSURE, ...BEHAVIOUR])
      expect(byId.has(id), `missing ${id}`).toBe(true);
    expect(entries.length).toBe(SWITCHES.length + ESC.length + EXPOSURE.length + BEHAVIOUR.length);
  });

  it('every entry has the declared shape', () => {
    for (const e of entries) {
      expect(e.id, 'id').toMatch(/^(switch|esc|exposure|behaviour)\.[a-z_-]+$/);
      expect(['switch', 'esc', 'exposure', 'behaviour']).toContain(e.kind);
      expect(e.id.startsWith(e.kind + '.')).toBe(true);
      expect(Array.isArray(e.applies_to) && e.applies_to.length > 0, `${e.id} applies_to`).toBe(true);
      for (const a of e.applies_to) expect(['client', 'server', 'static']).toContain(a);
      expect(Array.isArray(e.needs), `${e.id} needs`).toBe(true);
      expect(Array.isArray(e.vectors), `${e.id} vectors`).toBe(true);
      expect(Array.isArray(e.steps) && e.steps.length > 0, `${e.id} steps`).toBe(true);
      for (const s of e.steps) expect(s.do, `${e.id} step.do`).toBeTypeOf('string');
      expect(e.expect, `${e.id} expect`).toBeTypeOf('string');
      expect(e.must_fail?.name, `${e.id} must_fail.name`).toMatch(/^[a-z][a-z0-9_.:-]+$/);
      expect(e.must_fail?.how, `${e.id} must_fail.how`).toBeTypeOf('string');
    }
  });

  it('every switch entry has a switch-off mutant naming its switch', () => {
    for (const s of SWITCHES) {
      const e = byId.get(`switch.${s}`);
      expect(e.must_fail.name).toBe(`mutant:${s}-off`);
      expect(e.switch).toBe(s);
    }
  });

  it('1.1.0: switch.empty drives both states (an empty list, and a list a search emptied, which offers clear)', () => {
    const reads = byId.get('switch.empty').steps.filter((s: any) => s.do === 'read' && s.what === 'empty_state');
    expect(reads.map((s: any) => s.state)).toEqual(['empty', 'no_match']);
  });

  it('1.1.0: switch.sort reads the order after each of its three clicks (first_dir, the other way, page order)', () => {
    const steps = byId.get('switch.sort').steps.map((s: any) => s.do);
    expect(steps).toEqual(['load', 'click', 'read', 'click', 'read', 'click', 'read']);
  });

  it('1.1.0: exposure.view-replay saves a non-empty view as A and reads the visible rows as B', () => {
    const steps = byId.get('exposure.view-replay').steps;
    expect(steps[0].url).toBe('?' + readJson('fixtures/two-tenant.json').view_replay.query);
    expect(steps.at(-1)).toMatchObject({ do: 'read', what: 'row_ids', scope: 'visible' });
  });

  it('1.1.0: SE LV-01 (reset paths) and odd ?sort= values are rows with their mutants', () => {
    expect(byId.get('behaviour.reset-paths').must_fail.name).toBe('mutant:reset-keeps-empty-filter');
    const targets = byId.get('behaviour.reset-paths').steps.map((s: any) => s.target).filter(Boolean);
    expect(targets).toEqual(expect.arrayContaining(['chip[status=]', 'filter[owner]', 'clear']));
    const urls = byId.get('behaviour.odd-sort-param').steps.filter((s: any) => s.do === 'load').map((s: any) => new URLSearchParams(s.url).get('sort'));
    expect(urls).toEqual(['nope', '"', ']', '-', 'a b', '__proto__']);
    expect(byId.get('behaviour.odd-sort-param').must_fail.name).toBe('mutant:odd-sort-throws');
  });

  it('1.1.0: sentinel words and over-cap rows name their mutants', () => {
    expect(byId.get('behaviour.sentinel-words').must_fail.name).toBe('mutant:english-in-script');
    expect(byId.get('behaviour.over-cap').must_fail.name).toBe('mutant:over-cap-truncates');
  });

  it('every entry that needs a fixture or vector points at a file that exists', () => {
    for (const e of entries) {
      for (const n of e.needs) expect(exists(n), `${e.id} needs ${n}`).toBe(true);
      for (const v of e.vectors) expect(exists('vectors', `${v}.json`), `${e.id} vector ${v}`).toBe(true);
    }
  });

  it('every esc and exposure row has a vector or a fixture (and a named must-fail)', () => {
    for (const e of entries.filter((x) => x.kind === 'esc' || x.kind === 'exposure'))
      expect(e.vectors.length + e.needs.length, e.id).toBeGreaterThan(0);
  });

  it('records where a section-11 answer may change a behaviour', () => {
    expect(byId.get('switch.paging')).toBeDefined();
    const csv = byId.get('switch.csv');
    expect(csv.$comment).toMatch(/over_cap|csvFn/);
    const cap = entries.filter((e) => e.$comment && /over_cap\.prod/.test(e.$comment));
    expect(cap.length, 'one entry states the over_cap.prod decision').toBeGreaterThan(0);
  });
});

describe('vectors', () => {
  const files = listJson('vectors');
  it('has the ten files section 7b names, and attr-name (1.4.0)', () => {
    for (const f of ['normalize-cell', 'compare', 'option-order', 'shown-cols', 'url-state', 'csv-cell', 'sort-whitelist',
      'like-escape', 'url-scheme', 'cls-charset', 'attr-name'])
      expect(files).toContain(`${f}.json`);
  });
  it('each file is {vector, cases[{id, covers, input, expect}]} with unique case ids, covering known entries', () => {
    for (const f of files) {
      const v = readJson('vectors', f);
      expect(v.vector, f).toBe(f.replace('.json', ''));
      expect(v.cases.length, `${f} has cases`).toBeGreaterThan(0);
      const ids = new Set<string>();
      for (const c of v.cases) {
        expect(c.id, `${f} case id`).toBeTypeOf('string');
        expect(ids.has(c.id), `${f} duplicate case ${c.id}`).toBe(false);
        ids.add(c.id);
        expect(byId.has(c.covers), `${f}/${c.id} covers unknown ${c.covers}`).toBe(true);
        expect('input' in c && 'expect' in c, `${f}/${c.id} input+expect`).toBe(true);
      }
    }
  });
  it('every entry that lists a vector file has at least one case covering it in that file', () => {
    for (const e of entries)
      for (const v of e.vectors) {
        const cases = readJson('vectors', `${v}.json`).cases;
        expect(cases.some((c: any) => c.covers === e.id), `${e.id} has no case in ${v}.json`).toBe(true);
      }
  });
  it('every case is reachable: its file is listed by the entry it covers', () => {
    for (const f of files) {
      const name = f.replace('.json', '');
      for (const c of readJson('vectors', f).cases)
        expect(byId.get(c.covers).vectors, `${f}/${c.id}: ${c.covers} does not list ${name}`).toContain(name);
    }
  });
});
