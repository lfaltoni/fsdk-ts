/**
 * Tiny reference implementations the vectors are checked against. Each is a verbatim port of the source named, or (marked NEW)
 * the rule the plan states for a behaviour that has no source yet. They are test code: the shipped core is WP5.
 */

/** SE static/listview.js `csvCell` (verbatim logic). */
export function csvCell(text: string): string {
  let t = String(text).replace(/\s+/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = "'" + t;
  return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

/** SE static/listview.js `cmp`, on two `data-s` strings and their page positions: sign of the result. */
export function compare(a: string, b: string, dir: number, ai: number, bi: number): number {
  const x = a || '', y = b || '';
  let r: number;
  if (x === '' && y !== '') return 1;
  if (y === '' && x !== '') return -1;
  const nx = Number(x), ny = Number(y);
  const c = x !== '' && y !== '' && !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y, undefined, { numeric: true });
  if (c) r = c * dir;
  else r = ai - bi;
  return Math.sign(r);
}

/** NEW (Rihla listing.py rules + plan section 3): a sort param against the whitelist, falling back to the default key AND direction. */
export function resolveSort(param: string | null | undefined, whitelist: string[], def: { key: string; dir: 'asc' | 'desc' }) {
  const s = param ?? '';
  const desc = s.startsWith('-');
  const key = desc ? s.slice(1) : s;
  if (key !== '' && whitelist.includes(key)) return { key, dir: desc ? 'desc' : 'asc' };
  return { key: def.key, dir: def.dir };
}

/** NEW (plan section 3, esc.like): escape LIKE metacharacters with backslash (Rihla uses escape='\\'). */
export function likeEscape(term: string): string {
  return term.replace(/[\\%_]/g, (m) => '\\' + m);
}

/** NEW (1.4.0, vectors/attr-name.json): the row attribute names the table may draw as data-<name>. Mirrors foundation.ui.table_spec.is_safe_attr_name. */
export const ATTR_DENY_PREFIXES = ['on', 'dt-', 'hx-', 'x-', 'v-', 'ng-', 'bs-', 'turbo-', 'sveltekit-'];
export const ATTR_DENY_NAMES = ['href', 'src', 'srcdoc', 'style', 'action', 'formaction', 'i', 'id', 'k', 's', 'f', 'fs', 'flags', 'controller'];
export function isSafeAttrName(name: string): boolean {
  return /^[a-z0-9-]+$/.test(name) && !ATTR_DENY_PREFIXES.some((p) => name.startsWith(p)) && !ATTR_DENY_NAMES.includes(name);
}
