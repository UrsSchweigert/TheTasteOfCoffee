// Tests for scripts/ci/bounded.sh, boot-simulator.sh (M2-T75) and simulator-ready.sh (M2-T105), with fake commands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const bounded = join(here, 'bounded.sh');
const boot = join(here, 'boot-simulator.sh');

function run(file, args, env = {}) {
  const r = spawnSync('bash', [file, ...args], { encoding: 'utf8', timeout: 90_000, env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout };
}

test('bounded: a command that ends on its own keeps its exit code and is not retried', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bd-'));
  const counter = join(dir, 'count');
  const r = run(bounded, ['5', '2', '--', 'bash', '-c', `echo run >> "${counter}"; echo out; exit 3`]);
  assert.equal(r.code, 3);
  assert.match(r.out, /out/);
  assert.equal(readFileSync(counter, 'utf8').trim().split('\n').length, 1);
  assert.doesNotMatch(r.out, /did not finish/);
});

test('bounded: a hang is killed and retried once, the retry can succeed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bd-'));
  const marker = join(dir, 'marker');
  const body = `if [ ! -e "${marker}" ]; then touch "${marker}"; sleep 600; else echo second-ok; fi`;
  const r = run(bounded, ['1', '2', '--', 'bash', '-c', body]);
  assert.equal(r.code, 0);
  assert.match(r.out, /did not finish in 1 s \(attempt 1 of 2\)/);
  assert.match(r.out, /second-ok/);
});

test('bounded: a command that always hangs gives up with exit 124, children included', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bd-'));
  const pidFile = join(dir, 'child.pid');
  const r = run(bounded, ['1', '2', '--', 'bash', '-c', `sleep 600 & echo $! > "${pidFile}"; wait`]);
  assert.equal(r.code, 124);
  assert.match(r.out, /\(attempt 2 of 2\)/);
  assert.match(r.out, /giving up/);
  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  const alive = () => {
    try {
      process.kill(pid, 0);
      return !/^Z/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim() || 'Z');
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 30 && alive(); i++) spawnSync('sleep', ['0.1']);
  assert.equal(alive(), false);
});

test('bounded: bad arguments exit 2', () => {
  assert.equal(run(bounded, ['5', '2', 'echo']).code, 2);
  assert.equal(run(bounded, ['x', '2', '--', 'echo']).code, 2);
  assert.equal(run(bounded, ['0', '2', '--', 'echo']).code, 2);
});

