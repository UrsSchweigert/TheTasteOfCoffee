// The table side of the CoffeeDB lookup (M7-T74, M7-T75) against the in-memory
// condition table. test/integration/coffeedb-store.test.ts runs the conditions
// against DynamoDB Local. All records are made up.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { catalogueCoffeeId, roasterId } from '../../src/coffeedb/ids.ts';
import type { CoffeeDbCoffee, CoffeeDbRoaster } from '../../src/coffeedb/schemas.ts';
import {
  COFFEEDB_BUDGET_TTL_SECONDS,
  COFFEEDB_CACHE_TTL_SECONDS,
  COFFEEDB_NOT_FOUND_TTL_SECONDS,
  COFFEEDB_REF_TTL_SECONDS,
  CoffeeDbStore,
} from '../../src/repository/coffeedb-store.ts';
import { AccountDeletedError } from '../../src/repository/errors.ts';
import { Repository } from '../../src/repository/index.ts';
import { coffeeDbCoffeeKey, coffeeDbCoffeeKeptKey, tombstoneKey } from '../../src/repository/keys.ts';
import { COFFEE_ID, OTHER_COFFEE_ID, ROASTER_SLUG } from '../coffeedb/fixtures.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const T0 = Date.parse('2026-12-06T10:20:30.000Z');
const LIMITS = { hourlyBudget: 5, userDailyCap: 3 };

const ROASTER: CoffeeDbRoaster = { slug: ROASTER_SLUG, name: 'Example Roasters', city: undefined, countryCode: 'de', website: undefined };
const COFFEE: CoffeeDbCoffee = {
  id: COFFEE_ID,
  roasterSlug: ROASTER_SLUG,
  name: 'Example Coffee',
  available: true,
  archived: false,
  countryCode: 'et',
  varietyId: undefined,
  processId: 'washed',
  roastLevel: undefined,
  imageUrl: undefined,
};
const COFFEE_OUR_ID = catalogueCoffeeId(COFFEE_ID);
const ROASTER_OUR_ID = roasterId(ROASTER_SLUG);

function setup(): { table: ConditionTable; store: CoffeeDbStore; clock: { now: number } } {
  const table = new ConditionTable();
  const clock = { now: T0 };
  return { table, clock, store: new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) }) };
}

