// Tests for scripts/ci/prime-storekit.sh and scripts/ci/storekit-log.sh (M4-T21, issues 267 and 270),
// with a fake xcodebuild on PATH. The real calls run only on macOS in CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const prime = join(here, 'prime-storekit.sh');
const storekitLog = join(here, 'storekit-log.sh');
const ARGS = ['-project', 'Cupmark.xcodeproj', '-scheme', 'Cupmark', '-destination', 'platform=iOS Simulator,name=iPhone 16,OS=18.6'];

/** A fake xcodebuild: logs each call, ends the configuration test with CONFIG_CODE and the warm-up per WARMUP. */
function fakeBin() {
  const dir = mkdtempSync(join(tmpdir(), 'prime-'));
  const calls = join(dir, 'calls');
  writeFileSync(join(dir, 'xcodebuild'), `#!/usr/bin/env bash
echo "$*" >> "${calls}"
case "$*" in
  *testTheLocalConfigurationSellsBothPlaceholderPlans*) exit "\${CONFIG_CODE:-0}" ;;
  *test00WarmUpStoreKit*)
    case "\${WARMUP:-pass}" in
      pass) exit 0 ;;
      fail) exit 65 ;;
      hang) sleep 600 ;;
    esac ;;
esac
exit 99
`);
  chmodSync(join(dir, 'xcodebuild'), 0o755);
  return { dir, calls };
}

function runPrime(env, args = ARGS) {
  const { dir, calls } = fakeBin();
  const r = spawnSync('bash', [prime, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BOUNDED_POLL: '1', ...env },
  });
  let lines = [];
  try {
    lines = readFileSync(calls, 'utf8').trim().split('\n');
  } catch {
    lines = [];
  }
  return { code: r.status, out: r.stdout + r.stderr, calls: lines };
}

test('prime: both scripts are executable (mode 755 in the repository)', () => {
  for (const file of [prime, storekitLog]) {
    assert.equal(statSync(file).mode & 0o111, 0o111, `${file} is not executable`);
  }
});

test('prime: without arguments it refuses to start and says how to call it', () => {
  const r = runPrime({}, []);
  assert.equal(r.code, 2);
  assert.match(r.out, /usage: .*prime-storekit\.sh <xcodebuild test-without-building arguments/);
  assert.deepEqual(r.calls, []);
});

test('prime: the configuration test, then the warm-up read in a second call, both with the step arguments', () => {
  const r = runPrime({});
  assert.equal(r.code, 0);
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[0], /^test-without-building -project Cupmark\.xcodeproj .*-only-testing:CupmarkTests\/StoreKitTestSessionTests\/testTheLocalConfigurationSellsBothPlaceholderPlans /);
  assert.match(r.calls[1], /^test-without-building -project Cupmark\.xcodeproj .*-only-testing:CupmarkTests\/StoreKitTestSessionTests\/test00WarmUpStoreKit /);
  assert.match(r.calls[1], /-maximum-test-execution-time-allowance 180 /);
  assert.match(r.out, /prime: warm-up read passed in \d+ s/);
});

test('prime: a failed configuration test fails the step and the warm-up does not run', () => {
  const r = runPrime({ CONFIG_CODE: '65' });
  assert.equal(r.code, 65);
  assert.equal(r.calls.length, 1);
  assert.doesNotMatch(r.out, /warm-up read (passed|failed|stalled)/);
});

test('prime: a failed warm-up read is logged and does not fail the step', () => {
  const r = runPrime({ WARMUP: 'fail' });
  assert.equal(r.code, 0);
  assert.match(r.out, /prime: warm-up read failed with exit 65 after \d+ s \(not gating\)/);
});

test('prime: a stalled warm-up read is stopped at the limit, logged, and does not fail the step', () => {
  const r = runPrime({ WARMUP: 'hang', PRIME_WARMUP_LIMIT: '2' });
  assert.equal(r.code, 0);
  assert.match(r.out, /prime: warm-up read stalled: no end within 2 s/);
});

test('prime: a malformed limit is refused before anything runs', () => {
  const r = runPrime({ PRIME_WARMUP_LIMIT: '3m' });
  assert.equal(r.code, 2);
  assert.deepEqual(r.calls, []);
});

test('prime: the scripts stay within macOS bash 3.2 (no mapfile, readarray or associative arrays)', () => {
  for (const file of [prime, storekitLog]) {
    const code = readFileSync(file, 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    assert.doesNotMatch(code, /\bmapfile\b|\breadarray\b|declare -A|wait -n/);
  }
});

test('storekit-log: the ios diagnostics call it after the first log show, tolerating failure', () => {
  const ci = readFileSync(join(here, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /log show --last 3m [^\n]*\| tail -150 \|\| true\n\s+"\$GITHUB_WORKSPACE\/scripts\/ci\/storekit-log\.sh" 12 600 \|\| true\n/);
});
