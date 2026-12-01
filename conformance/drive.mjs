#!/usr/bin/env node
// The L2 conformance drive (TABLE-PLAN §6): opens a harness page per features.json entry in headless Chromium, runs the
// entry's steps the way a person would, and checks each read against the fixture's expectations and the reference rules
// in lib.mjs. Then runs every mutant the plan names (switch-off, behaviour, escaping, exposure, the global "no script")
// and fails when a mutant does not turn its entry red (a blind drive) or breaks an entry that does not use its switch.
// Generalised from the SE dashboard's tools/table_drive.js.
//
//   node conformance/drive.mjs --harness http://127.0.0.1:<port> [--spec <dir>] [--only id,id] [--no-mutants] [--out <file>]
//
// The harness (each half has one; the protocol is in conformance/README.md) serves GET /capabilities and GET /table,
// GET /xss with h.* params. Needs puppeteer-core (devDependency; or PUPPETEER_CORE) and a headless Chromium (CHROME, else
// the newest ~/.cache/ms-playwright/chromium_headless_shell-*). Never opens a visible browser.
// Prints JSON {impl, spec_version, entries, mutants, failures}. Exit 0 conformant, 1 a check or mutant failed, 2 usage or
// plan error (spec drift, a blind mutant), 3 no browser / puppeteer-core (the caller decides whether that may be skipped).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SPEC_DIR, checkParams, chromeLeftovers, csvRecords, expectedVisible, harnessUrl, isSorted, judge, loadSpec,
  mutantPlan, planRun, sortDirAfter,
} from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const RUNNER_MUTANTS = ['innerhtml-fixture'];   // owned by the runner (the scanner's own must-fail), not by a harness
const OWN = ['q', 'sort', 'flag', 'cols', 'order', 'group', 'page', 'size'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function args(argv) {
  const o = { spec: SPEC_DIR, only: null, mutants: true, out: null, harness: null, concurrency: 4 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--harness') o.harness = argv[++i];
    else if (a === '--spec') o.spec = argv[++i];
    else if (a === '--only') o.only = argv[++i].split(',');
    else if (a === '--no-mutants') o.mutants = false;
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--concurrency') o.concurrency = Number(argv[++i]) || 4;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.harness) throw new Error('--harness <base url> is required');
  return o;
}

export function findChrome() {
  if (process.env.CHROME) return existsSync(process.env.CHROME) ? process.env.CHROME : null;
  const dir = join(homedir(), '.cache', 'ms-playwright');
  const shells = existsSync(dir) ? readdirSync(dir).filter((n) => /^chromium_headless_shell-\d+$/.test(n)).sort((a, b) =>
    Number(a.split('-')[1]) - Number(b.split('-')[1])) : [];
  for (const s of shells.reverse()) {
    for (const p of [join(dir, s, 'chrome-linux', 'headless_shell'), join(dir, s, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      join(dir, s, 'chrome-mac', 'headless_shell'), join(dir, s, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell')]) if (existsSync(p)) return p;
  }
  return null;
}
function loadPuppeteer() {
  const req = createRequire(import.meta.url);
  try { return req(process.env.PUPPETEER_CORE || 'puppeteer-core'); } catch { return null; }
}

// ---- one entry ------------------------------------------------------------------------------------------------------
const parseTarget = (t) => {
  const m = /^(?:([a-z0-9_-]+):)?([a-z-]+)(?:\[([^\]=]*)(?:=([^\]]*))?\])?$/.exec(String(t));
  if (!m) throw new Error(`bad target ${t}`);
  return { prefix: m[1] ? m[1] + '.' : '', kind: m[2], key: m[3], value: m[4] };
};
const rootSel = (p) => `[data-dt="${p}"]`;

async function openMenu(page, root) {
  await page.evaluate((root) => { const m = document.querySelector(root + ' details.dt-menu'); if (m && !m.open) m.open = true; }, root);
}

// Every data row of a table: id, page order, shown or not, and per cell its sort value, filter value(s), text, off.
// What the user sees, not which class the script set (1.4.0, REVIEW H1): a row is hidden when the browser draws no box for it
// (computed display none on it or on its group, or no layout box at all); a cell is off when its own computed display is none.
const ROWS = (root) => {
  const gone = (el) => getComputedStyle(el).visibility === 'hidden' || el.getClientRects().length === 0;
  return [...document.querySelectorAll(root + ' tr[data-dt-row]')].map((tr) => ({
    id: tr.dataset.dtId || tr.dataset.i, i: Number(tr.dataset.i), hidden: gone(tr),
    cells: Object.fromEntries([...tr.querySelectorAll('td[data-k]')].map((td) => [td.dataset.k, {
      s: td.dataset.s ?? '', f: td.dataset.f, fs: td.dataset.fs ? td.dataset.fs.split('\n') : [],
      text: td.textContent.replace(/\s+/g, ' ').trim(), off: getComputedStyle(td).display === 'none' }])),
  }));
};
// A column the spec marks searchable:false is not read by the search whether it is shown or not (1.4.0).
const unsearchable = (rows, colSpecOf) => rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([k, x]) =>
  [k, colSpecOf(k).searchable === false ? { ...x, off: true } : x])) }));

