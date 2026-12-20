// Tests for scripts/nightly/full-ui-run.sh (M2-T197, ADR 0075), run against stub `xcrun`,
// `pgrep`, `git` and `df` executables and a stub checkout, so no simulator, build or
// network is needed and they pass on Linux. Run: node --test scripts/nightly-full-ui-run.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, utimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'scripts', 'nightly', 'full-ui-run.sh');
const work = mkdtempSync(join(tmpdir(), 'cupmark-nightly-ui-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

const UDID = '11111111-2222-3333-4444-555555555555';
const OLD_UDID = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE';
const stubs = {
  xcrun: `#!/bin/bash
echo "xcrun $*" >> "$FAKE_DIR/calls.log"
case "$2 $3" in
  "list devices") echo "    iPhone 18 Pro (99999999-9999-9999-9999-999999999999) (Shutdown)"; echo "    cupmark-nightly-2026-12-01_0230 (${OLD_UDID}) (Shutdown)" ;;
  "list runtimes") echo "iOS 26.4 (26.4 - 23E1) - com.apple.CoreSimulator.SimRuntime.iOS-26-4"; echo "iOS 27.2 (27.2 - 24B8117) - com.apple.CoreSimulator.SimRuntime.iOS-27-2"; echo "iOS 27.2 (27.2 - 24B9s) - com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4" ;;
esac
if [ "$2 $3" = "get test-results" ]; then [ -f "$FAKE_DIR/summary.json" ] && cat "$FAKE_DIR/summary.json" || exit 1; fi
if [ "$2" = create ]; then [ -z "\${FAKE_NO_DEVICE:-}" ] || { echo "Invalid device type" >&2; exit 1; }; echo ${UDID}; fi
exit 0
`,
  pgrep: `#!/bin/bash
[ -n "\${FAKE_BUSY:-}" ] && [ "\${@: -1}" = "$FAKE_BUSY" ] && exit 0
exit 1
`,
  git: `#!/bin/bash
echo "git $*" >> "$FAKE_DIR/calls.log"
case "$*" in *"log -1"*) echo "abc1234 The newest commit" ;; *fetch*) exit "\${FAKE_FETCH_CODE:-0}" ;; esac
exit 0
`,
  df: `#!/bin/bash
echo "Filesystem 1024-blocks Used Available Capacity Mounted"
echo "/dev/disk 1 1 $(( \${FAKE_FREE_GB:-150} * 1048576 )) 1% /"
`,
};
const CHECK = `#!/bin/bash
echo "local-check $* dest=$CUPMARK_SIM_DESTINATION" >> "$FAKE_DIR/calls.log"
mkdir -p "$LOCAL_CHECK_LOG_DIR"
cp "$FAKE_DIR/ui.log" "$LOCAL_CHECK_LOG_DIR/04-ios.log"
echo "Test Suite 'CupmarkTests.xctest' started" > "$LOCAL_CHECK_LOG_DIR/03-ios.log"
[ -z "\${FAKE_BUNDLE:-}" ] || mkdir -p "$(dirname "$0")/../ios/DerivedData/Logs/Test/New.xcresult"
[ "\${FAKE_CODE:-0}" = 0 ] || echo "local-check: FAILED [ios] xcodebuild test-without-building (exit 65, 9 s). Full output: x"
exit "\${FAKE_CODE:-0}"
`;
const caseLine = (cls, name, result) => `Test Case '-[CupmarkUITests.${cls} ${name}]' ${result} (12.345 seconds).`;
const UI_PASS = ["Test Suite 'CupmarkUITests.xctest' started at 2026-12-08 02:31:00.000.", caseLine('HomeScreenUITests', 'testA', 'passed'), caseLine('HomeScreenUITests', 'testB', 'passed'), caseLine('PaywallUITests', 'testC', 'passed'), ''].join('\n');
const UI_FAIL = ["Test Suite 'CupmarkUITests.xctest' started at 2026-12-08 02:31:00.000.", caseLine('HomeScreenUITests', 'testA', 'passed'), caseLine('HomeScreenUITests', 'testB', 'failed'), caseLine('PaywallUITests', 'testC', 'failed'), caseLine('PaywallUITests', 'testC', 'failed'), ''].join('\n');

// Real lines of a parallel run (M19-T53, 2 workers): lower-case "case", "passed on 'Clone N of ...'", Class.method().
const CLONE = "'Clone 1 of iPhone 18 Pro - CupmarkUITests-Runner (50407)'";
const parLine = (cls, name, result, clone = CLONE) => `Test case '${cls}.${name}()' ${result} on ${clone} (32.222 seconds)`;
const parHead = ["Testing started", `Test suite 'HomeScreenUITests' started on ${CLONE}`];
const PAR_PASS = [...parHead, parLine('HomeScreenUITests', 'testA', 'passed'), parLine('HomeScreenUITests', 'testB', 'passed'), parLine('PaywallUITests', 'testC', 'passed', "'Clone 2 of iPhone 18 Pro - CupmarkUITests-Runner (58576)'"), ''].join('\n');
const PAR_FAIL = [...parHead, parLine('HomeScreenUITests', 'testA', 'passed'), parLine('HomeScreenUITests', 'testB', 'failed'), parLine('PaywallUITests', 'testC', 'failed', "'Clone 2 of iPhone 18 Pro - CupmarkUITests-Runner (58576)'"), parLine('PaywallUITests', 'testC', 'failed'), parLine('PaywallUITests', 'testD', 'passed'), parLine('PaywallUITests', 'testD', 'passed'), ''].join('\n');

let n = 0;
function setup({ ui = UI_PASS, checkout = true, summary } = {}) {
  const fake = join(work, `case-${(n += 1)}`);
  const bin = join(fake, 'bin');
  const dir = join(fake, 'nightly');
  mkdirSync(bin, { recursive: true });
  for (const [name, text] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(fake, 'ui.log'), ui);
  if (summary !== undefined) writeFileSync(join(fake, 'summary.json'), summary);
  if (checkout) {
    mkdirSync(join(dir, 'checkout', 'scripts'), { recursive: true });
    const tdir = join(dir, 'checkout', 'ios', 'DerivedData', 'Logs', 'Test');
    for (const [i, name] of ['Old1', 'Old2', 'Old3', 'Old4', 'Old5'].entries()) {
      mkdirSync(join(tdir, `${name}.xcresult`), { recursive: true });
      const t = new Date(Date.now() - (10 + i) * 86400000);
      utimesSync(join(tdir, `${name}.xcresult`), t, t);
    }
    writeFileSync(join(dir, 'checkout', '.git'), 'gitdir: elsewhere\n');
    writeFileSync(join(dir, 'checkout', 'scripts', 'local-check.sh'), CHECK);
    chmodSync(join(dir, 'checkout', 'scripts', 'local-check.sh'), 0o755);
  }
  const run = (args = [], env = {}) => {
    const r = spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: fake, FAKE_DIR: fake, CUPMARK_NIGHTLY_DIR: dir, CUPMARK_NIGHTLY_REPO: join(fake, 'repo'), ...env },
    });
    const calls = existsSync(join(fake, 'calls.log')) ? readFileSync(join(fake, 'calls.log'), 'utf8') : '';
    const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
    return { status: r.status, out: r.stdout + r.stderr, calls, summary: read('latest-summary.txt'), skip: read('last-skip') };
  };
  return { fake, dir, run };
}
const daysAgo = (d) => `${Math.floor(Date.now() / 1000) - d * 86400} 2026-12-0X 02:30 old1234 An old commit (origin/main)\n`;

