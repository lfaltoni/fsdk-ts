#!/usr/bin/env node
// The sibling run (TABLE-PLAN §6, §8): with a foundation-sdk checkout next to this one, assert both spec.lock files are
// equal (fsdk-ts owns the spec; foundation-sdk vendors it) and that foundation-sdk's table script passes the innerHTML
// scanner. The browser drive itself is started by foundation-sdk's own test (it owns its harness): see README.md.
//
//   node conformance/run.mjs --foundation-sdk <dir>
//
// Exit 0 ok, 1 a check failed, 2 usage.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPEC_DIR } from './lib.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

export function sibling(fsdk) {
  const out = [];
  const mine = JSON.parse(readFileSync(join(SPEC_DIR, 'spec.lock'), 'utf8'));
  const theirsPath = join(fsdk, 'foundation', 'ui', 'spec', 'spec.lock');
  if (!existsSync(theirsPath)) return [`no vendored spec at ${theirsPath}`];
  const theirs = JSON.parse(readFileSync(theirsPath, 'utf8'));
  if (mine.sha256 !== theirs.sha256 || mine.spec_version !== theirs.spec_version)
    out.push(`spec locks differ: fsdk-ts ${mine.spec_version} ${mine.sha256.slice(0, 12)} vs foundation-sdk ${theirs.spec_version} ${theirs.sha256.slice(0, 12)} (run tools/sync_table_spec.py --vendor-to)`);
  const script = join(fsdk, 'foundation', 'ui', 'static', 'datatable.js');
  if (!existsSync(script)) out.push(`no ${script}`);
  else {
    const r = spawnSync('python3', [join(REPO, 'tools', 'check_no_innerhtml.py'), script], { encoding: 'utf8' });
    if (r.status !== 0) out.push(`innerHTML scanner: ${r.stdout}${r.stderr}`);
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--foundation-sdk');
  if (i < 0 || !process.argv[i + 1]) { process.stderr.write('usage: run.mjs --foundation-sdk <dir>\n'); process.exit(2); }
  const bad = sibling(process.argv[i + 1]);
  process.stdout.write(bad.length ? bad.map((x) => `FAIL ${x}`).join('\n') + '\n' : 'ok: spec locks equal, datatable.js passes the innerHTML scanner\n');
  process.exit(bad.length ? 1 : 0);
}
