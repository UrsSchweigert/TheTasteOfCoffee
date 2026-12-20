// Tests for scripts/local-check.sh, the Mac lead's pre-push check. Run:
//   node --test scripts/local-check.test.mjs   (needs `npm ci` in contracts/ for the yaml package)
// They use --list only (the plan, nothing is run), so they need no Xcode and pass on Linux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSteps, referencedIds } from './ci/steps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'scripts', 'local-check.sh');
const ci = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(
  readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'),
);

const { steps } = loadSteps();

function list(args = [], { script = SCRIPT, env = {} } = {}) {
  const r = spawnSync('bash', [script, '--list', ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME ?? '', ...env },
  });
  const steps = r.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const m = /^(\w+): \(([^)]+)\) (.*)$/.exec(line);
      assert.ok(m, `not a step line: ${line}`);
      return { group: m[1], dir: m[2], cmd: m[3] };
    });
  return { status: r.status, steps, err: r.stderr };
}

/** The commands of a CI job: one entry per line of every `run`, with the step's directory. */
function ciCommands(jobId) {
  const job = ci.jobs[jobId];
  const out = [];
  for (const step of job.steps) {
    if (!step.run) continue;
    const dir = step['working-directory'] ?? job.defaults?.run?.['working-directory'] ?? '.';
    for (const line of step.run.split('\n').map((l) => l.trim())) {
      // A shared step (scripts/ci/steps.json, M19-T43) is its listed command in its listed directory.
      const shared = steps.find((s) => referencedIds(line).includes(s.id));
      if (shared) out.push({ dir: shared.dir, cmd: shared.cmd });
      else if (/^(node |npm |scripts\/)/.test(line)) out.push({ dir, cmd: line });
    }
  }
  return out;
}

test('the plan holds every check of the Linux CI jobs, in the same directory', () => {
  const plan = list(['--no-ios'], { env: { DYNAMODB_ENDPOINT: 'http://localhost:8000' } });
  assert.equal(plan.status, 0, plan.err);
  const has = (dir, cmd) => plan.steps.some((s) => s.dir === dir && s.cmd === cmd);
  let checked = 0;
  for (const jobId of ['workflow-lint', 'contracts', 'backend', 'infra']) {
    for (const { dir, cmd } of ciCommands(jobId)) {
      if (cmd === 'npm ci') continue; // installed on demand, when node_modules is older than the lockfile
      checked += 1;
      const testFile = /^node --test (scripts\/(?:ci\/)?[^/ ]+\.test\.mjs)$/.exec(cmd)?.[1];
      if (testFile) {
        // The script tests run through two globs, so a new test file needs no edit here.
        const glob = testFile.startsWith('scripts/ci/') ? 'scripts/ci/*.test.mjs' : 'scripts/*.test.mjs';
        assert.ok(plan.steps.some((s) => s.dir === '.' && s.cmd.startsWith('node --test') && s.cmd.endsWith(glob)), `${jobId}: ${cmd}`);
      } else if (/^npm run test:(integration|replay)$/.test(cmd)) {
        assert.ok(has(dir, `REQUIRE_DYNAMODB_LOCAL=1 ${cmd}`), `${jobId}: ${cmd}`);
      } else {
        assert.ok(has(dir, cmd), `${jobId}: (${dir}) ${cmd} is not in the local check`);
      }
    }
  }
  assert.ok(checked >= 30, `only ${checked} CI commands found: the derivation is broken`);
  // Without a DynamoDB Local endpoint the two suites that need one are left to CI.
  const without = list(['--no-ios']);
  assert.ok(!without.steps.some((s) => /test:(integration|replay)/.test(s.cmd)));
});