describe('cache items', () => {
  it('hold only the parsed fields, under CDB#, tagged coffeedb, expiring at most 24 h after the fetch', async () => {
    const { table, store } = setup();
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: COFFEE }, new Date(T0));
    const item = table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'META');
    expect(item).toStrictEqual({
      pk: `CDB#COFFEE#${COFFEE_OUR_ID}`,
      sk: 'META',
      type: 'CDB_CACHE',
      source: 'coffeedb',
      fetched_at: '2026-12-06T10:20:30.000Z',
      expires_at: T0 / 1000 + COFFEEDB_CACHE_TTL_SECONDS,
      result: 'ok',
      value: { id: COFFEE_ID, roasterSlug: ROASTER_SLUG, name: 'Example Coffee', available: true, archived: false, countryCode: 'et', processId: 'washed' },
    });
    expect(COFFEEDB_CACHE_TTL_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
  });

  it('serves a live item and gives back absent fields as undefined', async () => {
    const { store } = setup();
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: COFFEE }, new Date(T0));
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toStrictEqual({ kind: 'ok', value: COFFEE });
  });

  it('never serves an expired item that is still in the table', async () => {
    const { table, store, clock } = setup();
    await store.writeRoaster(ROASTER_OUR_ID, { kind: 'ok', value: ROASTER }, new Date(T0));
    clock.now = T0 + COFFEEDB_CACHE_TTL_SECONDS * 1000 - 1000;
    expect((await store.readRoaster(ROASTER_OUR_ID)).cache).toStrictEqual({ kind: 'ok', value: ROASTER });
    clock.now = T0 + COFFEEDB_CACHE_TTL_SECONDS * 1000;
    expect(table.get(`CDB#ROASTER#${ROASTER_OUR_ID}`, 'META')).toBeDefined();
    expect((await store.readRoaster(ROASTER_OUR_ID)).cache).toBeUndefined();
  });

  it('keeps a source 404 for at most 1 h', async () => {
    const { table, store, clock } = setup();
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'not_found' }, new Date(T0));
    const item = table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'META');
    expect(item).toMatchObject({ result: 'not_found', expires_at: T0 / 1000 + 3600, source: 'coffeedb' });
    expect(item).not.toHaveProperty('value');
    expect(COFFEEDB_NOT_FOUND_TTL_SECONDS).toBeLessThanOrEqual(3600);
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toStrictEqual({ kind: 'not_found' });
    clock.now = T0 + 3600 * 1000;
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toBeUndefined();
  });

  it('a corrupt item is a miss, not an error', async () => {
    const { table, store } = setup();
    table.put({ pk: `CDB#COFFEE#${COFFEE_OUR_ID}`, sk: 'META', type: 'CDB_CACHE', source: 'coffeedb', expires_at: T0 / 1000 + 60, result: 'ok', value: { id: 'x' } });
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toBeUndefined();
  });

  it('pages and countries round-trip', async () => {
    const { store } = setup();
    const page = { items: [ROASTER], hasMore: true };
    await store.writeRoasterPage('de', 0, { kind: 'ok', value: page }, new Date(T0));
    expect(await store.readRoasterPage('de', 0)).toStrictEqual({ kind: 'ok', value: page });
    expect(await store.readRoasterPage('de', 200)).toBeUndefined();
    await store.writeCountries([{ code: 'de', name: 'Exampleland' }], new Date(T0));
    expect(await store.readCountries()).toStrictEqual({ kind: 'ok', value: [{ code: 'de', name: 'Exampleland' }] });
    await store.writeRoasterCoffees(ROASTER_OUR_ID, 0, { kind: 'ok', value: { items: [COFFEE], hasMore: false } }, new Date(T0));
    expect((await store.readRoasterCoffees(ROASTER_OUR_ID, 0)).cache).toStrictEqual({
      kind: 'ok',
      value: { items: [COFFEE], hasMore: false },
    });
  });

  it('a coffee\'s flavour category ids round-trip; an item written before them still reads; a word in their place is a miss (M12-T23a)', async () => {
    const { table, store } = setup();
    const flavoured: CoffeeDbCoffee = { ...COFFEE, flavourCategories: ['fruity', 'floral'] };
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: flavoured }, new Date(T0));
    expect(table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'META')?.value).toMatchObject({ flavourCategories: ['fruity', 'floral'] });
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toStrictEqual({ kind: 'ok', value: flavoured });
    await store.writeRoasterCoffees(ROASTER_OUR_ID, 0, { kind: 'ok', value: { items: [flavoured, COFFEE], hasMore: false } }, new Date(T0));
    expect((await store.readRoasterCoffees(ROASTER_OUR_ID, 0)).cache).toStrictEqual({ kind: 'ok', value: { items: [flavoured, COFFEE], hasMore: false } });
    const base = { pk: `CDB#COFFEE#${COFFEE_OUR_ID}`, sk: 'META', type: 'CDB_CACHE', source: 'coffeedb', expires_at: T0 / 1000 + 60, result: 'ok' };
    const stored = { id: COFFEE_ID, name: 'Example Coffee', available: true, archived: false };
    for (const bad of [['black tea'], [], ['berry'], ['fruity', 7]]) {
      table.put({ ...base, value: { ...stored, flavourCategories: bad } });
      expect((await store.readCoffee(COFFEE_OUR_ID)).cache, JSON.stringify(bad)).toBeUndefined();
    }
    table.put({ ...base, value: stored });
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).toMatchObject({ kind: 'ok', value: { id: COFFEE_ID } });
    expect((await store.readCoffee(COFFEE_OUR_ID)).cache).not.toHaveProperty('value.flavourCategories');
  });
});

