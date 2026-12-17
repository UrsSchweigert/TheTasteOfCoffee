#!/usr/bin/env node
// Keeps "What's new" in step with the app (M14-T55). The app shows the newest release of one file the build includes,
// ios/Cupmark/WhatsNew/WhatsNewNotes.json; the lines are String Catalog keys in English and German. Two checks:
//
// 1. The file (default, needs `npm ci` in contracts/ for the language list): releases numbered 1, 2, 3 ... in order;
//    a date (YYYY-MM-DD) that never goes back; a non-empty list of task ids (M<n>-T<n>), each a task of
//    backlog/BACKLOG.md; two to four lines whose keys are `whats_new.r<release>.line<n>` in order, each in
//    ios/Cupmark/Localizable.xcstrings with a non-empty value in every language of the app.
// 2. The file follows the app (`--diff-only --base <commit>`, plain Node, no install): when the changes from <commit>
//    to HEAD touch the app (anything under ios/Cupmark/ except UITestSupport/ and Generated/), the notes must say
//    something new: a NEW release entry (more releases than at <commit>), or an edit of the newest release that is not
//    shipped yet: its `lines` list changed, or the English or German text of one of its lines changed in the String
//    Catalog. Adding only a task id, whitespace or a reordering of the file does not count (lead, 2026-12-10, review of
//    M14-T55). So every build carries a new release entry, or an edit of the newest unshipped one, and no one has to
//    remember a version number: the app's short version stays as it is. A Swift file whose code is the same as at <commit>
//    once comments are left out (scripts/swift-code-tokens.mjs) is quiet: a comment sweep needs no release (M19-T50).
//
// Usage:
//   node scripts/check-whats-new.mjs                       the file
//   node scripts/check-whats-new.mjs --diff-only --base <commit>   the file follows the app
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { swiftCodeTokens } from './swift-code-tokens.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NOTES_PATH = 'ios/Cupmark/WhatsNew/WhatsNewNotes.json';
export const NOTES_FILE = join(root, NOTES_PATH);
export const CATALOG_FILE = join(root, 'ios', 'Cupmark', 'Localizable.xcstrings');
export const BACKLOG_FILE = join(root, 'backlog', 'BACKLOG.md');
// Finished tasks live here (M19-T85); a release entry may name either file's tasks.
export const DONE_FILE = join(root, 'backlog', 'DONE.md');
export const ALLOWED_LINES = { min: 2, max: 4 };
/**
 * App paths that do not reach a person: the UI-test stubs (Debug only), the generated contract types and the Test data
 * tool (made-up data for tests and the marketing screenshots, M7-T144; the row goes before launch, M7-T145), and the
 * accessors of the String Catalog (L10n.swift is generated from the catalogue and L10n.accessors.json names its
 * members, M19-T51; a visible change is the catalogue's text, which is not quiet).
 */
export const QUIET_APP_PATHS = [
  'ios/Cupmark/UITestSupport/',
  'ios/Cupmark/Generated/',
  'ios/Cupmark/Settings/TestData/',
  'ios/Cupmark/L10n.swift',
  'ios/Cupmark/L10n.accessors.json',
];

