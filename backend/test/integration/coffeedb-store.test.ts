// The CoffeeDB lookup store against DynamoDB Local (M7-T74, M7-T75): the
// reservation's conditional updates with parallel callers, the pause, the cache
// and the way back as DynamoDB really stores them. Made-up records only.
// Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId, roasterId } from '../../src/coffeedb/ids.ts';
import { COUNTRIES_BUILD_RETRY_MS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import type { Reservation } from '../../src/repository/coffeedb-store.ts';
import { AccountDeletedError, Repository, WriteConflictError, tombstoneKey } from '../../src/repository/index.ts';
import { COFFEE_ID, FAKE_KEY, ROASTER_SLUG, countryRecord } from '../coffeedb/fixtures.ts';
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

  it('only one countries build claim at a time, also in parallel; a failed build holds its window', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => store.claimCountriesBuild(60_000)));
    const claimed = results.flatMap((result) => (result.kind === 'claimed' ? [result.buildId] : []));
    expect(claimed).toHaveLength(1);
    const [buildId = ''] = claimed;
    await store.failCountriesBuild(buildId, 300_000);
    expect(await get('CDB#COUNTRIES', 'BUILD')).toMatchObject({ state: 'failed', build_id: buildId, until_ms: clock.now + 300_000 });
    expect((await store.claimCountriesBuild(60_000)).kind).toBe('busy');
    clock.now += 300_000;
    const next = await store.claimCountriesBuild(60_000);
    expect(next.kind).toBe('claimed');
    if (next.kind === 'claimed') await store.releaseCountriesBuild(next.buildId);
    expect(await get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
  });

  it('parallel lookups on a cold countries cache: one build, the others not_reachable; a failed build is not repeated in its window', async () => {
    const at = { now: Date.parse('2026-12-07T08:00:00.000Z') };
    const own = new CoffeeDbStore({ client: documentClient, tableName, now: () => new Date(at.now) });
    const calls: string[] = [];
    let probesFail = true;
    const fetch: Fetch = (input) => {
      const url = new URL(input);
      calls.push(url.pathname);
      const body = url.pathname.endsWith('/countries')
        ? { data: ['DE', 'ET', 'FR', 'KE'].map((code) => countryRecord({ iso_code: code })), pagination: { has_more: false } }
        : { data: [{ id: '00000000-0000-4000-8000-0000000000a1' }], pagination: { has_more: false } };
      if (!url.pathname.endsWith('/countries') && probesFail) return Promise.resolve(new Response('', { status: 503 }));
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    const lookup = createCoffeeDbLookup({
      store: own,
      switchOn: () => Promise.resolve(true),
      apiKey: () => Promise.resolve(FAKE_KEY),
      fetch,
      now: () => at.now,
      log: () => undefined,
    });
    const users = Array.from({ length: 6 }, (_, n) => verifiedUserId(`3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f6072${String(n)}`));
    const failed = await Promise.all(users.map((user) => lookup.roasterCountries(user)));
    expect(failed.every((result) => result.kind === 'not_reachable')).toBe(true);
    expect(calls).toHaveLength(1 + 4);
    expect((await get('CDB#COUNTRIES', 'BUILD'))?.state).toBe('failed');
    probesFail = false;
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1 + 4);
    at.now += COUNTRIES_BUILD_RETRY_MS;
    const built = await Promise.all(users.map((user) => lookup.roasterCountries(user)));
    expect(built.filter((result) => result.kind === 'ok')).toHaveLength(1);
    expect(built.filter((result) => result.kind === 'not_reachable')).toHaveLength(users.length - 1);
    expect(calls).toHaveLength(2 * (1 + 4));
    expect(await get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
    expect((await lookup.roasterCountries(BOB)).kind).toBe('ok');
    expect(calls).toHaveLength(2 * (1 + 4));
  });

  it('account deletion removes the caller day counter', async () => {
    expect(await store.reserve(ALICE, 1, { hourlyBudget: 1000, userDailyCap: 1000 })).toBe('reserved');
    const day = new Date(clock.now).toISOString().slice(0, 10);
    expect(await get(`USER#${ALICE.value}`, `CDB_LOOKUPS#${day}`)).toBeDefined();
    await new Repository({ client: documentClient, tableName }).deleteUserPartition(ALICE);
    expect(await get(`USER#${ALICE.value}`, `CDB_LOOKUPS#${day}`)).toBeUndefined();
    expect(await get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06')).toBeDefined();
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
      imageUrl: undefined,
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

  it('the description is stored in the one-coffee item only, comes back as written and not after its 24 hours (M7-T116)', async () => {
    const at = { now: Date.parse('2026-12-08T09:00:00.000Z') };
    const own = new CoffeeDbStore({ client: documentClient, tableName, now: () => new Date(at.now) });
    const id = catalogueCoffeeId(COFFEE_ID);
    const coffee = { id: COFFEE_ID, roasterSlug: ROASTER_SLUG, name: 'Example Coffee', available: true, archived: false, countryCode: undefined, varietyId: undefined, processId: undefined, roastLevel: undefined, imageUrl: undefined };
    for (const description of ['Made up.\n\nSecond paragraph.', null, undefined]) {
      await own.writeCoffee(id, { kind: 'ok', value: { ...coffee, ...(description === undefined ? {} : { description }) } }, new Date(at.now));
      const stored = (await own.readCoffee(id)).cache;
      expect(stored?.kind === 'ok' ? stored.value.description : 'missing').toBe(description);
    }
    await own.writeCoffee(id, { kind: 'ok', value: { ...coffee, description: 'Made up.' } }, new Date(at.now));
    at.now += 24 * 3600 * 1000;
    expect((await own.readCoffee(id)).cache).toBeUndefined();
  });
});
