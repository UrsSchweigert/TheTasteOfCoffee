#!/usr/bin/env node
// The comment rule (M19-T49, docs/design/code-comments.md): a comment says what is true now and why; the history of
// a change lives in git and in the ADRs. This check fails on a NEW task id (M<digits>-T<digits>) in a comment line
// that the change adds. It reads the diff only, so the old comments that still carry ids never fail it; a comment
// the change merely re-wraps or edits without adding an id is fine (ids removed from the file cancel ids added).
//
// Usage:
//   node scripts/check-comments.mjs                 the change since the merge base with origin/main
//   node scripts/check-comments.mjs --base <rev>    the change since the merge base with <rev>
// CI sets COMMENT_BASE to the pull request's base commit; empty (a push, no pull request) means nothing to compare.
// Exit 0 clean, 1 a new id, 2 git failed.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(realpathSync(fileURLToPath(import.meta.url))), '..');

/** The trees the rule covers (the generated Swift files are skipped below). */
export const CHECKED_PATHS = ['backend/', 'ios/'];
const CHECKED_EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|swift|sh)$/;
const SKIPPED = /(^|\/)(node_modules|generated|Generated)\//;
export const TASK_ID = /\bM\d+-T\d+[a-z]?\b/g;

export function isChecked(path) {
  return CHECKED_PATHS.some((p) => path.startsWith(p)) && CHECKED_EXTENSIONS.test(path) && !SKIPPED.test(path);
}

/** The comment part of a source line ('' for code only): after `//` or `/*`, or the whole line of a `*` continuation. */
export function commentPart(line, path = 'file.ts') {
  if (/^\s*\*(?!\/\s*$)/.test(line)) return line;
  const slashes = /(^|[\s;,(){}])(\/\/|\/\*)/.exec(line);
  if (slashes) return line.slice(slashes.index + slashes[1].length);
  if (path.endsWith('.sh')) {
    const hash = /(^|\s)#/.exec(line);
    if (hash) return line.slice(hash.index + hash[1].length);
  }
  return '';
}

/** The files of a `git diff -U0` text with the lines it adds (with their line number) and removes. */
export function parseDiff(text) {
  const files = [];
  let file;
  let next = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4);
      file = path === '/dev/null' ? undefined : { path: path.replace(/^b\//, ''), added: [], removed: [] };
      if (file) files.push(file);
    } else if (line.startsWith('--- ')) {
      continue;
    } else if (line.startsWith('@@')) {
      const m = /\+(\d+)/.exec(line);
      next = m ? Number(m[1]) : 0;
    } else if (file && line.startsWith('+')) {
      file.added.push({ no: next, text: line.slice(1) });
      next += 1;
    } else if (file && line.startsWith('-')) {
      file.removed.push({ text: line.slice(1) });
    }
  }
  return files;
}

const idsOf = (text, path) => commentPart(text, path).match(TASK_ID) ?? [];

/** The new ids: `{ path, no, id }` for each id the change adds to comments beyond the ids it removes from the same file. */
export function newIds(files) {
  const found = [];
  for (const file of files) {
    if (!isChecked(file.path)) continue;
    const net = new Map();
    for (const { text } of file.removed) for (const id of idsOf(text, file.path)) net.set(id, (net.get(id) ?? 0) - 1);
    const added = [];
    for (const { no, text } of file.added) {
      for (const id of idsOf(text, file.path)) {
        net.set(id, (net.get(id) ?? 0) + 1);
        added.push({ path: file.path, no, id });
      }
    }
    for (const [id, count] of net) {
      if (count > 0) found.push(...added.filter((a) => a.id === id).slice(-count));
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path) || a.no - b.no);
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
}

function main(argv) {
  const at = argv.indexOf('--base');
  let base = at >= 0 ? argv[at + 1] : undefined;
  if (base === undefined && process.env.COMMENT_BASE !== undefined) {
    if (process.env.COMMENT_BASE === '') {
      console.log('check-comments: not a pull request, nothing to compare');
      return 0;
    }
    base = process.env.COMMENT_BASE;
  }
  let diff;
  try {
    const from = git(['merge-base', base ?? 'origin/main', 'HEAD']).trim();
    diff = git(['diff', '-U0', '--no-color', '--no-ext-diff', from, '--', ...CHECKED_PATHS]);
  } catch (error) {
    console.error(`check-comments: git failed: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown'}`);
    return 2;
  }
  const found = newIds(parseDiff(diff));
  for (const { path, no, id } of found) console.error(`${path}:${no}: task id ${id} in a comment (docs/design/code-comments.md)`);
  if (found.length > 0) {
    console.error(`check-comments: ${found.length} new task id(s) in comments. Say what is true now and why; the history is in git and the ADRs.`);
    return 1;
  }
  console.log('check-comments: no new task ids in comments');
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
