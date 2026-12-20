// A small reader for backlog/BACKLOG.md and backlog/DONE.md (M19-T5, M19-T85; finished tasks live in DONE.md). One task block starts at `### <id> <title>` and
// runs to the next `###` or `##` heading. Fields are the `- key: value` lines of the block that
// start in column 0 (`status`, `owner`, `depends`, `batch`, `needs`, `implements`).
// Reused by scripts/backlog.test.mjs and by M19-T85.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKLOG_DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'backlog');
export const BACKLOG_FILE = join(BACKLOG_DIR, 'BACKLOG.md');
export const DONE_FILE = join(BACKLOG_DIR, 'DONE.md');
/** Both files, in the order they are read: the open queue first, then the finished tasks. */
export const BACKLOG_FILES = [BACKLOG_FILE, DONE_FILE];

const HEADING = /^###\s+(M\d+-T\d+[a-z]*|L\d+)\b\s*(.*)$/;
const FIELD = /^- ([a-z_]+):\s*(.*)$/;
const TASK_ID = /\bM\d+-T\d+[a-z]*\b/g;

/**
 * @typedef {{ id: string, title: string, line: number, status?: string, statusNote?: string,
 *   owner?: string, depends: string[], dependsText?: string, fields: Record<string, string> }} Task
 */

/** The status value of a `- status:` line: its first word, lower case ("in-review"); the rest is a note. */
export function splitStatus(value) {
  const m = /^([a-z][a-z-]*)(.*)$/.exec(value.trim());
  return m ? { status: m[1], note: m[2].trim() } : { status: '', note: value.trim() };
}

/** @returns {Task[]} every task of the text, in file order */
export function parseBacklog(text) {
  const lines = text.split('\n');
  /** @type {Task[]} */
  const tasks = [];
  /** @type {Task | undefined} */
  let current;
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    const h = HEADING.exec(line);
    if (h) {
      current = { id: h[1], title: h[2].trim(), line: i + 1, depends: [], fields: {} };
      tasks.push(current);
      return;
    }
    if (/^##\s/.test(line) || /^#\s/.test(line)) {
      current = undefined;
      return;
    }
    if (!current) return;
    const f = FIELD.exec(line);
    if (!f || f[1] in current.fields) return; // the first line of a key counts
    const [, key, value] = f;
    current.fields[key] = value;
    if (key === 'status') {
      const { status, note } = splitStatus(value);
      current.status = status;
      current.statusNote = note;
    } else if (key === 'owner') {
      current.owner = value.trim();
    } else if (key === 'depends') {
      current.dependsText = value;
      // Task ids before the first `;`: after it the line is prose ("; the quick fix M14-T58 is merged").
      current.depends = [...value.split(';')[0].matchAll(TASK_ID)].map((m) => m[0]);
    }
  });
  return tasks;
}

/** The text of both files joined, for checks that look at lines rather than tasks. */
export function readBacklogText(files = BACKLOG_FILES) {
  return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

/** Every task of BACKLOG.md and DONE.md. `line` is the line in its own file. */
export function readBacklog(files = BACKLOG_FILES) {
  return (Array.isArray(files) ? files : [files]).flatMap((f) => parseBacklog(readFileSync(f, 'utf8')));
}

/** The status words listed in the header of the file: the lines `- `word`: sentence` above the first `##` heading. */
export function documentedStatuses(text) {
  const words = [];
  for (const line of text.split('\n')) {
    if (/^##\s/.test(line)) break;
    const m = /^- `([a-z][a-z-]*)`:/.exec(line);
    if (m) words.push(m[1]);
  }
  return words;
}

/** Findings (strings) for a parsed backlog; empty when it is sound. A `removed` task needs no owner. */
export function validateBacklog(tasks, allowedStatuses) {
  const findings = [];
  const seen = new Map();
  for (const t of tasks) {
    if (seen.has(t.id)) findings.push(`${t.id} (line ${t.line}): duplicate task id, first at line ${seen.get(t.id)}`);
    else seen.set(t.id, t.line);
  }
  for (const t of tasks) {
    if (t.status === undefined) findings.push(`${t.id} (line ${t.line}): no status`);
    else if (!allowedStatuses.includes(t.status)) findings.push(`${t.id} (line ${t.line}): unknown status "${t.status}"`);
    if (!t.owner && t.status !== 'removed') findings.push(`${t.id} (line ${t.line}): no owner`);
    for (const d of t.depends) if (!seen.has(d)) findings.push(`${t.id} (line ${t.line}): depends on ${d}, which does not exist`);
  }
  return findings;
}
