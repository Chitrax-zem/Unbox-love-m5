#!/usr/bin/env node
/**
 * Runs tests/unit/*.test.ts and FAILS on anything suspicious.
 *
 * Why not plain `tsx --test`: Node's test runner exits 0 with "# fail 0" when a `describe()` callback
 * throws while it is being defined (the suite is reported as "not ok" but nothing counts as failed).
 * This wrapper fails on any "not ok" line, on a non-zero exit, and on zero tests run.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'tests', 'unit');
const files = readdirSync(dir).filter((f) => f.endsWith('.test.ts')).sort().map((f) => join('tests', 'unit', f));
const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', ...files], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const out = (r.stdout ?? '') + (r.stderr ?? '');

const num = (key) => Number(new RegExp(`^# ${key} (\\d+)`, 'm').exec(out)?.[1] ?? NaN);
const tests = num('tests'), pass = num('pass'), fail = num('fail');
const notOk = out.split('\n').filter((l) => /^\s*not ok /.test(l));

for (const l of notOk) console.log(l.trim());
console.log(`# tests ${tests}\n# pass ${pass}\n# fail ${fail}`);

const problems = [];
if (r.status !== 0) problems.push(`test runner exited with status ${r.status}`);
if (notOk.length) problems.push(`${notOk.length} "not ok" line(s) (includes suites that threw while being defined)`);
if (!(tests > 0)) problems.push('no tests were run');
if (fail > 0) problems.push(`${fail} failed`);
if (problems.length) {
  if (!notOk.length && r.status !== 0) console.log(out.split('\n').slice(-30).join('\n'));
  console.error('UNIT TESTS FAILED: ' + problems.join('; '));
  process.exit(1);
}