test('a pass: a clean simulator is created and deleted, the full suite runs, and the summary and the marker are written', () => {
  const { dir, run } = setup();
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, /git -C .*\/checkout checkout --force --quiet --detach origin\/main/);
  assert.match(r.calls, /xcrun simctl create cupmark-nightly-\d{4}-\d\d-\d\d_\d{6}-\d+ iPhone 18 Pro com\.apple\.CoreSimulator\.SimRuntime\.iOS-27-2\n/, 'the newest plain iOS runtime');
  assert.match(r.calls, new RegExp(`local-check --only ios --ui-full dest=platform=iOS Simulator,id=${UDID}\\n`));
  // Its own simulator goes, and the leftover of a crashed night; no other device is touched.
  assert.match(r.calls, new RegExp(`xcrun simctl delete ${UDID}`));
  assert.match(r.calls, new RegExp(`xcrun simctl delete ${OLD_UDID}`));
  assert.doesNotMatch(r.calls, /99999999|erase|delete (all|unavailable)/);
  assert.ok(r.calls.indexOf('local-check') < r.calls.lastIndexOf(`simctl delete ${UDID}`));
  for (const line of [/^result: PASS$/m, /^date: \d{4}-\d\d-\d\d \d\d:\d\d$/m, /^commit: abc1234 The newest commit \(origin\/main\)$/m, /^duration: \d+ min$/m, /^tests: 3 run, 3 passed, 0 failed$/m, /^failed tests: none$/m, /^last success: \d{4}-.* abc1234/m, /^log: .*\/logs\/full-ui-\d{4}-\d\d-\d\d_\d{6}-\d+\.log$/m]) {
    assert.match(r.summary, line);
  }
  assert.doesNotMatch(r.summary, /MISSED/, 'the first run has nothing to miss');
  assert.match(readFileSync(join(dir, 'last-success'), 'utf8'), /^\d+ \d{4}-\d\d-\d\d \d\d:\d\d abc1234/);
  assert.ok(existsSync(join(dir, 'last-run')));
  assert.ok(!existsSync(join(dir, 'lock')), 'the lock is released');
  const kept = readdirSync(join(dir, 'checkout', 'ios', 'DerivedData', 'Logs', 'Test')).sort();
  assert.deepEqual(kept, ['Old1.xcresult', 'Old2.xcresult', 'Old3.xcresult'], 'the three newest earlier result bundles stay, older ones are deleted');
  const status = run(['--status']);
  assert.equal(status.status, 0);
  assert.match(status.out, /^result: PASS$/m);
});

