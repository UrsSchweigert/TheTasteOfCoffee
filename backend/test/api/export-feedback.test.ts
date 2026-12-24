// The caller's own feedback in GET /export (M4-T15; ADR 0043; contracts/openapi.yaml,
// exportData, the `message` column): the contract's quoting rule, its reverse, the
// order, the retention, and that no other user's message is ever in the file.
import { describe, expect, it } from 'vitest';
import { exportCsv, messageCell, messageFromCell } from '../../src/api/export.ts';
import { EXPORT_CSV_COLUMNS } from '../../src/generated/export.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';

/** A general RFC 4180 reader (quoted fields may hold commas, doubled quotes and line breaks); rows end with CRLF. */
function readCsv(text: string): string[][] {
  expect(text.endsWith('\r\n')).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text.charAt(i + 1) === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') {
        quoted = false;
      } else field += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && text.charAt(i + 1) === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else field += c;
  }
  expect(quoted).toBe(false);
  return rows;
}

const COL = (name: string): number => EXPORT_CSV_COLUMNS.indexOf(name as (typeof EXPORT_CSV_COLUMNS)[number]);
const body = (message: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ vocabulary_version: 5, topic: 'wish', app_version: '1.2', message, ...extra });
const feedbackRows = (csv: string): string[][] => readCsv(csv).filter((r) => r[0] === 'feedback');

