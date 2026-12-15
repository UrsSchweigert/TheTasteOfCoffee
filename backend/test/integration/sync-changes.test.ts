// The change cursor (M19-T60) and the Idempotency-Key (M19-T63) against DynamoDB Local: the real filter, BETWEEN and paging
// of the Query, the marker update inside the write transactions, the conditional key put with parallel callers, and the
// partition delete. Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrewInputSchema, RecipeInputSchema } from '../../src/generated/contract.ts';
import { IdempotencyKeyTakenError, Repository, SYNC_DELETED_PAGE, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput, validRecipeInput } from '../fixtures.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const START = Date.parse('2026-12-01T12:00:00.000Z');
const MINUTE = 60_000;
const BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0A1';
const REQUEST_UUID = '7b0c6a52-3d1e-4f60-9a8b-1c2d3e4f5a6b';
const HASH = 'b'.repeat(64);

describe.skipIf(!local.reachable)('change cursor and idempotency keys on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';
  let clock = START;
  let repo: Repository;
  const recipe = RecipeInputSchema.parse(validRecipeInput());
  const at = (minutes: number): void => void (clock = START + minutes * MINUTE);

  async function partition(user: typeof ALICE): Promise<Record<string, unknown>[]> {
    const result = await documentClient.send(
      new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': userPk(user) }, ConsistentRead: true }),
    );
    return (result.Items ?? []) as Record<string, unknown>[];
  }

  beforeAll(async () => {
    tableName = await createTestTable(client);
    repo = new Repository({ client: documentClient, tableName, now: () => new Date(clock) });
    await documentClient.send(
      new PutCommand({ TableName: tableName, Item: { pk: `BEAN#${BEAN}`, sk: 'META', beanId: BEAN, status: 'verified' } }),
    );
  });
  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('changes since a cursor: the filter, the deletions, the unchanged answer and the stale cursor', async () => {
    const a = await repo.createRecipe(ALICE, recipe);
    await repo.createRecipe(BOB, recipe);
    at(10);
    const first = await repo.listRecipeChanges(ALICE, {});
    expect(first.items.map((item) => item.recipe_id)).toEqual([a.recipe_id]);
    const since = first.stamp ?? 0;
    at(20);
    expect(await repo.listRecipeChanges(ALICE, { since })).toEqual({ items: [], deletedIds: [], stamp: since });
    const b = await repo.createRecipe(ALICE, recipe);
    at(21);
    await repo.deleteRecipe(ALICE, a.recipe_id);
    at(22);
    const page = await repo.listRecipeChanges(ALICE, { since });
    expect(page.items.map((item) => item.recipe_id)).toEqual([b.recipe_id]);
    expect(page.deletedIds).toEqual([a.recipe_id]);
    const stale = await repo.listRecipeChanges(ALICE, { since: START - 40 * 24 * 60 * MINUTE });
    expect(stale.fullResync).toBe(true);
    const items = await partition(ALICE);
    const record = items.find((item) => String(item.sk).startsWith('SYNC_DELETED#recipes#'));
    expect(record).toMatchObject({ itemId: a.recipe_id, type: 'SYNC_DELETED' });
    expect(typeof record?.expires_at).toBe('number');
  });

  it('pages 100 deleted ids a page and then the items, on the real BETWEEN and the real limit', async () => {
    at(100);
    const ids: string[] = [];
    for (let i = 0; i < SYNC_DELETED_PAGE + 5; i += 1) ids.push((await repo.createRecipe(BOB, recipe)).recipe_id);
    at(110);
    const since = (await repo.listRecipeChanges(BOB, {})).stamp ?? 0;
    at(120);
    for (const id of ids) await repo.deleteRecipe(BOB, id);
    at(121);
    const one = await repo.listRecipeChanges(BOB, { since, limit: 10 });
    expect(one.deletedIds).toHaveLength(SYNC_DELETED_PAGE);
    const two = await repo.listRecipeChanges(BOB, { since, stamp: one.stamp ?? 0, limit: 10, cursor: one.nextCursor ?? '' });
    expect(two.deletedIds).toHaveLength(5);
    expect(new Set([...one.deletedIds, ...two.deletedIds])).toEqual(new Set(ids));
    expect(two.nextCursor).toBeUndefined();
  });

  it('every list marks itself inside its write transaction, with a brew and a shelf entry', async () => {
    at(200);
    const entry = await repo.createShelfEntry(ALICE, { vocabulary_version: 1, bean_id: BEAN, purchase_date: '2026-11-20' });
    const brew = await repo.createBrew(ALICE, BrewInputSchema.parse({ ...validBrewInput(), shelf_entry_id: entry.shelf_entry_id }));
    at(201);
    await repo.replaceBrew(ALICE, brew.brew_id, BrewInputSchema.parse({ ...validBrewInput(), shelf_entry_id: entry.shelf_entry_id, brewed_at: '2026-11-27T07:30:00.000+01:00' }));
    await repo.deleteBrew(ALICE, brew.brew_id);
    at(202);
    await repo.deleteShelfEntry(ALICE, entry.shelf_entry_id);
    const since = START + 150 * MINUTE;
    expect((await repo.listBrewChanges(ALICE, { since })).deletedIds).toEqual([brew.brew_id]);
    expect((await repo.listShelfChanges(ALICE, { since })).deletedIds).toEqual([entry.shelf_entry_id]);
    const markers = (await partition(ALICE)).filter((item) => String(item.sk).startsWith('SYNC#'));
    expect(markers.map((item) => item.sk).sort()).toEqual(['SYNC#brews', 'SYNC#recipes', 'SYNC#shelf']);
  });

  it('parallel creates with one key make one record; the key item has a TTL attribute', async () => {
    at(300);
    const write = { route: 'recipes' as const, key: REQUEST_UUID, bodyHash: HASH };
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () =>
        repo.createRecipe(ALICE, recipe, write).then(
          (made) => made.recipe_id,
          (error: unknown) => {
            if (error instanceof IdempotencyKeyTakenError) return 'taken' as const;
            throw error;
          },
        ),
      ),
    );
    const made = outcomes.filter((outcome) => outcome !== 'taken');
    expect(made).toHaveLength(1);
    expect(await repo.getIdempotencyEntry(ALICE, 'recipes', REQUEST_UUID)).toEqual({ bodyHash: HASH, resultId: made[0] });
    const item = (await partition(ALICE)).find((one) => one.sk === `IDEM#recipes#${REQUEST_UUID}`);
    expect(item?.expires_at).toBe(START / 1000 + 300 * 60 + 24 * 60 * 60);
  });

  it('deleting the partition removes the markers, the records and the keys', async () => {
    expect((await partition(ALICE)).some((item) => String(item.sk).startsWith('SYNC') || String(item.sk).startsWith('IDEM#'))).toBe(true);
    await repo.deleteUserPartition(ALICE);
    expect(await partition(ALICE)).toEqual([]);
    expect((await partition(BOB)).some((item) => String(item.sk).startsWith('SYNC'))).toBe(true);
  });
});
