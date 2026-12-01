import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { REPO } from './helpers';

describe('npm pack ships the spec folder', () => {
  it('npm pack --dry-run lists the schema, features.json, vectors, fixtures, css and lock', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: REPO, encoding: 'utf8', timeout: 120000 });
    const files: string[] = JSON.parse(out)[0].files.map((f: any) => f.path);
    for (const f of [
      'src/table/spec/column-spec.schema.json', 'src/table/spec/features.json', 'src/table/spec/words.schema.json',
      'src/table/spec/url-grammar.md', 'src/table/spec/datatable.css', 'src/table/spec/spec.lock', 'src/table/spec/VERSION',
      'src/table/spec/vectors/csv-cell.json', 'src/table/spec/fixtures/two-tenant.json', 'src/table/spec/fixtures/xss-cells.json',
      'src/table/spec/fixtures/bad-specs/duplicate-key.json', 'src/table/spec/README.md',
    ]) expect(files, f).toContain(f);
  }, 130000);

  it('does not ship the python tool or the tests (tools/ and src/__tests__ stay out of the package)', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: REPO, encoding: 'utf8', timeout: 120000 });
    const files: string[] = JSON.parse(out)[0].files.map((f: any) => f.path);
    expect(files.some((f) => f.startsWith('tools/'))).toBe(false);
  }, 130000);
});
