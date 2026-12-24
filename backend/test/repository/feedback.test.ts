// Repository.createFeedback (M4-T14, ADR 0043) without a database: the shape of
// the transaction (counter first, message second, tombstone check last), the
// conditions that make the limit atomic, the TTL, and a small emulation of
// DynamoDB's transaction semantics for the parallel and day-boundary cases.
// (No DynamoDB Local scenario yet: the conditions are those of countLookup, which has one.)
// Also the structural test: no code path reads a feedback item.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { newUlid } from '../../src/ids/ulid.ts';
import { AccountDeletedError, InvalidValuesError, ItemExistsError, Repository } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const ENTRY = { vocabularyVersion: 5, topic: 'problem', satisfaction: 2, appVersion: '1.2', message: 'it crashes\nsometimes' };

type Doc = Record<string, unknown>;

/** Items by `pk|sk`. Applies a transaction all or nothing, one at a time, as DynamoDB does for conflicting items. */
class Emulator {
  public readonly items = new Map<string, Doc>();
  public readonly transactions: Doc[][] = [];
  public tombstone: number | undefined;

  public get client(): DynamoDBDocumentClient {
    return {
      send: async (command: unknown) => {
        await Promise.resolve();
        if (!(command instanceof TransactWriteCommand)) throw new Error('unexpected command');
        this.#transact((command.input.TransactItems ?? []));
        return {};
      },
    } as unknown as DynamoDBDocumentClient;
  }

  #transact(entries: Doc[]): void {
    this.transactions.push(entries);
    const staged = new Map<string, Doc>();
    const codes = entries.map((entry): string => {
      const update = entry.Update as Doc | undefined;
      const put = entry.Put as Doc | undefined;
      const check = entry.ConditionCheck as Doc | undefined;
      if (update !== undefined) {
        const key = update.Key as { pk: string; sk: string };
        const id = `${key.pk}|${key.sk}`;
        const values = update.ExpressionAttributeValues as Record<string, number | string>;
        const names = update.ExpressionAttributeNames as Record<string, string>;
        // The only update the repository sends here: ADD #count :one, if absent or below :limit.
        expect(update.ConditionExpression).toBe('attribute_not_exists(#count) OR #count < :limit');
        const attribute = names['#count'] ?? '';
        const current = this.items.get(id)?.[attribute];
        if (current !== undefined && (typeof current !== 'number' || current >= Number(values[':limit']))) return 'ConditionalCheckFailed';
        const before = this.items.get(id) ?? { ...key, expires_at: values[':expires'] };
        staged.set(id, { ...before, type: values[':type'], [attribute]: (typeof current === 'number' ? current : 0) + 1 });
        return 'None';
      }
      if (put !== undefined) {
        const item = put.Item as { pk: string; sk: string };
        const id = `${item.pk}|${item.sk}`;
        expect(put.ConditionExpression).toBe('attribute_not_exists(pk)');
        if (this.items.has(id)) return 'ConditionalCheckFailed';
        staged.set(id, item);
        return 'None';
      }
      if (check !== undefined) return this.tombstone !== undefined ? 'ConditionalCheckFailed' : 'None';
      throw new Error('unexpected transaction item');
    });
    if (codes.some((code) => code !== 'None')) {
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
    }
    for (const [id, item] of staged) this.items.set(id, structuredClone(item));
  }

  public sk(prefix: string, user = ALICE.value): Doc[] {
    return [...this.items.values()].filter((item) => item.pk === `USER#${user}` && String(item.sk).startsWith(prefix));
  }
}

function repoAt(iso: string, emulator = new Emulator()): { repo: Repository; emulator: Emulator; clock: { now: Date } } {
  const clock = { now: new Date(iso) };
  let counter = 0;
  const repo = new Repository({
    client: emulator.client,
    tableName: 'cupmark-test-main',
    now: () => clock.now,
    // A distinct ULID per call.
    newId: () => newUlid(Date.UTC(2026, 10, 1) + (counter += 1)),
  });
  return { repo, emulator, clock };
}

