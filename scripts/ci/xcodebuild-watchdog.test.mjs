// Tests for scripts/ci/xcodebuild-watchdog.sh (M2-T69), with fake commands.
// Poll 1 s and silence 3 s keep them quick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, mkdirSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'xcodebuild-watchdog.sh');

function run(args, env = {}) {
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    timeout: 90_000,
    env: { ...process.env, WATCHDOG_POLL: '1', WATCHDOG_RECOVER: '', ...env },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('a command that exits 0 passes through, one attempt', () => {
  const r = run(['3', '2', '--', 'bash', '-c', 'echo hello; exit 0']);
  assert.equal(r.code, 0);
  assert.match(r.out, /hello/);
  assert.match(r.out, /attempt 1 of 2/);
  assert.doesNotMatch(r.out, /no output for/);
});

test('a failing command returns its own exit code and is not retried', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const counter = join(dir, 'count');
  const r = run(['3', '2', '--', 'bash', '-c', `echo run >> "${counter}"; echo failing; exit 3`]);
  assert.equal(r.code, 3);
  assert.doesNotMatch(r.out, /attempt 2 of 2/);
  assert.doesNotMatch(r.out, /no output for/);
  const runs = spawnSync('wc', ['-l', counter], { encoding: 'utf8' }).stdout.trim().split(/\s+/)[0];
  assert.equal(runs, '1');
});

test('a silent hang is killed, recovery runs, and the second attempt succeeds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const marker = join(dir, 'marker');
  const recovered = join(dir, 'recovered');
  const body = `if [ ! -e "${marker}" ]; then touch "${marker}"; echo start; sleep 600; else echo second-ok; fi`;
  const r = run(['3', '2', '--', 'bash', '-c', body], { WATCHDOG_RECOVER: `touch "${recovered}"` });
  assert.equal(r.code, 0);
  assert.match(r.out, /watchdog: no output for \d+ s \(attempt 1 of 2\)/);
  assert.match(r.out, /watchdog: attempt 2 of 2/);
  assert.match(r.out, /second-ok/);
  assert.ok(existsSync(recovered), 'the recovery command ran');
});

test('a command that always hangs exits 1 after the last attempt', () => {
  const r = run(['3', '2', '--', 'bash', '-c', 'sleep 600']);
  assert.equal(r.code, 1);
  assert.match(r.out, /\(attempt 1 of 2\)/);
  assert.match(r.out, /\(attempt 2 of 2\)/);
  assert.match(r.out, /stalled in all 2 attempts/);
});

test('the kill reaches the children of the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const pidFile = join(dir, 'child.pid');
  const r = run(['3', '1', '--', 'bash', '-c', `sleep 600 & echo $! > "${pidFile}"; wait`]);
  assert.equal(r.code, 1);
  const pid = Number(spawnSync('cat', [pidFile], { encoding: 'utf8' }).stdout.trim());
  assert.ok(pid > 0);
  // A killed child can linger a moment as a zombie until its parent is reaped.
  const alive = () => {
    try {
      process.kill(pid, 0);
      return !/^Z/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim() || 'Z');
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 30 && alive(); i++) spawnSync('sleep', ['0.1']);
  assert.equal(alive(), false, 'the child is gone');
});

test('a command that exits inside the last poll keeps its exit code, no retry', () => {
  // No wall-clock race: a fake `sleep` stands in for the poll wait. It lets the command finish
  // (the command waits for the file `go`, which only the fake sleep creates, so the poll wait is
  // certainly entered while the command runs), waits until the command is gone, and then sleeps
  // 1.2 s: the silence window of 1 s is over by then, however loaded the machine is (only lower
  // bounds are waited for). The command has produced no output, so without the "ended during the
  // sleep" check the watchdog would call it a stall and retry.
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const realSleep = spawnSync('bash', ['-c', 'command -v sleep'], { encoding: 'utf8' }).stdout.trim();
  const fake = join(bin, 'sleep');
  writeFileSync(
    fake,
    [
      '#!/bin/bash',
      'if [ "$1" != "7" ]; then exec "$REAL_SLEEP" "$@"; fi',
      'i=0; while [ ! -s "$FAKE_DIR/pid" ] && [ $i -lt 600 ]; do "$REAL_SLEEP" 0.05; i=$((i+1)); done',
      'pid=$(cat "$FAKE_DIR/pid")',
      ': > "$FAKE_DIR/go"',
      'i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 600 ]; do "$REAL_SLEEP" 0.05; i=$((i+1)); done',
      '"$REAL_SLEEP" 1.2',
      '',
    ].join('\n'),
  );
  chmodSync(fake, 0o755);
  const body = `echo $$ > "${dir}/pid"; while [ ! -e "${dir}/go" ]; do "${realSleep}" 0.05; done; exit 4`;
  const r = run(['1', '2', '--', 'bash', '-c', body], {
    WATCHDOG_POLL: '7',
    PATH: `${bin}:${process.env.PATH}`,
    REAL_SLEEP: realSleep,
    FAKE_DIR: dir,
  });
  assert.equal(r.code, 4);
  assert.doesNotMatch(r.out, /no output for|attempt 2 of 2/);
});

