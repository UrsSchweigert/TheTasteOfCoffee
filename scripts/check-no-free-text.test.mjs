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
  // The script reads the allowed files from the register of the root it checks.
  mkdirSync(join(root, 'contracts'), { recursive: true });
  cpSync(join(dirname(script), '..', 'contracts', 'free-text-exceptions.json'), join(root, 'contracts', 'free-text-exceptions.json'));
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

const BREW_QUESTION = 'ios/Cupmark/Coach/BrewQuestionField.swift';

test('a TextField in the brew question file passes, anything else typed there or elsewhere in Coach/ fails (ADR 0109)', (t) => {
  const r = run(t, { [BREW_QUESTION]: field });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /brew_question/);
  for (const body of [editor, 'SecureField("p", text: $p)\n', 'List {}.searchable(text: $q)\n', 'let f = UITextField()\n']) {
    const bad = run(t, { [BREW_QUESTION]: `${field}${body}` });
    assert.equal(bad.status, 1, body);
    assert.match(bad.stdout, /BrewQuestionField\.swift/);
  }
  for (const rel of ['ios/Cupmark/Coach/CoachCardView.swift', 'ios/Cupmark/Tutorials/BrewCoachBlock.swift', 'ios/Cupmark/Coach/BrewQuestionFieldExtra.swift']) {
    const bad = run(t, { [BREW_QUESTION]: field, [rel]: field });
    assert.equal(bad.status, 1, rel);
    assert.ok(bad.stdout.includes(rel), rel);
  }
});

test('the brew question field is used only by the brew guide\'s coach block (ADR 0109, 0116)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && /\bBrewQuestionField\s*\(/.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(users, ['Tutorials/BrewCoachBlock.swift']);
  const screens = readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && /\bBrewCoachBlock\s*\(/.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(screens, ['Tutorials/TutorialScreen.swift']);
});

const RATING_REASON = 'ios/Cupmark/Coach/CoachRatingReasonField.swift';

test('a TextEditor in the coach rating reason file passes, anything else typed there or next to it fails (ADR 0117)', (t) => {
  const good = run(t, { [RATING_REASON]: editor });
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /coach_rating_reason/);
  for (const body of ['SecureField("p", text: $p)\n', 'List {}.searchable(text: $q)\n', 'let f = UITextField()\n']) {
    assert.equal(run(t, { [RATING_REASON]: `${editor}${body}` }).status, 1, body);
  }
  const bad = run(t, { [RATING_REASON]: editor, 'ios/Cupmark/Coach/CoachRatingViews.swift': editor });
  assert.equal(bad.status, 1);
});

test('the reason field is used only by the rating sheet (ADR 0117)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && /\bCoachRatingReasonField\s*\(/.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(users, ['Coach/CoachRatingViews.swift']);
});

const CURATED = 'ios/Cupmark/ContributorText/ContributorTextFields.swift';

test('a TextField in the contributor file passes, anything else typed there or elsewhere fails (ADR 0060)', (t) => {
  const r = run(t, { [CURATED]: field });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /curated_name/);
  for (const body of [editor, 'SecureField("p", text: $p)\n', 'List {}.searchable(text: $q)\n', 'let f = UITextField()\n']) {
    assert.equal(run(t, { [CURATED]: `${field}${body}` }).status, 1, body);
  }
  for (const rel of ['ios/Cupmark/Contributor/ContributionScreen.swift', 'ios/Cupmark/ContributorText/Other.swift']) {
    assert.equal(run(t, { [CURATED]: field, [rel]: field }).status, 1, rel);
  }
});

test('the contributor fields are used only by the contributor entry screen (ADR 0069)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && /\bContributorTextFields\s*\(/.test(readFileSync(new URL(rel, root), 'utf8')));
  for (const user of users) assert.equal(user, 'Contributor/ContributionScreen.swift');
});

