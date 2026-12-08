// Tests for scripts/nightly/full-ui-run.sh (M2-T197, ADR 0075), run against stub `xcrun`,
// `pgrep`, `git` and `df` executables and a stub checkout, so no simulator, build or
// network is needed and they pass on Linux. Run: node --test scripts/nightly-full-ui-run.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
[ "\${FAKE_CODE:-0}" = 0 ] || echo "local-check: FAILED [ios] xcodebuild test-without-building (exit 65, 9 s). Full output: x"
exit "\${FAKE_CODE:-0}"
`;
const caseLine = (cls, name, result) => `Test Case '-[CupmarkUITests.${cls} ${name}]' ${result} (12.345 seconds).`;
const UI_PASS = ["Test Suite 'CupmarkUITests.xctest' started at 2026-12-08 02:31:00.000.", caseLine('HomeScreenUITests', 'testA', 'passed'), caseLine('HomeScreenUITests', 'testB', 'passed'), caseLine('PaywallUITests', 'testC', 'passed'), ''].join('\n');
const UI_FAIL = ["Test Suite 'CupmarkUITests.xctest' started at 2026-12-08 02:31:00.000.", caseLine('HomeScreenUITests', 'testA', 'passed'), caseLine('HomeScreenUITests', 'testB', 'failed'), caseLine('PaywallUITests', 'testC', 'failed'), caseLine('PaywallUITests', 'testC', 'failed'), ''].join('\n');

let n = 0;
function setup({ ui = UI_PASS, checkout = true } = {}) {
  const fake = join(work, `case-${(n += 1)}`);
  const bin = join(fake, 'bin');
  const dir = join(fake, 'nightly');
  mkdirSync(bin, { recursive: true });
  for (const [name, text] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(fake, 'ui.log'), ui);
  if (checkout) {
    mkdirSync(join(dir, 'checkout', 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'checkout', 'ios', 'DerivedData', 'Logs', 'Test', 'Old.xcresult'), { recursive: true });
    writeFileSync(join(dir, 'checkout', '.git'), 'gitdir: elsewhere\n');
    writeFileSync(join(dir, 'checkout', 'scripts', 'local-check.sh'), CHECK);
    chmodSync(join(dir, 'checkout', 'scripts', 'local-check.sh'), 0o755);
  }
  const run = (args = [], env = {}) => {
    const r = spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: fake, FAKE_DIR: fake, CUPMARK_NIGHTLY_DIR: dir, CUPMARK_NIGHTLY_REPO: join(fake, 'repo'), ...env },
    });
    const calls = existsSync(join(fake, 'calls.log')) ? readFileSync(join(fake, 'calls.log'), 'utf8') : '';
    const summary = existsSync(join(dir, 'latest-summary.txt')) ? readFileSync(join(dir, 'latest-summary.txt'), 'utf8') : '';
    return { status: r.status, out: r.stdout + r.stderr, calls, summary };
  };
  return { fake, dir, run };
}
const daysAgo = (d) => `${Math.floor(Date.now() / 1000) - d * 86400} 2026-12-0X 02:30 old1234 An old commit (origin/main)\n`;

test('a pass: a clean simulator is created and deleted, the full suite runs, and the summary and the marker are written', () => {
  const { dir, run } = setup();
  const r = run();
  assert.equal(r.status, 0, r.out);
  assert.match(r.calls, /git -C .*\/checkout checkout --quiet --detach origin\/main/);
  assert.match(r.calls, /xcrun simctl create cupmark-nightly-\d{4}-\d\d-\d\d_\d{4} iPhone 18 Pro com\.apple\.CoreSimulator\.SimRuntime\.iOS-27-2\n/, 'the newest plain iOS runtime');
  assert.match(r.calls, new RegExp(`local-check --only ios --ui-full dest=platform=iOS Simulator,id=${UDID}\\n`));
  // Its own simulator goes, and the leftover of a crashed night; no other device is touched.
  assert.match(r.calls, new RegExp(`xcrun simctl delete ${UDID}`));
  assert.match(r.calls, new RegExp(`xcrun simctl delete ${OLD_UDID}`));
  assert.doesNotMatch(r.calls, /99999999|erase|delete (all|unavailable)/);
  assert.ok(r.calls.indexOf('local-check') < r.calls.lastIndexOf(`simctl delete ${UDID}`));
  for (const line of [/^result: PASS$/m, /^date: \d{4}-\d\d-\d\d \d\d:\d\d$/m, /^commit: abc1234 The newest commit \(origin\/main\)$/m, /^duration: \d+ min$/m, /^tests: 3 run, 3 passed, 0 failed$/m, /^failed tests: none$/m, /^last success: \d{4}-.* abc1234/m, /^log: .*\/logs\/full-ui-.*\.log$/m]) {
    assert.match(r.summary, line);
  }
  assert.doesNotMatch(r.summary, /MISSED/, 'the first run has nothing to miss');
  assert.match(readFileSync(join(dir, 'last-success'), 'utf8'), /^\d+ \d{4}-\d\d-\d\d \d\d:\d\d abc1234/);
  assert.ok(existsSync(join(dir, 'last-run')));
  assert.ok(!existsSync(join(dir, 'lock')), 'the lock is released');
  assert.ok(!existsSync(join(dir, 'checkout', 'ios', 'DerivedData', 'Logs', 'Test', 'Old.xcresult')), 'old result bundles are deleted');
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

test('it refuses to start while an Xcode build, a UI run or the local check is active', () => {
  for (const busy of ['xcodebuild', 'swift-frontend', 'CupmarkUITests-Runner', 'scripts/local-check\\.sh']) {
    const { dir, run } = setup();
    const r = run([], { FAKE_BUSY: busy });
    assert.equal(r.status, 3, `${busy}: ${r.out}`);
    assert.match(r.summary, /^result: SKIPPED$/m);
    assert.match(r.summary, /^note: not started: /m);
    assert.doesNotMatch(r.calls, /simctl create|local-check|git/);
    assert.ok(!existsSync(join(dir, 'last-run')) && !existsSync(join(dir, 'last-success')));
  }
});

test('it refuses to start under a live lock or with too little disk, and takes over a stale lock', () => {
  const live = setup();
  mkdirSync(join(live.dir, 'lock'), { recursive: true });
  writeFileSync(join(live.dir, 'lock', 'pid'), `${process.pid}\n`);
  const r = live.run();
  assert.equal(r.status, 3, r.out);
  assert.match(r.summary, /holds the lock/);
  assert.ok(existsSync(join(live.dir, 'lock', 'pid')), "the other run's lock stays");

  const stale = setup();
  mkdirSync(join(stale.dir, 'lock'), { recursive: true });
  writeFileSync(join(stale.dir, 'lock', 'pid'), '99999999\n');
  assert.equal(stale.run().status, 0);

  const full = setup();
  const low = full.run([], { FAKE_FREE_GB: '12' });
  assert.equal(low.status, 3, low.out);
  assert.match(low.summary, /only 12 GB free on the disk, 30 GB are needed/);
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
  assert.match(skipped.summary, /^!!! MISSED: no nightly run finished in the last 7[12] hours/m);
  const ok = run();
  assert.equal(ok.status, 0, ok.out);
  assert.doesNotMatch(ok.summary, /MISSED/);
  assert.equal(run(['--status']).status, 0);
  // Never run at all: --status says so too.
  const fresh = setup().run(['--status']);
  assert.equal(fresh.status, 1);
  assert.match(fresh.out, /MISSED: no nightly run has ever finished here/);
});

test('without a checkout it adds a detached worktree; a failed fetch or a missing device is said', () => {
  const none = setup({ checkout: false });
  const r = none.run();
  assert.match(r.calls, /git -C .*\/repo worktree add --force --quiet --detach .*\/nightly\/checkout origin\/main/);
  assert.equal(r.status, 3, 'the stub git creates nothing, so the check script is missing');
  assert.match(r.summary, /local-check\.sh is missing/);

  const offline = setup().run([], { FAKE_FETCH_CODE: '1' });
  assert.equal(offline.status, 0);
  assert.match(offline.summary, /^note: git fetch failed/m);

  const noDevice = setup().run([], { FAKE_NO_DEVICE: '1' });
  assert.equal(noDevice.status, 3);
  assert.match(noDevice.summary, /cannot create a "iPhone 18 Pro" simulator/);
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
  assert.match(plist, /<key>Label<\/key>\s*<string>app\.cupmark\.nightly-ui<\/string>/);
  assert.match(plist, /<key>StartCalendarInterval<\/key>/);
  assert.match(plist, /__HOME__/, 'placeholders, not a real path');
  assert.doesNotMatch(plist, /\/Users\/[a-z]/i);
  assert.doesNotMatch(plist, /<key>RunAtLoad<\/key>\s*<true\/>/, 'loading the job must not start a run');
  assert.ok(plist.includes('checkout/scripts/nightly/full-ui-run.sh'));
});
