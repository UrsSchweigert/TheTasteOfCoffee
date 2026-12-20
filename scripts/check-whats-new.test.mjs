// Tests of scripts/check-whats-new.mjs (M14-T55): the notes file of "What's new" and the rule that it changes
// whenever the app does.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  BACKLOG_FILE,
  DONE_FILE,
  CATALOG_FILE,
  NOTES_FILE,
  backlogTasks,
  checkFollowsApp,
  checkNotes,
  isAppPath,
  notesSaySomethingNew,
  swiftCommentOnly,
} from './check-whats-new.mjs';

const languages = ['en', 'de'];
const text = (en, de) => ({
  localizations: { en: { stringUnit: { value: en } }, de: { stringUnit: { value: de } } },
});
const catalog = {
  strings: {
    'whats_new.r1.line1': text('One', 'Eins'),
    'whats_new.r1.line2': text('Two', 'Zwei'),
    'whats_new.r2.line1': text('Three', 'Drei'),
    'whats_new.r2.line2': text('Four', ''),
  },
};
const tasks = new Set(['M7-T136', 'M14-T55']);
const release = (number, lines, overrides = {}) => ({
  release: number,
  date: `2026-12-0${number}`,
  tasks: ['M14-T55'],
  lines,
  ...overrides,
});

test('a complete file has no problem', () => {
  const notes = { releases: [release(1, ['whats_new.r1.line1', 'whats_new.r1.line2'])] };
  assert.deepEqual(checkNotes(notes, catalog, languages, tasks), []);
});

test('releases are numbered in order and dates do not go back', () => {
  const notes = {
    releases: [
      release(1, ['whats_new.r1.line1', 'whats_new.r1.line2'], { date: '2026-12-09' }),
      release(3, ['whats_new.r2.line1', 'whats_new.r2.line2'], { date: '2026-12-01' }),
    ],
  };
  const problems = checkNotes(notes, catalog, languages, tasks).join('\n');
  assert.match(problems, /release 2: "release" is 3/);
  assert.match(problems, /before the release before it/);
});

test('two to four lines, keys named after the release, every language', () => {
  const tooFew = { releases: [release(1, ['whats_new.r1.line1'])] };
  assert.match(checkNotes(tooFew, catalog, languages, tasks).join('\n'), /2 to 4 lines, found 1/);
  const wrongKey = { releases: [release(1, ['whats_new.r1.line2', 'whats_new.r1.line1'])] };
  assert.match(checkNotes(wrongKey, catalog, languages, tasks).join('\n'), /line 1 is "whats_new.r1.line2"/);
  const missing = {
    releases: [
      release(1, ['whats_new.r1.line1', 'whats_new.r1.line2']),
      release(2, ['whats_new.r2.line1', 'whats_new.r2.line2', 'whats_new.r2.line3']),
    ],
  };
  const problems = checkNotes(missing, catalog, languages, tasks).join('\n');
  assert.match(problems, /whats_new.r2.line2 has no de text/);
  assert.match(problems, /whats_new.r2.line3 is not in the String Catalog/);
});

test('the tasks are ids of the backlog', () => {
  const notes = { releases: [release(1, ['whats_new.r1.line1', 'whats_new.r1.line2'], { tasks: ['M99-T1', 'free text'] })] };
  const problems = checkNotes(notes, catalog, languages, tasks).join('\n');
  assert.match(problems, /M99-T1 is not a task/);
  assert.match(problems, /"free text" is not a task id/);
  assert.match(checkNotes({ releases: [] }, catalog, languages, tasks).join('\n'), /no "releases"/);
  assert.deepEqual([...backlogTasks('### M14-T55 iOS: x\n### M7-T1 y\n- M2-T3 no')], ['M14-T55', 'M7-T1']);
  // A task split in parts keeps a letter after its number (M19-T75b).
  assert.deepEqual([...backlogTasks('### M19-T75b iOS: x\n### M1-T4a y')], ['M19-T75b', 'M1-T4a']);
  const split = { releases: [release(1, ['whats_new.r1.line1', 'whats_new.r1.line2'], { tasks: ['M19-T75b', 'M19-T75B', 'M19-T75bc'] })] };
  const splitProblems = checkNotes(split, catalog, languages, new Set(['M19-T75b'])).join('\n');
  assert.doesNotMatch(splitProblems, /"M19-T75b"/);
  assert.match(splitProblems, /"M19-T75B" is not a task id/);
  assert.match(splitProblems, /"M19-T75bc" is not a task id/);
});

const r1 = release(1, ['whats_new.r1.line1', 'whats_new.r1.line2']);
const r2 = release(2, ['whats_new.r2.line1', 'whats_new.r2.line2']);
const shipped = { notes: { releases: [r1] }, catalog };
const app = ['ios/Cupmark/Home/HomeShelfBoard.swift'];