test('the bag-name input is used only by its own views, and those only by the two bag screens (ADR 0058)', () => {
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const users = (pattern) => readdirSync(root, { recursive: true })
    .map((rel) => rel.split('\\').join('/'))
    .filter((rel) => rel.endsWith('.swift') && pattern.test(readFileSync(new URL(rel, root), 'utf8')))
    .sort();
  assert.deepEqual(users(/\bBagNameField\s*\(/), ['BagName/BagNameSection.swift', 'BagName/BagNameSheet.swift']);
  // M19-T72: the bag screen is split; its two uses are in `+Sections` (the section) and `+Top` (the sheet), same screen.
  assert.deepEqual(users(/\bBagName(Section|Sheet)\s*\(/), ['Lookup/OpenFoodFactsViews.swift', 'Shelf/ShelfEntryEditorScreen+Sections.swift', 'Shelf/ShelfEntryEditorScreen+Top.swift']);
});

// ---- The register (M19-T20) ----

const registerPath = join(dirname(script), '..', 'contracts', 'free-text-exceptions.json');
const register = JSON.parse(readFileSync(registerPath, 'utf8'));

test('an extra TextField in a new file fails, one in a registered file passes, and the ids are printed', (t) => {
  const bad = run(t, { [NOTES]: editor, 'ios/Cupmark/Home/NewInput.swift': field });
  assert.equal(bad.status, 1);
  assert.ok(bad.stdout.includes('ios/Cupmark/Home/NewInput.swift'));
  const good = run(t, { [NOTES]: editor, [FEEDBACK]: field });
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /register ids allowed: .*feedback_message/);
  assert.match(good.stdout, /private_notes/);
});

test('every Swift file of the register is a Swift file with a typed-text control', () => {
  const files = register.entries.flatMap((e) => e.files);
  assert.ok(files.length >= 4);
  for (const f of files) assert.ok(f.endsWith('.swift') && /TextField|TextEditor/.test(readFileSync(join(dirname(script), '..', f), 'utf8')), f);
});

test('a register that names a folder is refused', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'check-no-free-text-reg-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'ios'), { recursive: true });
  mkdirSync(join(root, 'contracts'), { recursive: true });
  writeFileSync(join(root, 'contracts', 'free-text-exceptions.json'), JSON.stringify({ entries: [{ id: 'x', files: ['ios/Cupmark/Notes'] }] }));
  const r = spawnSync('bash', [script], { env: { ...process.env, CHECK_NO_FREE_TEXT_ROOT: root }, encoding: 'utf8' });
  assert.equal(r.status, 1);
});

