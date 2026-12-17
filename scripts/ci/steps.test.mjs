// Tests for scripts/ci/steps.json and steps.mjs (M19-T43): ci.yml and scripts/local-check.sh run the same
// checks. A step in one and not the other fails here unless an allowlist entry (with a reason) says why.
// Needs `npm ci` in contracts/ for the yaml parser. Run: node --test scripts/ci/steps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandStepRuns, findDrift, loadSteps, referencedIds } from './steps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const yaml = createRequire(join(root, 'contracts', 'package.json'))('yaml');
const parseCi = () => yaml.parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));

function localPlan() {
  const r = spawnSync('bash', [join(root, 'scripts', 'local-check.sh'), '--list', '--no-ios', '--only', 'scripts', '--only', 'contracts', '--only', 'backend', '--only', 'infra', '--only', 'admin'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME ?? '', DYNAMODB_ENDPOINT: 'http://localhost:8000' },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\n').filter(Boolean).map((line) => {
    const m = /^\w+: \(([^)]+)\) (.*)$/.exec(line);
    assert.ok(m, `not a step line: ${line}`);
    return { dir: m[1], cmd: m[2] };
  });
}

const setup = () => ({ list: loadSteps(), ci: parseCi(), plan: localPlan() });

test('ci.yml and local-check.sh run the same checks (no drift)', () => {
  assert.deepEqual(findDrift(setup()), []);
});

test('the list is well formed: unique ids, known groups, every step run by a CI job', () => {
  const { steps } = loadSteps();
  assert.ok(steps.length >= 25, `${steps.length} steps`);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
  for (const s of steps) {
    assert.match(s.id, /^[a-z0-9-]+$/);
    assert.ok(['scripts', 'contracts', 'backend', 'infra', 'admin'].includes(s.group), s.id);
    assert.ok(s.ciJobs.length > 0 && s.cmd && s.dir, s.id);
  }
});

test('drift is found: a step dropped from ci.yml, from local-check.sh, or added to either', () => {
  const base = setup();
  assert.deepEqual(findDrift(base), []);
  // A shared step removed from ci.yml.
  const noCi = structuredClone(base.ci);
  noCi.jobs.contracts.steps = noCi.jobs.contracts.steps.filter((s) => !/run no-sdks/.test(s.run ?? ''));
  assert.match(findDrift({ ...base, ci: noCi }).join('\n'), /no-sdks: ci\.yml job contracts does not run it/);
  // A new inline command in ci.yml.
  const extra = structuredClone(base.ci);
  extra.jobs.backend.steps.push({ name: 'Extra check', run: 'node scripts/extra.mjs' });
  assert.match(findDrift({ ...base, ci: extra }).join('\n'), /"Extra check" is in ci\.yml but neither in steps\.json nor/);
  // A step missing locally, and a command only the local check runs.
  assert.match(findDrift({ ...base, plan: base.plan.filter((p) => p.cmd !== 'npm run synth') }).join('\n'), /infra-synth: local-check\.sh does not run/);
  assert.match(findDrift({ ...base, plan: [...base.plan, { dir: '.', cmd: 'node scripts/local-extra.mjs' }] }).join('\n'), /local-extra\.mjs, which is neither/);
  // A stale allowlist entry and an allowlist entry without a reason.
  const stale = structuredClone(base.list);
  stale.ciOnly.push({ job: 'backend', name: 'Gone', reason: 'a step that no longer exists' });
  assert.match(findDrift({ ...base, list: stale }).join('\n'), /stale ciOnly entry: backend \/ Gone/);
  const noReason = structuredClone(base.list);
  noReason.ciOnly[0].reason = '';
  assert.match(findDrift({ ...base, list: noReason }).join('\n'), /without a reason/);
  // A step run by a job it does not list.
  const wrongJob = structuredClone(base.ci);
  wrongJob.jobs.infra.steps.push({ name: 'Lint again', run: 'node scripts/ci/steps.mjs run backend-lint' });
  assert.match(findDrift({ ...base, ci: wrongJob }).join('\n'), /runs backend-lint, which lists ciJobs backend/);
});

