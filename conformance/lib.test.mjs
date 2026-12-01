// Unit tests for the conformance runner's pure core (conformance/lib.mjs). The browser drive itself is proven end to end by
// each half's harness test (foundation-sdk tests/test_ui/test_conformance_browser.py; fsdk-ts's React harness in WP6).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SPEC_DIR, checkParams, chromeLeftovers, compareSort, csvRecords, expectedVisible, harnessUrl, hasInteraction, isSorted,
  judge, loadSpec, mutantPlan, planRun, sortDirAfter, switchesOf,
} from './lib.mjs';

const spec = loadSpec(SPEC_DIR);
const byId = new Map(spec.features.entries.map((e) => [e.id, e]));
const CAPS = {
  impl: 'test', modes: ['client'],
  pending: { 'switch.reorder_cols': 'WP7', 'switch.reorder_rows': 'WP7', 'switch.group': 'WP7', 'switch.paging': 'WP7' },
  mutants: ['sort-off', 'search-off', 'filters-off', 'chips-off', 'columns-off', 'csv-off', 'views-off', 'url_state-off', 'empty-off',
    'no-script', 'autoescape-off', 'url-scheme-allow-all', 'cls-charset-off', 'innerhtml-fixture', 'csv-guard-off', 'unscoped',
    'hidden-col-sent', 'sort-as-text', 'empty-first', 'stale-sort-applied', 'search-all-columns', 'foreign-dropped', 'prefix-ignored',
    'search-any-word', 'english-in-script', 'over-cap-truncates', 'reset-keeps-empty-filter', 'odd-sort-throws',
    'attr-name-off', 'hidden-css-off', 'csv-flag-ignored', 'searchable-ignored', 'views-own-by-dot', 'swap-inside-ignored', 'noclick-ignored'],
  mutant_na: { 'view-carries-scope': 'client page holds one scope; WP8 builds the server-mode mutant' },
};

describe('reference comparator', () => {
  const cases = JSON.parse(readFileSync(join(SPEC_DIR, 'vectors', 'compare.json'), 'utf8')).cases;
  it.each(cases.map((c) => [c.id, c]))('matches vectors/compare.json: %s', (_id, c) => {
    expect(Math.sign(compareSort(c.input.a, c.input.b, c.input.dir, c.input.ai, c.input.bi))).toBe(c.expect);
  });
  it('isSorted: 9 < 10 < 100 numeric, empty last both ways; MUST FAIL on text order', () => {
    expect(isSorted(['9', '10', '100', ''], 1)).toBe(true);
    expect(isSorted(['100', '10', '9', ''], -1)).toBe(true);
    expect(isSorted(['10', '100', '9'], 1)).toBe(false);
    expect(isSorted(['', '9', '10'], 1)).toBe(false);
  });
  it('sortDirAfter: first click is the column first_dir, then the other way, then the page order', () => {
    expect([1, 2, 3, 4].map((n) => sortDirAfter(n, 'asc'))).toEqual(['asc', 'desc', null, 'asc']);
    expect([1, 2, 3].map((n) => sortDirAfter(n, 'desc'))).toEqual(['desc', 'asc', null]);
  });
});

