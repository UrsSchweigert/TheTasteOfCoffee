// Repository.createFeedback and the deletion of feedback against DynamoDB Local
// (M4-T15; ADR 0043): the daily limit with parallel callers, the TTL attribute on
// every item written, the tombstone refusal, and that deleting a user's partition
// removes the user's messages and counters and nothing of anyone else.
// Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newUlid } from '../../src/ids/ulid.ts';
import { AccountDeletedError, FEEDBACK_RETENTION_MONTHS, Repository, userPk } from '../../src/repository/index.ts';
import type { NewFeedback } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
/** Shares all but the last character with ALICE. */
const ALICIA = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60719');
const ENTRY: NewFeedback = { vocabularyVersion: 5, topic: 'wish', satisfaction: 4, appVersion: '1.2', message: 'more origins\nplease' };

describe.skipIf(!local.reachable)('feedback on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';
  let clock = new Date('2026-11-25T12:00:00.000Z');
  let counter = 0;
  let repo: Repository;

  async function partition(user: typeof ALICE): Promise<Record<string, unknown>[]> {
    const result = await documentClient.send(
      new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': userPk(user) }, ConsistentRead: true }),
    );
    return (result.Items ?? []) as Record<string, unknown>[];
  }
  const of = async (user: typeof ALICE, prefix: string): Promise<Record<string, unknown>[]> =>
    (await partition(user)).filter((item) => String(item.sk).startsWith(prefix));

  beforeAll(async () => {
    tableName = await createTestTable(client);
    repo = new Repository({
      client: documentClient,
      tableName,
      now: () => clock,
      newId: () => newUlid(Date.UTC(2026, 10, 1) + (counter += 1)),
    });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('stores the message with a TTL on it and on the counter, and enforces the daily limit, also for parallel calls', async () => {
    clock = new Date('2026-11-25T12:00:00.000Z');
    const results = await Promise.all(Array.from({ length: 9 }, () => repo.createFeedback(ALICE, ENTRY, 5)));
    expect(results.filter((r) => r === 'stored')).toHaveLength(5);
    expect(results.filter((r) => r === 'limit')).toHaveLength(4);
    const messages = await of(ALICE, 'FEEDBACK#');
    expect(messages).toHaveLength(5);
    const nowSeconds = Math.floor(clock.getTime() / 1000);
    for (const item of messages) {
      expect(item).toMatchObject({ type: 'FEEDBACK', topic: 'wish', satisfaction: 4, message: 'more origins\nplease', createdAt: '2026-11-25T12:00:00.000Z' });
      expect(item.expires_at).toBe(Date.UTC(2026 + FEEDBACK_RETENTION_MONTHS / 12, 10, 25, 12) / 1000);
      expect(Number(item.expires_at)).toBeGreaterThan(nowSeconds);
    }
    const [day] = await of(ALICE, 'FEEDBACK_DAILY#');
    expect(day).toMatchObject({ sk: 'FEEDBACK_DAILY#2026-11-25', messages: 5, type: 'FEEDBACK_DAILY' });
    expect(Number(day?.expires_at)).toBeGreaterThan(nowSeconds);
    // The refused calls wrote nothing; the next UTC day is open again; another user has their own limit.
    expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('limit');
    expect(await of(ALICE, 'FEEDBACK#')).toHaveLength(5);
    clock = new Date('2026-11-26T00:00:00.000Z');
    expect(await repo.createFeedback(ALICE, ENTRY, 5)).toBe('stored');
    expect(await repo.createFeedback(ALICIA, ENTRY, 5)).toBe('stored');
    expect(await of(ALICE, 'FEEDBACK#')).toHaveLength(6);
  });

  it('a limit of 0 writes nothing', async () => {
    const before = (await partition(ALICIA)).length;
    expect(await repo.createFeedback(ALICIA, ENTRY, 0)).toBe('limit');
    expect((await partition(ALICIA)).length).toBe(before);
  });

  it('deleting the partition removes the messages and counters of the user, and nothing of anyone else', async () => {
    const aliciaBefore = await partition(ALICIA);
    expect((await of(ALICE, 'FEEDBACK')).length).toBeGreaterThan(0);
    await repo.markAccountDeleted(ALICE);
    // A message of a deleted account is refused and writes nothing.
    await expect(repo.createFeedback(ALICE, ENTRY, 5)).rejects.toThrow(AccountDeletedError);
    await repo.deleteUserPartition(ALICE);
    expect(await partition(ALICE)).toEqual([]);
    expect(await partition(ALICIA)).toEqual(aliciaBefore);
    // A repeat of the deletion (a retry) is harmless.
    await expect(repo.deleteUserPartition(ALICE)).resolves.toBe(0);
    expect(await partition(ALICIA)).toEqual(aliciaBefore);
  });
});
