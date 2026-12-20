// The per-user write rate counter (M19-T28) against an in-memory table that evaluates conditions:
// the key, the atomic conditional count per UTC minute, the TTL, the tombstone, and what it must never
// touch: account deletion removes it, the export never lists it, the nightly scan skips it.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { AccountDeletedError, InvalidKeyError, InvalidValuesError, Repository, WriteConflictError, WRITE_RATE_TTL_SECONDS, tombstoneKey, userPk, writeRateKey } from '../../src/repository/index.ts';
import { scanForRebuild } from '../../src/repository/scan.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from './condition-table.ts';
import { FakeTable } from './fake-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const TABLE = 'cupmark-test-main';

function setup(start = '2026-11-25T12:00:30.000Z'): { repo: Repository; table: ConditionTable; clock: { now: Date } } {
  const table = new ConditionTable();
  const clock = { now: new Date(start) };
  const repo = new Repository({ client: table.client, tableName: TABLE, now: () => new Date(clock.now), sleep: () => Promise.resolve() });
  return { repo, table, clock };
}

describe('writeRateKey', () => {
  it('is in the caller partition, per UTC minute', () => {
    expect(writeRateKey(ALICE, '2026-11-25T12:00')).toEqual({ pk: userPk(ALICE), sk: 'WRITE_RATE#2026-11-25T12:00' });
  });
  it('refuses anything that is not a UTC minute', () => {
    for (const bad of ['', '2026-11-25', '2026-11-25T12:00:30', '2026-13-45T12:00', 'x#y', '2026-11-25T12:00#']) expect(() => writeRateKey(ALICE, bad)).toThrow(InvalidKeyError);
  });
});

