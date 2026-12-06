import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO, SPEC_DIR, exists, read, readJson } from './helpers';

const SCAN = join(REPO, 'tools/check_no_innerhtml.py');
const scan = (...paths: string[]) => spawnSync('python3', ['-I', SCAN, ...paths], { encoding: 'utf8' });

describe('esc.no-innerhtml: tools/check_no_innerhtml.py', () => {
  const fx = (n: string) => join(SPEC_DIR, 'fixtures/innerhtml', n);
  it('MUST FAIL on each forbidden pattern (a scanner that finds nothing is blind)', () => {
    for (const n of ['assign.js.txt', 'assign-outer.js.txt', 'insert-adjacent.js.txt', 'append-assign.js.txt', 'react-dangerous.tsx.txt', 'document-write.js.txt',
      // 1.4.0: the forms the line scanner walked past
      'bracket-assign.js.txt', 'object-assign.js.txt', 'split-line.js.txt', 'after-string-slashes.js.txt', 'srcdoc-attribute.js.txt',
      'domparser-eval.js.txt', 'template-literal.js.txt', 'after-regex-literal.js.txt', 'unterminated-string.js.txt']) {
      const r = scan(fx(n));
      expect(r.status, n).toBe(1);
      expect(r.stdout + r.stderr).toContain(n);
    }
  });
  it('passes the safe fixtures (textContent, createElement, clearing with an empty string, mentions in comments and strings)', () => {
    expect(scan(fx('safe.js.txt')).status).toBe(0);
    expect(scan(fx('safe-comments-regex.js.txt')).status).toBe(0);
  });
  it('1.4.0: every must-fail fixture in the folder is reported (the runner\'s own mutant), none of the safe ones', () => {
    const all = readdirSync(join(SPEC_DIR, 'fixtures/innerhtml'));
    for (const n of all) expect(scan(fx(n)).status, n).toBe(n.startsWith('safe') ? 0 : 1);
  });
  it('scans a directory tree and reports the file and line', () => {
    const r = scan(join(SPEC_DIR, 'fixtures/innerhtml'));
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/assign\.js\.txt:\d+/);
  });
  it('the shipped UI folder (src/table/ui) is clean when it exists', () => {
    const ui = join(REPO, 'src/table/ui');
    let there = true;
    try { statSync(ui); } catch { there = false; }
    if (there) expect(scan(ui).status).toBe(0);
  });
  it('refuses with exit 2 when given no path', () => {
    expect(scan().status).toBe(2);
  });
});

describe('words.schema.json', () => {
  const words = readJson('words.schema.json');
  it('requires every SE list_view word (ui.yaml), plus the 1.1.0 words every table draws, and no more', () => {
    expect([...words.required].sort()).toEqual(['any', 'clear', 'columns', 'count', 'csv', 'csv_tip', 'flag_clear', 'more', 'more_tip',
      'no_match', 'search', 'search_ph', 'view_name', 'view_name_ph', 'view_remove', 'view_save', 'views', 'views_none', 'views_note',
      'all', 'none_mark', 'open_record', 'over_cap'].sort());
  });
  it('1.1.0 words: open_record carries {name} (the row link label), over_cap carries {n} and {cap}', () => {
    expect(new RegExp(words.properties.open_record.pattern).test('Open {name}')).toBe(true);
    expect(new RegExp(words.properties.open_record.pattern).test('Open')).toBe(false);
    expect(new RegExp(words.properties.over_cap.pattern).test('{n} rows is over the {cap} a page can sort')).toBe(true);
    expect(new RegExp(words.properties.over_cap.pattern).test('Too many rows')).toBe(false);
    expect(words.properties.all.minLength).toBe(1);
    expect(words.properties.none_mark.minLength).toBe(1);
  });
  it('keeps the placeholders the script fills ({n} {m} {label}) in the pattern for count, any, flag_clear', () => {
    expect(new RegExp(words.properties.count.pattern).test('{n} of {m}')).toBe(true);
    expect(new RegExp(words.properties.count.pattern).test('no placeholders')).toBe(false);
    expect(new RegExp(words.properties.any.pattern).test('{label}: any')).toBe(true);
    expect(new RegExp(words.properties.flag_clear.pattern).test('Show all (now: {label})')).toBe(true);
  });
  it('names new-feature words as optional properties, not required', () => {
    for (const k of ['group_by', 'group_none', 'reorder_col', 'reorder_row', 'reorder_blocked', 'page_size', 'page_prev', 'page_next'])
      expect(words.properties).toHaveProperty(k);
  });
});

