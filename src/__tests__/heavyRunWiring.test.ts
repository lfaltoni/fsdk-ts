// @vitest-environment node
// `npm test` / `npm run test:ci` run the full suite through tools/heavy.sh, which takes the host-wide heavy-run lock
// when it is installed (HQ request 2026-12-01: one heavy job at a time on the shared dev host). Must-fail cases: a script that
// calls vitest directly, and a wrapper that skips an installed heavy-run. Twin: foundation-sdk tests/test_heavy_run_wiring.py.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const WRAPPER = join(ROOT, 'tools/heavy.sh');

export function scriptUsesWrapper(cmd: string): boolean {
  return !/\bvitest\b/.test(cmd) || cmd.includes('tools/heavy.sh');
}

function setup(extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-run-wiring-'));
  const stub = join(dir, 'heavy-run');
  writeFileSync(stub, `#!/usr/bin/env bash\necho "$@" >> ${dir}/calls\nshift 3\nexec "$@"\n`);
  chmodSync(stub, 0o755);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !['CI', 'HEAVY_RUN_WRAPPED', 'HEAVY_RUN_SKIP'].includes(k)) env[k] = v;
  }
  Object.assign(env, { HEAVY_RUN_LOCK: join(dir, 'lock'), HEAVY_RUN_BIN: stub }, extra);
  const run = () => spawnSync('bash', [WRAPPER, 'fsdk-ts: test', '--', 'echo', 'ran'], { env, encoding: 'utf8' });
  return { dir, run, calls: () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim() : null) };
}

describe('heavy-run wiring', () => {
  it('npm test and test:ci go through tools/heavy.sh', () => {
    const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
    expect(scriptUsesWrapper(scripts.test)).toBe(true);
    expect(scriptUsesWrapper(scripts['test:ci'])).toBe(true);
  });

  it('must fail on a script that calls vitest directly', () => {
    expect(scriptUsesWrapper('vitest run')).toBe(false);
  });

  it('calls an installed heavy-run with the label', () => {
    const s = setup();
    const r = s.run();
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('ran');
    expect(s.calls()).toBe('--label fsdk-ts: test -- echo ran');
  });

  it('runs directly when heavy-run is not installed', () => {
    const s = setup({ HEAVY_RUN_BIN: '/nonexistent/heavy-run' });
    const r = s.run();
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('ran');
  });

  it.each([{ CI: 'true' }, { HEAVY_RUN_WRAPPED: '1' }, { HEAVY_RUN_SKIP: '1' }])('skips heavy-run with %o', (extra) => {
    const s = setup(extra);
    expect(s.run().stdout.trim()).toBe('ran');
    expect(s.calls()).toBeNull();
  });

  it('skips heavy-run when an ancestor already holds the lock', () => {
    const s = setup();
    writeFileSync(join(s.dir, 'lock.holder'), `${process.pid} label 2026-12-01T00:00:00Z /x\n`);
    expect(s.run().stdout.trim()).toBe('ran');
    expect(s.calls()).toBeNull();
  });
});