test('a failure: exit 1, the failed tests are named once each, and last-success is not written', () => {
  const { dir, run } = setup({ ui: UI_FAIL });
  writeFileSync(join(dir, 'last-success'), daysAgo(1));
  const before = readFileSync(join(dir, 'last-success'), 'utf8');
  const r = run([], { FAKE_CODE: '1' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.summary, /^result: FAIL$/m);
  assert.match(r.summary, /^tests: 3 run, 1 passed, 2 failed$/m);
  assert.match(r.summary, /^failed tests:\n {2}HomeScreenUITests\/testB\n {2}PaywallUITests\/testC\n(?! {2})/m);
  assert.match(r.summary, /^note: local-check: FAILED \[ios\]/m);
  assert.match(r.summary, /^last success: 2026-12-0X 02:30 old1234/m);
  assert.equal(readFileSync(join(dir, 'last-success'), 'utf8'), before);
  assert.ok(existsSync(join(dir, 'last-run')));
  assert.match(r.calls, new RegExp(`xcrun simctl delete ${UDID}`), 'the simulator is deleted after a failure too');
  assert.equal(run(['--status']).status, 1);
});

test('the summary reads the parallel log format too: passes and failures are counted once (M19-T53)', () => {
  const pass = setup({ ui: PAR_PASS }).run();
  assert.equal(pass.status, 0, pass.out);
  assert.match(pass.summary, /^tests: 3 run, 3 passed, 0 failed$/m);
  assert.match(pass.summary, /^failed tests: none$/m);
  const fail = setup({ ui: PAR_FAIL });
  const r = fail.run([], { FAKE_CODE: '1' });
  assert.equal(r.status, 1, r.out);
  assert.match(r.summary, /^result: FAIL$/m);
  assert.match(r.summary, /^tests: 4 run, 2 passed, 2 failed$/m);
  assert.match(r.summary, /^failed tests:\n {2}HomeScreenUITests\/testB\n {2}PaywallUITests\/testC\n(?! {2})/m);
});

test('it refuses to start while an Xcode build, a UI run or the local check is active', () => {
  for (const busy of ['xcodebuild', 'swift-frontend', 'CupmarkUITests-Runner', 'scripts/local-check\\.sh']) {
    const { dir, run } = setup();
    const r = run([], { FAKE_BUSY: busy });
    assert.equal(r.status, 3, `${busy}: ${r.out}`);
    assert.match(r.skip, /^result: SKIPPED$/m);
    assert.match(r.skip, /^note: not started: /m);
    assert.equal(r.summary, '', 'a skip is not a finished run');
    assert.equal(readdirSync(join(dir, 'summaries')).filter((f) => f.startsWith('skip-')).length, 1);
    assert.doesNotMatch(r.calls, /simctl create|local-check|git/);
    assert.ok(!existsSync(join(dir, 'last-run')) && !existsSync(join(dir, 'last-success')));
  }
});

test('it refuses to start under a live lock or with too little disk, and takes over a stale lock', () => {
  const live = setup();
  mkdirSync(join(live.dir, 'lock'), { recursive: true });
  writeFileSync(join(live.dir, 'lock', 'pid'), `${process.pid}\n`);
  writeFileSync(join(live.dir, 'lock', 'started'), '2026-12-08 02:30\n');
  const r = live.run();
  assert.equal(r.status, 3, r.out);
  assert.match(r.skip, /holds the lock/);
  assert.equal(readFileSync(join(live.dir, 'lock', 'pid'), 'utf8'), `${process.pid}\n`, "the other run's lock stays");
  const inProgress = live.run(['--status']);
  assert.match(inProgress.out, new RegExp(`a run is in progress \\(pid ${process.pid}, started 2026-12-08 02:30\\)`));
  assert.equal(readFileSync(join(live.dir, 'lock', 'pid'), 'utf8'), `${process.pid}\n`, '--status leaves the lock alone');

  const stale = setup();
  mkdirSync(join(stale.dir, 'lock'), { recursive: true });
  writeFileSync(join(stale.dir, 'lock', 'pid'), '99999999\n');
  assert.equal(stale.run().status, 0);

  const full = setup();
  const low = full.run([], { FAKE_FREE_GB: '12' });
  assert.equal(low.status, 3, low.out);
  assert.match(low.skip, /only 12 GB free on the disk, 30 GB are needed/);
  assert.doesNotMatch(low.calls, /simctl create|local-check/);
  assert.ok(!existsSync(join(full.dir, 'checkout', 'ios', 'DerivedData')), 'its own build products are freed first');
  assert.ok(!existsSync(join(full.dir, 'lock')));
});

test('a missed night is said loudly, in the summary and by --status, until a run finishes', () => {
  const { dir, run } = setup();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'last-run'), daysAgo(3));
  const status = run(['--status']);
  assert.equal(status.status, 1);
  assert.match(status.out, /^!!! NIGHTLY UI RUN MISSED: no nightly run finished in the last 7[12] hours \(the last one: 2026-12-0X 02:30 old1234/m);
  assert.doesNotMatch(status.calls, /./, '--status starts nothing');
  const skipped = run([], { FAKE_BUSY: 'xcodebuild' });
  assert.match(skipped.skip, /^!!! NIGHTLY UI RUN MISSED: no nightly run finished in the last 7[12] hours/m);
  const ok = run();
  assert.equal(ok.status, 0, ok.out);
  assert.doesNotMatch(ok.summary, /MISSED/);
  assert.equal(run(['--status']).status, 0);
  // Never run at all: --status says so too.
  const fresh = setup().run(['--status']);
  assert.equal(fresh.status, 1);
  assert.match(fresh.out, /^!!! NIGHTLY UI RUN MISSED: no nightly run has ever finished here/m);
});

