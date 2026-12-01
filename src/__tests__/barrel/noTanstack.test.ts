// T-F2 barrel guard (DIST-PLAN R1, TABLE-PLAN call 7): the main barrel must load without @tanstack/react-table,
// an optional peer. Before the fix `export * from './table'` made `import 'fsdk-ts'` need TanStack, so a consumer
// installing a tarball without it (fsdk-starter) would fail to build. Must-fail: the table module itself does throw
// under the same mock, and a barrel source that re-exports './table' is caught by the static check.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

vi.mock('@tanstack/react-table', () => {
  throw new Error('@tanstack/react-table is not installed (barrel guard)');
});

const INDEX = join(resolve(__dirname, '../..'), 'index.ts');

export function barrelReexportsTable(src: string): boolean {
  return /^\s*export\s+(\*|\{[^}]*\}|type\s+\{[^}]*\})\s+from\s+['"]\.\/table(\/[^'"]*)?['"]/m.test(src);
}

describe('main barrel without TanStack', () => {
  it('loads with @tanstack/react-table unavailable', async () => {
    const mod = await import('../../index');
    expect(mod).toBeTruthy();
    expect('useServerTable' in mod).toBe(false);
  });

  it('must-fail: the table module throws under the same mock', async () => {
    await expect(import('../../table')).rejects.toThrow();
  });

  it('src/index.ts does not re-export ./table', () => {
    expect(barrelReexportsTable(readFileSync(INDEX, 'utf8'))).toBe(false);
  });

  it('must-fail: a barrel with export * from ./table is caught', () => {
    expect(barrelReexportsTable("export * from './api';\nexport * from './table';\n")).toBe(true);
    expect(barrelReexportsTable("export { useServerTable } from './table/useServerTable';\n")).toBe(true);
  });
});