describe('createFeedback', () => {
  it('is one transaction: the conditional counter, the message put, then the tombstone check', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('stored');
    expect(emulator.transactions).toHaveLength(1);
    const [counter, message, guard] = emulator.transactions[0] ?? [];
    expect(Object.keys(counter ?? {})).toEqual(['Update']);
    expect(Object.keys(message ?? {})).toEqual(['Put']);
    expect(Object.keys(guard ?? {})).toEqual(['ConditionCheck']);
    expect((counter?.Update as Doc).Key).toEqual({ pk: `USER#${ALICE.value}`, sk: 'FEEDBACK_DAILY#2026-11-25' });
  });

  it('stores the message under the caller with a server timestamp and a TTL 12 months ahead, and nothing that names a device', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.500Z');
    await repo.createFeedback(ALICE, ENTRY, 5);
    const [item] = emulator.sk('FEEDBACK#');
    expect(item).toMatchObject({
      type: 'FEEDBACK',
      topic: 'problem',
      satisfaction: 2,
      appVersion: '1.2',
      vocabularyVersion: 5,
      message: 'it crashes\nsometimes',
      createdAt: '2026-11-25T12:00:00.500Z',
      expires_at: Date.UTC(2027, 10, 25, 12, 0, 0) / 1000,
    });
    expect(Object.keys(item ?? {}).sort()).toEqual(['appVersion', 'createdAt', 'expires_at', 'feedbackId', 'gsi1pk', 'gsi1sk', 'message', 'pk', 'satisfaction', 'sk', 'topic', 'type', 'vocabularyVersion']);
    expect(emulator.sk('FEEDBACK#', BOB.value)).toEqual([]);
  });

  it('puts the item into the feedback list of the operator (gsi1, M4-T36): newest sorts last, no user id in the index key', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.500Z');
    await repo.createFeedback(ALICE, ENTRY, 5);
    const [item] = emulator.sk('FEEDBACK#');
    expect(item?.gsi1pk).toBe('FEEDBACK#ALL');
    expect(item?.gsi1sk).toBe(`2026-11-25T12:00:00.500Z#${String(item?.feedbackId)}`);
    expect(JSON.stringify([item?.gsi1pk, item?.gsi1sk])).not.toContain(ALICE.value);
  });

  it('every item written has the TTL attribute, also across a leap day and a year end', async () => {
    for (const iso of ['2028-02-29T10:00:00.000Z', '2026-12-31T23:59:59.000Z', '2026-01-31T00:00:00.000Z']) {
      const { repo, emulator } = repoAt(iso);
      await repo.createFeedback(ALICE, { vocabularyVersion: 5, topic: 'wish', appVersion: '1', message: 'm' }, 5);
      const [item] = emulator.sk('FEEDBACK#');
      expect(typeof item?.expires_at).toBe('number');
      expect(Number(item?.expires_at)).toBeGreaterThan(Date.parse(iso) / 1000 + 360 * 86400);
      expect(Number(item?.expires_at)).toBeLessThan(Date.parse(iso) / 1000 + 400 * 86400);
      expect(item).not.toHaveProperty('satisfaction');
    }
  });

  it('the counter expires with its day, like the lookup counter', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    await repo.createFeedback(ALICE, ENTRY, 5);
    expect(emulator.sk('FEEDBACK_DAILY#')[0]).toMatchObject({ messages: 1, type: 'FEEDBACK_DAILY', expires_at: Date.UTC(2026, 10, 27) / 1000 });
  });

  it('every item a message writes, the message and the day counter, has a numeric TTL in the future (M4-T15)', async () => {
    for (const iso of ['2026-01-31T00:00:00.000Z', '2026-11-25T23:59:59.999Z', '2028-02-29T12:00:00.000Z', '2026-12-31T12:00:00.000Z']) {
      const { repo, emulator, clock } = repoAt(iso);
      await repo.createFeedback(ALICE, ENTRY, 5);
      const nowSeconds = Math.floor(clock.now.getTime() / 1000);
      const items = [...emulator.items.values()];
      expect(items).toHaveLength(2);
      for (const item of items) {
        expect(typeof item.expires_at, iso).toBe('number');
        expect(Number.isInteger(item.expires_at), iso).toBe(true);
        expect(Number(item.expires_at), iso).toBeGreaterThan(nowSeconds);
      }
      // The message outlives the counter: the counter is two days, the message about a year.
      const message = emulator.sk('FEEDBACK#')[0];
      const counter = emulator.sk('FEEDBACK_DAILY#')[0];
      expect(Number(message?.expires_at) - nowSeconds).toBeGreaterThan(360 * 86400);
      expect(Number(message?.expires_at) - nowSeconds).toBeLessThan(367 * 86400);
      expect(Number(counter?.expires_at)).toBeLessThan(Number(message?.expires_at));
    }
  });

  it('the 6th message of a UTC day is refused and writes nothing; the next UTC day is open again', async () => {
    const { repo, emulator, clock } = repoAt('2026-11-25T23:59:59.999Z');
    for (let n = 0; n < 5; n += 1) expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('stored');
    expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('limit');
    expect(emulator.sk('FEEDBACK#')).toHaveLength(5);
    expect(emulator.sk('FEEDBACK_DAILY#')[0]).toMatchObject({ messages: 5 });
    clock.now = new Date('2026-11-26T00:00:00.000Z');
    expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('stored');
    expect(emulator.sk('FEEDBACK#')).toHaveLength(6);
    expect(emulator.sk('FEEDBACK_DAILY#').map((c) => c.sk).sort()).toEqual(['FEEDBACK_DAILY#2026-11-25', 'FEEDBACK_DAILY#2026-11-26']);
  });

  it('parallel calls cannot pass the limit', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    const results = await Promise.all(Array.from({ length: 12 }, () => repo.createFeedback(ALICE, ENTRY, 5)));
    expect(results.filter((r) => r === 'stored')).toHaveLength(5);
    expect(results.filter((r) => r === 'limit')).toHaveLength(7);
    expect(emulator.sk('FEEDBACK#')).toHaveLength(5);
  });

  it('the limit is per user', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.createFeedback(ALICE, ENTRY, 1)).toBe('stored');
    expect(await repo.createFeedback(ALICE, ENTRY, 1)).toBe('limit');
    expect(await repo.createFeedback(BOB, ENTRY, 1)).toBe('stored');
    expect(emulator.sk('FEEDBACK#', BOB.value)).toHaveLength(1);
  });

  it('a limit of 0 sends nothing; a bad limit or bad values throw before any write', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.createFeedback(ALICE, ENTRY, 0)).toBe('limit');
    for (const limit of [-1, 1.5, Number.NaN]) await expect(repo.createFeedback(ALICE, ENTRY, limit)).rejects.toThrow(InvalidValuesError);
    for (const bad of [{ topic: 'rant' }, { message: '' }, { message: 'x'.repeat(1001) }, { appVersion: 'x' }, { satisfaction: 9 }]) {
      await expect(repo.createFeedback(ALICE, { ...ENTRY, ...bad }, 5)).rejects.toThrow(InvalidValuesError);
    }
    expect(emulator.transactions).toEqual([]);
  });

  it('an account tombstone in force is AccountDeletedError and nothing is written', async () => {
    const emulator = new Emulator();
    emulator.tombstone = 1;
    const { repo } = repoAt('2026-11-25T12:00:00.000Z', emulator);
    await expect(repo.createFeedback(ALICE, ENTRY, 5)).rejects.toThrow(AccountDeletedError);
    expect(emulator.items.size).toBe(0);
  });

  it('a colliding feedback id is ItemExistsError, not a limit', async () => {
    const emulator = new Emulator();
    const make = () =>
      new Repository({ client: emulator.client, tableName: 't', now: () => new Date('2026-11-25T12:00:00.000Z'), newId: () => '01JDQ8Z6V3W4X5Y6Z7A8B9C0DE' });
    expect(await make().createFeedback(ALICE, ENTRY, 5)).toBe('stored');
    await expect(make().createFeedback(ALICE, ENTRY, 5)).rejects.toThrow(ItemExistsError);
  });
});

