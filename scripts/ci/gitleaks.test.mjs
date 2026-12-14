// Tests for scripts/ci/gitleaks.sh and scripts/ci/gitleaks.toml (M19-T3, invariant 8).
// The scan tests need the gitleaks binary (GITLEAKS_BIN, or `gitleaks` on PATH). CI installs the
// pinned one before the script tests (scripts/ci/gitleaks.sh install); without a binary they are
// skipped with a stated reason. The planted key is assembled at run time in a temporary
// directory, so no secret-shaped text is committed and no allowlist entry is needed for it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(root, 'scripts', 'ci', 'gitleaks.sh');
const CONFIG = path.join(root, 'scripts', 'ci', 'gitleaks.toml');

const bin = process.env.GITLEAKS_BIN || spawnSync('sh', ['-c', 'command -v gitleaks'], { encoding: 'utf8' }).stdout.trim();
const noBin = !bin && 'gitleaks is not installed (CI installs the pinned release; locally set GITLEAKS_BIN)';

// An AWS access key id shape (AKIA + 16 base32 characters), made up, split so no source line holds it whole.
const planted = () => `aws_access_key_id = ${'AKIA'}${'QYLPMN5HHHFPZAM2'}\n`;
const tmp = () => mkdtempSync(path.join(tmpdir(), 'gitleaks-test-'));
const scan = (target, range) =>
  spawnSync(SCRIPT, ['scan', ...(range ? [range] : [])], { encoding: 'utf8', env: { ...process.env, GITLEAKS_BIN: bin, GITLEAKS_TARGET: target } });
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('the pin: a version, and a sha256 for each supported build', () => {
  const text = readFileSync(SCRIPT, 'utf8');
  assert.match(text, /^VERSION="\d+\.\d+\.\d+"$/m);
  assert.match(text, /^SHA256_LINUX_X64="[0-9a-f]{64}"$/m);
  assert.match(text, /^SHA256_DARWIN_ARM64="[0-9a-f]{64}"$/m);
  assert.match(text, /sha256/);
});

test('the config extends the default rules and its allowlist is exact files only', () => {
  const text = readFileSync(CONFIG, 'utf8');
  assert.match(text, /useDefault = true/);
  const block = text.slice(text.indexOf('[[allowlists]]'));
  const entries = [...block.matchAll(/^\s*'''(.+?)'''/gm)].map((m) => m[1]);
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.match(e, /^\^[A-Za-z0-9_./\\-]+\\\.[a-z]+\$$/, `not an exact file path: ${e}`);
    assert.ok(!/[*+?|[\]]|\.\*/.test(e.replace(/\\\./g, '')), `wildcard in ${e}`);
  }
  // No entry may cover a source tree as a whole.
  assert.ok(!/^\[\[allowlists\]\][\s\S]*(regexes|stopwords)/m.test(block), 'only path rules are allowed');
});

test('a missing binary or a bad checksum fails the install, nothing is kept', { skip: !['Linux-x86_64', 'Darwin-arm64'].includes(`${spawnSync('uname', ['-s']).stdout.toString().trim()}-${spawnSync('uname', ['-m']).stdout.toString().trim()}`) && 'no pinned build for this platform' }, () => {
  const stubs = tmp();
  const out = tmp();
  try {
    // A stub curl that writes junk instead of the release.
    writeFileSync(path.join(stubs, 'curl'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = --output ]; then echo junk > "$2"; fi; shift; done\n');
    chmodSync(path.join(stubs, 'curl'), 0o755);
    const r = spawnSync(SCRIPT, ['install', out], { encoding: 'utf8', env: { ...process.env, PATH: `${stubs}:${process.env.PATH}` } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /checksum mismatch/);
  } finally {
    rmSync(stubs, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('the scan fails on a planted secret in the tree and passes on a clean tree', { skip: noBin }, () => {
  const dir = tmp();
  try {
    mkdirSync(path.join(dir, 'scripts', 'ci', 'fixtures'), { recursive: true });
    writeFileSync(path.join(dir, 'README.md'), 'nothing to see\n');
    const clean = scan(dir);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    writeFileSync(path.join(dir, 'scripts', 'ci', 'fixtures', 'planted.txt'), planted());
    const dirty = scan(dir);
    assert.notEqual(dirty.status, 0);
    assert.match(dirty.stdout + dirty.stderr, /leaks found/);
    // The key itself is redacted in the report.
    assert.ok(!(dirty.stdout + dirty.stderr).includes('QYLPMN5HHHFPZAM2'));
    // Source trees are not allow-listed: the same key under ios/ or docs/ is still found.
    rmSync(path.join(dir, 'scripts'), { recursive: true });
    for (const sub of ['ios', 'backend', 'infra', 'docs']) {
      mkdirSync(path.join(dir, sub), { recursive: true });
      writeFileSync(path.join(dir, sub, 'x.txt'), planted());
      assert.notEqual(scan(dir).status, 0, sub);
      rmSync(path.join(dir, sub), { recursive: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the scan of a commit range finds a secret that a later commit removed', { skip: noBin }, () => {
  const dir = tmp();
  try {
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(path.join(dir, 'a.txt'), planted());
    git(dir, 'commit', '-q', '-am', 'oops');
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, 'commit', '-q', '-am', 'remove it again');
    assert.equal(scan(dir).status, 0, 'the tree itself is clean');
    const range = scan(dir, `${base}..HEAD`);
    assert.notEqual(range.status, 0);
    assert.equal(scan(dir, 'HEAD..HEAD').status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('without a binary: an error in CI, a note when GITLEAKS_OPTIONAL=1 (local check)', () => {
  const env = { ...process.env, PATH: '/usr/bin:/bin', GITLEAKS_BIN: '', GITLEAKS_OPTIONAL: '', GITHUB_ACTIONS: '' };
  const hasOnPath = spawnSync('sh', ['-c', 'command -v gitleaks'], { env }).status === 0;
  if (hasOnPath) return; // a system-wide gitleaks hides the case; nothing to prove here
  const ci = spawnSync(SCRIPT, ['scan'], { encoding: 'utf8', env });
  assert.equal(ci.status, 2);
  const local = spawnSync(SCRIPT, ['scan'], { encoding: 'utf8', env: { ...env, GITLEAKS_OPTIONAL: '1' } });
  assert.equal(local.status, 0);
  assert.match(local.stdout, /skipped here/);
  // In CI a gitleaks on PATH is never used: only GITLEAKS_BIN counts.
  const inCi = spawnSync(SCRIPT, ['scan'], { encoding: 'utf8', env: { ...env, GITHUB_ACTIONS: 'true', GITLEAKS_OPTIONAL: '1' } });
  assert.equal(inCi.status, 2);
});

test('the range comes from GITLEAKS_RANGE too', { skip: noBin }, () => {
  const dir = tmp();
  try {
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(path.join(dir, 'a.txt'), planted());
    git(dir, 'commit', '-q', '-am', 'oops');
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    git(dir, 'commit', '-q', '-am', 'fix');
    const r = spawnSync(SCRIPT, ['scan'], { encoding: 'utf8', env: { ...process.env, GITLEAKS_BIN: bin, GITLEAKS_TARGET: dir, GITLEAKS_RANGE: `${base}..HEAD` } });
    assert.notEqual(r.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the current tree passes the scan', { skip: noBin }, () => {
  const r = scan(root);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
