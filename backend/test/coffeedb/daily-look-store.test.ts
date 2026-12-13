// The day's look candidates in the store (M7-T165): one item per UTC day, ids only, an unconditional write, read back only for its own
// day and while it lives; a value that does not fit is refused before anything is written. The in-memory condition table stands in
// for DynamoDB. No AWS.
import { describe, expect, it } from 'vitest';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore, DAILY_LOOK_MAX } from '../../src/repository/coffeedb-store.ts';
import type { DailyLookCache, DailyLookEntry } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbDailyLookKey } from '../../src/repository/keys.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, uuidOf } from './daily-world.ts';

const DAY = '2026-12-07';
const entryOf = (n: number): DailyLookEntry => ({
  catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)),
  coffeeId: uuidOf(n),
  roasterSlug: `roaster-${String(n).padStart(3, '0')}`,
  imageId: `01ARZ3NDEKTSV4RRFFQ69G5FA${String(n % 10)}`,
});

function storeAt(table: ConditionTable, at: number): CoffeeDbStore {
  return new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(at) });
}

const value = (entries: DailyLookEntry[], extra: Partial<DailyLookCache> = {}): DailyLookCache => ({
  entries,
  limit: 30,
  complete: true,
  computedAt: new Date(T0),
  ...extra,
});

describe('the day\'s look candidates in the store (M7-T165)', () => {
  it('the key is the day\'s own item of the coffeedb partition, no user', () => {
    expect(coffeeDbDailyLookKey(DAY)).toStrictEqual({ pk: 'CDB#DAILYLOOK#2026-12-07', sk: 'CANDIDATES' });
    expect(DAILY_LOOK_MAX).toBe(300);
  });

  it('writes and reads back the same candidates, limit, completeness and computing time', async () => {
    const table = new ConditionTable();
    const store = storeAt(table, T0 + 60_000);
    const entries = [entryOf(1), entryOf(2)];
    await store.writeDailyLook(DAY, value(entries, { complete: false, limit: 100 }));
    const back = await store.readDailyLook(DAY);
    expect(back).toStrictEqual({ entries, limit: 100, complete: false, computedAt: new Date(T0) });
  });

  it('is read for its own day only, and not after its day has ended', async () => {
    const table = new ConditionTable();
    await storeAt(table, T0).writeDailyLook(DAY, value([entryOf(1)]));
    expect(await storeAt(table, T0).readDailyLook('2026-12-08')).toBeUndefined();
    // The next UTC day, after the item's time to live (the end of the day): nothing is read.
    expect(await storeAt(table, Date.parse('2026-12-08T00:00:00.000Z')).readDailyLook(DAY)).toBeUndefined();
  });

  it('a second write replaces the first (the last computation of the day wins)', async () => {
    const table = new ConditionTable();
    const store = storeAt(table, T0);
    await store.writeDailyLook(DAY, value([entryOf(1)]));
    await store.writeDailyLook(DAY, value([entryOf(2), entryOf(3)], { limit: 300 }));
    const back = await store.readDailyLook(DAY);
    expect(back?.entries.map((e) => e.coffeeId)).toStrictEqual([uuidOf(2), uuidOf(3)]);
    expect(back?.limit).toBe(300);
  });

  it('refuses a value that does not fit, before anything is written', async () => {
    const table = new ConditionTable();
    const store = storeAt(table, T0);
    await expect(store.writeDailyLook(DAY, value([], { limit: 0 }))).rejects.toThrow('invalid look candidates');
    await expect(store.writeDailyLook(DAY, value([], { limit: DAILY_LOOK_MAX + 1 }))).rejects.toThrow('invalid look candidates');
    await expect(store.writeDailyLook(DAY, value([], { limit: 1.5 }))).rejects.toThrow('invalid look candidates');
    const tooMany = Array.from({ length: DAILY_LOOK_MAX + 1 }, (_, i) => entryOf(i + 1));
    await expect(store.writeDailyLook(DAY, value(tooMany, { limit: 30 }))).rejects.toThrow('invalid look candidates');
    await expect(store.writeDailyLook(DAY, value([{ ...entryOf(1), coffeeId: 'not-a-uuid' }]))).rejects.toThrow('invalid CoffeeDB source id');
    await expect(store.writeDailyLook(DAY, value([{ ...entryOf(1), imageId: 'x' }]))).rejects.toThrow('invalid look candidates');
    await expect(store.writeDailyLook(DAY, value([{ ...entryOf(1), roasterSlug: 'Not A Slug' }]))).rejects.toThrow('invalid CoffeeDB source id');
    // The day of the computing time must be the item's day.
    await expect(store.writeDailyLook('2026-12-08', value([entryOf(1)]))).rejects.toThrow('invalid look candidates');
    expect(await store.readDailyLook(DAY)).toBeUndefined();
  });

  it('an item that does not decode reads as none (a miss, never a wrong answer)', async () => {
    const table = new ConditionTable();
    const key = coffeeDbDailyLookKey(DAY);
    table.items.set(`${key.pk}\u0000${key.sk}`, { ...key, type: 'CDB_DAILY_LOOK', source: 'coffeedb', date: DAY, limit: 30, complete: true, computed_at: Math.floor(T0 / 1000), expires_at: Math.floor(Date.parse('2026-12-08T00:00:00.000Z') / 1000), entries: [{ catalogue_coffee_id: 'x' }] });
    expect(await storeAt(table, T0).readDailyLook(DAY)).toBeUndefined();
  });
});