test('an app change without anything new in the notes fails; tests, stubs and docs do not count', () => {
  assert.equal(checkFollowsApp(app, shipped, shipped).length, 1);
  assert.match(checkFollowsApp(['ios/Cupmark/Localizable.xcstrings'], shipped, shipped)[0], /no new release/);
  assert.deepEqual(checkFollowsApp(['ios/CupmarkUITests/HomeScreenUITests.swift', 'ios/CupmarkTests/X.swift'], shipped, shipped), []);
  assert.deepEqual(checkFollowsApp(['ios/Cupmark/UITestSupport/UITestAPI.swift', 'ios/Cupmark/Generated/API.swift', 'ios/Cupmark/L10n.swift', 'ios/Cupmark/L10n.accessors.json'], shipped, shipped), []);
  assert.deepEqual(checkFollowsApp(['ios/README.md', 'docs/04-specification.md', 'backend/src/x.ts'], shipped, shipped), []);
  assert.equal(isAppPath('ios/Cupmark/WhatsNew/WhatsNew.swift'), true);
});

test('a new release entry passes, also when the base had no notes file', () => {
  assert.deepEqual(checkFollowsApp(app, shipped, { notes: { releases: [r1, r2] }, catalog }), []);
  assert.deepEqual(checkFollowsApp(app, { notes: undefined, catalog: undefined }, shipped), []);
});

test('an edit of the newest release passes: its lines list or the text of one of its lines', () => {
  const twoLines = { notes: { releases: [r1, r2] }, catalog };
  const threeLines = { notes: { releases: [r1, { ...r2, lines: [...r2.lines, 'whats_new.r2.line3'] }] }, catalog };
  assert.equal(notesSaySomethingNew(twoLines, threeLines), true);
  const reworded = { notes: twoLines.notes, catalog: { strings: { ...catalog.strings, 'whats_new.r2.line1': text('Three, better', 'Drei, besser') } } };
  assert.equal(notesSaySomethingNew(twoLines, reworded), true);
  assert.deepEqual(checkFollowsApp(app, twoLines, reworded), []);
});

test('a task id alone, whitespace, a known id again or an older release\'s change does not pass', () => {
  const withId = { notes: { releases: [{ ...r1, tasks: [...r1.tasks, 'M7-T136'] }] }, catalog };
  assert.equal(checkFollowsApp(app, shipped, withId).length, 1, 'only a task id added');
  const reparsed = { notes: JSON.parse(`  ${JSON.stringify(shipped.notes, null, 4)}\n\n`), catalog };
  assert.equal(checkFollowsApp(app, shipped, reparsed).length, 1, 'only whitespace');
  const sameId = { notes: { releases: [{ ...r1, tasks: ['M14-T55'] }] }, catalog };
  assert.equal(checkFollowsApp(app, shipped, sameId).length, 1, 'an id that was there already');
  const both = { notes: { releases: [r1, r2] }, catalog };
  const oldReworded = { notes: both.notes, catalog: { strings: { ...catalog.strings, 'whats_new.r1.line1': text('Uno', 'Eins') } } };
  assert.equal(checkFollowsApp(app, both, oldReworded).length, 1, 'only a shipped release changed');
  assert.equal(notesSaySomethingNew(shipped, { notes: { releases: [] }, catalog }), false, 'no release at all');
});

test('the repository\'s own notes file is complete', async () => {
  const { LANGUAGES } = await import('../contracts/lib/vocabulary.mjs');
  const notes = JSON.parse(readFileSync(NOTES_FILE, 'utf8'));
  const real = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
  assert.deepEqual(checkNotes(notes, real, LANGUAGES, backlogTasks(`${readFileSync(BACKLOG_FILE, 'utf8')}\n${readFileSync(DONE_FILE, 'utf8')}`)), []);
});

test('a Swift file whose code did not change (comments only) is quiet; a changed file is not (M19-T50)', () => {
  const quiet = (path) => path === 'ios/Cupmark/Brew/BrewDraft.swift';
  assert.deepEqual(checkFollowsApp(['ios/Cupmark/Brew/BrewDraft.swift'], shipped, shipped, quiet), []);
  assert.equal(checkFollowsApp(['ios/Cupmark/Brew/BrewDraft.swift', ...app], shipped, shipped, quiet).length, 1);
  assert.equal(checkFollowsApp(['ios/Cupmark/Brew/BrewDraft.swift'], shipped, shipped).length, 1);
});

test('swiftCommentOnly reads the base and HEAD from git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmt-whatsnew-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  mkdirSync(join(dir, 'ios/Cupmark'), { recursive: true });
  const file = 'ios/Cupmark/A.swift';
  writeFileSync(join(dir, file), '// old\nlet a = 1\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  writeFileSync(join(dir, file), 'let a = 1 // new\n');
  git('commit', '-qam', 'two');
  assert.equal(swiftCommentOnly('HEAD~1', file, dir), true);
  writeFileSync(join(dir, file), 'let a = 2\n');
  git('commit', '-qam', 'three');
  assert.equal(swiftCommentOnly('HEAD~1', file, dir), false);
  assert.equal(swiftCommentOnly('HEAD~1', 'ios/Cupmark/Missing.swift', dir), false);
  assert.equal(swiftCommentOnly('HEAD~1', 'ios/Cupmark/Localizable.xcstrings', dir), false);
});