async function runEntry(browser, entry, ctx0) {
  const { base, spec, caps, mutant } = ctx0;
  const dl = mkdtempSync(join(tmpdir(), 'dt-drive-'));
  const bctx = await browser.createBrowserContext({ downloadBehavior: { policy: 'allow', downloadPath: dl } });
  const page = await bctx.newPage();
  page.setDefaultTimeout(4000);
  const errors = [], dialogs = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  await page.setViewport({ width: 1400, height: 900 });
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail).slice(0, 600) });
  const c = { fixture: null, prefixes: [''], clicks: {}, state: { q: '', filters: {} }, changes: [], toggled: [], initial: '', as: null,
    csv: null, loadStep: null };
  const goto = async (opts) => {
    await page.goto(harnessUrl(base, { ...opts, mutant: mutant || undefined }), { waitUntil: 'networkidle0' });
    c.initial = await page.evaluate(() => location.search);
  };
  const cols = () => (c.fixture?.table?.columns || []);
  const colSpec = (k) => cols().find((x) => x.key === k) || {};
  c.rows = async (root) => unsearchable(await page.evaluate(ROWS, root), colSpec);
  try {
    for (const [n, s] of entry.steps.entries()) {
      const tag = `${n + 1}:${s.do}`;
      if (s.do === 'load') {
        c.fixture = spec.json(s.fixture); c.loadStep = s; c.as = s.as || null;
        c.state = { q: new URLSearchParams(s.url || '').get('q') || '', filters: {} };
        for (const [k, v] of new URLSearchParams(s.url || '')) if (colSpec(k).filterable || colSpec(k).chips) c.state.filters[k] = v;
        c.clicks = {}; c.changes = []; c.toggled = [];
        await goto({ fixture: s.fixture, rows: Array.isArray(s.rows) && !s.rows.length ? 'empty' : undefined, words: s.words, as: s.as,
          role: s.role, client_row_cap: s.client_row_cap, env: s.env, page_size: s.page_size, url: s.url });
        check(`${tag} table drawn`, await page.$('[data-dt]'), s.fixture);
      } else if (s.do === 'load_two') {
        c.fixture = spec.json(entry.needs.find((x) => x.includes('rows-basic'))); c.prefixes = s.prefixes;
        await goto({ fixture: 'fixtures/rows-basic.json', two: entry.needs.find((x) => x.includes('two-tables')) });
        check(`${tag} two tables drawn`, (await page.$$('[data-dt]')).length === 2);
      } else if (s.do === 'render') {
        c.fixture = spec.json(s.fixture);
        await goto({ path: '/xss', part: s.part || 'cells' });
        check(`${tag} xss page drawn`, await page.$('[data-dt]'));
      } else if (s.do === 'swap') {
        // what htmx does: the rows inside the table are replaced by fresh server rows, then htmx:afterSettle fires on the target
        await page.evaluate((root) => {
          const body = document.querySelector(root + ' tbody[data-dt-body]'), fresh = body.cloneNode(true);
          fresh.classList.remove('is-hidden');
          fresh.querySelectorAll('tr[data-dt-row]').forEach((r) => r.classList.remove('is-hidden'));
          body.replaceWith(fresh);
          fresh.dispatchEvent(new CustomEvent('htmx:afterSettle', { bubbles: true, detail: { target: fresh } }));
        }, rootSel(''));
        await sleep(100);
      } else if (s.do === 'click_row') {
        // a click inside a linked row, on a probe element that is marked data-dt-noclick or not: does the page leave?
        await page.evaluate((root, marked) => {
          const td = document.querySelector(root + ' tr[data-href] td[data-k="bookings"]'), sp = document.createElement('span');
          sp.id = 'probe'; sp.textContent = 'probe';
          if (marked) sp.setAttribute('data-dt-noclick', '');
          td.appendChild(sp);
        }, rootSel(''), s.marked);
        const before = page.url();
        try { await page.click('#probe'); } catch { /* the page left while clicking */ }
        await sleep(500);
        const left = page.url() !== before;
        check(`${tag} a click on ${s.marked ? 'a data-dt-noclick element' : 'an unmarked element'} ${s.expect_nav ? 'opens' : 'does not open'} the row`, left === s.expect_nav, page.url());
      } else if (s.do === 'click') {
        const t = parseTarget(s.target), root = rootSel(t.prefix);
        if (t.kind === 'th') {
          await page.click(`${root} [data-dt-sort="${t.key}"]`);
          for (const k of Object.keys(c.clicks)) if (k.startsWith(t.prefix) && k !== t.prefix + t.key) delete c.clicks[k];
          c.clicks[t.prefix + t.key] = (c.clicks[t.prefix + t.key] || 0) + 1;
          const firstDir = await page.$eval(`${root} th[data-k="${t.key}"]`, (th) => th.dataset.dtFirstDir || 'asc');
          const dir = sortDirAfter(c.clicks[t.prefix + t.key], firstDir);
          c.changes = c.changes.filter(([k]) => k !== t.prefix + 'sort');
          if (dir) c.changes.push([t.prefix + 'sort', (dir === 'desc' ? '-' : '') + t.key]);
        } else if (t.kind === 'chip') {
          await page.click(`${root} [data-dt-chip="${t.value}"]`);
          c.state.filters[t.key] = t.value; c.changes.push([t.prefix + t.key, t.value]);
        } else if (t.kind === 'clear') {
          await page.click(`${root} .dt-bar [data-dt-clear]`);
          await sleep(50);
          c.state = { q: '', filters: {} };
        } else if (t.kind === 'csv') {
          await openMenu(page, root);
          await page.click(`${root} [data-dt-csv]`);
          let file = null;
          for (let i = 0; i < 40 && !file; i++) { await sleep(100); file = readdirSync(dl).find((f) => f.endsWith('.csv')); }
          check(`${tag} the CSV button downloads a file`, file, file || 'none');
          const raw = file ? readFileSync(join(dl, file)) : null;
          if (raw) check(`${tag} the file starts with a UTF-8 byte-order mark (EF BB BF)`, raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, raw.subarray(0, 4).toString('hex'));
          c.csv = raw ? raw.toString('utf8').replace(/^\uFEFF/, '') : null;
          const inPage = await page.evaluate((root) => window.DataTable && window.DataTable.csv(document.querySelector(root)), root);
          if (c.csv !== null) check(`${tag} the file is the page's CSV`, c.csv === inPage, file);
        } else throw new Error(`click target ${s.target} is not in this runner (a pending feature)`);
      } else if (s.do === 'type') {
        const root = rootSel(parseTarget(s.target).prefix);
        await page.$eval(`${root} [data-dt-q]`, (el) => { el.value = ''; });
        await page.type(`${root} [data-dt-q]`, s.text);
        await sleep(400);
        c.state.q = s.text; c.changes = c.changes.filter(([k]) => k !== 'q'); c.changes.push(['q', s.text]);
      } else if (s.do === 'select') {
        const t = parseTarget(s.target), root = rootSel(t.prefix);
        if (t.kind !== 'filter') throw new Error(`select ${s.target} is not in this runner (a pending feature)`);
        await page.select(`${root} select[data-dt-filter="${t.key}"]`, s.value);
        c.state.filters[t.key] = s.value; c.changes.push([t.prefix + t.key, s.value]);
      } else if (s.do === 'toggle') {
        const t = parseTarget(s.target), root = rootSel(t.prefix);
        await openMenu(page, root);
        await page.click(`${root} [data-dt-col="${t.key}"]`);
        c.toggled.push(t.key);
      } else if (s.do === 'save_view') {
        await openMenu(page, rootSel(''));
        await page.type(`${rootSel('')} [data-dt-save] input[name="name"]`, s.name);
        await page.click(`${rootSel('')} [data-dt-save] button[type="submit"]`);
        check(`${tag} view "${s.name}" listed`, await page.$(`${rootSel('')} [data-dt-view-open="${s.name}"]`));
      } else if (s.do === 'open_view') {
        await openMenu(page, rootSel(''));
        await page.click(`${rootSel('')} [data-dt-view-open="${s.name}"]`);
        await sleep(100);
        for (const [k, v] of s.adds || []) c.changes.push([k, v]);   // the own params the saved view brings
      } else if (s.do === 'reload') {
        await page.goto(page.url(), { waitUntil: 'networkidle0' });
      } else if (s.do === 'switch_subject') {
        const u = new URL(page.url());
        for (const k of [...u.searchParams.keys()]) if (!k.startsWith('h.')) u.searchParams.delete(k);   // B starts clean
        u.searchParams.set('h.as', s.as);
        await page.goto(u.href, { waitUntil: 'networkidle0' });
        c.as = s.as;
      } else if (s.do === 'scan') {
        const scanner = join(REPO, 'tools', 'check_no_innerhtml.py');
        const bad = join(spec.dir, 'fixtures', 'innerhtml');
        const targets = mutant === 'innerhtml-fixture'
          ? readdirSync(bad).filter((f) => !f.startsWith('safe')).map((f) => join(bad, f)) : (caps.script_paths || []);
        check(`${tag} the harness names its script(s)`, targets.length, JSON.stringify(caps.script_paths));
        const r = spawnSync('python3', [scanner, ...targets], { encoding: 'utf8' });
        check(`${tag} no markup assigned from data in ${targets.map((x) => x.split('/').pop()).join(', ')}`, r.status === 0, r.stdout + r.stderr);
        const fx = readdirSync(bad).filter((f) => !f.startsWith('safe'));
        const missed = fx.filter((f) => spawnSync('python3', [scanner, join(bad, f)]).status !== 1);
        check(`${tag} the scanner reports every must-fail fixture`, !missed.length, missed.join(', '));
      } else if (s.do === 'csv_cell') {
        if (!c.fixture) { c.fixture = spec.json('fixtures/rows-basic.json'); await goto({ fixture: 'fixtures/rows-basic.json' }); }   // the script needs a page
        const cases = spec.json(`vectors/${s.vector}.json`).cases;
        const got = await page.evaluate((cs) => cs.map((x) => window.DataTable.csvCell(x.input.text)), cases);
        const bad = cases.filter((x, i) => got[i] !== x.expect).map((x, i) => `${x.id}: ${JSON.stringify(got[cases.indexOf(x)])}`);
        check(`${tag} csvCell matches vectors/${s.vector}.json`, !bad.length, bad.join('; '));
      } else if (s.do === 'read') {
        await read(page, s, c, check, { tag, caps, spec, dialogs });
      } else {
        throw new Error(`step ${s.do} is not in this runner (a pending feature)`);
      }
    }
  } catch (e) {
    check('step ran', false, String(e && e.message || e));
  } finally {
    check('no script errors', !errors.length, errors.join('; '));
    await bctx.close();
    rmSync(dl, { recursive: true, force: true });
  }
  return { id: entry.id, ok: checks.every((x) => x.ok), checks };
}