describe('plan', () => {
  it('switchesOf reads the switches an entry drives from its steps', () => {
    expect([...switchesOf(byId.get('switch.views'))].sort()).toEqual(['search', 'url_state', 'views']);
    expect([...switchesOf(byId.get('switch.sort'))]).toEqual(['sort']);
    expect([...switchesOf(byId.get('esc.autoescape'))]).toEqual([]);
  });
  it('switchesOf also reads the load URL (grammar params and column filters) and chip_counts reads', () => {
    const cols = (fx) => spec.json(fx).table.columns;
    expect([...switchesOf(byId.get('switch.url_state'), cols)].sort()).toEqual(['chips', 'sort', 'url_state']);
    expect([...switchesOf(byId.get('exposure.view-replay'), cols)].sort()).toEqual(['chips', 'sort', 'url_state', 'views']);
    expect(switchesOf(byId.get('exposure.facet-scope'), cols).has('chips')).toBe(true);
    expect(switchesOf(byId.get('behaviour.foreign-params'), cols).has('filters')).toBe(false);   // utm, tag: foreign
  });
  it('hasInteraction: a render-only entry has none', () => {
    expect(hasInteraction(byId.get('esc.autoescape'))).toBe(false);
    expect(hasInteraction(byId.get('switch.chips'))).toBe(true);
  });
  it('every entry is run, pending (with a WP) or n/a by mode', () => {
    const p = planRun(spec.features.entries, CAPS);
    expect(p.errors).toEqual([]);
    const st = Object.fromEntries(p.items.map((i) => [i.id, i.status]));
    expect(st['switch.sort']).toBe('run');
    expect(st['switch.paging']).toBe('pending');
    expect(st['esc.like']).toBe('n/a');               // server only
    expect(st['behaviour.injected-sort']).toBe('n/a');
  });
  it('MUST FAIL: a pending entry without a WP reason, or an unknown pending id, is a plan error', () => {
    expect(planRun(spec.features.entries, { ...CAPS, pending: { 'switch.paging': 'later' } }).errors.join()).toMatch(/switch\.paging/);
    expect(planRun(spec.features.entries, { ...CAPS, pending: { 'switch.nope': 'WP7' } }).errors.join()).toMatch(/switch\.nope/);
  });
  it('mutant plan: a switch-off mutant must fail its entry and pass every runnable entry that does not drive that switch', () => {
    const p = planRun(spec.features.entries, CAPS);
    const m = mutantPlan(spec.features.entries, p, CAPS);
    expect(m.errors).toEqual([]);
    const sortOff = m.mutants.find((x) => x.mutant === 'sort-off');
    expect(sortOff.mustFail).toEqual(['switch.sort']);
    expect(sortOff.mustPass).toContain('switch.search');
    expect(sortOff.mustPass).not.toContain('behaviour.numeric-order');   // drives sort too: neither asserted
    const unscoped = m.mutants.find((x) => x.mutant === 'unscoped');
    expect(unscoped.mustFail.sort()).toEqual(['exposure.csv-scope', 'exposure.facet-scope', 'exposure.page-scope']);
    const none = m.mutants.find((x) => x.mutant === 'no-script');
    expect(none.mustFail).toContain('switch.chips');
    expect(none.mustFail).not.toContain('esc.autoescape');
    expect(m.na.map((x) => x.mutant)).toEqual(['view-carries-scope']);
  });
  it('1.4.0: every new entry names the mutant that must fail it; dropping the CSS mutant is a blind drive', () => {
    const want = { 'esc.attr-name': 'attr-name-off', 'behaviour.filtered-rows-hidden': 'hidden-css-off', 'behaviour.csv-column-off': 'csv-flag-ignored',
      'behaviour.searchable-off': 'searchable-ignored', 'behaviour.views-foreign-params': 'views-own-by-dot',
      'behaviour.swap-reapplies': 'swap-inside-ignored', 'behaviour.row-noclick': 'noclick-ignored' };
    for (const [id, m] of Object.entries(want)) expect(byId.get(id).must_fail.name, id).toBe(`mutant:${m}`);
    const p = planRun(spec.features.entries, CAPS);
    const m = mutantPlan(spec.features.entries, p, { ...CAPS, mutants: CAPS.mutants.filter((x) => x !== 'hidden-css-off') });
    expect(m.errors.join()).toMatch(/hidden-css-off/);
  });
  it('MUST FAIL: a mutant the harness does not offer (and does not excuse) is a blind drive', () => {
    const p = planRun(spec.features.entries, CAPS);
    const m = mutantPlan(spec.features.entries, p, { ...CAPS, mutants: CAPS.mutants.filter((x) => x !== 'chips-off') });
    expect(m.errors.join()).toMatch(/chips-off/);
  });
  it('judge: a mutant whose entry still passes fails the suite; a must-pass entry that fails does too', () => {
    const plan = { mutant: 'sort-off', mustFail: ['switch.sort'], mustPass: ['switch.search'] };
    expect(judge([plan], { 'sort-off': { 'switch.sort': false, 'switch.search': true } })).toEqual([]);
    expect(judge([plan], { 'sort-off': { 'switch.sort': true, 'switch.search': true } })[0]).toMatch(/blind/);
    expect(judge([plan], { 'sort-off': { 'switch.sort': false, 'switch.search': false } })[0]).toMatch(/switch\.search/);
  });
});

describe('expectations', () => {
  const rows = [
    { id: 'r1', cells: { name: { text: 'Acme Corp', f: 'Acme Corp' }, owner: { text: 'ann', f: 'ann' }, notes: { text: 'secret', off: true } } },
    { id: 'r2', cells: { name: { text: 'Beta', f: 'Beta' }, owner: { text: 'bob', f: 'bob', fs: ['bob', 'ann'] }, notes: { text: '', off: true } } },
  ];
  it('expectedVisible: every word in the shown cells; a filter matches f or any fs value; hidden cells are not searched', () => {
    expect(expectedVisible(rows, { q: 'acme ann', filters: {} })).toEqual(['r1']);
    expect(expectedVisible(rows, { q: '', filters: { owner: 'ann' } })).toEqual(['r1', 'r2']);
    expect(expectedVisible(rows, { q: 'secret', filters: {} })).toEqual([]);
  });
  it('checkParams: foreign params kept in order (repeats too), own params set, others absent', () => {
    expect(checkParams('?utm=1&tag=a&tag=b&status=open', { have: [['status', 'open']], foreign: [['utm', '1'], ['tag', 'a'], ['tag', 'b']], lack: ['sort'] })).toEqual([]);
    expect(checkParams('?status=open&tag=b', { have: [], foreign: [['tag', 'a'], ['tag', 'b']], lack: [] }).length).toBeGreaterThan(0);
    expect(checkParams('?sort=x', { have: [], foreign: [], lack: ['sort'] })[0]).toMatch(/sort/);
  });
  it('chromeLeftovers: sentinels, digits and data strings are fine; a stray English word is reported', () => {
    expect(chromeLeftovers(['«count» 3 5', '«any» Owner', 'open 3'], ['Owner', 'open'])).toEqual([]);
    expect(chromeLeftovers(['3 of 5'], [])).toEqual(['of']);
  });
  it('csvRecords: quoted fields with commas, quotes and CRLF', () => {
    expect(csvRecords('Name,Note\r\n"a,b","say ""hi"""\r\nc,\r\n')).toEqual([['Name', 'Note'], ['a,b', 'say "hi"'], ['c', '']]);
  });
  it('harnessUrl: harness params are h.-prefixed (foreign to every table); table params pass through', () => {
    const u = harnessUrl('http://127.0.0.1:9/', { fixture: 'fixtures/rows-basic.json', mutant: 'sort-off', url: '?sort=-name&utm=1' });
    const sp = new URL(u).searchParams;
    expect(new URL(u).pathname).toBe('/table');
    expect(sp.get('h.fixture')).toBe('fixtures/rows-basic.json');
    expect(sp.get('h.mutant')).toBe('sort-off');
    expect(sp.get('sort')).toBe('-name');
    expect(sp.get('utm')).toBe('1');
  });
});
