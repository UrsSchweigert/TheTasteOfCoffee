// Guard tests for scripts/ci/pr-skipped-ui-tests.txt (M2-T74) and for the shell of the
// `UI tests` step of ci.yml that reads it. Run in the contracts job (Linux).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const listPath = join(root, 'scripts', 'ci', 'pr-skipped-ui-tests.txt');
const uiDir = join(root, 'ios', 'CupmarkUITests');

const parse = (text) => text.split('\n').map((l) => l.replace(/\r$/, '').trim()).filter((l) => l !== '' && !l.startsWith('#'));
const entries = parse(readFileSync(listPath, 'utf8'));

const ci = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));
const uiStep = ci.jobs.ios.steps.find((s) => s.name === 'UI tests');

// class name -> set of test methods, read from the Swift sources.
const sources = new Map();
for (const f of readdirSync(uiDir).filter((n) => n.endsWith('.swift'))) {
  const text = readFileSync(join(uiDir, f), 'utf8');
  for (const m of text.matchAll(/class\s+(\w+)\s*:\s*\w*XCTestCase|class\s+(\w+)\s*:\s*\w+/g)) {
    const name = m[1] ?? m[2];
    const body = text.slice(m.index);
    const next = body.slice(1).search(/\n(?:final\s+)?class\s+\w+\s*:/);
    const slice = next === -1 ? body : body.slice(0, next + 1);
    const methods = sources.get(name) ?? new Set();
    for (const t of slice.matchAll(/func\s+(test\w*)\s*\(/g)) methods.add(t[1]);
    sources.set(name, methods);
  }
}

test('the list has entries and every one names an existing class or Class/method', () => {
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.match(e, /^\w+(\/test\w+)?$/, `bad entry format: ${e}`);
    const [cls, method] = e.split('/');
    assert.ok(sources.has(cls), `no class ${cls} in ios/CupmarkUITests (entry ${e})`);
    if (method !== undefined) assert.ok(sources.get(cls).has(method), `no test ${method} in ${cls} (entry ${e})`);
  }
});

test('no duplicates, and no method entry whose class is skipped whole', () => {
  assert.equal(new Set(entries).size, entries.length);
  const whole = new Set(entries.filter((e) => !e.includes('/')));
  for (const e of entries) if (e.includes('/')) assert.ok(!whole.has(e.split('/')[0]), `${e} is covered by its whole class`);
});

test('the audit class and the delete-confirmation flow are never skipped on a pull request', () => {
  assert.ok(!entries.includes('AccessibilityAuditTests'));
  assert.ok(!entries.includes('AccessibilityVoiceOverTests'));
  assert.ok(!entries.includes('AveragesInContextUITests'));
  assert.ok(!entries.some((e) => e.startsWith('AveragesInContextUITests/testSwipingABrewAsksFirst')));
  assert.ok(sources.get('AveragesInContextUITests').has('testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt'));
});

test('the file is under scripts/ci/, which is in the ios path filter, and the ci.yml step reads that path', () => {
  const iosPaths = ci.jobs.changes.steps.find((s) => s.name === 'Paths that affect the app').env.IOS_PATHS.split(/\s+/);
  assert.ok(iosPaths.includes('scripts/ci/'));
  assert.match(uiStep.run, /scripts\/ci\/pr-skipped-ui-tests\.txt/);
  assert.ok(ci.jobs.contracts.steps.some((s) => /scripts\/ci\/pr-skipped-ui-tests\.test\.mjs/.test(s.run ?? '')));
});

test('the UI step budget and timeouts are unchanged', () => {
  assert.equal(uiStep['timeout-minutes'], 34);
  assert.match(uiStep.run, /xcodebuild-watchdog\.sh" 420 2 --/);
  assert.match(uiStep.run, /-default-test-execution-time-allowance 180/);
  assert.match(uiStep.run, /-maximum-test-execution-time-allowance 300/);
});

test('ios-audits.yml does not run the skipped tests by name', () => {
  const audits = readFileSync(join(root, '.github', 'workflows', 'ios-audits.yml'), 'utf8');
  for (const e of entries) assert.ok(!audits.includes(e), `ios-audits.yml mentions ${e}`);
});

// The shell of the step, up to the watchdog call, run as GitHub runs it (bash -eo pipefail, plus -u from the script).
const prelude = uiStep.run.slice(0, uiStep.run.indexOf('"$GITHUB_WORKSPACE/scripts/ci/xcodebuild-watchdog.sh"'));

function runPrelude(eventName, listText) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-skip-'));
  try {
    mkdirSync(join(dir, 'scripts', 'ci'), { recursive: true });
    if (listText !== undefined) writeFileSync(join(dir, 'scripts', 'ci', 'pr-skipped-ui-tests.txt'), listText);
    const script = `${prelude}\nfor a in \${SKIP_ARGS[@]+"\${SKIP_ARGS[@]}"}; do echo "ARG:$a"; done\necho "COUNT:$SKIPPED"\n`;
    writeFileSync(join(dir, 'step.sh'), script);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', join(dir, 'step.sh')], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_WORKSPACE: dir, EVENT_NAME: eventName },
    });
    const out = r.stdout + r.stderr;
    return { code: r.status, out, args: [...out.matchAll(/^ARG:(.*)$/gm)].map((m) => m[1]), count: out.match(/^COUNT:(\d+)$/m)?.[1] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('pull_request: one -skip-testing argument per entry, comments and blanks ignored, mode logged', () => {
  const r = runPrelude('pull_request', '# why\n\nA\r\n  \nB/testX\n# C\nD');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.args, ['-skip-testing:CupmarkUITests/A', '-skip-testing:CupmarkUITests/B/testX', '-skip-testing:CupmarkUITests/D']);
  assert.equal(r.count, '3');
  assert.match(r.out, /lighter suite for a pull request, skipping 3 entries/);
});

test('pull_request with an empty list (comments only) passes nothing and does not fail under set -u', () => {
  const r = runPrelude('pull_request', '# nothing\n\n');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.args, []);
  assert.equal(r.count, '0');
});

test('pull_request with the real list skips every entry', () => {
  const r = runPrelude('pull_request', readFileSync(listPath, 'utf8'));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.args, entries.map((e) => `-skip-testing:CupmarkUITests/${e}`));
});

test('pull_request with the list missing fails the step', () => {
  const r = runPrelude('pull_request', undefined);
  assert.notEqual(r.code, 0);
});

test('push, workflow_dispatch and schedule run the full suite: no entries, the list is not even read', () => {
  for (const event of ['push', 'workflow_dispatch', 'schedule']) {
    const r = runPrelude(event, readFileSync(listPath, 'utf8'));
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.args, [], event);
    assert.equal(r.count, '0');
    assert.match(r.out, /full suite/);
  }
  assert.equal(runPrelude('push', undefined).code, 0);
});

test('the step uses no bash 4 feature', () => {
  assert.doesNotMatch(uiStep.run.replace(/^\s*#.*$/gm, ''), /\bmapfile\b|\breadarray\b|declare -A|\$\{[^}]*,,[^}]*\}|\$\{[^}]*\^\^[^}]*\}|wait -n/);
});
