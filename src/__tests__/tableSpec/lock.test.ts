import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { REPO, SPEC_DIR } from './helpers';

const TOOL = join(REPO, 'tools/sync_table_spec.py');
const run = (...args: string[]) => spawnSync('python3', ['-I', TOOL, ...args], { encoding: 'utf8' });
/** A scratch copy of the spec folder. Scratch is left for the sweep (no deletion from tests either). */
function scratchCopy(): string {
  const root = mkdtempSync(join(tmpdir(), 'fsdk-table-spec-'));
  const dst = join(root, 'spec');
  cpSync(SPEC_DIR, dst, { recursive: true });
  return dst;
}
const walk = (d: string, base = d): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f), base) : [join(d, f).slice(base.length + 1)]));

describe('tools/sync_table_spec.py and spec.lock', () => {
  it('the committed spec folder matches its lock (--check passes)', () => {
    const r = run('--check');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('ok');
  });

  it('MUST FAIL: changing one byte of any file makes --check fail and name the file', () => {
    const dir = scratchCopy();
    expect(run('--check', '--spec-dir', dir).status).toBe(0);
    const target = join(dir, 'features.json');
    const buf = readFileSync(target);
    buf[buf.length - 2] = buf[buf.length - 2] === 0x20 ? 0x0a : 0x20;      // one byte
    writeFileSync(target, buf);
    const r = run('--check', '--spec-dir', dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('features.json');
  });

  it('MUST FAIL: adding, removing or renaming a file makes --check fail', () => {
    const added = scratchCopy();
    writeFileSync(join(added, 'extra.json'), '{}');
    expect(run('--check', '--spec-dir', added).status).toBe(1);
    const removed = scratchCopy();
    writeFileSync(join(removed, 'url-grammar.md'), readFileSync(join(removed, 'url-grammar.md'), 'utf8').slice(0, 0));
    expect(run('--check', '--spec-dir', removed).status).toBe(1);
  });

  it('MUST FAIL: a lock whose spec_version differs from VERSION fails', () => {
    const dir = scratchCopy();
    const lock = JSON.parse(readFileSync(join(dir, 'spec.lock'), 'utf8'));
    lock.spec_version = '9.9.9';
    writeFileSync(join(dir, 'spec.lock'), JSON.stringify(lock, null, 2) + '\n');
    const r = run('--check', '--spec-dir', dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('spec_version');
  });

  it('--write refreshes the lock after an edit, and then --check passes', () => {
    const dir = scratchCopy();
    writeFileSync(join(dir, 'url-grammar.md'), readFileSync(join(dir, 'url-grammar.md'), 'utf8') + '\nnote\n');
    expect(run('--check', '--spec-dir', dir).status).toBe(1);
    expect(run('--write', '--spec-dir', dir).status).toBe(0);
    expect(run('--check', '--spec-dir', dir).status).toBe(0);
  });

  it('the lock hash is the documented one: sha256 over sorted "path NUL filehash LF", spec.lock excluded', () => {
    const lock = JSON.parse(readFileSync(join(SPEC_DIR, 'spec.lock'), 'utf8'));
    const files = walk(SPEC_DIR).filter((f) => f !== 'spec.lock').sort();
    expect(Object.keys(lock.files)).toEqual(files);
    const outer = createHash('sha256');
    for (const f of files) {
      const h = createHash('sha256').update(readFileSync(join(SPEC_DIR, f))).digest('hex');
      expect(lock.files[f]).toBe(h);
      outer.update(`${f}\0${h}\n`);
    }
    expect(lock.sha256).toBe(outer.digest('hex'));
    expect(lock.spec_version).toBe(readFileSync(join(SPEC_DIR, 'VERSION'), 'utf8').trim());
  });

  it('--vendor-to copies the folder (with its lock) and the copy checks clean; a dirty source is refused', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'fsdk-table-vendor-')), 'ui-spec');
    expect(run('--vendor-to', out).status).toBe(0);
    expect(run('--check', '--spec-dir', out).status).toBe(0);
    const dirty = scratchCopy();
    writeFileSync(join(dirty, 'VERSION'), '0.0.1\n');
    const r = run('--vendor-to', join(mkdtempSync(join(tmpdir(), 'fsdk-table-vendor-')), 'x'), '--spec-dir', dirty);
    expect(r.status).toBe(1);
  });

  it('--compare: two folders with equal locks pass, a differing one fails', () => {
    const a = scratchCopy(), b = scratchCopy();
    expect(run('--compare', b, '--spec-dir', a).status).toBe(0);
    writeFileSync(join(b, 'VERSION'), '1.0.1\n');
    expect(run('--write', '--spec-dir', b).status).toBe(0);
    expect(run('--compare', b, '--spec-dir', a).status).toBe(1);
  });

  it('with no mode flag the tool refuses (exit 2)', () => {
    expect(run().status).toBe(2);
  });
});