describe('the way back (M7-T75)', () => {
  it('holds ids only, expiring 24 h after the listing; expired or unknown is not found', async () => {
    const { table, store, clock } = setup();
    await store.writeRefs(
      [
        { kind: 'roaster', roasterId: ROASTER_OUR_ID, slug: ROASTER_SLUG },
        { kind: 'coffee', catalogueCoffeeId: COFFEE_OUR_ID, coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG },
      ],
      new Date(T0),
    );
    const expires = T0 / 1000 + COFFEEDB_REF_TTL_SECONDS;
    expect(table.get(`CDB#ROASTER#${ROASTER_OUR_ID}`, 'REF')).toStrictEqual({
      pk: `CDB#ROASTER#${ROASTER_OUR_ID}`,
      sk: 'REF',
      type: 'CDB_REF',
      source: 'coffeedb',
      listed_at: '2026-12-06T10:20:30.000Z',
      expires_at: expires,
      slug: ROASTER_SLUG,
    });
    expect(Object.keys(table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'REF') ?? {}).sort()).toEqual(
      ['coffee_id', 'expires_at', 'listed_at', 'pk', 'roaster_slug', 'sk', 'source', 'type'].sort(),
    );
    expect((await store.readRoaster(ROASTER_OUR_ID)).slug).toBe(ROASTER_SLUG);
    expect((await store.readCoffee(COFFEE_OUR_ID)).source).toStrictEqual({ coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG });
    expect((await store.readCoffee(catalogueCoffeeId(OTHER_COFFEE_ID))).source).toBeUndefined();
    clock.now = expires * 1000;
    expect((await store.readRoaster(ROASTER_OUR_ID)).slug).toBeUndefined();
    expect((await store.readCoffee(COFFEE_OUR_ID)).source).toBeUndefined();
  });

  it('falls back to the kept record of a saved coffee, which has no expiry', async () => {
    const { table, store, clock } = setup();
    table.put({ ...coffeeDbCoffeeKeptKey(COFFEE_OUR_ID), coffee_id: COFFEE_ID, roaster_slug: ROASTER_SLUG, name: 'Example Coffee', source: 'coffeedb' });
    clock.now = T0 + 400 * 24 * 3600 * 1000;
    expect((await store.readCoffee(COFFEE_OUR_ID)).source).toStrictEqual({ coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG });
  });

  it('listing the same records twice, also in parallel, is safe and leaves one item each', async () => {
    const { table, store } = setup();
    const refs = Array.from({ length: 60 }, (_, index) => {
      const coffeeId = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      return { kind: 'coffee' as const, catalogueCoffeeId: catalogueCoffeeId(coffeeId), coffeeId, roasterSlug: ROASTER_SLUG };
    });
    await Promise.all([store.writeRefs(refs, new Date(T0)), store.writeRefs(refs, new Date(T0)), store.writeRefs([...refs, ...refs], new Date(T0 + 1000))]);
    expect(table.keys('CDB#COFFEE#')).toHaveLength(60);
    for (const ref of refs) expect((await store.readCoffee(ref.catalogueCoffeeId)).source?.coffeeId).toBe(ref.coffeeId);
  });

  it('refuses a source id of the wrong form without writing', async () => {
    const { table, store } = setup();
    await expect(store.writeRefs([{ kind: 'roaster', roasterId: ROASTER_OUR_ID, slug: 'a/b' }], new Date(T0))).rejects.toThrow('invalid CoffeeDB source id');
    expect(table.items.size).toBe(0);
  });
});

