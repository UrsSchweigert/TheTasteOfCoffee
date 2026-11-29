// Tests for scripts/ci/xcodebuild-watchdog.sh (M2-T69), with fake commands.
// Poll 1 s and silence 3 s keep them quick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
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
  const r = run(['3', '2', '--', 'bash', '-c', 'sleep 2.5; exit 4']);
  assert.equal(r.code, 4);
  assert.doesNotMatch(r.out, /no output for|attempt 2 of 2/);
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
