// Tests for scripts/wait-checks.mjs. Run: node --test scripts/wait-checks.test.mjs
// (needs `npm ci` in contracts/ for the yaml package). gh is a stub; nothing reaches GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CI_JOBS, EXIT, summarise } from './wait-checks.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHA = 'a'.repeat(40);
const done = (name, conclusion = 'success', id = 1) => ({ name, status: 'completed', conclusion, id, html_url: `https://example.invalid/${name}` });
const allGreen = () => CI_JOBS.filter((n) => n !== 'ios-newest').map((n, i) => done(n, 'success', i + 1));
const withJob = (runs, name, over) => runs.map((r) => (r.name === name ? { ...r, ...over } : r));

test('CI_JOBS is the job list of ci.yml', () => {
  const ci = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
  assert.deepEqual([...CI_JOBS].sort(), Object.values(ci.jobs).map((j) => j.name).sort());
  assert.deepEqual([...CI_JOBS].sort(), Object.keys(ci.jobs).sort(), 'each job is named after its id');
});

test('success only when ci-ok concluded success and nothing of ci.yml is still running', () => {
  assert.equal(summarise(allGreen()).state, 'success');
  assert.equal(summarise(withJob(allGreen(), 'ios', { conclusion: 'skipped' })).state, 'success', 'ios skipped by the path filter: ci-ok decides');
  // ci-ok green but the non-blocking ios-newest still running (a push to main): keep waiting, then report it.
  const newest = [...allGreen(), { name: 'ios-newest', status: 'in_progress', conclusion: null, id: 50 }];
  assert.deepEqual(summarise(newest).waitingFor, ['ios-newest']);
  assert.equal(summarise([...allGreen(), done('ios-newest', 'failure', 50)]).state, 'success', 'ios-newest never changes the result');
});

test('pending while ci-ok is missing or any job is queued or running', () => {
  assert.deepEqual(summarise([]), { state: 'pending', waitingFor: ['ci-ok'], jobs: [] });
  const early = [done('changes'), { name: 'ios', status: 'queued', conclusion: null, id: 2 }];
  assert.deepEqual(summarise(early).waitingFor, ['ios', 'ci-ok']);
  assert.equal(summarise(withJob(allGreen(), 'ci-ok', { status: 'in_progress', conclusion: null })).state, 'pending');
  // A re-run of the failed jobs: the newest attempt of a name counts.
  const rerun = [...withJob(allGreen(), 'ios', { conclusion: 'failure' }), { name: 'ios', status: 'in_progress', conclusion: null, id: 99 }];
  assert.deepEqual(summarise(rerun).waitingFor, ['ios']);
});

test('a skipped or cancelled ci-ok is not a pass', () => {
  for (const conclusion of ['skipped', 'cancelled']) {
    assert.equal(summarise(withJob(allGreen(), 'ci-ok', { conclusion })).state, 'cancelled');
  }
  assert.notEqual(EXIT.cancelled, 0);
});

test('any other ci-ok conclusion is a failure', () => {
  for (const conclusion of ['failure', 'timed_out', 'action_required', 'neutral', 'stale', null]) {
    assert.equal(summarise(withJob(allGreen(), 'ci-ok', { conclusion })).state, 'failure', String(conclusion));
  }
});

test('check runs of other workflows are ignored', () => {
  const deploy = { name: 'deploy-dev', status: 'waiting', conclusion: null, id: 77 };
  assert.equal(summarise([...allGreen(), deploy]).state, 'success');
  assert.ok(!summarise([...allGreen(), deploy]).jobs.some((j) => j.name === 'deploy-dev'));
});

// End to end with a stub gh that answers from a list of responses, one per call.
function runWith(responses, args = [SHA, '--poll-s', '0']) {
  const dir = mkdtempSync(join(tmpdir(), 'wait-checks-'));
  try {
    const stub = join(dir, 'gh');
    writeFileSync(join(dir, 'responses.json'), JSON.stringify(responses));
    writeFileSync(join(dir, 'calls'), '');
    writeFileSync(
      stub,
      `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(dir)};
fs.appendFileSync(path.join(dir, 'calls'), process.argv.slice(2).join(' ') + '\\n');
const url = process.argv[3] ?? '';
if (url.includes('/actions/jobs/')) { process.stdout.write(JSON.stringify({ steps: [{ name: 'Unit tests', conclusion: 'failure' }, { name: 'UI tests', conclusion: 'skipped' }] })); process.exit(0); }
const responses = JSON.parse(fs.readFileSync(path.join(dir, 'responses.json'), 'utf8'));
const n = fs.readFileSync(path.join(dir, 'calls'), 'utf8').split('\\n').filter((l) => l.includes('/check-runs')).length;
const r = responses[Math.min(n, responses.length) - 1];
if (r === null) { process.stderr.write('HTTP 502\\n'); process.exit(1); }
process.stdout.write(JSON.stringify({ check_runs: r }));
`,
    );
    chmodSync(stub, 0o755);
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'wait-checks.mjs'), ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, WAIT_CHECKS_GH: stub },
    });
    return { status: r.status, out: r.stdout, err: r.stderr, calls: readFileSync(join(dir, 'calls'), 'utf8').split('\n').filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the loop polls the commit read-only until ci-ok is there, then exits 0 on success', () => {
  const r = runWith([[], [done('changes')], null, allGreen()]);
  assert.equal(r.status, 0, r.out + r.err);
  assert.match(r.out, new RegExp(`ci-ok concluded success on ${SHA}`));
  assert.equal(r.calls.length, 4);
  for (const call of r.calls) assert.equal(call, `api repos/{owner}/{repo}/commits/${SHA}/check-runs?per_page=100`);
});

test('a failed run exits 1 and names the failed job, its link and its failed steps', () => {
  const failed = withJob(withJob(allGreen(), 'ios', { conclusion: 'failure' }), 'ci-ok', { conclusion: 'failure' });
  const r = runWith([failed]);
  assert.equal(r.status, 1, r.out + r.err);
  assert.match(r.out, /wait-checks: ios: failure https:\/\/example\.invalid\/ios/);
  assert.match(r.out, /failed step: Unit tests \(failure\)/);
  assert.doesNotMatch(r.out, /failed step: UI tests/);
});

test('a cancelled run exits 3, a timeout 4, gh failing five times 2, a bad sha 2', () => {
  assert.equal(runWith([withJob(allGreen(), 'ci-ok', { conclusion: 'skipped' })]).status, 3);
  const timeout = runWith([[done('changes')]], [SHA, '--poll-s', '0', '--timeout-min', '0']);
  assert.equal(timeout.status, 4, timeout.out);
  assert.match(timeout.out, /still waiting for ci-ok/);
  const down = runWith([null]);
  assert.equal(down.status, 2);
  assert.equal(down.calls.length, 5);
  for (const args of [[], ['abc123'], [SHA, '--poll-s'], [SHA, SHA], ['main']]) {
    const r = runWith([allGreen()], args);
    assert.equal(r.status, 2, args.join(' '));
    assert.deepEqual(r.calls, []);
  }
});

test('the script only reads: gh api GET on check runs and jobs, nothing else', () => {
  const code = readFileSync(join(root, 'scripts', 'wait-checks.mjs'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  const calls = [...code.matchAll(/gh\(\[([^\]]*)\]\)/g)].map((m) => m[1]);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call, /^'api', `repos\/\{owner\}\/\{repo\}\/(commits|actions\/jobs)\//);
    assert.doesNotMatch(call, /-X|--method|-f|-F|merge|rerun/);
  }
});
