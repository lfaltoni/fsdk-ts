// The conformance runner's pure core (TABLE-PLAN §6): what to run, which mutants must fail, and the reference
// expectations a drive compares the page against. No browser here; conformance/drive.mjs does the driving.
// Tested by conformance/lib.test.mjs (vitest). Node only, no dependencies.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPEC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'table', 'spec');
export const SWITCHES = ['sort', 'search', 'filters', 'chips', 'columns', 'reorder_cols', 'reorder_rows', 'group', 'csv', 'views',
  'url_state', 'paging', 'empty'];
const INTERACTIONS = new Set(['click', 'type', 'select', 'toggle', 'key', 'save_view', 'open_view']);

// The spec folder as data: features.json, VERSION, and a JSON reader for fixtures and vectors.
export function loadSpec(dir = SPEC_DIR) {
  const json = (rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));
  return { dir, json, features: json('features.json'), version: readFileSync(join(dir, 'VERSION'), 'utf8').trim(),
    lock: json('spec.lock') };
}

// ---- reference ordering (golden cases: vectors/compare.json) --------------------------------------------------------
// a, b: the cells' sort strings (data-s); ai, bi: page order (data-i). Empty last in both directions; numbers as numbers;
// text with numeric collation; ties keep the page order.
export function compareSort(a, b, dir, ai = 0, bi = 0) {
  const x = a ?? '', y = b ?? '';
  if (x === '' && y !== '') return 1;
  if (y === '' && x !== '') return -1;
  const nx = Number(x), ny = Number(y);
  const c = x !== '' && y !== '' && !Number.isNaN(nx) && !Number.isNaN(ny) ? nx - ny : x.localeCompare(y, undefined, { numeric: true });
  if (c) return Math.sign(c) * dir;
  return Math.sign(ai - bi);
}
export const isSorted = (values, dir) => values.every((v, i) => i === 0 || compareSort(values[i - 1], v, dir) <= 0);
// The sort a header shows after n clicks: its first_dir, then the other way, then none (page order), then again.
export function sortDirAfter(n, firstDir = 'asc') {
  const other = firstDir === 'asc' ? 'desc' : 'asc';
  return [null, firstDir, other][n % 3];
}

// ---- the plan ---------------------------------------------------------------------------------------------------------
const stripPrefix = (t) => String(t || '').replace(/^[a-z0-9_-]+:/, '');
const GRAMMAR_SWITCH = { q: 'search', sort: 'sort', cols: 'columns', order: 'reorder_cols', group: 'group', page: 'paging', size: 'paging' };
// The switches an entry's steps drive (a switch-off mutant may break exactly these entries), including the state its load
// URL names: a grammar param (sort=, q=, cols= ...) or a column filter (chips or select; columnsOf(fixture) says which).
export function switchesOf(entry, columnsOf = null) {
  const out = new Set();
  for (const s of entry.steps || []) {
    if (s.do === 'load' && s.url) {
      const cols = columnsOf && s.fixture ? columnsOf(s.fixture) : [];
      for (const [k] of new URLSearchParams(s.url)) {
        const c = cols.find((x) => x.key === k);
        if (GRAMMAR_SWITCH[k]) out.add(GRAMMAR_SWITCH[k]);
        else if (c && c.chips) out.add('chips');
        else if (c && c.filterable) out.add('filters');
      }
    }
    const t = stripPrefix(s.target);
    if (s.do === 'click' && t.startsWith('th[')) out.add('sort');
    else if (s.do === 'click' && t.startsWith('chip[')) out.add('chips');
    else if (s.do === 'click' && t === 'csv') out.add('csv');
    else if (s.do === 'click' && t.startsWith('page-')) out.add('paging');
    else if (s.do === 'type' && t === 'search') out.add('search');
    else if (s.do === 'select' && t.startsWith('filter[')) out.add('filters');
    else if (s.do === 'select' && t === 'group-by') out.add('group');
    else if (s.do === 'toggle' && t.startsWith('column[')) out.add('columns');
    else if (s.do === 'key' && t.startsWith('th[')) out.add('reorder_cols');
    else if (s.do === 'key' && t.startsWith('row[')) out.add('reorder_rows');
    else if (s.do === 'save_view' || s.do === 'open_view') out.add('views');
    if (s.do === 'reload' || (s.do === 'read' && (s.what === 'url' || s.what === 'url_param')) || (s.do === 'load' && s.url)) out.add('url_state');
    if (s.do === 'read' && s.what === 'empty_state') out.add('empty');
    if (s.do === 'read' && s.what === 'csv') out.add('csv');
    if (s.do === 'read' && s.what === 'chip_counts') out.add('chips');
  }
  return out;
}
export const hasInteraction = (entry) => (entry.steps || []).some((s) => INTERACTIONS.has(s.do));
const mutantOf = (entry) => String(entry.must_fail?.name || '').replace(/^mutant:/, '');

// caps (the harness's /capabilities): {modes, pending: {id: reason naming a WP}, mutants: [names], mutant_na: {name: reason}}.
// Every entry is 'run', 'pending' (not built yet, the reason names the WP that builds it) or 'n/a' (no mode it applies to).
export function planRun(entries, caps) {
  const errors = [], ids = new Set(entries.map((e) => e.id)), pending = caps.pending || {};
  for (const [id, why] of Object.entries(pending)) {
    if (!ids.has(id)) errors.push(`pending names ${id}, which is no features.json entry`);
    else if (!/\bWP\d+\b/.test(String(why))) errors.push(`pending ${id}: the reason must name the WP that builds it (got ${JSON.stringify(why)})`);
  }
  const items = entries.map((e) => {
    if (!(e.applies_to || []).some((m) => (caps.modes || []).includes(m)))
      return { id: e.id, status: 'n/a', reason: `applies to ${e.applies_to.join('/')}; this harness offers ${(caps.modes || []).join('/')}` };
    if (pending[e.id]) return { id: e.id, status: 'pending', reason: pending[e.id] };
    return { id: e.id, status: 'run' };
  });
  return { items, errors };
}

