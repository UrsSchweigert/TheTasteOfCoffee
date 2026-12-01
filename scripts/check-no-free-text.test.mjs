// Tests for the iOS part of scripts/check-no-free-text.sh (backlog M4-T7).
// Run: node --test scripts/check-no-free-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-no-free-text.sh');
const FEEDBACK = 'ios/Cupmark/Feedback/FeedbackScreen.swift';
const NOTES = 'ios/Cupmark/Notes/NoteEditor.swift';
const OTHER = 'ios/Cupmark/Home/HomeScreen.swift';

function run(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'check-no-free-text-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'ios'), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return spawnSync('bash', [script], {
    env: { ...process.env, CHECK_NO_FREE_TEXT_ROOT: root },
    encoding: 'utf8',
  });
}

const editor = 'import SwiftUI\nstruct V: View { var body: some View { TextEditor(text: $t) } }\n';

test('TextEditor in each allowed file passes', (t) => {
  const r = run(t, { [FEEDBACK]: editor, [NOTES]: editor });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('TextEditor in any other file fails', (t) => {
  const r = run(t, { [FEEDBACK]: editor, [OTHER]: editor });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /HomeScreen\.swift/);
});

test('TextField in another file fails, similar path does not count', (t) => {
  const r = run(t, { 'ios/Cupmark/Notes/NoteEditorExtra.swift': 'TextField("a", text: $t)\n' });
  assert.equal(r.status, 1);
});

test('.searchable fails everywhere, including allowed files', (t) => {
  assert.equal(run(t, { [OTHER]: 'List {}.searchable(text: $q)\n' }).status, 1);
  assert.equal(run(t, { [NOTES]: `${editor}.searchable(text: $q)\n` }).status, 1);
});

test('SecureField in an allowed file fails', (t) => {
  const r = run(t, { [FEEDBACK]: `${editor}SecureField("p", text: $p)\n` });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FeedbackScreen\.swift/);
});

test('no typed-text control passes', (t) => {
  assert.equal(run(t, { [OTHER]: 'Text("hi")\n' }).status, 0);
});