describe('limits', () => {
  it('counts the hour budget and the caller day in one transaction, with TTLs', async () => {
    const { table, store } = setup();
    expect(await store.reserve(ALICE, 1, LIMITS)).toBe('reserved');
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')).toMatchObject({ calls: 1, expires_at: Date.parse('2026-12-06T10:00:00Z') / 1000 + COFFEEDB_BUDGET_TTL_SECONDS });
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')).toStrictEqual({
      pk: `USER#${ALICE.value}`,
      sk: 'CDB_LOOKUPS#2026-12-06',
      type: 'CDB_LOOKUPS',
      lookups: 1,
      expires_at: Date.parse('2026-12-06T00:00:00Z') / 1000 + 2 * 24 * 3600,
    });
  });

  it('the caller cap holds per caller and UTC day, and a refusal counts nothing', async () => {
    const { table, store, clock } = setup();
    const limits = { hourlyBudget: 100, userDailyCap: 3 };
    for (let n = 0; n < 3; n += 1) expect(await store.reserve(ALICE, 1, limits)).toBe('reserved');
    expect(await store.reserve(ALICE, 1, limits)).toBe('caller_cap');
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls).toBe(3);
    expect(await store.reserve(BOB, 1, limits)).toBe('reserved');
    clock.now = Date.parse('2026-12-07T00:00:00Z');
    expect(await store.reserve(ALICE, 1, limits)).toBe('reserved');
  });

  it('the shared budget holds per clock hour, also for a group of calls', async () => {
    const { store, clock } = setup();
    expect(await store.reserve(undefined, 4, LIMITS)).toBe('reserved');
    expect(await store.reserve(undefined, 2, LIMITS)).toBe('budget');
    expect(await store.reserve(ALICE, 1, LIMITS)).toBe('reserved');
    expect(await store.reserve(BOB, 1, LIMITS)).toBe('budget');
    clock.now = Date.parse('2026-12-06T11:00:00Z');
    expect(await store.reserve(BOB, 1, LIMITS)).toBe('reserved');
    expect(await store.reserve(undefined, 6, LIMITS)).toBe('budget');
  });

  it('parallel reservations never overshoot either limit', async () => {
    const { table, store } = setup();
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => store.reserve(n % 2 === 0 ? ALICE : BOB, 1, LIMITS)));
    expect(results.filter((result) => result === 'reserved')).toHaveLength(5);
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls).toBe(5);
    const alice = table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')?.lookups as number;
    const bob = table.get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06')?.lookups as number;
    expect(alice).toBeLessThanOrEqual(3);
    expect(bob).toBeLessThanOrEqual(3);
    expect(alice + bob).toBe(5);
  });

  it('the pause holds until its end, only extends, and refuses before the cap counts', async () => {
    const { table, store, clock } = setup();
    await store.pauseUntil(T0 + 30_000);
    await store.pauseUntil(T0 + 10_000);
    expect(table.get('CDB#LIMIT', 'PAUSE')).toMatchObject({ until_ms: T0 + 30_000 });
    expect(await store.reserve(ALICE, 1, LIMITS)).toBe('paused');
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')).toBeUndefined();
    clock.now = T0 + 30_000;
    expect(await store.reserve(ALICE, 1, LIMITS)).toBe('reserved');
  });

  it('a cap of 0 refuses without a write; a call group larger than the budget is refused', async () => {
    const { table, store } = setup();
    expect(await store.reserve(ALICE, 1, { hourlyBudget: 10, userDailyCap: 0 })).toBe('caller_cap');
    expect(await store.reserve(undefined, 11, { hourlyBudget: 10, userDailyCap: 1 })).toBe('budget');
    expect(table.items.size).toBe(0);
  });

  it('a deleted account is refused and counts nothing', async () => {
    const { table, store } = setup();
    table.put({ ...tombstoneKey(ALICE), expires_at: T0 / 1000 + 3600 });
    await expect(store.reserve(ALICE, 1, LIMITS)).rejects.toBeInstanceOf(AccountDeletedError);
    expect(table.keys('CDB#')).toEqual([]);
  });
});

