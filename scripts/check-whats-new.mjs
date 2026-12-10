#!/usr/bin/env node
// Keeps "What's new" in step with the app (M14-T55). The app shows the newest release of one file the build includes,
// ios/Cupmark/WhatsNew/WhatsNewNotes.json; the lines are String Catalog keys in English and German. Two checks:
//
// 1. The file (default, needs `npm ci` in contracts/ for the language list): releases numbered 1, 2, 3 ... in order;
//    a date (YYYY-MM-DD) that never goes back; a non-empty list of task ids (M<n>-T<n>), each a task of
//    backlog/BACKLOG.md; two to four lines whose keys are `whats_new.r<release>.line<n>` in order, each in
//    ios/Cupmark/Localizable.xcstrings with a non-empty value in every language of the app.
// 2. The file follows the app (`--diff-only --base <commit>`, plain Node, no install): when the changes from <commit>
//    to HEAD touch the app (anything under ios/Cupmark/ except UITestSupport/ and Generated/), the notes file must
//    change too: a new line or release, or at least the task's id added to the newest release (the record that the
//    task was looked at; a change nobody notices adds only its id). So nothing that reaches a build is forgotten, and
//    no one has to remember a version number: the app's short version stays as it is.
//
// Usage:
//   node scripts/check-whats-new.mjs                       the file
//   node scripts/check-whats-new.mjs --diff-only --base <commit>   the file follows the app
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NOTES_PATH = 'ios/Cupmark/WhatsNew/WhatsNewNotes.json';
export const NOTES_FILE = join(root, NOTES_PATH);
export const CATALOG_FILE = join(root, 'ios', 'Cupmark', 'Localizable.xcstrings');
export const BACKLOG_FILE = join(root, 'backlog', 'BACKLOG.md');
export const ALLOWED_LINES = { min: 2, max: 4 };
/** App paths that do not reach a person: the UI-test stubs (Debug only) and the generated contract types. */
export const QUIET_APP_PATHS = ['ios/Cupmark/UITestSupport/', 'ios/Cupmark/Generated/'];

/** The task ids of the backlog (`### M14-T55 ...` headings). */
export function backlogTasks(markdown) {
  return new Set([...markdown.matchAll(/^###\s+(M[0-9]+-T[0-9]+)\b/gm)].map((match) => match[1]));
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
        if (typeof id !== 'string' || !/^M[0-9]+-T[0-9]+$/.test(id)) problems.push(`${name}: ${JSON.stringify(id)} is not a task id`);
        else if (tasks && !tasks.has(id)) problems.push(`${name}: ${id} is not a task of backlog/BACKLOG.md`);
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

/** Problems when the changed paths touch the app and leave the notes file as it was. */
export function checkFollowsApp(paths) {
  const app = paths.filter((path) => isAppPath(path) && path !== NOTES_PATH);
  if (app.length === 0 || paths.includes(NOTES_PATH)) {
    return [];
  }
  return [
    `the app changed (${app.slice(0, 3).join(', ')}${app.length > 3 ? ', ...' : ''}) but ${NOTES_PATH} did not: ` +
      'add a line or a release for what a person will notice, or at least the task id to the newest release',
  ];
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
    problems.push(...checkFollowsApp(changedPaths(base)));
  } else {
    const { LANGUAGES } = await import('../contracts/lib/vocabulary.mjs');
    const notes = JSON.parse(readFileSync(NOTES_FILE, 'utf8'));
    const catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
    problems.push(...checkNotes(notes, catalog, LANGUAGES, backlogTasks(readFileSync(BACKLOG_FILE, 'utf8'))));
  }
  for (const problem of problems) console.error(`check-whats-new: ${problem}`);
  if (problems.length === 0) console.log(`check-whats-new: ${diffOnly ? 'the notes follow the app' : 'the notes file is complete'}`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