// ---------------------------------------------------------------------------
// Structural: no aggregate, ranking, placement or other read path touches feedback.

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name))
  .sort();
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
/** Source without line comments, so prose that names the topic does not count. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const FEEDBACK = /feedback/i;

describe('feedback is write-only in the code (ADR 0043)', () => {
  /** Files that may name feedback: its keys, the one writer, the route, the types, the generated contract and, since contract 0.16.0, the caller's own export (M4-T15 fills it). The coach rating route imports only the text check. */
  const ALLOWED = new Set(['repository/keys.ts', 'repository/repository.ts', 'repository/repository-types.ts', 'repository/repository-schemas.ts', 'repository/repository-counters.ts', 'repository/repository-account.ts', 'repository/index.ts', 'api/feedback.ts', 'api/coach-rating.ts', 'api/router.ts', 'api/resources.ts', 'api/config.ts', 'handlers/api.ts', 'api/export.ts', 'admin/read-api.ts', 'repository/admin-repository.ts']);

  it('only the listed files mention feedback; the aggregation, scan, aggregate and paid read paths do not', () => {
    expect(files.length).toBeGreaterThan(40);
    const generated = (f: string): boolean => rel(f).startsWith('generated/');
    const offenders = files.filter((f) => !generated(f) && !ALLOWED.has(rel(f)) && FEEDBACK.test(code(f))).map(rel);
    expect(offenders).toEqual([]);
    for (const name of ['repository/scan.ts', 'repository/aggregate-read.ts', 'repository/aggregate-write.ts', 'repository/aggregate-repository.ts', 'repository/existing-aggregates.ts', 'api/paid.ts']) {
      expect(FEEDBACK.test(code(join(SRC, name))), name).toBe(false);
    }
    expect(files.filter((f) => rel(f).startsWith('aggregation/')).length).toBeGreaterThan(3);
  });

  // M19-T36: repository.ts is split by item family; the feedback code is in repository-counters.ts (the write), repository-account.ts (the caller's own export)
  // and repository-types.ts / repository-schemas.ts (types and the item schema). repository.ts only delegates.
  const family = (name: string): string => code(join(SRC, 'repository', `repository-${name}.ts`));

  it('in repository-counters.ts feedback appears only in createFeedback (a write), in the item type table and in the constants; no read command is there', () => {
    const text = family('counters');
    const start = text.indexOf('export async function createFeedback');
    const end = text.indexOf('\n}\n', start);
    expect(start).toBeGreaterThan(0);
    const method = text.slice(start, end);
    expect(method).not.toMatch(/GetCommand|QueryCommand|ScanCommand|getItem\(|queryAll|BatchGet|Select:/);
    const outside = (text.slice(0, start) + text.slice(end)).split('\n').filter((line) => FEEDBACK.test(line));
    // The imports of the constant, the type, the key builders and the schema.
    for (const line of outside) {
      expect(line, line).toMatch(/^import /);
    }
    // No other family and no part of the class reads or writes a feedback item.
    for (const name of ['profile', 'shelf', 'brews', 'recipes', 'beans', 'lookups', 'photos', 'core']) expect(FEEDBACK.test(family(name)), name).toBe(false);
    const delegates = code(join(SRC, 'repository', 'repository.ts')).split('\n').filter((line) => FEEDBACK.test(line));
    for (const line of delegates) expect(line, line).toMatch(/FEEDBACK_RETENTION_MONTHS|NewFeedback|ExportFeedback|createFeedback|^\s*return createFeedback|^\s*\}/i);
  });

  it('in repository-account.ts a stored feedback item is read in exactly one place: exportItems, the caller’s own partition (M4-T15; the admin read is M4-T36)', () => {
    const text = family('account');
    const start = text.indexOf('export async function exportItems');
    const end = text.indexOf('export async function isAccountDeleted', start);
    expect(start).toBeGreaterThan(0);
    const inExport = text.slice(start, end);
    // The prefix and the item schema are used there and nowhere else.
    expect(inExport.match(/PREFIX\.feedback\b/g)).toHaveLength(2);
    expect(inExport.match(/FeedbackItem\b/g)).toHaveLength(1);
    const elsewhere = text.slice(0, start) + text.slice(end);
    expect(elsewhere.match(/PREFIX\.feedback\b/g) ?? []).toEqual([]);
    expect(elsewhere.match(/\bFeedbackItem\b/g)).toHaveLength(1);
    // The read is the caller's partition (pk from the user id) and drops items past their TTL.
    expect(inExport).toMatch(/const pk = userPk\(user\)/);
    expect(inExport).toMatch(/expires_at > nowSeconds/);
    // The export is the only reader: no file of the repository reads a feedback item anywhere else.
    expect(text.match(/PREFIX\.feedback\b/g)).toHaveLength(2);
    for (const file of files.filter((f) => rel(f).startsWith('repository/repository'))) {
      if (rel(file) !== 'repository/repository-account.ts') expect(code(file), rel(file)).not.toMatch(/PREFIX\.feedback\b/);
    }
  });

  it('the account deletion and partition reads do not name feedback: the partition is deleted whole, by key', () => {
    const text = family('account');
    const start = text.indexOf('export async function isAccountDeleted');
    expect(start).toBeGreaterThan(0);
    expect(text.slice(start)).not.toMatch(FEEDBACK);
  });
});