// The reviewer's case: a failure at night, then a skipped start. The failure must stay in sight.
test('a skipped start never replaces the summary of the last finished run', () => {
  const { dir, run } = setup({ ui: UI_FAIL });
  assert.equal(run([], { FAKE_CODE: '1' }).status, 1);
  const failed = readFileSync(join(dir, 'latest-summary.txt'), 'utf8');
  const logsBefore = readdirSync(join(dir, 'logs'));
  const failLog = readFileSync(join(dir, 'logs', logsBefore[0]), 'utf8');
  const skipped = run([], { FAKE_BUSY: 'xcodebuild' });
  assert.equal(skipped.status, 3);
  assert.equal(skipped.summary, failed, 'latest-summary.txt is untouched by the skip');
  assert.match(skipped.skip, /^result: SKIPPED$/m);
  assert.equal(readFileSync(join(dir, 'logs', logsBefore[0]), 'utf8'), failLog, "the failed run's log is not truncated");
  assert.equal(readdirSync(join(dir, 'logs')).length, 2, 'the skip has a log of its own');
  const status = run(['--status']);
  assert.equal(status.status, 1);
  assert.match(status.out, /^result: FAIL$/m);
  assert.match(status.out, /^ {2}HomeScreenUITests\/testB$/m);
  assert.match(status.out, /the newest start was SKIPPED, after the run above:\n {2}Cupmark nightly full UI run\n {2}result: SKIPPED/);
  assert.ok(status.out.indexOf('result: FAIL') < status.out.indexOf('result: SKIPPED'));
  // A pass after it: the skip is older than the finished run and is no longer shown.
  writeFileSync(join(dir, '..', 'ui.log'), UI_PASS);
  assert.equal(run().status, 0);
  const after = run(['--status']);
  assert.equal(after.status, 0);
  assert.doesNotMatch(after.out, /SKIPPED/);
});