test('WATCHDOG_DIAGNOSE runs on a stall, before the command is killed and before recovery', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const pidFile = join(dir, 'pid');
  const marker = join(dir, 'marker');
  const body = `if [ ! -e "${marker}" ]; then touch "${marker}"; echo $$ > "${pidFile}"; echo start; sleep 600; else echo second-ok; fi`;
  const r = run(['3', '2', '--', 'bash', '-c', body], {
    WATCHDOG_DIAGNOSE: `if kill -0 "$(cat "${pidFile}")" 2>/dev/null; then echo diag-saw-it-$(echo alive); else echo diag-saw-it-$(echo dead); fi`,
    WATCHDOG_RECOVER: 'echo recover-ran',
  });
  assert.equal(r.code, 0);
  assert.match(r.out, /diag-saw-it-alive/);
  assert.doesNotMatch(r.out, /diag-saw-it-dead/);
  assert.ok(r.out.indexOf('watchdog: diagnosing') > r.out.indexOf('no output for'));
  assert.ok(r.out.indexOf('diag-saw-it-alive') < r.out.indexOf('recover-ran'));
  assert.match(r.out, /second-ok/);
});

test('a failing or hanging WATCHDOG_DIAGNOSE does not stop the watchdog; no stall, no diagnosis', () => {
  const stalled = run(['3', '1', '--', 'bash', '-c', 'sleep 600'], {
    WATCHDOG_DIAGNOSE: 'echo diag-start; exit 9',
  });
  assert.equal(stalled.code, 1);
  assert.match(stalled.out, /diag-start/);
  assert.match(stalled.out, /stalled in all 1 attempts/);
  const hung = run(['3', '1', '--', 'bash', '-c', 'sleep 600'], {
    WATCHDOG_DIAGNOSE: 'sleep 600',
    WATCHDOG_DIAGNOSE_LIMIT: '2',
  });
  assert.equal(hung.code, 1);
  assert.match(hung.out, /bounded: .* did not finish in 2 s/);
  assert.match(hung.out, /stalled in all 1 attempts/);
  const fine = run(['3', '2', '--', 'bash', '-c', 'echo hi'], { WATCHDOG_DIAGNOSE: 'echo diag-should-not-run' });
  assert.equal(fine.code, 0);
  assert.doesNotMatch(fine.out, /diag-should-not-run|diagnosing/);
});

test('the shipped diagnose script prints its sections and tolerates missing tools', () => {
  const diagnose = join(dirname(script), 'xcodebuild-diagnose.sh');
  const dir = mkdtempSync(join(tmpdir(), 'wd-'));
  const r = spawnSync('bash', [diagnose], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, HOME: dir, DIAGNOSE_LIMIT: '5' } });
  assert.equal(r.status, 0);
  for (const heading of ['processes', 'booted simulators', 'simulator log', 'newest crash reports', 'end of diagnostics']) {
    assert.ok(r.stdout.includes(heading), heading);
  }
});

test('steady slow output, longer in total than the silence window, is not killed', () => {
  const r = run(['3', '2', '--', 'bash', '-c', 'for i in 1 2 3 4 5 6 7; do echo line$i; sleep 1; done']);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /no output for/);
  assert.match(r.out, /line7/);
});

test('bad arguments are refused with exit 2', () => {
  assert.equal(run(['3', '2', 'echo']).code, 2);
  assert.equal(run(['x', '2', '--', 'echo']).code, 2);
});
