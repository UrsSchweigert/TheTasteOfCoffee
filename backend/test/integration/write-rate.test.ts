// Repository.countWrite against DynamoDB Local (M19-T28): the conditional count per UTC minute with parallel
// callers, the TTL attribute, the tombstone refusal, and that deleting the partition removes the counter.
// Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountDeletedError, Repository, WriteConflictError, WRITE_RATE_TTL_SECONDS, tombstoneKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');

describe.skipIf(!local.reachable)('write rate counter on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';
  let clock = new Date('2026-11-25T12:00:30.000Z');
  let repo: Repository;

  async function partition(user: typeof ALICE): Promise<Record<string, unknown>[]> {
    const result = await documentClient.send(
      new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': userPk(user) }, ConsistentRead: true }),
    );
    return (result.Items ?? []) as Record<string, unknown>[];
  }

  beforeAll(async () => {
    tableName = await createTestTable(client);
    repo = new Repository({ client: documentClient, tableName, now: () => new Date(clock) });
  });
  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('counts to the limit, refuses the next, and keeps the TTL of the minute', async () => {
    expect(await repo.countWrite(ALICE, 2)).toBe(true);
    expect(await repo.countWrite(ALICE, 2)).toBe(true);
    expect(await repo.countWrite(ALICE, 2)).toBe(false);
    const items = (await partition(ALICE)).filter((item) => String(item.sk).startsWith('WRITE_RATE#'));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ sk: 'WRITE_RATE#2026-11-25T12:00', type: 'WRITE_RATE', writes: 2, expires_at: Date.UTC(2026, 10, 25, 12, 0, 0) / 1000 + WRITE_RATE_TTL_SECONDS });
  });

  it('parallel requests never overshoot the limit', async () => {
    clock = new Date('2026-11-25T12:05:00.000Z');
    // As the router sees it: true is admitted, false is a 429, and a conflict that outlasts the repository's
    // attempts is also a 429 (router.ts), so every caller is either counted or refused, never uncounted.
    const outcomes = await Promise.all(
      Array.from({ length: 12 }, () =>
        repo.countWrite(BOB, 5).then(
          (admitted) => (admitted ? ('admitted' as const) : ('refused' as const)),
          (error: unknown) => {
            if (error instanceof WriteConflictError) return 'refused' as const;
            throw error;
          },
        ),
      ),
    );
    const admitted = outcomes.filter((outcome) => outcome === 'admitted').length;
    expect(admitted + outcomes.filter((outcome) => outcome === 'refused').length).toBe(12);
    expect(admitted).toBeLessThanOrEqual(5);
    // Every admitted caller is in the stored number, and nobody else is (nothing uncounted, nothing counted twice).
    const item = (await partition(BOB)).find((entry) => entry.sk === 'WRITE_RATE#2026-11-25T12:05');
    expect(item?.writes).toBe(admitted);
  });

  it('deleting the partition removes the counter, and a tombstone refuses a new one', async () => {
    expect(await repo.deleteUserPartition(ALICE)).toBeGreaterThanOrEqual(1);
    expect((await partition(ALICE)).filter((item) => String(item.sk).startsWith('WRITE_RATE#'))).toEqual([]);
    expect((await partition(BOB)).some((item) => String(item.sk).startsWith('WRITE_RATE#'))).toBe(true);
  });

  it('an account with a tombstone cannot get a counter', async () => {
    const tombstoned = verifiedUserId('11111111-2222-4333-8444-555555555555');
    await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...tombstoneKey(tombstoned), expires_at: Date.UTC(2030, 0, 1) / 1000 } }));
    await expect(repo.countWrite(tombstoned, 5)).rejects.toThrow(AccountDeletedError);
    expect(await partition(tombstoned)).toEqual([]);
  });
});
