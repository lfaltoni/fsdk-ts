// The sibling run (run.mjs): equal locks + a clean script pass; a stale lock or a script assigning innerHTML fails.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPEC_DIR } from './lib.mjs';
import { sibling } from './run.mjs';

function fakeFsdk({ lock, script }) {
  const d = mkdtempSync(join(tmpdir(), 'fsdk-sibling-'));
  mkdirSync(join(d, 'foundation', 'ui', 'spec'), { recursive: true });
  mkdirSync(join(d, 'foundation', 'ui', 'static'), { recursive: true });
  writeFileSync(join(d, 'foundation', 'ui', 'spec', 'spec.lock'), lock);
  writeFileSync(join(d, 'foundation', 'ui', 'static', 'datatable.js'), script);
  return d;
}
const LOCK = readFileSync(join(SPEC_DIR, 'spec.lock'), 'utf8');

describe('sibling run', () => {
  it('passes with the same lock and a clean script', () => {
    expect(sibling(fakeFsdk({ lock: LOCK, script: 'el.textContent = cell;\n' }))).toEqual([]);
  });
  it('MUST FAIL: a stale vendored lock', () => {
    const stale = JSON.stringify({ ...JSON.parse(LOCK), spec_version: '0.9.0', sha256: '0'.repeat(64) });
    expect(sibling(fakeFsdk({ lock: stale, script: '' })).join()).toMatch(/spec locks differ/);
  });
  it('MUST FAIL: a script that assigns innerHTML from data', () => {
    expect(sibling(fakeFsdk({ lock: LOCK, script: 'td.innerHTML = cell.v;\n' })).join()).toMatch(/innerHTML scanner/);
  });
});