async function read(page, s, c, check, { tag, caps, spec, dialogs }) {
  const prefix = '';
  const root = rootSel(prefix);
  const what = s.what;
  if (what === 'order') {
    const k = s.column, rows = await c.rows(root);
    const shown = rows.filter((r) => !r.hidden);
    const firstDir = await page.$eval(`${root} th[data-k="${k}"]`, (th) => th.dataset.dtFirstDir || 'asc');
    const dir = sortDirAfter(c.clicks[prefix + k] || 0, firstDir);
    const aria = await page.$eval(`${root} th[data-k="${k}"]`, (th) => th.getAttribute('aria-sort'));
    const ids = shown.map((r) => r.id), vals = shown.map((r) => r.cells[k].s);
    if (!dir) {
      check(`${tag} back to the page's own order`, shown.every((r, i) => i === 0 || shown[i - 1].i < r.i), ids.join(','));
      check(`${tag} aria-sort none`, aria === 'none', aria);
    } else {
      check(`${tag} ${k} ${dir}`, vals.length > 1 && isSorted(vals, dir === 'asc' ? 1 : -1), vals.join(' | '));
      check(`${tag} aria-sort ${dir}ending`, aria === `${dir}ending`, aria);
      const want = c.fixture.expect?.order?.[k]?.[dir];
      if (want) check(`${tag} ${k} ${dir} is the fixture's order`, JSON.stringify(ids) === JSON.stringify(want), `${ids} vs ${want}`);
    }
  } else if (what === 'visible_rows') {
    const rows = await c.rows(root);
    const shown = rows.filter((r) => !r.hidden).map((r) => r.id);
    const want = expectedVisible(rows, c.state);
    check(`${tag} visible rows follow the state ${JSON.stringify(c.state)}`, JSON.stringify(shown) === JSON.stringify(want), `${shown} vs ${want}`);
    const active = Object.values(c.state.filters).filter(Boolean).length;   // '' is "All" / "any": no filter
    const truth = c.fixture.expect?.search?.[c.state.q];
    if (truth && !active)
      check(`${tag} search "${c.state.q}" is the fixture's answer`, JSON.stringify([...shown].sort()) === JSON.stringify([...truth].sort()), `${shown} vs ${truth}`);
    if (active) check(`${tag} the filter keeps some rows`, shown.length > 0 && shown.length < rows.length, shown.join(','));
    else if (!c.state.q) check(`${tag} no filter: every row shows`, shown.length === rows.length, `${shown.length} of ${rows.length}`);
  } else if (what === 'chip_counts') {
    const chips = await page.$$eval(`${root} [data-dt-chip]`, (bs) => bs.map((b) => [b.dataset.dtChip, Number((b.querySelector('b') || {}).textContent), b.getAttribute('aria-pressed') === 'true']));
    const key = await page.$eval(`${root} .dt-chips`, (d) => d.dataset.dtKey);
    const want = c.as ? c.fixture.expect[c.as].facets[key] : c.fixture.expect.chip_counts[key];
    const got = Object.fromEntries(chips.filter(([v]) => v !== '').map(([v, n]) => [v, n]));
    check(`${tag} chip counts`, JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort()), `${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
    const total = Object.values(want).reduce((a, b) => a + b, 0);
    const all = chips.find(([v]) => v === '');
    check(`${tag} the all chip counts every row`, all && all[1] === total, JSON.stringify(all));
    const on = chips.filter((x) => x[2]).map((x) => x[0]);
    check(`${tag} the picked chip is on`, JSON.stringify(on) === JSON.stringify([c.state.filters[key] || '']), on.join(','));
    if (c.state.filters[key]) {
      const rows = await c.rows(root);
      const shown = rows.filter((r) => !r.hidden).map((r) => r.id), wantRows = expectedVisible(rows, c.state);
      check(`${tag} the chip filters the rows`, JSON.stringify(shown) === JSON.stringify(wantRows) && shown.length > 0, `${shown} vs ${wantRows}`);
    }
  } else if (what === 'url_param') {
    const got = await page.evaluate((k) => new URLSearchParams(location.search).get(k), prefix + s.param);
    let want = null;
    if (s.param === 'cols') want = c.toggled.map((k) => (colSpec(c, k).hidden_default ? k : '-' + k)).join(',') || null;
    else if (s.param === 'q') want = c.state.q || null;
    else throw new Error(`url_param ${s.param} is not in this runner (a pending feature)`);
    check(`${tag} ${s.param} in the URL`, got === want, `${got} vs ${want}`);
    if (s.param === 'cols') {
      const off = await page.$$eval(`${root} [data-k]`, (els) => els.filter((e) => getComputedStyle(e).display === 'none').map((e) => e.dataset.k));
      for (const k of c.toggled) check(`${tag} column ${k} cells follow`, colSpec(c, k).hidden_default ? !off.includes(k) : off.includes(k), off.join(','));
    }
  } else if (what === 'url') {
    const search = await page.evaluate(() => location.search);
    const ownKeys = new Set();
    for (const p of c.prefixes) for (const k of [...OWN, ...((c.fixture.table?.columns || []).map((x) => x.key))]) ownKeys.add(p + k);
    const foreign = [...new URLSearchParams(c.initial)].filter(([k]) => !ownKeys.has(k));
    const changed = new Set(c.changes.map(([k]) => k));
    const have = [...c.changes, ...[...new URLSearchParams(c.initial)].filter(([k]) => ownKeys.has(k) && !changed.has(k))];
    const lack = c.prefixes.map((p) => p + 'sort').filter((k) => !have.some(([h]) => h === k));
    const bad = checkParams(search, { have, lack, foreign });
    check(`${tag} the URL holds the state, keeps foreign params`, !bad.length, bad.join('; ') || search);
  } else if (what === 'csv') {
    check(`${tag} a CSV was downloaded`, c.csv !== null);
    if (c.csv === null) return;
    const recs = csvRecords(c.csv);
    const head = (await page.$$eval(`${root} thead th[data-k]`, (ths) => ths.filter((t) => getComputedStyle(t).display !== 'none')
      .map((t) => [t.dataset.k, t.textContent.replace(/\s+/g, ' ').trim()]))).filter(([k]) => colSpec(c, k).csv !== false).map(([, t]) => t);
    check(`${tag} the header is the shown columns that are not csv:false`, JSON.stringify(recs[0]) === JSON.stringify(head), `${recs[0]} vs ${head}`);
    const rows = (await c.rows(root)).filter((r) => !r.hidden);
    const first = Object.keys(rows[0]?.cells || {})[0];
    check(`${tag} one line per matching row, in the shown order`, JSON.stringify(recs.slice(1).map((r) => r[0].replace(/^'/, ''))) === JSON.stringify(rows.map((r) => r.cells[first].text)),
      `${recs.slice(1).map((r) => r[0])} vs ${rows.map((r) => r.cells[first].text)}`);
    const nope = (c.fixture.expect?.csv_must_not_contain || []).filter((x) => c.csv.includes(x));
    if (c.fixture.expect?.csv_must_not_contain) check(`${tag} no value of a csv:false column is in the file`, !nope.length, nope.join(', '));
    const formula = recs.slice(1).flat().filter((f) => /^[=+@]/.test(f) || /^-(?!\d+(\.\d+)?$)/.test(f));
    check(`${tag} formula starts are guarded`, !formula.length, formula.join(' | '));
    if (c.state.q === 'acme' && c.fixture.expect?.csv_for_search_acme) check(`${tag} the fixture's CSV rows`, rows.map((r) => r.id).join() === c.fixture.expect.csv_for_search_acme.join());
    if (c.as) {
      const e = c.fixture.expect[c.as];
      const leak = e.csv_text_must_not_contain.filter((x) => c.csv.includes(x));
      check(`${tag} no other subject's row in the CSV`, !leak.length, leak.join(', '));
      check(`${tag} the CSV holds this subject's rows`, recs.length - 1 === e.csv_row_ids.length, recs.length - 1);
    }
  } else if (what === 'empty_state') {
    const st = await page.evaluate((root) => {
      const r = document.querySelector(root), none = r.querySelector('tbody.dt-none');
      const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const rows = [...r.querySelectorAll('tr[data-dt-row]')];
      return { none: vis(none), clear: vis(none && none.querySelector('[data-dt-clear]')), total: rows.length,
        shown: rows.filter(vis).length };
    }, root);
    if (s.state === 'empty') check(`${tag} an empty list says so, no clear`, st.none && st.total === 0 && !st.clear, JSON.stringify(st));
    else {
      check(`${tag} no match, with clear`, st.none && st.total > 0 && st.shown === 0 && st.clear, JSON.stringify(st));
      if (st.clear) {
        await page.click(`${root} tbody.dt-none [data-dt-clear]`);
        await sleep(100);
        const back = await page.evaluate((root) => [...document.querySelectorAll(root + ' tr[data-dt-row]')]
          .filter((x) => x.getClientRects().length > 0 && getComputedStyle(x).visibility !== 'hidden').length, root);
        check(`${tag} clear brings every row back`, back === st.total, `${back} of ${st.total}`);
        c.state = { q: '', filters: {} };
      }
    }
  } else if (what === 'html') {
    const r = await page.evaluate((root) => {
      const t = document.querySelector(root);
      return { tags: t.querySelectorAll('script, img, svg[onload], iframe, object').length,
        on: [...t.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).map((e) => e.outerHTML.slice(0, 80)),
        text: t.textContent };
    }, root);
    check(`${tag} no markup from a cell became an element`, r.tags === 0 && !r.on.length, `${r.tags} ${r.on.join(' ')}`);
    check(`${tag} the markup shows as text`, r.text.includes('<script>alert(1)</script>') && r.text.includes('"><img onerror=alert(1)>'));
    check(`${tag} no dialog fired`, !dialogs.length, dialogs.join(';'));
  } else if (what === 'hrefs') {
    const got = await page.evaluate((root) => Object.fromEntries([...document.querySelectorAll(root + ' tr[data-dt-row]')].map((tr) => [tr.dataset.dtId,
      [...tr.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).concat(tr.dataset.href ? [tr.dataset.href] : [])])), root);
    for (const x of c.fixture.cells.filter((x) => x.cell.url !== undefined)) {
      const h = got[x.id];
      if (h === undefined) { check(`${tag} ${x.id} drawn`, false); continue; }
      if (x.expect === 'reject') check(`${tag} ${x.id}: no href`, h.length === 0, h.join(' '));
      else check(`${tag} ${x.id}: linked`, h.includes(x.cell.url), h.join(' '));
    }
  } else if (what === 'row_attrs') {
    // every vectors/attr-name.json case drawn as one row's attrs (the first row has none: the control); a name is on the row as
    // data-<name> exactly when the vector says it is safe, and a refused one adds no attribute of any kind
    const got = await page.evaluate((root) => Object.fromEntries([...document.querySelectorAll(root + ' tr[data-dt-row]')]
      .map((tr) => [tr.dataset.dtId, tr.getAttributeNames().sort()])), root);
    const base = got.control;
    check(`${tag} the control row is drawn`, Array.isArray(base));
    c.fixture.cases.forEach((x, i) => {
      const have = got['a' + i];
      if (!have || !base) { check(`${tag} ${x.id} drawn`, false); return; }
      const want = (x.expect.ok ? [...base, 'data-' + x.input.name] : base).slice().sort();
      check(`${tag} ${x.id}: ${JSON.stringify(x.input.name)} ${x.expect.ok ? 'is drawn' : 'adds no attribute'}`, JSON.stringify(have) === JSON.stringify(want), have.join(' '));
    });
  } else if (what === 'td_classes') {
    const r = await page.evaluate((root) => {
      const t = document.querySelector(root);
      return { cls: Object.fromEntries([...t.querySelectorAll('td[data-k]')].map((td) => [td.dataset.k, td.getAttribute('class') || ''])),
        handlers: [...t.querySelectorAll('[onclick]')].length };
    }, root);
    check(`${tag} no handler attribute`, r.handlers === 0, r.handlers);
    for (const x of c.fixture.bad_cls) {
      const got = r.cls['c_' + x.id.replace(/-/g, '_')];
      if (x.expect === 'reject') check(`${tag} ${x.id}: class dropped`, got !== undefined && !/["<>]/.test(got) && !got.includes(x.cls), got);
      else check(`${tag} ${x.id}: class kept`, got !== undefined && x.cls.split(' ').every((k) => got.split(/\s+/).includes(k)), got);
    }
  } else if (what === 'row_ids') {
    const rows = await c.rows(root);
    if (s.scope === 'visible') {
      const want = c.fixture.view_replay.expect_ids, got = rows.filter((r) => !r.hidden).map((r) => r.id);
      check(`${tag} the view shows ${c.as}'s scope only`, JSON.stringify(got) === JSON.stringify(want), `${got} vs ${want}`);
    } else {
      const want = c.fixture.expect[c.as].row_ids, got = rows.map((r) => r.id);
      check(`${tag} the page holds ${c.as}'s rows, no other`, JSON.stringify([...got].sort()) === JSON.stringify([...want].sort()), `${got} vs ${want}`);
    }
  } else if (what === 'sent_columns') {
    const hc = c.fixture.hidden_col;
    const r = await page.evaluate((root) => ({ keys: [...document.querySelectorAll(root + ' thead th[data-k]')].map((t) => t.dataset.k),
      html: document.querySelector(root).outerHTML, csv: window.DataTable ? window.DataTable.csv(document.querySelector(root)) : '' }), root);
    check(`${tag} only the role's columns are sent`, JSON.stringify(r.keys) === JSON.stringify(hc.expect_columns_sent), r.keys.join(','));
    const leak = hc.must_not_contain_values.map(String).filter((v) => r.html.includes(v) || r.csv.includes(v));
    check(`${tag} no value of ${hc.column} in the page or the CSV`, !leak.length, leak.join(','));
  } else if (what === 'chrome_words') {
    const r = await page.evaluate((root) => {
      const t = document.querySelector(root), out = [];
      const skip = (el) => el.closest('tbody[data-dt-body] td, thead th, [data-dt-chip]:not([data-dt-chip=""]), select[data-dt-filter] option:not([value=""])');
      const walk = (node) => {
        const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (n.parentElement && !skip(n.parentElement) && n.textContent.trim()) out.push(n.textContent.trim());
      };
      walk(t);
      t.querySelectorAll('template').forEach((tp) => walk(tp.content));
      [...t.querySelectorAll('*')].filter((e) => !skip(e)).forEach((e) => ['aria-label', 'title', 'placeholder'].forEach((a) => { if (e.getAttribute(a)) out.push(e.getAttribute(a)); }));
      const cells = [...t.querySelectorAll('tbody[data-dt-body] td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim());
      return { out, cells };
    }, root);
    const data = [...(c.fixture.table?.columns || []).map((x) => x.label), ...r.cells];
    const left = chromeLeftovers(r.out, data);
    check(`${tag} the chrome shows only the app's words`, !left.length, `${left.join(' ')} in ${JSON.stringify(r.out).slice(0, 400)}`);
    // Not vacuous: after the steps changed the state, the count must show it (a script that never ran spells no English
    // either, so the global no-script mutant has to fail here).
    const rows = await c.rows(root), want = expectedVisible(rows, c.state).length;
    const nums = ((await page.$eval(`${root} [data-dt-count]`, (el) => el.textContent)).match(/\d+/g) || []).map(Number);
    check(`${tag} the count follows the state`, nums.length === 2 && nums[0] === want && nums[1] === rows.length, `${nums} vs ${want} of ${rows.length}`);
  } else if (what === 'sort_state') {
    const st = await page.evaluate((root) => window.DataTable && window.DataTable.state(document.querySelector(root)), root);
    const aria = await page.$$eval(`${root} thead th[aria-sort]`, (ths) => ths.map((t) => t.getAttribute('aria-sort')).filter((a) => a !== 'none'));
    const rows = (await c.rows(root)).filter((r) => !r.hidden);
    check(`${tag} the stale sort is ignored`, st && st.sort === null, JSON.stringify(st && st.sort));
    check(`${tag} no header shows a sort`, !aria.length, aria.join(','));
    check(`${tag} the page's own order`, rows.every((r, i) => i === 0 || rows[i - 1].i < r.i), rows.map((r) => r.id).join(','));
  } else if (what === 'error_state') {
    const st = await page.evaluate((root) => { const t = document.querySelector(root);
      return { err: t.dataset.dtError || '', rows: t.querySelectorAll('tr[data-dt-row]').length, text: t.textContent.replace(/\s+/g, ' ') }; }, root);
    const word = (caps.words?.over_cap || '').replace('{n}', String(c.fixture.rows.length)).replace('{cap}', String(c.loadStep.client_row_cap));
    check(`${tag} data-dt-error=${s.state}`, st.err === s.state, st.err);
    check(`${tag} no row drawn`, st.rows === 0, st.rows);
    check(`${tag} the error says it in the app's words`, word && st.text.includes(word), `${word} | ${st.text.slice(0, 200)}`);
  } else {
    throw new Error(`read ${what} is not in this runner (a pending feature)`);
  }
}
function colSpec(c, k) { return (c.fixture?.table?.columns || []).find((x) => x.key === k) || {}; }

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const j = i++; out[j] = await fn(items[j]); } }));
  return out;
}