/** The task ids of the backlog (`### M14-T55 ...` headings). */
export function backlogTasks(markdown) {
  return new Set([...markdown.matchAll(/^###\s+(M[0-9]+-T[0-9]+[a-z]?)\b/gm)].map((match) => match[1]));
}

/** Problems with the parsed notes file against the catalog, the languages and the backlog's task ids. */
export function checkNotes(notes, catalog, languages, tasks) {
  const problems = [];
  const releases = notes?.releases;
  if (!Array.isArray(releases) || releases.length === 0) {
    return ['the notes file has no "releases" list'];
  }
  const strings = catalog?.strings ?? {};
  let lastDate = '';
  releases.forEach((release, index) => {
    const name = `release ${index + 1}`;
    if (release?.release !== index + 1) {
      problems.push(`${name}: "release" is ${JSON.stringify(release?.release)}, expected ${index + 1} (numbered in order)`);
    }
    const date = release?.date;
    if (typeof date !== 'string' || !/^20[0-9]{2}-[01][0-9]-[0-3][0-9]$/.test(date)) {
      problems.push(`${name}: "date" ${JSON.stringify(date)} is not YYYY-MM-DD`);
    } else {
      if (date < lastDate) problems.push(`${name}: date ${date} is before the release before it (${lastDate})`);
      lastDate = date;
    }
    const ids = release?.tasks;
    if (!Array.isArray(ids) || ids.length === 0) {
      problems.push(`${name}: "tasks" names no task`);
    } else {
      for (const id of ids) {
        if (typeof id !== 'string' || !/^M[0-9]+-T[0-9]+[a-z]?$/.test(id)) problems.push(`${name}: ${JSON.stringify(id)} is not a task id`);
        else if (tasks && !tasks.has(id)) problems.push(`${name}: ${id} is not a task of backlog/BACKLOG.md or backlog/DONE.md`);
      }
      if (new Set(ids).size !== ids.length) problems.push(`${name}: a task is named twice`);
    }
    const lines = release?.lines;
    if (!Array.isArray(lines) || lines.length < ALLOWED_LINES.min || lines.length > ALLOWED_LINES.max) {
      problems.push(`${name}: ${ALLOWED_LINES.min} to ${ALLOWED_LINES.max} lines, found ${Array.isArray(lines) ? lines.length : 'none'}`);
      return;
    }
    lines.forEach((key, place) => {
      const expected = `whats_new.r${index + 1}.line${place + 1}`;
      if (key !== expected) problems.push(`${name}: line ${place + 1} is ${JSON.stringify(key)}, expected ${expected}`);
      const entry = strings[key];
      if (!entry) {
        problems.push(`${name}: ${key} is not in the String Catalog`);
        return;
      }
      for (const language of languages) {
        const value = entry.localizations?.[language]?.stringUnit?.value;
        if (typeof value !== 'string' || value.trim() === '') problems.push(`${name}: ${key} has no ${language} text`);
      }
    });
  });
  return problems;
}

/** Whether a changed path is part of the app a person sees. */
export function isAppPath(path) {
  return path.startsWith('ios/Cupmark/') && !QUIET_APP_PATHS.some((prefix) => path.startsWith(prefix));
}

/** The texts of a release's lines in the catalog, per key and language (for comparing two versions). */
function lineTexts(release, catalog) {
  const strings = catalog?.strings ?? {};
  const keys = Array.isArray(release?.lines) ? release.lines : [];
  return JSON.stringify(
    keys.map((key) => {
      const localizations = strings[key]?.localizations ?? {};
      return [key, Object.keys(localizations).sort().map((language) => [language, localizations[language]?.stringUnit?.value ?? null])];
    }),
  );
}

/**
 * Whether the notes at HEAD say something the notes at the base did not: a new release entry, or the newest release's
 * `lines` list or the catalog text of its lines changed. `before` and `after` are `{ notes, catalog }`; a missing
 * notes file at the base counts as no releases.
 */
export function notesSaySomethingNew(before, after) {
  const old = Array.isArray(before?.notes?.releases) ? before.notes.releases : [];
  const now = Array.isArray(after?.notes?.releases) ? after.notes.releases : [];
  if (now.length === 0) return false;
  if (now.length > old.length) return true;
  const newest = now[now.length - 1];
  const same = old.find((release) => release?.release === newest?.release);
  if (!same) return true;
  if (JSON.stringify(same.lines ?? null) !== JSON.stringify(newest.lines ?? null)) return true;
  return lineTexts(same, before?.catalog) !== lineTexts(newest, after?.catalog);
}

/**
 * Problems when the changed paths touch the app and the notes say nothing new (see `notesSaySomethingNew`). A Swift
 * file whose code is the same at the base and at HEAD (only comments changed, proved by `isCommentOnly`) is quiet: no
 * person can notice it (M19-T50).
 */
export function checkFollowsApp(paths, before, after, isCommentOnly = () => false) {
  const app = paths.filter((path) => isAppPath(path) && path !== NOTES_PATH && !isCommentOnly(path));
  if (app.length === 0 || notesSaySomethingNew(before, after)) {
    return [];
  }
  return [
    `the app changed (${app.slice(0, 3).join(', ')}${app.length > 3 ? ', ...' : ''}) but ${NOTES_PATH} has no new release ` +
      'and the newest release\'s lines did not change: add a release (or edit the lines of the newest one if it is not shipped ' +
      'yet) for what a person will notice; a task id alone does not count',
  ];
}

/** A JSON file at a commit, or undefined when it is not there or not JSON. */
export function fileAt(commit, path, cwd = root) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${commit}:${path}`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    return undefined;
  }
}

/** A file's text at a commit, or undefined when it is not there. */
export function textAt(commit, path, cwd = root) {
  try {
    return execFileSync('git', ['show', `${commit}:${path}`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

/** Whether a Swift file at HEAD has the same code as at `base`, comments and whitespace runs aside. */
export function swiftCommentOnly(base, path, cwd = root) {
  if (!path.endsWith('.swift')) return false;
  const old = textAt(base, path, cwd);
  const now = textAt('HEAD', path, cwd);
  if (old === undefined || now === undefined) return false;
  const a = swiftCodeTokens(old);
  const b = swiftCodeTokens(now);
  return a.length === b.length && a.every((token, index) => token === b[index]);
}

/** The paths changed from `base` to HEAD. */
export function changedPaths(base, cwd = root) {
  const output = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], { cwd, encoding: 'utf8' });
  return output.split('\0').filter((path) => path !== '');
}

async function main(argv) {
  const diffOnly = argv.includes('--diff-only');
  const baseIndex = argv.indexOf('--base');
  const base = baseIndex >= 0 ? argv[baseIndex + 1] : undefined;
  const problems = [];
  if (diffOnly) {
    if (!base || /^0*$/.test(base)) {
      console.log('check-whats-new: no base commit, nothing to compare');
      return 0;
    }
    const catalogPath = 'ios/Cupmark/Localizable.xcstrings';
    const before = { notes: fileAt(base, NOTES_PATH), catalog: fileAt(base, catalogPath) };
    // HEAD, like the changed paths, so a check of a commit never reads files that are not committed.
    const after = { notes: fileAt('HEAD', NOTES_PATH), catalog: fileAt('HEAD', catalogPath) };
    problems.push(...checkFollowsApp(changedPaths(base), before, after, (path) => swiftCommentOnly(base, path)));
  } else {
    const { LANGUAGES } = await import('../contracts/lib/vocabulary.mjs');
    const notes = JSON.parse(readFileSync(NOTES_FILE, 'utf8'));
    const catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
    problems.push(...checkNotes(notes, catalog, LANGUAGES, backlogTasks(`${readFileSync(BACKLOG_FILE, 'utf8')}\n${readFileSync(DONE_FILE, 'utf8')}`)));
  }
  for (const problem of problems) console.error(`check-whats-new: ${problem}`);
  if (problems.length === 0) console.log(`check-whats-new: ${diffOnly ? 'the notes follow the app' : 'the notes file is complete'}`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