// Which mutants to run and what each must do. A mutant the harness neither offers nor excuses (mutant_na, with a reason)
// is an error: an entry without a failing mutant is a blind drive. 'no-script' (the global mutant: a script that does
// nothing) must fail every runnable entry that interacts with the page.
export function mutantPlan(entries, plan, caps, columnsOf = null) {
  const runnable = entries.filter((e) => plan.items.find((i) => i.id === e.id)?.status === 'run');
  const offered = new Set(caps.mutants || []), na = caps.mutant_na || {}, errors = [], mutants = [], excused = [];
  const groups = new Map();
  for (const e of runnable) {
    const m = mutantOf(e);
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(e.id);
  }
  for (const [m, ids] of groups) {
    if (na[m]) { excused.push({ mutant: m, entries: ids, reason: na[m] }); continue; }
    if (!offered.has(m)) { errors.push(`mutant ${m} (${ids.join(', ')}) is not offered by the harness: a blind drive`); continue; }
    const sw = m.endsWith('-off') ? m.slice(0, -4) : null;
    const mustPass = sw && SWITCHES.includes(sw)
      ? runnable.filter((e) => !ids.includes(e.id) && !switchesOf(e, columnsOf).has(sw)).map((e) => e.id) : [];
    mutants.push({ mutant: m, mustFail: ids, mustPass });
  }
  if (offered.has('no-script')) mutants.push({ mutant: 'no-script', mustFail: runnable.filter(hasInteraction).map((e) => e.id), mustPass: [] });
  else errors.push('the global mutant no-script (a script that does nothing) is not offered');
  return { mutants, errors, na: excused };
}

// results: {mutant: {entryId: passed?}} -> failure strings (empty = every mutant did what it must).
export function judge(mutants, results) {
  const out = [];
  for (const m of mutants) {
    const r = results[m.mutant] || {};
    for (const id of m.mustFail) {
      if (r[id] === undefined) out.push(`mutant ${m.mutant}: ${id} was not run`);
      else if (r[id]) out.push(`mutant ${m.mutant}: ${id} still passes (blind drive)`);
    }
    for (const id of m.mustPass) if (r[id] === false) out.push(`mutant ${m.mutant} broke ${id}, which does not drive that switch`);
  }
  return out;
}

// ---- reference expectations -------------------------------------------------------------------------------------------
// rows: [{id, cells: {key: {text, f, fs?, off?}}}] (every row, hidden or not); state: {q, filters}. A row shows when each
// filter equals its cell's f (or one of fs) and every word of q is in the text of its SHOWN cells.
export function expectedVisible(rows, state) {
  const words = String(state.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    for (const [k, v] of Object.entries(state.filters || {})) {
      if (!v) continue;
      const c = r.cells[k];
      if (!c || (c.f !== v && !(c.fs || []).includes(v))) return false;
    }
    const text = Object.values(r.cells).filter((c) => !c.off).map((c) => c.text).join(' ').replace(/\s+/g, ' ').toLowerCase();
    return words.every((w) => text.includes(w));
  }).map((r) => r.id);
}

// have: [[k, v]] pairs that must be in the query; lack: keys that must not; foreign: [[k, v]] that must appear in exactly
// this order among the pairs with those keys (repeated keys included).
export function checkParams(search, { have = [], lack = [], foreign = [] }) {
  const pairs = [...new URLSearchParams(search).entries()], out = [];
  for (const [k, v] of have) if (!pairs.some(([a, b]) => a === k && b === v)) out.push(`missing ${k}=${v} in ${search}`);
  for (const k of lack) if (pairs.some(([a]) => a === k)) out.push(`${k} should not be in ${search}`);
  const fk = new Set(foreign.map(([k]) => k));
  const got = pairs.filter(([k]) => fk.has(k));
  if (JSON.stringify(got) !== JSON.stringify(foreign)) out.push(`foreign params ${JSON.stringify(got)} != ${JSON.stringify(foreign)}`);
  return out;
}

// The words left in the table's chrome once the sentinels («key») and the app's data strings are taken out.
export function chromeLeftovers(strings, dataStrings) {
  const data = [...new Set(dataStrings.filter(Boolean).map(String))].sort((a, b) => b.length - a.length);
  const out = [];
  for (let s of strings) {
    s = String(s).replace(/«[^»]*»/g, ' ');
    for (const d of data) s = s.split(d).join(' ');
    out.push(...(s.match(/\p{L}+/gu) || []));
  }
  return out;
}

// RFC 4180 records (quoted fields, "" escapes, CRLF or LF); a trailing newline ends the last record.
export function csvRecords(text) {
  const out = []; let rec = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (ch === '"') q = false; else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { rec.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; rec.push(f); out.push(rec); rec = []; f = ''; }
    else f += ch;
  }
  if (f !== '' || rec.length) { rec.push(f); out.push(rec); }
  return out;
}

// The harness page for a step: harness params are h.<name> (a '.' makes them foreign to every table), the table's own
// URL state (opts.url, '?a=b') passes through untouched.
export function harnessUrl(base, opts) {
  const u = new URL(opts.path || '/table', base);
  for (const [k, v] of Object.entries(opts)) {
    if (k === 'url' || k === 'path' || v === undefined || v === null || v === false) continue;
    u.searchParams.set('h.' + k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  if (opts.url) for (const [k, v] of new URLSearchParams(opts.url)) u.searchParams.append(k, v);
  return u.href;
}