test('the ios group runs the CI unit step, and the UI suites only when asked', () => {
  const unitOnly = list(['--only', 'ios', '--ios']).steps;
  assert.ok(unitOnly.every((s) => s.group === 'ios' && s.dir === 'ios'));
  const build = unitOnly.find((s) => s.cmd.startsWith('xcodebuild build-for-testing'));
  const unit = unitOnly.find((s) => s.cmd.includes('-only-testing:CupmarkTests'));
  assert.ok(build && unit);
  assert.ok(unitOnly.indexOf(build) < unitOnly.indexOf(unit));
  for (const s of [build, unit]) {
    assert.match(s.cmd, /-project Cupmark\.xcodeproj -scheme Cupmark -configuration Debug -destination "\$SIM_DESTINATION" -derivedDataPath "\$DERIVED_DATA"/);
    assert.match(s.cmd, /CODE_SIGNING_ALLOWED=NO$/);
  }
  assert.match(unit.cmd, /-test-timeouts-enabled YES/);
  assert.ok(!unitOnly.some((s) => s.cmd.includes('CupmarkUITests')));

  const entries = readFileSync(join(root, 'scripts', 'ci', 'pr-skipped-ui-tests.txt'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  assert.ok(entries.length > 0);
  const pr = list(['--only', 'ios', '--ui']).steps.find((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
  assert.ok(pr, '--ui implies the ios group');
  assert.match(pr.cmd, /-skip-testing:CupmarkUITests\/AccessibilityAuditTests/);
  for (const entry of entries) assert.ok(pr.cmd.includes(` -skip-testing:CupmarkUITests/${entry} `), entry);
  assert.equal(pr.cmd.match(/-skip-testing:/g).length, entries.length + 1);
  const full = list(['--only', 'ios', '--ui-full']).steps.find((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
  assert.equal(full.cmd.match(/-skip-testing:/g).length, 1, 'the full suite skips only the report-only audits');
  assert.match(full.cmd, /-only-testing:CupmarkUITests /, 'the full suite names the whole target');
  // ADR 0075: the smoke set names its tests one by one (scripts/ci/smoke-ui-tests.test.mjs checks the list).
  const smoke = list(['--only', 'ios', '--ui-smoke']).steps.find((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
  assert.ok(smoke, '--ui-smoke implies the ios group');
  const ids = smoke.cmd.match(/-only-testing:CupmarkUITests\/\w+\/test\w+/g);
  assert.ok(ids.length >= 20 && ids.length <= 30, `${ids.length} smoke tests`);
  assert.doesNotMatch(smoke.cmd, /-only-testing:CupmarkUITests |-skip-testing:/);
  assert.match(smoke.cmd, /-test-timeouts-enabled YES -default-test-execution-time-allowance 180 -maximum-test-execution-time-allowance 300 CODE_SIGNING_ALLOWED=NO$/);
});

test('the StoreKit prime of CI runs before the unit tests when the branch has it', () => {
  const steps = list(['--only', 'ios', '--ios']).steps;
  const prime = steps.findIndex((s) => s.cmd.includes('scripts/ci/prime-storekit.sh'));
  const hasPrime = readdirSync(join(root, 'scripts', 'ci')).includes('prime-storekit.sh');
  assert.equal(prime >= 0, hasPrime);
  if (hasPrime) {
    assert.ok(prime > steps.findIndex((s) => s.cmd.startsWith('xcodebuild build-for-testing')));
    assert.ok(prime < steps.findIndex((s) => s.cmd.includes('-only-testing:CupmarkTests')));
  }
});

// ADR 0055: the StoreKit tests are Mac-only. This is the one allow-listed difference between the CI
// unit step and the local one: the same arguments, except that CI skips exactly this class and has no prime.
test('the StoreKit tests are Mac-only: CI skips exactly that class, the local check runs it', () => {
  const MAC_ONLY = '-skip-testing:CupmarkTests/StoreKitTestSessionTests';
  for (const jobId of ['ios', 'ios-newest']) {
    const unit = ci.jobs[jobId].steps.find((s) => s.name === 'Unit tests');
    assert.deepEqual(unit.run.match(/-(?:only|skip)-testing:\S+/g), ['-only-testing:CupmarkTests', MAC_ONLY], jobId);
    assert.doesNotMatch(unit.run, /^"[^\n]*prime-storekit\.sh"/m, jobId);
  }
  const local = list(['--only', 'ios', '--ios']).steps.find((s) => s.cmd.includes('-only-testing:CupmarkTests'));
  assert.ok(!local.cmd.includes('-skip-testing:'), 'the Mac check skips no unit test');
  // Everything else equals CI's unit command: dropping the one allowed flag from CI's gives the local arguments.
  const ciUnit = ci.jobs.ios.steps.find((s) => s.name === 'Unit tests').run;
  for (const flag of ['-test-timeouts-enabled YES', '-default-test-execution-time-allowance 60', '-maximum-test-execution-time-allowance 180']) {
    assert.ok(ciUnit.includes(flag) && local.cmd.includes(flag), flag);
  }
});

// ADR 0056: the UI tests are Mac-only. This is the second allow-listed difference between CI and the local
// check (the first is the StoreKit class): CI has no UI step in any job, the local check has it.
test('the UI tests are Mac-only: no CI job runs CupmarkUITests, the local check does', () => {
  for (const [jobId, job] of Object.entries(ci.jobs)) {
    for (const step of job.steps) {
      const code = (step.run ?? '').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
      assert.doesNotMatch(code, /-(?:only|skip)-testing:CupmarkUITests/, `${jobId}: ${step.name}`);
      assert.notEqual(step.name, 'UI tests', jobId);
    }
  }
  // Everything else of the CI ios job that runs xcodebuild is in the local plan (so no CI step disappears silently).
  const ciXcode = ci.jobs.ios.steps.filter((s) => /xcodebuild (build-for-testing|test-without-building)/.test(s.run ?? '')).map((s) => s.name);
  assert.deepEqual(ciXcode, ['Build for testing', 'Unit tests']);
  const local = list(['--only', 'ios', '--ui']).steps.filter((s) => s.cmd.startsWith('xcodebuild'));
  assert.equal(local.length, 3);
  assert.ok(local.some((s) => s.cmd.includes('-only-testing:CupmarkUITests')));
  assert.ok(list(['--only', 'ios', '--ui-full']).steps.some((s) => s.cmd.includes('-only-testing:CupmarkUITests')));
});

test('M19-T53: every UI run uses parallel testing by default; one worker is the documented override', () => {
  const find = (args, env) => list(['--only', 'ios', ...args], { env }).steps.find((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
  for (const mode of ['--ui-full', '--ui', '--ui-smoke']) {
    assert.match(find([mode]).cmd, / -parallel-testing-enabled YES -parallel-testing-worker-count 2 /, `${mode}: the default is parallel`);
    assert.match(find([mode, '--ui-workers', '1']).cmd, / -parallel-testing-enabled NO /, `${mode}: one worker switches parallel testing off`);
    assert.doesNotMatch(find([mode, '--ui-workers', '1']).cmd, /worker-count/);
    assert.match(find([mode, '--ui-workers', '2']).cmd, / -parallel-testing-enabled YES -parallel-testing-worker-count 2 /);
    assert.match(find([mode], { CUPMARK_UI_WORKERS: '1' }).cmd, / -parallel-testing-enabled NO /, 'the environment is the override');
    assert.match(find([mode], { CUPMARK_UI_WORKERS: '2' }).cmd, /-parallel-testing-worker-count 2 /);
  }
  assert.match(find(['--ui-full', '--ui-workers', '2']).cmd, /-skip-testing:CupmarkUITests\/AccessibilityAuditTests/, 'no coverage is dropped');
  const unit = list(['--only', 'ios', '--ui-smoke']).steps.find((s) => s.cmd.includes('-only-testing:CupmarkTests'));
  assert.doesNotMatch(unit.cmd, /parallel-testing/, 'the unit tests stay serial');
  for (const bad of ['0', '5', 'two', '']) {
    const r = list(['--only', 'ios', '--ui-full', '--ui-workers', bad]);
    assert.equal(r.status, 2, `--ui-workers ${bad}`);
    assert.equal(r.steps.length, 0);
  }
  assert.equal(list(['--ui-full', '--ui-workers']).status, 2);
});

test('usage errors exit 2 and run nothing', () => {
  for (const args of [['--nope'], ['--only', 'everything'], ['--only'], ['--base'], ['--ui', '--no-ios'], ['--ui', '--no-ui'], ['--ui-smoke', '--no-ui'], ['--ui-smoke', '--no-ios'], ['--ui-smoke', '--ui-full'], ['--ui', '--ui-smoke']]) {
    const r = list(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.deepEqual(r.steps, []);
  }
  assert.equal(list(['--only', 'contracts']).steps.length, 1);
});

// The automatic ios decision, in a throwaway repository that holds the script and ci.yml.
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'local-check-test',
  GIT_AUTHOR_EMAIL: 'local-check-test@example.invalid',
  GIT_COMMITTER_NAME: 'local-check-test',
  GIT_COMMITTER_EMAIL: 'local-check-test@example.invalid',
};
function iosAfter(change, opts) {
  return stepsAfter(change, opts).some((s) => s.group === 'ios');
}
function uiAfter(change, opts) {
  return stepsAfter(change, opts).some((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
}
function stepsAfter(change, { base = 'main', args = [] } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'local-check-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH, ...GIT_ENV } });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const write = (path, text = 'x\n') => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text, { flag: 'a' });
  };
  try {
    for (const f of ['scripts/local-check.sh', 'scripts/ci/steps.mjs', 'scripts/ci/steps.json', '.github/workflows/ci.yml', 'scripts/ci/pr-skipped-ui-tests.txt', 'scripts/ci/smoke-ui-tests.txt', '.nvmrc']) {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      copyFileSync(join(root, f), join(repo, f));
    }
    git('init', '-q', '-b', 'main');
    write('ios/Cupmark/RootView.swift');
    write('ios/README.md');
    write('docs/a.md');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('switch', '-q', '-c', 'task/x');
    change({ write, git });
    const r = list(['--base', base, ...args], { script: join(repo, 'scripts', 'local-check.sh'), env: GIT_ENV });
    assert.equal(r.status, 0, r.err);
    return r.steps;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}
const committed = (...paths) => ({ write, git }) => {
  for (const p of paths) write(p);
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
};

test('without --ios the ios group runs exactly when the change would start the macOS job in CI', () => {
  assert.equal(iosAfter(() => {}), false, 'no change');
  assert.equal(iosAfter(committed('docs/a.md', 'backend/src/a.ts', 'scripts/local-check.sh')), false);
  assert.equal(iosAfter(committed('ios/README.md')), false, 'Markdown directly under ios/');
  assert.equal(iosAfter(committed('scripts/ci/bounded.test.mjs')), false, 'a Node test of the CI helpers');
  assert.equal(iosAfter(committed('ios/Cupmark/RootView.swift')), true);
  assert.equal(iosAfter(committed('ios/Cupmark/Notes.md')), true, 'Markdown inside a synchronized folder');
  assert.equal(iosAfter(committed('contracts/vocabulary/v9/brew.json')), true);
  assert.equal(iosAfter(committed('contracts/openapi.yaml')), true);
  assert.equal(iosAfter(committed('scripts/ci/boot-simulator.sh')), true);
  assert.equal(iosAfter(committed('.github/workflows/ci.yml')), true);
  // Work that is not committed yet counts: the check runs before the commit too.
  assert.equal(iosAfter(({ write }) => write('ios/Cupmark/RootView.swift')), true, 'an edited tracked file');
  assert.equal(iosAfter(({ write }) => write('ios/Cupmark/New.swift')), true, 'an untracked file');
  assert.equal(iosAfter(({ write }) => write('docs/new.md')), false);
  // Any doubt runs it.
  assert.equal(iosAfter(committed('docs/a.md'), { base: 'no-such-ref' }), true);
});

// ADR 0056: CI has no UI step, so a change to a screen or a UI test runs UI tests locally by default.
// ADR 0075: that default is the smoke set, not the lighter suite and not the full one.
test('the ios group runs the smoke set by default when the change touches ios/Cupmark/ or ios/CupmarkUITests/', () => {
  const auto = stepsAfter(committed('ios/Cupmark/RootView.swift')).find((s) => s.cmd.includes('-only-testing:CupmarkUITests'));
  assert.match(auto.cmd, /-only-testing:CupmarkUITests\/\w+\/test\w+ /);
  assert.doesNotMatch(auto.cmd, /-only-testing:CupmarkUITests |-skip-testing:/);
  assert.equal(uiAfter(committed('ios/Cupmark/RootView.swift')), true);
  assert.equal(uiAfter(committed('ios/CupmarkUITests/HomeScreenUITests.swift')), true);
  assert.equal(uiAfter(({ write }) => write('ios/Cupmark/New.swift')), true, 'an untracked file');
  assert.equal(uiAfter(committed('ios/CupmarkTests/StoreTests.swift')), false, 'a unit test file only');
  assert.equal(uiAfter(committed('contracts/openapi.yaml')), false, 'the ios group runs, the UI tests do not');
  assert.equal(uiAfter(committed('ios/Cupmark/RootView.swift'), { args: ['--no-ui'] }), false);
  assert.equal(uiAfter(committed('ios/Cupmark/RootView.swift'), { args: ['--ios'] }), false, 'forced ios group: --ui is explicit');
  assert.equal(uiAfter(committed('docs/a.md')), false);
});

// ADR 0075: xcodebuild is silent about an `-only-testing` id that names no test, so the smoke step
// counts. Run for real in a throwaway repository, with a stub `xcodebuild` first on PATH.
function smokeRun({ executed, list, log, summary } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'local-check-smoke-'));
  try {
    for (const f of ['scripts/local-check.sh', 'scripts/ci/steps.mjs', 'scripts/ci/steps.json', '.github/workflows/ci.yml', 'scripts/ci/smoke-ui-tests.txt', '.nvmrc']) {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      copyFileSync(join(root, f), join(repo, f));
    }
    if (list !== undefined) writeFileSync(join(repo, 'scripts', 'ci', 'smoke-ui-tests.txt'), list);
    if (log !== undefined) writeFileSync(join(repo, 'fake.log'), log);
    if (summary !== undefined) {
      writeFileSync(join(repo, 'summary.json'), summary);
      mkdirSync(join(repo, 'bin'), { recursive: true });
      writeFileSync(join(repo, 'bin', 'xcrun'), `#!/bin/bash\ncat "${repo}/summary.json"\n`, { mode: 0o755 });
    }
    mkdirSync(join(repo, 'ios'));
    mkdirSync(join(repo, 'bin'), { recursive: true });
    writeFileSync(
      join(repo, 'bin', 'xcodebuild'),
      `#!/bin/bash
echo "$*" >> "${repo}/xcodebuild.log"
case "$*" in
  -version) echo "Xcode 99" ;;
  *-only-testing:CupmarkUITests/*) [ ! -f "${repo}/summary.json" ] || mkdir -p "${repo}/ios/DerivedData/Logs/Test/X.xcresult"; if [ -n "$FAKE_LOG" ]; then cat "$FAKE_LOG"; else printf '\\t Executed %s tests, with 0 failures (0 unexpected) in 1.0 (1.0) seconds\\n' "$FAKE_EXECUTED"; fi ;;
  *-only-testing:CupmarkTests*) printf '\\t Executed 5 tests, with 0 failures (0 unexpected) in 1.0 (1.0) seconds\\n' ;;
esac
`,
      { mode: 0o755 },
    );
    const r = spawnSync('bash', [join(repo, 'scripts', 'local-check.sh'), '--only', 'ios', '--ui-smoke'], {
      encoding: 'utf8',
      env: { PATH: `${join(repo, 'bin')}:${process.env.PATH}`, HOME: repo, ...GIT_ENV, CUPMARK_SIM_DESTINATION: 'platform=iOS Simulator,id=stub', LOCAL_CHECK_LOG_DIR: join(repo, 'logs'), FAKE_EXECUTED: String(executed), FAKE_LOG: log === undefined ? '' : join(repo, 'fake.log') },
    });
    let calls = '';
    try {
      calls = readFileSync(join(repo, 'xcodebuild.log'), 'utf8');
    } catch {
      // nothing was run
    }
    return { status: r.status, out: r.stdout + r.stderr, calls };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}
const smokeEntries = readFileSync(join(root, 'scripts', 'ci', 'smoke-ui-tests.txt'), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.trim().startsWith('#')).length;

test('the smoke step fails when xcodebuild executed another number of tests than the list names', () => {
  const ok = smokeRun({ executed: smokeEntries });
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /local-check: OK .*smoke set/);
  const fewer = smokeRun({ executed: smokeEntries - 1 });
  assert.equal(fewer.status, 1, fewer.out);
  assert.match(fewer.out, new RegExp(`FAILED \\[ios\\] the smoke set names ${smokeEntries} tests, xcodebuild executed ${smokeEntries - 1}\\.`));
  assert.doesNotMatch(fewer.out, /local-check: OK/);
  assert.equal(smokeRun({ executed: 0 }).status, 1);
});

test('an entry of the smoke list that is not a test id is refused before anything runs', () => {
  const good = 'CupmarkUITests/HomeScreenUITests/testABagTileOpensTheBagScreen  # the reason\n';
  for (const bad of ['CupmarkUITests/HomeScreenUITests', 'HomeScreenUITests/testA', 'CupmarkUITests/Home/testA;touch${IFS}x', 'CupmarkUITests/Home/testA$(id)', 'CupmarkTests/Home/testA', 'CupmarkUITests/Home/testA -skip-testing:x']) {
    const r = smokeRun({ executed: 1, list: `${good}${bad}\n` });
    assert.equal(r.status, 1, `${bad}: ${r.out}`);
    assert.match(r.out, /smoke-ui-tests\.txt: not a test id/);
    assert.doesNotMatch(r.calls, /test-without-building/, `${bad}: no test step ran`);
  }
  const empty = smokeRun({ executed: 0, list: '# nothing\n' });
  assert.equal(empty.status, 1);
  assert.match(empty.out, /names no test/);
  assert.equal(smokeRun({ executed: 1, list: good }).status, 0);
});

test('the path list is the one of ci.yml, not a copy', () => {
  const text = readFileSync(SCRIPT, 'utf8');
  for (const entry of ci.jobs.changes.steps.find((s) => s.id === 'diff').env.IOS_PATHS.split(/\s+/)) {
    // The contracts entries are run by no step, so any mention would be a copied list.
    if (!entry.startsWith('contracts/')) continue;
    assert.ok(!text.includes(entry), `${entry} is hard-coded in local-check.sh`);
  }
  assert.match(text, /IOS_PATHS: >-/);
});

test('the script cannot reach AWS and never deploys', () => {
  const text = readFileSync(SCRIPT, 'utf8');
  assert.match(text, /unset AWS_PROFILE .*AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN/);
  assert.match(text, /export AWS_CONFIG_FILE=\/dev\/null/);
  assert.match(text, /export AWS_SHARED_CREDENTIALS_FILE=\/dev\/null/);
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /cdk\s+(deploy|destroy|bootstrap)|\baws\s|git push|gh /);
  for (const s of list(['--ios', '--ui-full'], { env: { DYNAMODB_ENDPOINT: 'x' } }).steps) {
    assert.doesNotMatch(s.cmd, /deploy|destroy|bootstrap|push/);
  }
});

// M19-T99: a parallel run has no "Executed N tests" line, and a result line can be cut by other output.
const parallelLog = (n, { cut = false, failedOne = false } = {}) =>
  Array.from({ length: n }, (_, i) => {
    if (cut && i === 3) return "Test case 'HomeScreenUITests.testTheTit2026-12-17 10:00:00.000 xcodebuild[1:2] IDELaunchParametersSnapshot";
    if (failedOne && i === 3) return `Test case 'HomeScreenUITests.test${i}()' failed on 'Clone 1 of iPhone' (1.0 seconds)`;
    return `Test case 'HomeScreenUITests.test${i}()' passed on 'Clone ${(i % 2) + 1} of iPhone' (1.0 seconds)`;
  }).join('\n') + '\n';

test('M19-T99: the smoke count survives a result line cut by interleaved output, and still fails on a missing test', () => {
  assert.equal(smokeRun({ log: parallelLog(smokeEntries) }).status, 0);
  const cut = smokeRun({ log: parallelLog(smokeEntries, { cut: true }) });
  assert.equal(cut.status, 0, cut.out);
  const missing = smokeRun({ log: parallelLog(smokeEntries - 1) });
  assert.equal(missing.status, 1, missing.out);
  assert.match(missing.out, new RegExp(`xcodebuild executed ${smokeEntries - 1}\\.`));
  const failedOne = smokeRun({ log: parallelLog(smokeEntries, { failedOne: true }) });
  assert.equal(failedOne.status, 1, failedOne.out);
});

test('M19-T99: the smoke count reads the top-level totals of the xcresult summary, not a device entry', () => {
  const sum = (n) => JSON.stringify({ devicesAndConfigurations: [{ passedTests: 3 }, { passedTests: 999 }], passedTests: n, failedTests: 0 });
  assert.equal(smokeRun({ log: 'no result lines\n', summary: sum(smokeEntries) }).status, 0);
  const short = smokeRun({ log: 'no result lines\n', summary: sum(smokeEntries - 1) });
  assert.equal(short.status, 1, short.out);
  assert.match(short.out, new RegExp(`xcodebuild executed ${smokeEntries - 1}\\.`));
});