describe('messageCell: the contract’s quoting rule for the message column', () => {
  it.each([
    ['=SUM(A1)', "'=SUM(A1)"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@home', "'@home"],
    ['\tx', "'\tx"],
    ['\rx', "'\rx"],
    ["'x", "''x"],
    ["'=x", "''=x"],
    ['=x', "'=x"],
    ['a=b', 'a=b'],
    ['x -1 @y +2', 'x -1 @y +2'],
    [' =x', ' =x'],
    ['He said "hi", then\nleft', 'He said ""hi"", then\nleft'],
    ['"=x"', '""=x""'],
    ['plain', 'plain'],
    ['é=ü', 'é=ü'],
  ])('%j is written as %j (before the enclosing quotes)', (message, cell) => {
    expect(messageCell(message)).toBe(cell);
  });

  it('only a leading character from the list is changed, and the reverse is exact for every case', () => {
    for (const message of ['=SUM(A1)', "'x", "''x", '=x', "'=x", 'a"b', '-', '@', '+', '\t', '\r', "'", 'ordinary', 'a\nb', '"', '""', '"\'', 'x,y']) {
      const cell = messageCell(message);
      // The reader's part of the reverse rule: remove the enclosing quotes, turn "" into ".
      // The reader's part of the reverse rule, through a real reader, then ours.
      const [[read]] = readCsv(`"${cell}"\r\n`) as [[string]];
      expect(messageFromCell(read), message).toBe(message);
      // Only a leading character from the list gets an apostrophe, nothing else changes.
      expect(cell.replaceAll('""', '"').length - message.length).toBe(/^[=+\-@\t\r']/.test(message) ? 1 : 0);
    }
  });
});

describe('GET /export: the feedback rows', () => {
  async function sendAs(h: ReturnType<typeof harness>, sub: string, message: string, extra: Record<string, unknown> = {}): Promise<void> {
    expect((await h.call('POST', '/feedback', { sub, json: body(message, extra) })).status).toBe(204);
  }

  it('writes the exact bytes of the contract’s examples, the row ends with CRLF, and the file round-trips through a general CSV reader', async () => {
    const h = harness();
    h.store.now = new Date('2026-11-25T12:00:00.000Z');
    const messages = ['=SUM(A1)', "'x", 'He said "hi", then\nleft', '-5 @ +1', 'plain'];
    for (const message of messages) {
      await sendAs(h, ALICE_SUB, message);
      h.store.now = new Date(h.store.now.getTime() + 1000);
    }
    const csv = (await h.call('GET', '/export')).body as string;
    // The message cell, then the empty cells of the columns after it (contract 0.23.0 added the
    // contributor columns after message), then CRLF.
    const after = `${',""'.repeat(EXPORT_CSV_COLUMNS.length - 1 - EXPORT_CSV_COLUMNS.indexOf('message'))}\r\n`;
    expect(csv).toContain(`,"'=SUM(A1)"${after}`);
    expect(csv).toContain(`,"''x"${after}`);
    expect(csv).toContain(`,"He said ""hi"", then\nleft"${after}`);
    expect(csv).toContain(`,"'-5 @ +1"${after}`);
    const rows = feedbackRows(csv);
    expect(rows.every((r) => r.length === EXPORT_CSV_COLUMNS.length)).toBe(true);
    expect(rows.map((r) => messageFromCell(r[COL('message')] ?? ''))).toEqual(messages);
    // Round trip: undoing the leading apostrophe of what the reader gave back is the original.
    expect(rows.map((r) => r[COL('message')])).toEqual(["'=SUM(A1)", "''x", 'He said "hi", then\nleft', "'-5 @ +1", 'plain']);
  });

  it('fills created_at, topic, satisfaction (empty when not answered) and message, and nothing else', async () => {
    const h = harness();
    h.store.now = new Date('2026-11-25T12:00:00.000Z');
    await sendAs(h, ALICE_SUB, 'with score', { topic: 'problem', satisfaction: 2 });
    h.store.now = new Date('2026-11-25T12:00:01.000Z');
    await sendAs(h, ALICE_SUB, 'no score', { topic: 'praise' });
    const rows = feedbackRows(((await h.call('GET', '/export')).body as string));
    expect(rows).toHaveLength(2);
    for (const [index, expected] of [
      ['2026-11-25T12:00:00.000Z', 'problem', '2', 'with score'],
      ['2026-11-25T12:00:01.000Z', 'praise', '', 'no score'],
    ].entries()) {
      const row = rows[index] ?? [];
      const filled = new Map(EXPORT_CSV_COLUMNS.map((c, i) => [c, row[i] ?? ''] as const).filter(([, v]) => v !== ''));
      expect([row[COL('created_at')], row[COL('topic')], row[COL('satisfaction')], row[COL('message')]]).toEqual(expected);
      // Not exported: the app version, the vocabulary version, any id.
      expect([...filled.keys()].sort()).toEqual(['created_at', 'item_type', 'message', 'topic', ...(expected[2] === '' ? [] : ['satisfaction'])].sort());
    }
  });

  it('are the last rows, after the other item types, sorted by ascending created_at whatever order the store gave', () => {
    const feedback = [
      { createdAt: '2026-11-02T00:00:00.000Z', topic: 'wish', message: 'b' },
      { createdAt: '2026-11-01T00:00:00.000Z', topic: 'wish', message: 'a1' },
      { createdAt: '2026-11-01T00:00:00.000Z', topic: 'wish', message: 'a2' },
    ];
    const csv = exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [{ photoId: '01JDQ8Z6V3W4X5Y6Z7A8B9C0D1', beanId: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF' }], feedback, coachRatings: [] });
    const rows = readCsv(csv).slice(1);
    expect(rows.map((r) => r[0])).toEqual(['label_photo', 'feedback', 'feedback', 'feedback']);
    expect(rows.slice(1).map((r) => r[COL('message')])).toEqual(['a1', 'a2', 'b']);
  });

  it('never holds another user’s message, and a user with none gets no feedback row', async () => {
    const h = harness();
    await sendAs(h, ALICE_SUB, 'alice secret');
    await sendAs(h, BOB_SUB, 'bob secret');
    const alice = (await h.call('GET', '/export', { sub: ALICE_SUB })).body as string;
    const bob = (await h.call('GET', '/export', { sub: BOB_SUB })).body as string;
    expect(alice).toContain('alice secret');
    expect(alice).not.toContain('bob secret');
    expect(bob).toContain('bob secret');
    expect(bob).not.toContain('alice secret');
    const carol = (await h.call('GET', '/export', { sub: '7c7c7c7c-1111-4222-8333-944444444444' })).body as string;
    expect(feedbackRows(carol)).toEqual([]);
    expect(carol).not.toContain('secret');
  });

  it('ignores a message past its retention that the table has not removed yet (injected clock)', async () => {
    const h = harness();
    h.store.now = new Date('2026-11-25T12:00:00.000Z');
    await sendAs(h, ALICE_SUB, 'old one');
    h.store.now = new Date('2027-06-01T00:00:00.000Z');
    await sendAs(h, ALICE_SUB, 'newer one');
    const messages = async (): Promise<string[]> => feedbackRows(((await h.call('GET', '/export')).body as string)).map((r) => r[COL('message')] ?? '');
    h.store.now = new Date('2027-11-25T11:59:59.000Z');
    expect(await messages()).toEqual(['old one', 'newer one']);
    h.store.now = new Date('2027-11-25T12:00:00.000Z');
    expect(await messages()).toEqual(['newer one']);
    h.store.now = new Date('2028-06-01T00:00:00.000Z');
    expect(await messages()).toEqual([]);
  });

  it('logs no message: the export log entry holds fixed codes only', async () => {
    const h = harness();
    await sendAs(h, ALICE_SUB, 'zq-private-words');
    await h.call('GET', '/export');
    expect(JSON.stringify(h.logs)).not.toContain('zq-private-words');
  });

  it('counts the size in bytes: 1,000-character non-ASCII messages hit the limit that the same number of ASCII ones do not', () => {
    const entry = (message: string) => ({ createdAt: '2026-11-25T12:00:00.000Z', topic: 'wish', message });
    const ascii = 'a'.repeat(1000);
    const umlauts = 'ü'.repeat(1000);
    const bytes = (message: string): number => Buffer.byteLength(exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: [entry(message)] }));
    const header = Buffer.byteLength(exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: [] }));
    const asciiRow = bytes(ascii) - header;
    expect(bytes(umlauts) - header).toBe(asciiRow + 1000);
    // A limit that fits ten ASCII messages (1 byte a character) but not ten of two-byte ones.
    const limit = header + 10 * asciiRow;
    expect(() => exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: Array.from({ length: 10 }, () => entry(ascii)) }, limit)).not.toThrow();
    expect(() => exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: Array.from({ length: 10 }, () => entry(umlauts)) }, limit)).toThrow(/over the response limit/);
    // The check on the way (per row) fires too, before the whole file is built: one row more than fits.
    expect(() => exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: Array.from({ length: 11 }, () => entry(ascii)) }, limit)).toThrow(/over the response limit/);
  });

  it('the other columns still must not need escaping: a topic or timestamp with a quote is an export error, not a broken file', () => {
    for (const bad of [{ createdAt: '2026-11-25T12:00:00.000Z', topic: 'a"b', message: 'm' }, { createdAt: 'x,y', topic: 'wish', message: 'm' }]) {
      expect(() => exportCsv({ shelfEntries: [], brews: [], recipes: [], labelPhotos: [], coachRatings: [], feedback: [bad] })).toThrow(/escape/);
    }
  });
});
