// The CoffeeDB lookup store against DynamoDB Local (M7-T74, M7-T75): the
// reservation's conditional updates with parallel callers, the pause, the cache
// and the way back as DynamoDB really stores them. Made-up records only.
// Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { catalogueCoffeeId, roasterId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import type { Reservation } from '../../src/repository/coffeedb-store.ts';
import { AccountDeletedError, WriteConflictError, tombstoneKey } from '../../src/repository/index.ts';
import { COFFEE_ID, ROASTER_SLUG } from '../coffeedb/fixtures.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const T0 = Date.parse('2026-12-06T10:20:30.000Z');

/** A reservation that raced another wrote nothing; it is tried again, as the conflict says nothing about the limits. */
async function reserveRetrying(store: CoffeeDbStore, ...args: Parameters<CoffeeDbStore['reserve']>): Promise<Reservation> {
  for (;;) {
    try {
      return await store.reserve(...args);
    } catch (error) {
      if (!(error instanceof WriteConflictError)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
    }
  }
}

describe.skipIf(!local.reachable)('CoffeeDB store on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';
  const clock = { now: T0 };
  let store: CoffeeDbStore;

  const get = async (pk: string, sk: string): Promise<Record<string, unknown> | undefined> =>
    (await documentClient.send(new GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }))).Item;

  beforeAll(async () => {
    tableName = await createTestTable(client);
    store = new CoffeeDbStore({ client: documentClient, tableName, now: () => new Date(clock.now) });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('parallel reservations never overshoot the shared budget or a caller cap', async () => {
    const limits = { hourlyBudget: 7, userDailyCap: 4 };
    const results = await Promise.all(Array.from({ length: 24 }, (_, n) => reserveRetrying(store, n % 2 === 0 ? ALICE : BOB, 1, limits)));
    expect(results.filter((result) => result === 'reserved')).toHaveLength(7);
    expect((await get('CDB#LIMIT', 'HOUR#2026-12-06T10'))?.calls).toBe(7);
    const alice = (await get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06'))?.lookups as number;
    const bob = (await get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06'))?.lookups as number;
    expect(alice).toBeLessThanOrEqual(4);
    expect(bob).toBeLessThanOrEqual(4);
    expect(alice + bob).toBe(7);
  });

  it('a group larger than what is left is refused whole; the next hour starts again', async () => {
    const limits = { hourlyBudget: 10, userDailyCap: 100 };
    expect(await store.reserve(undefined, 4, limits)).toBe('budget');
    expect(await store.reserve(undefined, 3, limits)).toBe('reserved');
    expect((await get('CDB#LIMIT', 'HOUR#2026-12-06T10'))?.calls).toBe(10);
    clock.now = Date.parse('2026-12-06T11:00:00.000Z');
    expect(await store.reserve(undefined, 10, limits)).toBe('reserved');
  });

  it('the pause refuses until it ends and is only ever extended', async () => {
    const limits = { hourlyBudget: 100, userDailyCap: 100 };
    await store.pauseUntil(clock.now + 30_000);
    await store.pauseUntil(clock.now + 5_000);
    expect((await get('CDB#LIMIT', 'PAUSE'))?.until_ms).toBe(clock.now + 30_000);
    expect(await store.reserve(ALICE, 1, limits)).toBe('paused');
    clock.now += 30_000;
    expect(await store.reserve(ALICE, 1, limits)).toBe('reserved');
  });

  it('a deleted account counts nothing', async () => {
    await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...tombstoneKey(BOB), expires_at: Math.floor(clock.now / 1000) + 3600 } }));
    const before = await get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06');
    await expect(store.reserve(BOB, 1, { hourlyBudget: 100, userDailyCap: 100 })).rejects.toBeInstanceOf(AccountDeletedError);
    expect(await get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06')).toStrictEqual(before);
  });

  it('the cache and the way back round-trip; more than one batch of refs is written', async () => {
    const coffee = {
      id: COFFEE_ID,
      roasterSlug: ROASTER_SLUG,
      name: 'Example Coffee',
      available: true,
      archived: false,
      countryCode: undefined,
      varietyId: undefined,
      processId: undefined,
      roastLevel: 'light',
    };
    const id = catalogueCoffeeId(COFFEE_ID);
    await store.writeCoffee(id, { kind: 'ok', value: coffee }, new Date(clock.now));
    const refs = Array.from({ length: 60 }, (_, n) => {
      const coffeeId = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      return { kind: 'coffee' as const, catalogueCoffeeId: catalogueCoffeeId(coffeeId), coffeeId, roasterSlug: ROASTER_SLUG };
    });
    await Promise.all([store.writeRefs(refs, new Date(clock.now)), store.writeRefs(refs, new Date(clock.now))]);
    await store.writeRefs([{ kind: 'roaster', roasterId: roasterId(ROASTER_SLUG), slug: ROASTER_SLUG }], new Date(clock.now));
    expect(await store.readCoffee(id)).toStrictEqual({ cache: { kind: 'ok', value: coffee }, source: { coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG } });
    for (const ref of refs) expect((await store.readCoffee(ref.catalogueCoffeeId)).source?.coffeeId).toBe(ref.coffeeId);
    expect((await store.readRoaster(roasterId(ROASTER_SLUG))).slug).toBe(ROASTER_SLUG);
    clock.now += 24 * 3600 * 1000;
    expect(await store.readCoffee(id)).toStrictEqual({ cache: undefined, source: undefined });
  });
});