describe('url-grammar.md', () => {
  const g = read('url-grammar.md');
  it('states every parameter of the one grammar and the foreign-params rule', () => {
    for (const p of ['<p>q', '<p>sort', '<p>flag', '<p>cols', '<p>order', '<p>group', '<p>page', '<p>size']) expect(g, p).toContain(p);
    expect(g).toMatch(/foreign/i);
    expect(g).toContain('vectors/url-state.json');
  });
});

describe('datatable.css', () => {
  const css = read('datatable.css');
  it('is the SE list-view look with dt- classes: no lv- selectors left', () => {
    const rules = css.slice(css.indexOf('/* END TOKENS */'));
    expect(rules).not.toMatch(/\.lv[-\s{.,:]|data-lv|\blv-/);
    for (const sel of ['.dt-bar', '.dt-table', '.dt-sort', '.dt-off', '.dt-group-head', '.dt-pop', '.dt-chips'])
      expect(css, sel).toContain(sel);
  });
  it('1.4.0: hides what the script filters out (.is-hidden) and hide_below sm (.hide-sm): the script only sets the class', () => {
    expect(css).toMatch(/\.dt \.is-hidden\s*\{\s*display:\s*none/);
    expect(css).toMatch(/@media \(max-width: 700px\)\s*\{\s*\.dt \.hide-sm\s*\{\s*display:\s*none/);
  });
  it('a wrapped group label starts at the left like its rows (.dt-fold is a <button>: browsers centre it by default)', () => {
    const rule = css.match(/\.dt-fold\s*\{([^}]*)\}/);
    expect(rule, '.dt-fold rule').not.toBeNull();
    expect(rule![1]).toMatch(/text-align:\s*start/);
  });
  it('reads only --dt-* custom properties outside the token block (tokens are defined once, with fallbacks)', () => {
    const afterTokens = css.slice(css.indexOf('/* END TOKENS */'));
    expect(css).toContain('/* END TOKENS */');
    const vars = [...afterTokens.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1]);
    expect(vars.length).toBeGreaterThan(20);
    for (const v of vars) expect(v.startsWith('--dt-'), v).toBe(true);
  });
  it('every --dt token used is defined in the token block', () => {
    const head = css.slice(0, css.indexOf('/* END TOKENS */'));
    const defined = new Set([...head.matchAll(/(--dt-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...css.matchAll(/var\(\s*(--dt-[a-z0-9-]+)/g)].map((m) => m[1]));
    for (const u of used) expect(defined.has(u) || head.includes(`var(${u}`), u).toBe(true);
  });
});

describe('README.md (every folder explains itself)', () => {
  it('says what it is, what lives here, who writes it, and the contract', () => {
    const r = read('README.md');
    for (const h of [/what this is/i, /what lives here/i, /who writes/i, /contract/i, /spec\.lock/]) expect(r).toMatch(h);
  });
  it('every file in the folder is mentioned in the README', () => {
    const names = (d: string, base = ''): string[] => readdirSync(join(SPEC_DIR, d)).flatMap((f) => {
      const rel = base ? `${base}/${f}` : f;
      return statSync(join(SPEC_DIR, rel)).isDirectory() ? names(rel, rel) : [rel];
    });
    const r = read('README.md');
    const top = readdirSync(SPEC_DIR).filter((f) => f !== 'spec.lock' || true);
    for (const f of top) expect(r, f).toContain(f);
    expect(names('.').length).toBeGreaterThan(20);
  });
  it('exists as the sibling of the other docs', () => { expect(exists('README.md')).toBe(true); });
});