test('a missing register fails closed, and a file listed twice or bad ios_controls is refused', (t) => {
  const bad = (register) => {
    const root = mkdtempSync(join(tmpdir(), 'check-no-free-text-reg-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'ios'), { recursive: true });
    mkdirSync(join(root, 'contracts'), { recursive: true });
    if (register) writeFileSync(join(root, 'contracts', 'free-text-exceptions.json'), JSON.stringify(register));
    return spawnSync('bash', [script], { env: { ...process.env, CHECK_NO_FREE_TEXT_ROOT: root }, encoding: 'utf8' });
  };
  assert.equal(bad(null).status, 1);
  const f = 'ios/Cupmark/Notes/NoteEditor.swift';
  assert.equal(bad({ entries: [{ id: 'a', files: [f] }, { id: 'b', files: [f] }] }).status, 1);
  assert.equal(bad({ entries: [{ id: 'a', files: [f], ios_controls: 'TextEditor' }] }).status, 1);
  assert.equal(bad({ entries: [{ id: 'a', files: [f], ios_controls: ['SecureField'] }] }).status, 1);
});

test('UIAlertController with a nil title and addTextField fails, also in an allowed file', (t) => {
  const body = 'let a = UIAlertController(title: nil, message: nil, preferredStyle: .alert)\na.addTextField()\n';
  assert.equal(run(t, { [OTHER]: body }).status, 1);
  assert.equal(run(t, { [NOTES]: `${editor}${body}` }).status, 1);
  assert.equal(run(t, { [BAG_NAME]: `${field}${body}` }).status, 1);
});

test('the proposed wording of invariant 1 drops no exception', () => {
  const repo = join(dirname(script), '..');
  const adrs = (text) => new Set([...text.matchAll(/ADR\s+(\d{4}(?:,\s*\d{4})*)/g)].flatMap((m) => m[1].split(/,\s*/)));
  const claude = readFileSync(join(repo, 'CLAUDE.md'), 'utf8');
  const inv1 = claude.slice(claude.indexOf('1. **No free text.**'), claude.indexOf('2. **Closed vocabulary'));
  const proposal = readFileSync(join(repo, 'docs/design/claude-md-proposed-changes.md'), 'utf8');
  const section = proposal.slice(proposal.indexOf('## 5. Invariant 1 wording'));
  assert.match(section, /contracts\/free-text-exceptions\.json/);
  const proposed = adrs(section.slice(section.indexOf('After (exact text')));
  const current = adrs(inv1);
  assert.ok(current.size >= 9, 'the current invariant names its ADRs');
  for (const a of current) assert.ok(proposed.has(a), `ADR ${a} of the current invariant 1 is missing in the proposal`);
  // Every register exception of the eleven (exception_number set) has its first ADR named; the others are covered by the register.
  for (const e of register.entries.filter((x) => x.exception_number !== null)) {
    assert.ok(e.adrs.some((a) => proposed.has(a)), `${e.id}: none of its ADRs is named in the proposal`);
  }
  // Every ADR of every register entry (also the unnumbered ones) is named in the proposal.
  for (const e of register.entries) {
    for (const a of e.adrs) assert.ok(proposed.has(a), `${e.id}: ADR ${a} is not named in the proposal`);
  }
  const text = section.slice(section.indexOf('After (exact text'));
  // ADR 0117: the coach's answer is never kept; the session review and its 30 days are gone.
  assert.match(text, /never kept on the server \(ADR 0117 ended the session review of ADR 0078\)/);
  assert.doesNotMatch(text, /coach session review|readable only on the admin panel/);
  const coach = register.entries.find((e) => e.id === 'coach_answer_text');
  assert.match(coach.limit.note, /Never kept on the server \(ADR 0117/);
  assert.doesNotMatch(coach.limit.note, /30 days|admin panel/);
  const numbers = new Set(register.entries.map((e) => e.exception_number).filter((n) => n !== null));
  assert.equal(numbers.size, 11);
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

// ---- The typed brew question (M15-T46, ADR 0109, the tenth exception): the one request text of the coach API ----

test('the real contract holds the brew question with its marker, and the register names it as the tenth exception', (t) => {
  const r = runContract(t);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(readFileSync(join(contractsDir, 'openapi.yaml'), 'utf8'), /x-free-text: brew_question/);
  assert.equal(register.entries.find((e) => e.id === 'brew_question').exception_number, 10);
});

test('the brew question without its marker, with a longer limit, or on another request fails', (t) => {
  const marker = '          x-free-text: brew_question\n';
  const noMarker = runContract(t, (text) => text.replace(marker, ''));
  assert.equal(noMarker.status, 1, noMarker.stdout + noMarker.stderr);
  const longer = runContract(t, (text) => text.replace('          maxLength: 300\n          pattern:', '          maxLength: 500\n          pattern:'));
  assert.equal(longer.status, 1, longer.stdout + longer.stderr);
  const second = runContract(t, (text) => text.replace(
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n",
    "        days_since_roast:\n          $ref: '#/components/schemas/DaysSinceRoast'\n        question:\n          type: string\n          minLength: 1\n          maxLength: 300\n          x-free-text: brew_question\n"));
  assert.equal(second.status, 1, second.stdout + second.stderr);
});