describe('Repository.countWrite', () => {
  it('counts up to the limit and refuses the next, writing nothing for the refusal', async () => {
    const { repo, table } = setup();
    expect(await repo.countWrite(ALICE, 3)).toBe(true);
    expect(await repo.countWrite(ALICE, 3)).toBe(true);
    expect(await repo.countWrite(ALICE, 3)).toBe(true);
    expect(await repo.countWrite(ALICE, 3)).toBe(false);
    expect(await repo.countWrite(ALICE, 3)).toBe(false);
    expect(table.get(userPk(ALICE), 'WRITE_RATE#2026-11-25T12:00')).toMatchObject({ type: 'WRITE_RATE', writes: 3 });
  });

  it('starts again in the next UTC minute, and counts each user on their own', async () => {
    const { repo, table, clock } = setup('2026-11-25T12:00:59.999Z');
    expect(await repo.countWrite(ALICE, 1)).toBe(true);
    expect(await repo.countWrite(ALICE, 1)).toBe(false);
    expect(await repo.countWrite(BOB, 1)).toBe(true);
    clock.now = new Date('2026-11-25T12:01:00.000Z');
    expect(await repo.countWrite(ALICE, 1)).toBe(true);
    expect(table.get(userPk(ALICE), 'WRITE_RATE#2026-11-25T12:01')).toMatchObject({ writes: 1 });
    expect(table.get(userPk(BOB), 'WRITE_RATE#2026-11-25T12:00')).toMatchObject({ writes: 1 });
  });

  it('sets the TTL from the start of the minute, once', async () => {
    const { repo, table, clock } = setup('2026-11-25T12:00:30.000Z');
    await repo.countWrite(ALICE, 5);
    clock.now = new Date('2026-11-25T12:00:50.000Z');
    await repo.countWrite(ALICE, 5);
    const start = Date.UTC(2026, 10, 25, 12, 0, 0) / 1000;
    expect(table.get(userPk(ALICE), 'WRITE_RATE#2026-11-25T12:00')).toMatchObject({ expires_at: start + WRITE_RATE_TTL_SECONDS });
  });

  it('parallel requests cannot overshoot the limit', async () => {
    const { repo } = setup();
    const results = await Promise.all(Array.from({ length: 10 }, () => repo.countWrite(ALICE, 4)));
    expect(results.filter(Boolean)).toHaveLength(4);
  });

  it('a deleted account gets no counter back (the tombstone check is in the same transaction)', async () => {
    const { repo, table } = setup();
    const key = tombstoneKey(ALICE);
    table.put({ ...key, type: 'ACCOUNT_TOMBSTONE', expires_at: Date.UTC(2030, 0, 1) / 1000 });
    await expect(repo.countWrite(ALICE, 5)).rejects.toThrow(AccountDeletedError);
    expect(table.keys(userPk(ALICE)).some((k) => k.includes('WRITE_RATE#'))).toBe(false);
  });

  it('repeats a transaction that only met a concurrent one, and counts the request once', async () => {
    const table = new ConditionTable();
    let conflicts = 2;
    const client = {
      send: (command: unknown) => {
        if (command instanceof TransactWriteCommand && conflicts > 0) {
          conflicts -= 1;
          const reasons = (command.input.TransactItems ?? []).map(() => ({ Code: 'TransactionConflict' }));
          return Promise.reject(new TransactionCanceledException({ message: 'conflict', $metadata: {}, CancellationReasons: reasons }));
        }
        return table.client.send(command as never);
      },
    } as unknown as DynamoDBDocumentClient;
    const repo = new Repository({ client, tableName: TABLE, now: () => new Date('2026-11-25T12:00:30.000Z'), sleep: () => Promise.resolve() });
    expect(await repo.countWrite(ALICE, 5)).toBe(true);
    expect(table.get(userPk(ALICE), 'WRITE_RATE#2026-11-25T12:00')).toMatchObject({ writes: 1 });
  });

  it('gives up with WriteConflictError after four conflicts in a row, writing nothing', async () => {
    const table = new ConditionTable();
    const client = {
      send: (command: unknown) => {
        if (command instanceof TransactWriteCommand) {
          const reasons = (command.input.TransactItems ?? []).map(() => ({ Code: 'TransactionConflict' }));
          return Promise.reject(new TransactionCanceledException({ message: 'conflict', $metadata: {}, CancellationReasons: reasons }));
        }
        return table.client.send(command as never);
      },
    } as unknown as DynamoDBDocumentClient;
    const repo = new Repository({ client, tableName: TABLE, now: () => new Date('2026-11-25T12:00:30.000Z'), sleep: () => Promise.resolve() });
    await expect(repo.countWrite(ALICE, 5)).rejects.toThrow(WriteConflictError);
    expect(table.keys(userPk(ALICE))).toEqual([]);
  });

  it('refuses a limit that is not a positive integer', async () => {
    const { repo } = setup();
    for (const bad of [0, -1, 1.5, Number.NaN]) await expect(repo.countWrite(ALICE, bad)).rejects.toThrow(InvalidValuesError);
  });

  it('is its own transaction: a business write does not touch the counter, and the counter does not touch business items', async () => {
    const { repo, table } = setup();
    await repo.createShelfEntry(ALICE, { vocabulary_version: 1, bean_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0A1', purchase_date: '2026-11-20' }).catch(() => undefined);
    expect(table.keys(userPk(ALICE)).some((k) => k.includes('WRITE_RATE#'))).toBe(false);
    await repo.countWrite(ALICE, 5);
    expect(table.keys(userPk(ALICE)).filter((k) => !k.includes('WRITE_RATE#'))).toEqual([]);
  });
});

describe('what the counter must not reach', () => {
  it('account deletion removes it with the rest of the partition', async () => {
    const { repo, table } = setup();
    await repo.countWrite(ALICE, 5);
    await repo.countWrite(BOB, 5);
    expect(await repo.deleteUserPartition(ALICE)).toBeGreaterThanOrEqual(1);
    expect(table.keys(userPk(ALICE))).toEqual([]);
    expect(table.keys(userPk(BOB)).some((k) => k.includes('WRITE_RATE#'))).toBe(true);
  });

  it('the export does not list it, and does not fail on it', async () => {
    const { repo } = setup();
    await repo.countWrite(ALICE, 5);
    const exported = await repo.exportItems(ALICE);
    expect(JSON.stringify(exported)).not.toContain('WRITE_RATE');
    expect(JSON.stringify(exported)).not.toContain('writes');
    expect(exported.shelfEntries).toEqual([]);
    expect(exported.brews).toEqual([]);
  });

  it('the nightly scan skips it (a counter item changes nothing and does not fail the run)', async () => {
    // The item exactly as countWrite writes it, in the shape the scan's table fake serves.
    const { repo, table: written } = setup();
    await repo.countWrite(ALICE, 5);
    const item = written.get(userPk(ALICE), 'WRITE_RATE#2026-11-25T12:00');
    expect(item).toBeDefined();
    const fake = new FakeTable();
    const before = await scanForRebuild(fake.client, TABLE);
    fake.put({ ...(item as Record<string, unknown>), pk: userPk(ALICE), sk: 'WRITE_RATE#2026-11-25T12:00' });
    const after = await scanForRebuild(fake.client, TABLE);
    expect({ ...after, itemsScanned: 0 }).toEqual({ ...before, itemsScanned: 0 });
    expect(after.brews).toEqual([]);
    expect(after.shelfEntries).toEqual([]);
    expect(after.consentByUser.size).toBe(0);
  });
});