export async function drive(o) {
  const spec = loadSpec(o.spec);
  const base = o.harness.endsWith('/') ? o.harness : o.harness + '/';
  const caps = await (await fetch(new URL('capabilities', base))).json();
  const out = { impl: caps.impl, spec_version: spec.version, entries: [], mutants: [], na: [], failures: [] };
  if (caps.spec_sha256 !== spec.lock.sha256) {
    out.failures.push(`spec drift: the harness serves spec ${caps.spec_version} (${String(caps.spec_sha256).slice(0, 12)}), the runner reads ${spec.version} (${spec.lock.sha256.slice(0, 12)})`);
    return { out, code: 2 };
  }
  const entries = spec.features.entries.filter((e) => !o.only || o.only.includes(e.id));
  const plan = planRun(entries, caps);
  const capsM = { ...caps, mutants: [...(caps.mutants || []), ...RUNNER_MUTANTS] };
  const mplan = mutantPlan(entries, plan, capsM, (fx) => spec.json(fx).table?.columns || []);
  const planErrors = [...plan.errors, ...(o.mutants ? mplan.errors : [])];
  if (planErrors.length) { out.failures.push(...planErrors); return { out, code: 2 }; }
  const chrome = findChrome(), puppeteer = loadPuppeteer();
  if (!chrome || !puppeteer) {
    out.failures.push(`no ${!chrome ? 'headless Chromium (set CHROME)' : 'puppeteer-core (npm ci in fsdk-ts, or PUPPETEER_CORE)'}`);
    return { out, code: 3 };
  }
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  try {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const run = plan.items.filter((i) => i.status === 'run').map((i) => byId.get(i.id));
    const results = await pool(run, o.concurrency, (e) => runEntry(browser, e, { base, spec, caps }));
    for (const it of plan.items) {
      const r = results.find((x) => x.id === it.id);
      out.entries.push(r ? { ...it, ok: r.ok, checks: r.checks } : it);
      if (r && !r.ok) out.failures.push(`${it.id}: ${r.checks.filter((x) => !x.ok).map((x) => `${x.name} (${x.detail})`).join('; ')}`);
    }
    if (o.mutants) {
      const mres = {};
      for (const m of mplan.mutants) {
        const ids = [...m.mustFail, ...m.mustPass];
        const rs = await pool(ids.map((id) => byId.get(id)), o.concurrency, (e) => runEntry(browser, e, { base, spec, caps, mutant: m.mutant }));
        mres[m.mutant] = Object.fromEntries(rs.map((r) => [r.id, r.ok]));
        out.mutants.push({ mutant: m.mutant, must_fail: m.mustFail, must_pass: m.mustPass.length,
          caught_by: Object.fromEntries(rs.filter((r) => m.mustFail.includes(r.id)).map((r) => [r.id, r.checks.filter((x) => !x.ok).map((x) => x.name).slice(0, 3)])) });
      }
      out.failures.push(...judge(mplan.mutants, mres));
      out.na = mplan.na;
    }
  } finally {
    await browser.close();
  }
  return { out, code: out.failures.length ? 1 : 0 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(2); }
  drive(o).then(({ out, code }) => {
    const text = JSON.stringify(out, null, 1) + '\n';
    if (o.out) writeFileSync(o.out, text); else process.stdout.write(text);
    process.exit(code);
  }, (e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(2); });
}
