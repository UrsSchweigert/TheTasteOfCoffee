// Tests of scripts/check-whats-new.mjs (M14-T55): the notes file of "What's new" and the rule that it changes
// whenever the app does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BACKLOG_FILE,
  CATALOG_FILE,
  NOTES_FILE,
  NOTES_PATH,
  backlogTasks,
  checkFollowsApp,
  checkNotes,
  isAppPath,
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
});

test('an app change without a change of the notes fails; tests, stubs and docs do not count', () => {
  assert.equal(checkFollowsApp(['ios/Cupmark/Home/HomeShelfBoard.swift']).length, 1);
  assert.match(checkFollowsApp(['ios/Cupmark/Localizable.xcstrings'])[0], /did not/);
  assert.deepEqual(checkFollowsApp(['ios/Cupmark/Home/HomeShelfBoard.swift', NOTES_PATH]), []);
  assert.deepEqual(checkFollowsApp(['ios/CupmarkUITests/HomeScreenUITests.swift', 'ios/CupmarkTests/X.swift']), []);
  assert.deepEqual(checkFollowsApp(['ios/Cupmark/UITestSupport/UITestAPI.swift', 'ios/Cupmark/Generated/API.swift']), []);
  assert.deepEqual(checkFollowsApp(['ios/README.md', 'docs/04-specification.md', 'backend/src/x.ts']), []);
  assert.equal(isAppPath('ios/Cupmark/WhatsNew/WhatsNew.swift'), true);
});

test('the repository\'s own notes file is complete', async () => {
  const { LANGUAGES } = await import('../contracts/lib/vocabulary.mjs');
  const notes = JSON.parse(readFileSync(NOTES_FILE, 'utf8'));
  const real = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
  assert.deepEqual(checkNotes(notes, real, LANGUAGES, backlogTasks(readFileSync(BACKLOG_FILE, 'utf8'))), []);
});
