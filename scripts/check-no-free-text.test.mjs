// Tests for the iOS part of scripts/check-no-free-text.sh (backlog M4-T7).
// Run: node --test scripts/check-no-free-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-no-free-text.sh');
const FEEDBACK = 'ios/Cupmark/Feedback/FeedbackScreen.swift';
const NOTES = 'ios/Cupmark/Notes/NoteEditor.swift';
const BAG_NAME = 'ios/Cupmark/BagName/BagNameField.swift';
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

const field = 'import SwiftUI\nstruct F: View { var body: some View { TextField("a", text: $t) } }\n';

test('a TextField in the bag-name input file passes (ADR 0058)', (t) => {
  const r = run(t, { [BAG_NAME]: field });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('only a TextField is allowed there: TextEditor, SecureField and searchable fail', (t) => {
  for (const body of [editor, 'SecureField("p", text: $p)\n', 'List {}.searchable(text: $q)\n', 'let f = UITextField()\n']) {
    const r = run(t, { [BAG_NAME]: `${field}${body}` });
    assert.equal(r.status, 1, body);
    assert.match(r.stdout, /BagNameField\.swift/);
  }
});

test('the allowance is that one file: another file of its directory or a similar path fails', (t) => {
  for (const rel of ['ios/Cupmark/BagName/BagNameSheet.swift', 'ios/Cupmark/BagName/More/BagNameField.swift', 'ios/Cupmark/BagNameField.swift', 'ios/Cupmark/Shelf/BagNameField.swift']) {
    const r = run(t, { [BAG_NAME]: field, [rel]: field });
    assert.equal(r.status, 1, rel);
    assert.ok(r.stdout.includes(rel), rel);
  }
});

const NEARBY_FILTER = 'ios/Cupmark/Nearby/NearMeSearchField.swift';
const NEARBY_SCREEN = 'ios/Cupmark/Nearby/RoastersNearMeScreen.swift';

test('a TextField in the nearby filter file passes (ADR 0097)', (t) => {
  const r = run(t, { [NEARBY_FILTER]: field });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('only a TextField is allowed in the nearby filter file: TextEditor, SecureField and searchable fail', (t) => {
  for (const body of [editor, 'SecureField("p", text: $p)\n', 'List {}.searchable(text: $q)\n', 'let f = UITextField()\n']) {
    const r = run(t, { [NEARBY_FILTER]: `${field}${body}` });
    assert.equal(r.status, 1, body);
    assert.match(r.stdout, /NearMeSearchField\.swift/);
  }
});

test('the nearby allowance is that one file: another Nearby screen, or a similar path, with a TextField fails', (t) => {
  for (const rel of [NEARBY_SCREEN, 'ios/Cupmark/Nearby/NearMeSearchFieldExtra.swift', 'ios/Cupmark/NearMeSearchField.swift', 'ios/Cupmark/Shelf/NearMeSearchField.swift']) {
    const r = run(t, { [NEARBY_FILTER]: field, [rel]: field });
    assert.equal(r.status, 1, rel);
    assert.ok(r.stdout.includes(rel), rel);
  }
});

test('the nearby filter is used only by the roaster list screen (ADR 0097)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && /\bNearMeSearchField\s*\(/.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(users, [NEARBY_SCREEN.replace('ios/Cupmark/', '')]);
});

test('the bag-name input is used only by its own views, and those only by the two bag screens (ADR 0058)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = (pattern) => readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && pattern.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(users(/\bBagNameField\s*\(/), ['BagName/BagNameSection.swift', 'BagName/BagNameSheet.swift']);
  assert.deepEqual(users(/\bBagName(Section|Sheet)\s*\(/), ['Lookup/OpenFoodFactsViews.swift', 'Shelf/ShelfEntryEditorScreen.swift']);
});

// ---- The API contract: the model-generated, response-only text of the AI coach (M15-T4, ADR 0078 addendum section 4) ----
// The script lints a copy of contracts/ under a temporary root, so the real file stays untouched.

const contractsDir = join(dirname(script), '..', 'contracts');

function runContract(t, edit) {
  const root = mkdtempSync(join(tmpdir(), 'check-no-free-text-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(contractsDir, join(root, 'contracts'), { recursive: true, filter: (src) => !/[\\/](node_modules|test)([\\/]|$)/.test(src) });
  symlinkSync(join(contractsDir, 'node_modules'), join(root, 'contracts', 'node_modules'));
  // The admin lint reads one backend config file, so the copy borrows the repository's backend directory.
  symlinkSync(join(dirname(script), '..', 'backend'), join(root, 'backend'));
  if (edit) {
    const file = join(root, 'contracts', 'openapi.yaml');
    const text = readFileSync(file, 'utf8');
    const edited = edit(text);
    assert.notEqual(edited, text, 'the edit changed nothing');
    writeFileSync(file, edited);
  }
  return spawnSync('bash', [script], { env: { ...process.env, CHECK_NO_FREE_TEXT_ROOT: root }, encoding: 'utf8' });
}

test('the real contract passes, with the coach text marked model-generated and response only', (t) => {
  const r = runContract(t);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /openapi lint: ok/);
  assert.match(readFileSync(join(contractsDir, 'openapi.yaml'), 'utf8'), /x-free-text-from: model_generated/);
});

test('the marker on a request field fails', (t) => {
  const r = runContract(t, (text) => text.replace(
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n",
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n        question:\n          $ref: '#/components/schemas/CoachAnswerText'\n"));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /allowed in responses only|referenced only by/);
});

test('the model-generated marker without a length limit fails', (t) => {
  const r = runContract(t, (text) => text.replace('      maxLength: 600\n      x-free-text-from: model_generated', '      x-free-text-from: model_generated'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /maxLength/);
});

test('the model-generated marker with a limit over 600 fails', (t) => {
  const r = runContract(t, (text) => text.replace('      maxLength: 600\n      x-free-text-from: model_generated', '      maxLength: 601\n      x-free-text-from: model_generated'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /1 to 600|must be a string/);
});

test('a free string in the coach request fails', (t) => {
  const r = runContract(t, (text) => text.replace(
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n",
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n        question:\n          type: string\n          maxLength: 600\n"));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /question/);
});
