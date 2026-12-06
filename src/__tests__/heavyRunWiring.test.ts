// @vitest-environment node
// `npm test` / `npm run test:ci` run the full suite through tools/heavy.sh, which takes the host-wide heavy-run lock
// when it is installed (HQ request 2026-12-01: one heavy job at a time on the shared dev host). Must-fail cases: a script that
// calls vitest directly, and a wrapper that skips an installed heavy-run. Twin: foundation-sdk tests/test_heavy_run_wiring.py.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

// HQ-45: drive the real trigger. A temp git repo holding copies of the real .githooks/pre-push, package.json and
// tools/heavy.sh (core.hooksPath=.githooks), pushed for real to a temp bare remote. heavy-run is a stub that records
// its call and exits 0; a fake `vitest` on PATH records if it is run directly. Must-fail: the same push with the
// wrap stripped from test:ci never reaches heavy-run.
function pushThroughRealHook(pkgJson: string) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-run-push-'));
  const work = join(dir, 'work');
  const bin = join(dir, 'bin');
  mkdirSync(join(work, '.githooks'), { recursive: true });
  mkdirSync(join(work, 'tools'));
  mkdirSync(bin);
  copyFileSync(join(ROOT, '.githooks/pre-push'), join(work, '.githooks/pre-push'));
  chmodSync(join(work, '.githooks/pre-push'), 0o755);
  copyFileSync(WRAPPER, join(work, 'tools/heavy.sh'));
  // The hook runs the public denylist (and its tests) before test:ci, so the temp repo carries them too.
  mkdirSync(join(work, 'tools/tests'));
  copyFileSync(join(ROOT, 'tools/public_denylist.py'), join(work, 'tools/public_denylist.py'));
  copyFileSync(join(ROOT, 'tools/tests/test_public_denylist.py'), join(work, 'tools/tests/test_public_denylist.py'));
  writeFileSync(join(work, 'package.json'), pkgJson);
  writeFileSync(join(bin, 'heavy-run'), `#!/usr/bin/env bash\necho "$@" >> ${dir}/calls\n`);
  writeFileSync(join(bin, 'vitest'), `#!/usr/bin/env bash\necho "$@" >> ${dir}/direct\n`);
  chmodSync(join(bin, 'heavy-run'), 0o755);
  chmodSync(join(bin, 'vitest'), 0o755);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !['CI', 'HEAVY_RUN_WRAPPED', 'HEAVY_RUN_SKIP'].includes(k) && !k.startsWith('GIT_')) env[k] = v;
  }
  Object.assign(env, {
    PATH: `${bin}:${process.env.PATH}`,
    HEAVY_RUN_BIN: join(bin, 'heavy-run'),
    HEAVY_RUN_LOCK: join(dir, 'lock'),
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
    GIT_CONFIG_NOSYSTEM: '1', HOME: dir,
  });
  const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  git(dir, 'init', '-q', '--bare', 'remote.git');
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'config', 'core.hooksPath', '.githooks');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'x');
  const push = git(work, 'push', '-q', join(dir, 'remote.git'), 'main');
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8').trim() : null);
  return { push, calls: read('calls'), direct: read('direct') };
}

describe('heavy-run wiring: real git push through the real pre-push hook', () => {
  const realPkg = () => readFileSync(join(ROOT, 'package.json'), 'utf8');

  it('the push runs test:ci through heavy-run', () => {
    const r = pushThroughRealHook(realPkg());
    expect(r.push.status, r.push.stderr).toBe(0);
    expect(r.calls).toBe('--label fsdk-ts: npm run test:ci -- vitest run --maxWorkers=2');
    expect(r.direct).toBeNull();
  }, 60_000);

  it('must-fail: with the wrap stripped the push never reaches heavy-run', () => {
    const stripped = realPkg().replace(/bash tools\/heavy\.sh '[^']*' -- /g, '');
    expect(stripped).not.toBe(realPkg());
    const r = pushThroughRealHook(stripped);
    expect(r.calls).toBeNull();
    expect(r.direct).toBe('run --maxWorkers=2');
  }, 60_000);
});