// A fake `xcrun` that logs its arguments and behaves as FAKE_MODE says.
function fakeXcrun(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'bs-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'calls.log');
  const listing = [
    '== Devices ==',
    '-- iOS 17.5 --',
    '    iPhone 16 (11111111-1111-1111-1111-111111111111) (Shutdown)',
    '-- iOS 18.6 --',
    '    iPhone 16 Pro (22222222-2222-2222-2222-222222222222) (Shutdown)',
    '    iPhone 16 (33333333-3333-3333-3333-333333333333) (Shutdown)',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'listing.txt'), listing);
  writeFileSync(
    join(bin, 'xcrun'),
    [
      '#!/bin/bash',
      'echo "$*" >> "$FAKE_DIR/calls.log"',
      'case "$2" in',
      '  shutdown) if [ "$FAKE_SHUTDOWN" = "hangs" ]; then sleep 600; fi; if [ "$FAKE_SHUTDOWN" = "fails" ]; then exit 1; fi ;;',
      '  list) if [ "$FAKE_MODE" = "list-hangs" ]; then sleep 600; fi',
      '        if [ "$FAKE_MODE" = "list-hangs-once" ] && [ ! -e "$FAKE_DIR/hung" ]; then touch "$FAKE_DIR/hung"; sleep 600; fi',
      '        if [ "$FAKE_MODE" = "list-hangs-until-recovered" ] && [ ! -e "$FAKE_DIR/recovered" ]; then sleep 600; fi',
      '        cat "$FAKE_DIR/listing.txt" ;;',
      '  boot) if [ "$FAKE_MODE" = "already-booted" ]; then echo "Unable to boot device in current state: Booted" >&2; exit 164; fi',
      '        if [ "$FAKE_MODE" = "boot-fails" ]; then echo "boom" >&2; exit 1; fi ;;',
      '  bootstatus) if [ "$FAKE_MODE" = "bootstatus-hangs" ]; then sleep 600; fi',
      '        if [ "$FAKE_MODE" = "bootstatus-hangs-until-recovered" ] && [ ! -e "$FAKE_DIR/recovered" ]; then sleep 600; fi; echo "Device already booted, nothing to do." ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'xcrun'), 0o755);
  // A fake `killall`: logs the call, marks the service as restarted, exits 1 when FAKE_KILLALL=none.
  writeFileSync(
    join(bin, 'killall'),
    ['#!/bin/bash', 'echo "killall $*" >> "$FAKE_DIR/calls.log"', 'if [ "$FAKE_KILLALL" = "none" ]; then echo "No matching processes" >&2; exit 1; fi', 'touch "$FAKE_DIR/recovered"', ''].join('\n'),
  );
  chmodSync(join(bin, 'killall'), 0o755);
  return { dir, log, env: { PATH: `${bin}:${process.env.PATH}`, FAKE_DIR: dir, FAKE_MODE: mode, SIM_SETTLE: '0' } };
}
const calls = (f) => (existsSync(f.log) ? readFileSync(f.log, 'utf8').trim().split('\n') : []);
const dest = 'platform=iOS Simulator,name=iPhone 16,OS=18.6';

test('boot-simulator: picks the exact device of the exact runtime, boots it, waits with -b', () => {
  const f = fakeXcrun('ok');
  const r = run(boot, [dest], f.env);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(calls(f), [
    'simctl list devices available',
    'simctl boot 33333333-3333-3333-3333-333333333333',
    'simctl bootstatus 33333333-3333-3333-3333-333333333333 -b',
  ]);
  assert.match(r.out, /ready/);
});

test('boot-simulator: an already booted device is fine', () => {
  const f = fakeXcrun('already-booted');
  const r = run(boot, [dest], f.env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /already booted/);
  assert.equal(calls(f).length, 3);
});

test('boot-simulator: a failed boot, an unknown device and bad arguments fail with a clear message', () => {
  const failed = run(boot, [dest], fakeXcrun('boot-fails').env);
  assert.equal(failed.code, 1);
  assert.match(failed.out, /simctl boot' failed/);
  const unknown = run(boot, ['platform=iOS Simulator,name=iPhone 99,OS=18.6'], fakeXcrun('ok').env);
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, /no available simulator 'iPhone 99' on iOS 18.6/);
  assert.equal(run(boot, ['platform=iOS Simulator,name=iPhone 16,OS=latest'], fakeXcrun('ok').env).code, 2);
  assert.equal(run(boot, [], fakeXcrun('ok').env).code, 2);
});

test('boot-simulator: a boot that does not finish fails early with exit 3', () => {
  const f = fakeXcrun('bootstatus-hangs');
  const r = run(boot, [dest], { ...f.env, BOOT_TIMEOUT: '2' });
  assert.equal(r.code, 3);
  assert.match(r.out, /did not finish booting in 2 s/);
});

test('boot-simulator: a list that hangs once is recovered and tried again; a list that never answers fails with exit 3', () => {
  const once = fakeXcrun('list-hangs-until-recovered');
  const r1 = run(boot, [dest], { ...once.env, LIST_TIMEOUT: '1' });
  assert.equal(r1.code, 0, r1.out);
  assert.match(r1.out, /did not finish in 1 s \(attempt 1 of 1\)/);
  assert.match(r1.out, /list answered on attempt 2 of 3 after 1 recovery run/);
  const never = fakeXcrun('list-hangs');
  const r2 = run(boot, [dest], { ...never.env, LIST_TIMEOUT: '1' });
  assert.equal(r2.code, 3);
  assert.match(r2.out, /simulator service is not answering/);
});

test('boot-simulator: a boot that does not finish is recovered once and booted again', () => {
  const f = fakeXcrun('bootstatus-hangs-until-recovered');
  const r = run(boot, [dest], { ...f.env, BOOT_TIMEOUT: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /did not finish booting in 1 s/);
  assert.match(r.out, /resetting the simulator service, then booting again/);
  assert.match(r.out, /ready \(boot round 2 of 2\)/);
  const boots = calls(f).filter((c) => c.startsWith('simctl boot '));
  assert.equal(boots.length, 2);
});

const listCmd = (env, extra = {}) => run(join(here, 'simulator-ready.sh'), ['list'], { ...env, ...extra });

test('simulator-ready: the list answers on the first try, no recovery runs', () => {
  const f = fakeXcrun('ok');
  const r = listCmd(f.env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /list answered on attempt 1 of 3 after 0 recovery run/);
  assert.match(r.out, /-- iOS 18.6 --/);
  assert.deepEqual(calls(f), ['simctl list devices available']);
});

test('simulator-ready: a stalled list is recovered (shutdown all, killall) and the next try answers', () => {
  const f = fakeXcrun('list-hangs-until-recovered');
  const r = listCmd(f.env, { SIM_LIST_LIMIT: '1' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /list attempt 1 of 3/);
  assert.match(r.out, /recovery: xcrun simctl shutdown all/);
  assert.match(r.out, /list answered on attempt 2 of 3 after 1 recovery run/);
  assert.deepEqual(calls(f), [
    'simctl list devices available',
    'simctl shutdown all',
    'killall -9 com.apple.CoreSimulator.CoreSimulatorService',
    'simctl list devices available',
  ]);
  assert.match(r.out, /-- iOS 18.6 --/);
});

test('simulator-ready: a list that never answers exits 124 with the clear message after two recoveries', () => {
  const f = fakeXcrun('list-hangs');
  const r = listCmd(f.env, { SIM_LIST_LIMIT: '1' });
  assert.equal(r.code, 124);
  assert.match(r.out, /The simulator service did not answer 'xcrun simctl list devices available' \(3 tries of 1 s, 2 recovery run\(s\) in between\)\. The runner is unhealthy: re-run the job\./);
  assert.equal(calls(f).filter((c) => c === 'killall -9 com.apple.CoreSimulator.CoreSimulatorService').length, 2);
});

test('simulator-ready: the recovery tolerates a hanging shutdown, a failing shutdown and no process to kill', () => {
  for (const shutdown of ['hangs', 'fails']) {
    const f = fakeXcrun('list-hangs-until-recovered');
    const r = listCmd({ ...f.env, FAKE_SHUTDOWN: shutdown, FAKE_KILLALL: 'none' }, { SIM_LIST_LIMIT: '1', SIM_SHUTDOWN_LIMIT: '1', SIM_LIST_ATTEMPTS: '2' });
    // killall found nothing, so the fake service never "restarts": the list stays stuck, and it still ends cleanly.
    assert.equal(r.code, 124, r.out);
    assert.match(r.out, /recovery: killall exit 1/);
    if (shutdown === 'hangs') assert.match(r.out, /recovery: shutdown all exit 124/);
    else assert.match(r.out, /recovery: shutdown all exit 1/);
  }
  const f = fakeXcrun('list-hangs-until-recovered');
  const r = listCmd({ ...f.env, FAKE_SHUTDOWN: 'hangs' }, { SIM_LIST_LIMIT: '1', SIM_SHUTDOWN_LIMIT: '1' });
  assert.equal(r.code, 0, r.out);
});

test('simulator-ready: a list command that fails on its own is not retried; bad arguments exit 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sr-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'xcrun'), '#!/bin/bash\necho "x" >> "$FAKE_DIR/calls.log"\nexit 7\n');
  chmodSync(join(dir, 'bin', 'xcrun'), 0o755);
  const r = listCmd({ PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_DIR: dir });
  assert.equal(r.code, 7);
  assert.equal(readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').length, 1);
  assert.equal(run(join(here, 'simulator-ready.sh'), [], {}).code, 2);
  assert.equal(listCmd({}, { SIM_LIST_ATTEMPTS: 'x' }).code, 2);
});