test('without a checkout it adds a detached worktree; a failed fetch or a missing device is said', () => {
  const none = setup({ checkout: false });
  const r = none.run();
  assert.match(r.calls, /git -C .*\/repo worktree add --force --quiet --detach .*\/nightly\/checkout origin\/main/);
  assert.equal(r.status, 3, 'the stub git creates nothing, so the check script is missing');
  assert.match(r.skip, /local-check\.sh is missing/);

  const offline = setup().run([], { FAKE_FETCH_CODE: '1' });
  assert.equal(offline.status, 0);
  assert.match(offline.summary, /^note: git fetch failed/m);

  const noDevice = setup().run([], { FAKE_NO_DEVICE: '1' });
  assert.equal(noDevice.status, 3);
  assert.match(noDevice.skip, /cannot create a "iPhone 18 Pro" simulator/);
  assert.doesNotMatch(noDevice.calls, /local-check/);
});

test('--dry-run changes nothing, and a wrong option is a usage error', () => {
  const { dir, run } = setup({ checkout: false });
  const r = run(['--dry-run']);
  assert.equal(r.status, 0);
  assert.match(r.out, /would test origin\/main/);
  assert.ok(!existsSync(dir));
  assert.equal(r.calls, '');
  assert.equal(run(['--nope']).status, 2);
  assert.equal(run(['--status', '--dry-run']).status, 2);
});

test('the script installs nothing, and the launchd template is a template', () => {
  const code = readFileSync(SCRIPT, 'utf8').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /launchctl|Library\/LaunchAgents|\baws\s|git push|gh |cdk |simctl (erase|delete) (all|unavailable)|killall|pkill/);
  const plist = readFileSync(join(root, 'scripts', 'nightly', 'app.cupmark.nightly-ui.plist.template'), 'utf8');
  // One string for a missed night, in the script, the README and the ADR (with its CLAUDE.md wording).
  for (const doc of ['scripts/nightly/full-ui-run.sh', 'scripts/nightly/README.md', 'docs/decisions/0075-ui-smoke-set-and-nightly-full-run.md']) {
    const text = readFileSync(join(root, doc), 'utf8');
    assert.ok(text.includes('!!! NIGHTLY UI RUN MISSED'), doc);
    assert.doesNotMatch(text, /!!! MISSED/, doc);
  }
  assert.match(plist, /<key>Label<\/key>\s*<string>app\.cupmark\.nightly-ui<\/string>/);
  assert.match(plist, /<key>StartCalendarInterval<\/key>/);
  assert.match(plist, /__HOME__/, 'placeholders, not a real path');
  assert.doesNotMatch(plist, /\/Users\/[a-z]/i);
  assert.doesNotMatch(plist, /<key>RunAtLoad<\/key>\s*<true\/>/, 'loading the job must not start a run');
  assert.ok(plist.includes('checkout/scripts/nightly/full-ui-run.sh'));
});