test('the macOS jobs are out of scope: their steps stay local-only', () => {
  const { ci } = setup();
  for (const id of ['ios', 'ios-newest']) assert.ok(ci.jobs[id].steps.some((s) => /xcodebuild/.test(s.run ?? '')));
  const refs = Object.entries(ci.jobs).filter(([, j]) => (j.steps ?? []).some((s) => referencedIds(s.run ?? '').length > 0)).map(([id]) => id);
  assert.ok(!refs.includes('ios') && !refs.includes('ios-newest'));
});

test('steps.mjs: run executes the listed command in its directory and passes the exit code; unknown ids fail', () => {
  const run = (...args) => spawnSync('node', [join(root, 'scripts', 'ci', 'steps.mjs'), ...args], { encoding: 'utf8' });
  assert.equal(run('run', 'no-such-step').status, 2);
  assert.equal(run('run').status, 2);
  assert.equal(run('list', 'contracts').stdout, 'contracts|-|npm test\n');
  assert.equal(run('list', 'infra').stdout.trim().split('\n').length, 4);
  assert.match(run('list', 'backend').stdout, /^\.\|-\|node scripts\/check-licences\.mjs backend\n/);
  assert.match(run('list', 'backend').stdout, /\nbackend\|DYNAMODB_ENDPOINT\|REQUIRE_DYNAMODB_LOCAL=1 npm run test:integration\n/);
});

test('the admin page has its own CI job and local group: tests, type check, build', () => {
  const { list, ci } = setup();
  const admin = list.steps.filter((s) => s.group === 'admin');
  assert.deepEqual(admin.map((s) => `${s.dir}: ${s.cmd}`), ['.: node scripts/check-licences.mjs admin', 'admin: npm test', 'admin: npx tsc --noEmit', 'admin: npm run build']);
  assert.ok(admin.every((s) => s.ciJobs.length === 1 && s.ciJobs[0] === 'admin'));
  assert.ok(ci.jobs.admin, 'ci.yml has an admin job');
  assert.ok(ci.jobs['ci-ok'].needs.includes('admin'));
  assert.equal(ci.jobs.admin.if, "github.event_name != 'schedule'", 'no path filter: an admin-only change starts it');
});

test('steps.mjs run: the command runs in its directory, and its exit code is the step result', () => {
  const dir = mkdtempSync(join(tmpdir(), 'steps-run-'));
  try {
    mkdirSync(join(dir, 'scripts', 'ci'), { recursive: true });
    mkdirSync(join(dir, 'sub'));
    copyFileSync(join(root, 'scripts', 'ci', 'steps.mjs'), join(dir, 'scripts', 'ci', 'steps.mjs'));
    writeFileSync(join(dir, 'scripts', 'ci', 'steps.json'), JSON.stringify({ steps: [
      { id: 'where', dir: 'sub', cmd: 'basename "$PWD"' },
      { id: 'bad', dir: '.', cmd: 'exit 3' },
      { id: 'pipe', dir: '.', cmd: 'false | cat' },
    ] }));
    const run = (id) => spawnSync('node', [join(dir, 'scripts', 'ci', 'steps.mjs'), 'run', id], { encoding: 'utf8' });
    assert.equal(run('where').stdout.trim(), 'sub');
    assert.equal(run('bad').status, 3);
    assert.notEqual(run('pipe').status, 0, 'pipefail, as GitHub runs a step');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('expandStepRuns replaces only exact step lines', () => {
  const steps = [{ id: 'a-b', cmd: 'node --test scripts/*.test.mjs' }];
  assert.equal(expandStepRuns('set -e\nnode scripts/ci/steps.mjs run a-b\n', steps), 'set -e\nnode --test scripts/*.test.mjs\n');
  assert.equal(expandStepRuns('echo node scripts/ci/steps.mjs run a-b', steps), 'echo node scripts/ci/steps.mjs run a-b');
  assert.equal(expandStepRuns('node scripts/ci/steps.mjs run missing', steps), 'node scripts/ci/steps.mjs run missing');
});
