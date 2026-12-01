/**
 * Test support for the table spec package (src/table/spec/). NOT shipped (src/__tests__ is excluded from the build).
 *
 * `checkSpec` is a REFERENCE check for the fixtures only: JSON-Schema (ajv) plus the few cross-field rules a schema cannot
 * state. The shipped TS `validateTableSpec()` is WP5's job; its tests will run the same `fixtures/bad-specs/*.json`.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';

export const REPO = resolve(__dirname, '../../..');
export const SPEC_DIR = join(REPO, 'src/table/spec');

export const read = (...p: string[]): string => readFileSync(join(SPEC_DIR, ...p), 'utf8');
export const readJson = (...p: string[]): any => JSON.parse(read(...p));
export const exists = (...p: string[]): boolean => existsSync(join(SPEC_DIR, ...p));
export const listJson = (dir: string): string[] =>
  readdirSync(join(SPEC_DIR, dir)).filter((f) => f.endsWith('.json')).sort();

export const TABLE_ID = 'https://fsdk.invalid/table/column-spec.schema.json';
export const WORDS_ID = 'https://fsdk.invalid/table/words.schema.json';

export function makeAjv(schema?: any): Ajv2020 {
  const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
  ajv.addSchema(readJson('words.schema.json'));
  ajv.addSchema(schema ?? readJson('column-spec.schema.json'));
  return ajv;
}

/** A deep copy of the schema with the keyword at a JSON pointer removed (arrays: the slot becomes `{}`), for guard mutants. */
export function withoutKeyword(schema: any, pointer: string): any {
  const copy = JSON.parse(JSON.stringify(schema));
  const parts = pointer.split('/').slice(1).map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let node = copy;
  for (const p of parts.slice(0, -1)) {
    if (node == null || !(p in node)) throw new Error(`guard pointer ${pointer} does not exist (stopped at ${p})`);
    node = node[p];
  }
  const last = parts[parts.length - 1];
  if (node == null || !(last in node)) throw new Error(`guard pointer ${pointer} does not exist`);
  if (Array.isArray(node)) node[Number(last)] = {};
  else delete node[last];
  return copy;
}

export const SEMANTIC_GUARDS = [
  'duplicate-key',
  'one-chips',
  'default-sort-key-exists',
  'group-needs-groupable',
  'page-size-listed',
  'row-group-known',
] as const;

/** Cross-field rules JSON Schema cannot state. `disable` lets a test switch one guard off to prove the bad spec depends on it. */
export function semanticErrors(spec: any, disable: string[] = []): string[] {
  const out: string[] = [];
  const on = (g: string) => !disable.includes(g);
  const cols: any[] = Array.isArray(spec?.columns) ? spec.columns : [];
  const keys = cols.map((c) => c?.key);
  if (on('duplicate-key') && new Set(keys).size !== keys.length) out.push('/columns: duplicate column key');
  if (on('one-chips') && cols.filter((c) => c?.chips === true).length > 1) out.push('/columns: more than one chips column');
  if (on('default-sort-key-exists') && spec?.default_sort && !keys.includes(spec.default_sort.key))
    out.push('/default_sort/key: not a column key');
  if (on('group-needs-groupable') && spec?.features?.group === true && !cols.some((c) => c?.groupable === true))
    out.push('/features/group: needs at least one groupable column');
  if (on('page-size-listed')) {
    const sizes: number[] = spec?.page_sizes ?? [25, 50, 100];
    const size = spec?.page_size ?? 25;
    if (Number.isInteger(size) && size >= 1 && !sizes.includes(size)) out.push('/page_size: not one of page_sizes');
  }
  if (on('row-group-known') && Array.isArray(spec?.groups)) {
    const gk = spec.groups.map((g: any) => g?.key);
    if (new Set(gk).size !== gk.length) out.push('/groups: duplicate group key');
  }
  return out;
}

/** Schema errors, then semantic errors. Empty = accepted. */
export function checkSpec(spec: any, opts: { schema?: any; disable?: string[] } = {}): string[] {
  const ajv = makeAjv(opts.schema);
  const validate = ajv.getSchema(TABLE_ID)!;
  const errs: string[] = [];
  if (!validate(spec)) for (const e of validate.errors ?? []) errs.push(`${e.instancePath || '/'}: ${e.message} ${JSON.stringify(e.params)}`);
  return errs.concat(semanticErrors(spec, opts.disable));
}

export function checkCell(cell: any, schema?: any): string[] {
  const ajv = makeAjv(schema);
  const validate = ajv.getSchema(`${TABLE_ID}#/$defs/cell`)!;
  return validate(cell) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath || '/'}: ${e.message}`);
}