// M19-T99: the counts come from the result bundle, not from the log.
const summaryJson = (p, f, sk = 0) => JSON.stringify({ devicesAndConfigurations: [{ device: {}, passedTests: 7, failedTests: 1, skippedTests: 0 }, { device: {}, passedTests: 900, failedTests: 0, skippedTests: 0 }], passedTests: p, failedTests: f, skippedTests: sk, totalTestCount: p + f + sk, result: f ? 'Failed' : 'Passed' });

test('M19-T99: the counts are read from the result bundle, whatever the log shows', () => {
  // A serial log, a parallel log and a log with no result lines at all: the bundle wins.
  for (const ui of [UI_PASS, PAR_PASS, "Testing started\nTest suite 'HomeScreenUITests' started on 'Clone 1 of X'\n"]) {
    const r = setup({ ui, summary: summaryJson(41, 0, 2) }).run([], { FAKE_BUNDLE: '1' });
    assert.equal(r.status, 0, r.out);
    assert.match(r.summary, /^tests: 43 run, 41 passed, 0 failed, 2 skipped$/m);
  }
  const fail = setup({ ui: PAR_FAIL, summary: summaryJson(40, 3) }).run([], { FAKE_BUNDLE: '1', FAKE_CODE: '1' });
  assert.equal(fail.status, 1, fail.out);
  assert.match(fail.summary, /^tests: 43 run, 40 passed, 3 failed$/m);
  assert.match(fail.summary, /^failed tests:\n {2}HomeScreenUITests\/testB\n/m);
});

test('M19-T99: a missing or unreadable bundle never says "did not start" when the step ran', () => {
  const empty = setup({ ui: PAR_PASS, summary: summaryJson(0, 0) }).run([], { FAKE_BUNDLE: '1' });
  assert.match(empty.summary, /^tests: 3 run, 3 passed, 0 failed$|^tests: passed, count unknown$/m);
  const emptyNoLog = setup({ ui: "Testing started\nTest suite 'HomeScreenUITests' started on 'Clone 1 of X'\n", summary: summaryJson(0, 0) }).run([], { FAKE_BUNDLE: '1' });
  assert.match(emptyNoLog.summary, /^tests: passed, count unknown$/m);
  const noBundle = setup({ ui: "Testing started\nTest suite 'HomeScreenUITests' started on 'Clone 1 of X'\n" }).run();
  assert.equal(noBundle.status, 0, noBundle.out);
  assert.match(noBundle.summary, /^tests: passed, count unknown$/m);
  const unreadable = setup({ ui: "Testing started\nTest suite 'HomeScreenUITests' started on 'Clone 1 of X'\n" }).run([], { FAKE_BUNDLE: '1' });
  assert.match(unreadable.summary, /^tests: passed, count unknown$/m);
  const failedStep = setup({ ui: "Testing started\nTest suite 'HomeScreenUITests' started on 'Clone 1 of X'\n" }).run([], { FAKE_CODE: '1' });
  assert.match(failedStep.summary, /^tests: failed, count unknown$/m);
  // The step did not run at all: nothing in any log, no bundle.
  const none = setup({ ui: 'nothing here\n' }).run();
  assert.match(none.summary, /^tests: the UI tests did not start$/m);
});

test('M19-T99: a bundle left from an earlier night is not read as this run', () => {
  const r = setup({ ui: 'nothing here\n', summary: summaryJson(99, 0) }).run();
  assert.match(r.summary, /^tests: the UI tests did not start$/m);
});
