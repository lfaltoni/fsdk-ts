// @vitest-environment node
// DIST-PLAN R1: react is a peer dependency only. A copy under `dependencies` lets npm nest a second React inside
// fsdk-ts when a consumer's range doesn't dedupe, and two Reacts break hooks ("Invalid hook call"). This packs the real
// tarball (npm pack, scripts off) and reads the package.json inside it. Must-fail: a manifest with react under
// dependencies (or missing from peers) is rejected.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
type Manifest = Partial<Record<'dependencies' | 'optionalDependencies' | 'peerDependencies', Record<string, string>>>;

export function reactIsPeerOnly(m: Manifest): boolean {
  return (
    Boolean(m.peerDependencies?.react) && !m.dependencies?.react && !m.optionalDependencies?.react
  );
}

describe('react is peer-only', () => {
  it('in the packed tarball', () => {
    const out = mkdtempSync(join(tmpdir(), 'fsdk-ts-pack-'));
    const pack = spawnSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', out], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(pack.status, pack.stderr).toBe(0);
    const file = JSON.parse(pack.stdout)[0].filename as string;
    const tar = spawnSync('tar', ['-xOzf', join(out, file), 'package/package.json'], { encoding: 'utf8' });
    expect(tar.status, tar.stderr).toBe(0);
    expect(reactIsPeerOnly(JSON.parse(tar.stdout) as Manifest)).toBe(true);
  }, 60_000);

  it('must-fail: react under dependencies, or missing from peers', () => {
    expect(reactIsPeerOnly({ dependencies: { react: '^19' }, peerDependencies: { react: '^19' } })).toBe(false);
    expect(reactIsPeerOnly({ optionalDependencies: { react: '^19' }, peerDependencies: { react: '^19' } })).toBe(false);
    expect(reactIsPeerOnly({})).toBe(false);
  });
});