describe('the way back and the cache are never shortened (M7-T160)', () => {
  const refs = [{ kind: 'roaster' as const, roasterId: ROASTER_OUR_ID, slug: ROASTER_SLUG }];
  const refKey = { pk: `CDB#ROASTER#${ROASTER_OUR_ID}`, sk: 'REF' };
  const expiryOf = (table: ConditionTable, key: { pk: string; sk: string }): number | undefined => (table.get(key.pk, key.sk) as { expires_at?: number } | undefined)?.expires_at;
  const HOUR_S = 3600;

  it('a later listing extends the way back, an older one never shortens it', async () => {
    const { table, store } = setup();
    await store.writeRefs(refs, new Date(T0 + HOUR_S * 1000));
    expect(expiryOf(table, refKey)).toBe((T0 / 1000) + HOUR_S + COFFEEDB_REF_TTL_SECONDS);
    await store.writeRefs(refs, new Date(T0));
    expect(expiryOf(table, refKey)).toBe((T0 / 1000) + HOUR_S + COFFEEDB_REF_TTL_SECONDS);
    await store.writeRefs(refs, new Date(T0 + 2 * HOUR_S * 1000));
    expect(expiryOf(table, refKey)).toBe((T0 / 1000) + 2 * HOUR_S + COFFEEDB_REF_TTL_SECONDS);
  });

  it('an older listing still writes the items that are not there yet; the refused ones are skipped without an error', async () => {
    const { table, store } = setup();
    await store.writeRefs(refs, new Date(T0 + HOUR_S * 1000));
    const coffeeRef = { kind: 'coffee' as const, catalogueCoffeeId: COFFEE_OUR_ID, coffeeId: COFFEE.id, roasterSlug: ROASTER_SLUG };
    await store.writeRefs([...refs, coffeeRef], new Date(T0));
    expect(expiryOf(table, refKey)).toBe((T0 / 1000) + HOUR_S + COFFEEDB_REF_TTL_SECONDS);
    expect(table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'REF')).toBeDefined();
  });

  it('a failed write throws, so the lookup caches nothing for the page', async () => {
    const client = { send: () => Promise.reject(new Error('unavailable')) } as unknown as DynamoDBDocumentClient;
    const store = new CoffeeDbStore({ client, tableName: 't' });
    await expect(store.writeRefs(refs, new Date(T0))).rejects.toThrow('unavailable');
  });

  it('a cached coffee written by the job\'s seed (neverShorten) keeps a later expiry; a plain write still replaces it', async () => {
    const { table, store } = setup();
    const key = coffeeDbCoffeeKey(COFFEE_OUR_ID);
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: COFFEE }, new Date(T0 + HOUR_S * 1000));
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: COFFEE }, new Date(T0), { neverShorten: true });
    expect(expiryOf(table, key)).toBe((T0 / 1000) + HOUR_S + COFFEEDB_CACHE_TTL_SECONDS);
    await store.writeCoffee(COFFEE_OUR_ID, { kind: 'ok', value: COFFEE }, new Date(T0));
    expect(expiryOf(table, key)).toBe(T0 / 1000 + COFFEEDB_CACHE_TTL_SECONDS);
  });
});

describe('the one build of the countries list', () => {
  it('one claim at a time; released after a good build; a claim expires after its hold', async () => {
    const { table, store, clock } = setup();
    const first = await store.claimCountriesBuild(60_000);
    expect(first.kind).toBe('claimed');
    expect(await store.claimCountriesBuild(60_000)).toStrictEqual({ kind: 'busy' });
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toMatchObject({ type: 'CDB_BUILD', source: 'coffeedb', state: 'building', until_ms: T0 + 60_000, expires_at: T0 / 1000 + 120 });
    if (first.kind !== 'claimed') throw new Error('unreachable');
    await store.releaseCountriesBuild(first.buildId);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
    const second = await store.claimCountriesBuild(60_000);
    expect(second.kind).toBe('claimed');
    clock.now += 59_999;
    expect((await store.claimCountriesBuild(60_000)).kind).toBe('busy');
    clock.now += 1;
    expect((await store.claimCountriesBuild(60_000)).kind).toBe('claimed');
  });

  it('a failed build is remembered for its hold; a stale build cannot release or fail a newer claim', async () => {
    const { table, store, clock } = setup();
    const first = await store.claimCountriesBuild(60_000);
    if (first.kind !== 'claimed') throw new Error('unreachable');
    await store.failCountriesBuild(first.buildId, 300_000);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toMatchObject({ state: 'failed', build_id: first.buildId, until_ms: T0 + 300_000 });
    clock.now += 299_999;
    expect((await store.claimCountriesBuild(60_000)).kind).toBe('busy');
    clock.now += 1;
    const newer = await store.claimCountriesBuild(60_000);
    if (newer.kind !== 'claimed') throw new Error('unreachable');
    await store.releaseCountriesBuild(first.buildId);
    await store.failCountriesBuild(first.buildId, 300_000);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toMatchObject({ state: 'building', build_id: newer.buildId });
  });
});

describe('account deletion', () => {
  it('removes the caller day counter with the account partition; the shared budget and other callers stay', async () => {
    const { table, store } = setup();
    expect(await store.reserve(ALICE, 1, LIMITS)).toBe('reserved');
    expect(await store.reserve(BOB, 1, LIMITS)).toBe('reserved');
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')?.lookups).toBe(1);
    const repository = new Repository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve() });
    await repository.deleteUserPartition(ALICE);
    expect(table.keys(`USER#${ALICE.value}`)).toEqual([]);
    expect(table.get(`USER#${BOB.value}`, 'CDB_LOOKUPS#2026-12-06')?.lookups).toBe(1);
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls).toBe(2);
  });
});
