// Tests for scripts/check-comments.mjs and scripts/compare-stripped-sources.mjs (M19-T49, M19-T50).
// Run: node --test scripts/check-comments.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codeTokens, firstDifference } from './compare-stripped-sources.mjs';
import { swiftCodeTokens } from './swift-code-tokens.mjs';
import { commentPart, isChecked, newIds, parseDiff } from './check-comments.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ID = 'M7-' + 'T22'; // built apart so this file carries no id in a comment

test('commentPart: line comments, block comments and continuation lines; code and URLs are not comments', () => {
  assert.equal(commentPart(`// ${ID} says`), `// ${ID} says`);
  assert.equal(commentPart(`const a = 1; // ${ID}`), `// ${ID}`);
  assert.equal(commentPart(`  /** The list (${ID}). */`), `/** The list (${ID}). */`);
  assert.equal(commentPart(`   * more (${ID})`), `   * more (${ID})`);
  assert.equal(commentPart(`const url = 'https://example.org/${ID}';`), '');
  assert.equal(commentPart(`const id = '${ID}';`), '');
  assert.equal(commentPart(`# ${ID}`, 'x.sh'), `# ${ID}`);
  assert.equal(commentPart(`# ${ID}`, 'x.ts'), '');
});

test('isChecked: backend sources only, no generated files, no lockfiles', () => {
  assert.ok(isChecked('backend/src/api/router.ts'));
  assert.ok(isChecked('backend/test/a.test.ts'));
  assert.ok(!isChecked('backend/src/generated/contract.ts'));
  assert.ok(!isChecked('backend/package-lock.json'));
  assert.ok(!isChecked('contracts/openapi.yaml'));
  assert.ok(!isChecked('docs/design/a.md'));
});

const diffOf = (path, removed, added) =>
  [`--- a/${path}`, `+++ b/${path}`, '@@ -1,1 +1,1 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n');

test('newIds: a new id in an added comment fails; code, other trees and generated files do not', () => {
  const p = 'backend/src/a.ts';
  assert.deepEqual(newIds(parseDiff(diffOf(p, [], [`// done in ${ID}`]))).map((f) => f.id), [ID]);
  assert.equal(newIds(parseDiff(diffOf(p, [], [`const id = '${ID}';`]))).length, 0);
  assert.equal(newIds(parseDiff(diffOf('backend/src/generated/x.ts', [], [`// ${ID}`]))).length, 0);
  assert.equal(newIds(parseDiff(diffOf('infra/lib/a.ts', [], [`// ${ID}`]))).length, 0);
  assert.equal(newIds(parseDiff(diffOf(p, [], ['// says what is true now and why (ADR 0042)']))).length, 0);
});

test('newIds: an old id that stays (a re-wrapped or edited comment) passes; a second copy or another id fails', () => {
  const p = 'backend/src/a.ts';
  assert.equal(newIds(parseDiff(diffOf(p, [`// old (${ID}) text`], [`// old (${ID}) text, wrapped`]))).length, 0);
  assert.equal(newIds(parseDiff(diffOf(p, [`// old (${ID})`], [`// old (${ID})`, `// again ${ID}`]))).length, 1);
  assert.equal(newIds(parseDiff(diffOf(p, [`// old (${ID})`], ['// old (M7-' + 'T23)']))).length, 1);
  assert.equal(newIds(parseDiff(diffOf(p, [`// old (${ID})`], ['// old']))).length, 0);
});

test('newIds: reports the line number of the added line', () => {
  const text = ['--- a/backend/src/a.ts', '+++ b/backend/src/a.ts', '@@ -3,0 +10,2 @@', '+const x = 1;', `+// ${ID}`].join('\n');
  assert.deepEqual(newIds(parseDiff(text)), [{ path: 'backend/src/a.ts', no: 11, id: ID }]);
});

function gitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'check-comments-'));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(repo, 'scripts', 'check-comments.mjs'), join(dir, 'scripts', 'check-comments.mjs'));
  mkdirSync(join(dir, 'backend', 'src'), { recursive: true });
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'backend/src/a.ts'), `// old comment (${ID})\nexport const a = 1;\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  const run = (extraEnv, ...args) =>
    spawnSync('node', [join(dir, 'scripts', 'check-comments.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME ?? '', ...extraEnv } });
  return { dir, git, base, run };
}

test('the command: the old id passes, a new id fails with its place, COMMENT_BASE empty passes', () => {
  const { dir, git, base, run } = gitRepo();
  writeFileSync(join(dir, 'backend/src/a.ts'), `// old comment (${ID}), now longer\nexport const a = 2;\n`);
  git('commit', '-q', '-am', 'edit');
  assert.equal(run({}, '--base', base).status, 0);
  writeFileSync(join(dir, 'backend/src/a.ts'), `// old comment (${ID}), now longer\n// added in M9-${'T1'}\nexport const a = 2;\n`);
  git('commit', '-q', '-am', 'new id');
  const bad = run({}, '--base', base);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /backend\/src\/a\.ts:2: task id M9-T1 in a comment/);
  assert.equal(run({ COMMENT_BASE: base }).status, 1);
  const none = run({ COMMENT_BASE: '' });
  assert.equal(none.status, 0);
  assert.match(none.stdout, /not a pull request/);
  assert.equal(run({}, '--base', 'no-such-revision').status, 2);
});

test('compare-stripped-sources: comments change nothing, code does', () => {
  const ts = createRequire(join(repo, 'backend', 'package.json'))('typescript');
  const code = (text) => codeTokens(ts, text);
  const before = `// a (${ID})\n/** doc (${ID}) */\nexport function f(a: number) { return a + 1; /* x */ }\n`;
  const after = `// a\n/** doc */\nexport function f(a: number) {\n  return a + 1;\n}\n`;
  assert.equal(firstDifference(code(before), code(after)), -1);
  assert.notEqual(firstDifference(code(before), code(after.replace('a + 1', 'a + 2'))), -1);
  assert.notEqual(firstDifference(code('const s = `a // b`;'), code('const s = `a`;')), -1);
});

test('Swift files under ios/ are checked; the generated ones are not', () => {
  assert.ok(isChecked('ios/Cupmark/Brew/BrewDraft.swift'));
  assert.ok(isChecked('ios/CupmarkTests/BrewDraftTests.swift'));
  assert.ok(!isChecked('ios/Cupmark/Generated/API.swift'));
  assert.ok(!isChecked('ios/Cupmark/Localizable.xcstrings'));
  const p = 'ios/Cupmark/Brew/BrewDraft.swift';
  assert.equal(newIds(parseDiff(diffOf(p, [], [`/// Draft (${ID})`]))).length, 1);
  assert.equal(newIds(parseDiff(diffOf(p, [`    // old (${ID})`], ['    // old']))).length, 0);
  assert.equal(newIds(parseDiff(diffOf(p, [], [`let s = "https://example.com/${ID}"`]))).length, 0);
});

test('swiftCodeTokens: comments change nothing, code and strings do', () => {
  const code = (text) => swiftCodeTokens(text);
  const same = (a, b) => assert.deepEqual(code(a), code(b));
  const differ = (a, b) => assert.notDeepEqual(code(a), code(b));
  same(`// a (${ID})\n/// doc\nlet x = 1 // tail\n/* block\n /* nested */ */\nlet y = 2\n`, `let x = 1\nlet y = 2\n`);
  same('let a = 1 /* c */ + 2', 'let a = 1 + 2');
  differ('let a = 1\nlet b = 2', 'let a = 1 let b = 2');
  differ('let ab = 1', 'let a b = 1');
  differ('let x = 1', 'let x = 2');
  // strings keep their comment-like content, escapes, interpolations, raw and multi-line forms
  differ('let s = "a // b"', 'let s = "a "');
  differ('let s = "a /* b */"', 'let s = "a "');
  same('let s = "q\\" // x"\n// c', 'let s = "q\\" // x"');
  same('let s = "v \\(f("x // y")) w" // c', 'let s = "v \\(f("x // y")) w"');
  differ('let s = "v \\(f("x // y")) w"', 'let s = "v \\(f("x ")) w"');
  differ('let s = #"a "// b"#', 'let s = #"a ""#');
  differ('let s = """\n  a // b\n  """', 'let s = """\n  a \n  """');
  same('let s = """\n  a // b\n  """ // c', 'let s = """\n  a // b\n  """');
});
