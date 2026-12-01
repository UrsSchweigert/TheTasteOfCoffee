// Tests for scripts/ci/bounded.sh and scripts/ci/boot-simulator.sh (M2-T75), with fake commands.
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
      '  list) if [ "$FAKE_MODE" = "list-hangs" ]; then sleep 600; fi',
      '        if [ "$FAKE_MODE" = "list-hangs-once" ] && [ ! -e "$FAKE_DIR/hung" ]; then touch "$FAKE_DIR/hung"; sleep 600; fi',
      '        cat "$FAKE_DIR/listing.txt" ;;',
      '  boot) if [ "$FAKE_MODE" = "already-booted" ]; then echo "Unable to boot device in current state: Booted" >&2; exit 164; fi',
      '        if [ "$FAKE_MODE" = "boot-fails" ]; then echo "boom" >&2; exit 1; fi ;;',
      '  bootstatus) if [ "$FAKE_MODE" = "bootstatus-hangs" ]; then sleep 600; fi; echo "Device already booted, nothing to do." ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'xcrun'), 0o755);
  return { dir, log, env: { PATH: `${bin}:${process.env.PATH}`, FAKE_DIR: dir, FAKE_MODE: mode } };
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

test('boot-simulator: the simulator list is retried once after a hang, and fails with exit 3 when it hangs twice', () => {
  const once = fakeXcrun('list-hangs-once');
  const r1 = run(boot, [dest], { ...once.env, LIST_TIMEOUT: '1' });
  assert.equal(r1.code, 0, r1.out);
  assert.match(r1.out, /did not finish in 1 s \(attempt 1 of 2\)/);
  const twice = fakeXcrun('list-hangs');
  const r2 = run(boot, [dest], { ...twice.env, LIST_TIMEOUT: '1' });
  assert.equal(r2.code, 3);
  assert.match(r2.out, /simulator service is not answering/);
});
