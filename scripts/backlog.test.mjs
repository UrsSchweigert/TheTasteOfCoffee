// Tests for backlog/BACKLOG.md and its reader scripts/lib/backlog.mjs (M19-T5): a known status
// word, an owner and a unique id on every task, and every `depends:` id exists.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BACKLOG_FILE, DONE_FILE, documentedStatuses, parseBacklog, readBacklog, readBacklogText, splitStatus, validateBacklog } from './lib/backlog.mjs';

// Ids resolve across both files: BACKLOG.md (open queue) and DONE.md (finished tasks, M19-T85).
const openText = readFileSync(BACKLOG_FILE, 'utf8');
const text = readBacklogText();
const documented = documentedStatuses(openText);

const sample = (blocks) => parseBacklog(`# Backlog\n\n## M0 Test\n\n${blocks.join('\n')}\n`);
const task = (id, { status = 'todo', owner = 'infra-engineer', depends } = {}) =>
  [`### ${id} Title`, `- status: ${status}`, ...(owner ? [`- owner: ${owner}`] : []), ...(depends ? [`- depends: ${depends}`] : []), '- acceptance:', '  - x', ''].join('\n');

test('the header documents the status values and the file uses nothing else', () => {
  assert.ok(documented.length >= 8, `documented: ${documented.join(', ')}`);
  for (const must of ['todo', 'in-progress', 'in-review', 'done', 'blocked', 'needs-mac-verification']) assert.ok(documented.includes(must), must);
  const tasks = readBacklog();
  assert.ok(tasks.length > 800, `parsed ${tasks.length} tasks`);
  const used = new Set(tasks.map((t) => t.status));
  for (const word of documented) assert.ok(used.has(word) , `${word} is documented but unused`);
});

test('the real backlog: no unknown status, no missing owner, no duplicate id, no dangling dependency', () => {
  assert.deepEqual(validateBacklog(readBacklog(), documented), []);
});

test('every `- status:` line of the file belongs to a parsed task', () => {
  const statusLines = text.split('\n').filter((l) => l.startsWith('- status:')).length;
  const tasks = readBacklog();
  const parsed = tasks.filter((t) => t.status !== undefined).length;
  // The header explains the format with a few example lines inside code spans, never as list items in a task.
  assert.equal(parsed, statusLines);
});

test('a clean sample passes', () => {
  const tasks = sample([task('M0-T1', { status: 'done' }), task('M0-T2', { depends: 'M0-T1' }), task('M0-T3', { depends: 'M0-T1, M0-T2 (done); prose M9-T9 here' })]);
  assert.deepEqual(validateBacklog(tasks, documented), []);
  assert.deepEqual(tasks[2].depends, ['M0-T1', 'M0-T2']);
});

test('an unknown status value fails, with the task named', () => {
  const f = validateBacklog(sample([task('M0-T1', { status: 'wip' })]), documented);
  assert.equal(f.length, 1);
  assert.match(f[0], /M0-T1.*unknown status "wip"/);
  // A status with a note is judged by its first word.
  assert.deepEqual(validateBacklog(sample([task('M0-T1', { status: 'blocked (waits for the owner)' })]), documented), []);
  // The old spellings are not statuses.
  assert.equal(validateBacklog(sample([task('M0-T1', { status: 'in progress' })]), documented).length, 1);
});

test('a depends id that does not exist fails', () => {
  const f = validateBacklog(sample([task('M0-T1', { depends: 'M0-T9' })]), documented);
  assert.match(f.join('\n'), /M0-T1.*depends on M0-T9, which does not exist/);
});

test('a duplicate task id fails', () => {
  const f = validateBacklog(sample([task('M0-T1'), task('M0-T1')]), documented);
  assert.match(f.join('\n'), /M0-T1.*duplicate task id/);
});

test('a task without an owner fails', () => {
  const f = validateBacklog(sample([task('M0-T1', { owner: '' })]), documented);
  assert.match(f.join('\n'), /M0-T1.*no owner/);
});

test('a removed task needs no owner; any other status does', () => {
  assert.deepEqual(validateBacklog(sample([task('M0-T1', { status: 'removed (superseded)', owner: '' })]), documented), []);
  for (const status of ['done', 'dropped', 'superseded']) assert.equal(validateBacklog(sample([task('M0-T1', { status, owner: '' })]), documented).length, 1, status);
});

test('a task without a status fails, and fields of nested lists are not read', () => {
  const tasks = parseBacklog('### M0-T1 x\n- owner: a\n- acceptance:\n  - status: done\n');
  assert.match(validateBacklog(tasks, documented).join('\n'), /no status/);
});

test('splitStatus', () => {
  assert.deepEqual(splitStatus('needs-mac-verification (built 2026-12-10)'), { status: 'needs-mac-verification', note: '(built 2026-12-10)' });
  assert.deepEqual(splitStatus('todo'), { status: 'todo', note: '' });
});

test('DONE.md holds only done tasks and BACKLOG.md none (M19-T85)', () => {
  const done = parseBacklog(readFileSync(DONE_FILE, 'utf8'));
  assert.ok(done.length > 0);
  for (const t of done) assert.equal(t.status, 'done', `${t.id} in DONE.md has status ${t.status}`);
  for (const t of parseBacklog(openText)) assert.notEqual(t.status, 'done', `${t.id} is done: move it to DONE.md`);
});

test('a task of BACKLOG.md may depend on a task of DONE.md, and the ids stay unique across both', () => {
  const open = parseBacklog('## M0\n\n' + task('M0-T2', { depends: 'M0-T1' }));
  const done = parseBacklog('## M0\n\n' + task('M0-T1', { status: 'done' }));
  assert.deepEqual(validateBacklog([...open, ...done], documented), []);
  assert.match(validateBacklog([...open, ...open], documented).join('\n'), /duplicate task id/);
});
