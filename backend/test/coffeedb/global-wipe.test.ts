// The dev wipe of the phones' good flags (M7-T153; ADR 0095 addendum): an invoke event of exactly
// {"wipe_phone_good": true} deletes only the flags a phone set as good, on dev only; prod and an
// unknown table are ignored, any other shape deletes nothing, and the count is logged. Over the real
// store on the in-memory condition table. No test reaches AWS.
import { describe, expect, it } from 'vitest';
import { isWipeEvent, runHighlightDaily } from '../../src/handlers/highlight-daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbHighlightFlagKey } from '../../src/repository/keys.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, slugOf, uuidOf } from './daily-world.ts';

const DATE = '2026-12-07';
const DEV_TABLE = 'cupmark-dev-main';
const PROD_TABLE = 'cupmark-prod-main';
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const NOW = new Date(T0);

function build() {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: DEV_TABLE, now: () => NOW });
  return { table, store };
}

/** Four flags: operator good (1), phones good (2), phones poor (3), operator poor (4). */
async function fourFlags(s: ReturnType<typeof build>): Promise<void> {
  const source = (n: number) => ({ coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'fr' });
  await s.store.setHighlightQuality(idOf(1), 'good', source(1), NOW, 'operator');
  await s.store.setHighlightQuality(idOf(2), 'good', source(2), NOW, 'phones');
  await s.store.setHighlightQuality(idOf(3), 'poor', source(3), NOW, 'phones');
  await s.store.setHighlightQuality(idOf(4), 'poor', source(4), NOW, 'operator');
}

const wipe = (s: ReturnType<typeof build>, event: unknown, tableName: string, log: object[] = []) =>
  runHighlightDaily({ event, tableName, store: s.store, now: NOW, log: (line) => log.push(line) });
const flagIds = async (s: ReturnType<typeof build>): Promise<string[]> => (await s.store.listHighlightFlags()).map((f) => f.catalogueCoffeeId).sort();
const ALL = [idOf(1), idOf(2), idOf(3), idOf(4)].sort();

describe('the dev wipe of the phones\' good flags (M7-T153)', () => {
  it('deletes only the phones\' good flags on dev, logs the count, and then replaces today\'s lists in the same invoke (M7-T160)', async () => {
    const s = build();
    await fourFlags(s);
    const log: object[] = [];
    const line = await wipe(s, { wipe_phone_good: true }, DEV_TABLE, log);
    expect(log[0]).toStrictEqual({ operation: 'highlight-daily', outcome: 'done', wiped: 1 });
    expect(log).toHaveLength(2);
    // The invoke returns the replace's line: the one good coffee left (operator, France) makes the France and the global list.
    expect(line).toMatchObject({ operation: 'highlight-daily', outcome: 'done', replaced: 2, cleared: 0 });
    expect(log.at(-1)).toStrictEqual(line);
    expect(await flagIds(s)).toStrictEqual([idOf(1), idOf(3), idOf(4)].sort());
    expect(await s.store.readPreparedList('fr', DATE)).toStrictEqual([expect.objectContaining({ catalogueCoffeeId: idOf(1) })]);
    expect(await s.store.readPreparedList('global', DATE)).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain(uuidOf(2));
  });

  it('the wipe replaces the day\'s lists: a list of a phone-good coffee is gone at once, with no second run', async () => {
    const s = build();
    await fourFlags(s);
    await s.store.setHighlightQuality(idOf(5), 'good', { coffeeId: uuidOf(5), roasterSlug: slugOf(5), countryCode: 'it' }, NOW, 'phones');
    await runHighlightDaily({ event: {}, tableName: DEV_TABLE, store: s.store, now: NOW, log: () => undefined });
    expect(await s.store.readPreparedList('it', DATE)).toHaveLength(1);
    await wipe(s, { wipe_phone_good: true }, DEV_TABLE);
    expect(await s.store.readPreparedList('it', DATE)).toBeUndefined();
    expect(await s.store.readPreparedScopes(DATE)).toStrictEqual(['fr', 'global']);
  });

  it('on prod, or an unknown table, it is ignored and logged as wipe-ignored; nothing is deleted or written', async () => {
    for (const table of [PROD_TABLE, 'cupmark-staging-main']) {
      const s = build();
      await fourFlags(s);
      const log: object[] = [];
      const line = await wipe(s, { wipe_phone_good: true }, table, log);
      expect(line).toMatchObject({ wiped: 0 });
      expect(log).toStrictEqual([{ operation: 'highlight-daily', outcome: 'wipe-ignored', stage: table === PROD_TABLE ? 'prod' : 'unknown' }]);
      expect(await flagIds(s)).toStrictEqual(ALL);
      expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
    }
  });

  it('the event must be exactly {"wipe_phone_good": true}; any other shape deletes nothing', async () => {
    const payloads: unknown[] = [{ wipe_phone_good: 'true' }, { wipe_phone_good: 1 }, { wipe_phone_good: false }, { wipe_phone_good: true, replace: true }, { Wipe_phone_good: true }, [], 'wipe_phone_good', null];
    for (const event of payloads) {
      expect(isWipeEvent(event), JSON.stringify(event)).toBe(false);
      const s = build();
      await fourFlags(s);
      await wipe(s, event, DEV_TABLE, []);
      expect(await flagIds(s), JSON.stringify(event)).toStrictEqual(ALL);
    }
    expect(isWipeEvent({ wipe_phone_good: true })).toBe(true);
  });

  it('a second wipe finds nothing to delete and says so by count', async () => {
    const s = build();
    await fourFlags(s);
    const first: object[] = [];
    const second: object[] = [];
    await wipe(s, { wipe_phone_good: true }, DEV_TABLE, first);
    await wipe(s, { wipe_phone_good: true }, DEV_TABLE, second);
    expect(first[0]).toMatchObject({ wiped: 1 });
    expect(second[0]).toMatchObject({ wiped: 0 });
  });

  it('the delete touches exactly the key of each phone-good flag (the key of the stored item)', async () => {
    const s = build();
    await fourFlags(s);
    const before = s.table.keys();
    await wipe(s, { wipe_phone_good: true }, DEV_TABLE);
    const after = s.table.keys();
    const removed = before.filter((key) => !after.includes(key));
    const flagKey = coffeeDbHighlightFlagKey(idOf(2));
    expect(removed).toStrictEqual([`${flagKey.pk} | ${flagKey.sk}`]);
  });

  it('on prod the result is the wipe-ignored outcome the log line says', async () => {
    const s = build();
    await fourFlags(s);
    expect(await wipe(s, { wipe_phone_good: true }, PROD_TABLE)).toStrictEqual({ operation: 'highlight-daily', outcome: 'wipe-ignored', wiped: 0 });
  });
});

describe('the dev replace clears the lists of a scope with no good coffee left (M7-T153)', () => {
  const src = (n: number, country: string) => ({ coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: country });
  const job = (s: ReturnType<typeof build>, event: unknown, tableName: string = DEV_TABLE) =>
    runHighlightDaily({ event, tableName, store: s.store, now: NOW, log: () => undefined });
  const listed = async (s: ReturnType<typeof build>, scope: string): Promise<string[] | undefined> => {
    const entries = await s.store.readPreparedList(scope, DATE);
    return entries?.map((e) => e.catalogueCoffeeId);
  };

  it('wipe every phone-good coffee of Germany, replace: the German list is absent; the others are the new day\'s', async () => {
    const s = build();
    await s.store.setHighlightQuality(idOf(1), 'good', src(1, 'de'), NOW, 'phones');
    await s.store.setHighlightQuality(idOf(2), 'good', src(2, 'de'), NOW, 'phones');
    await s.store.setHighlightQuality(idOf(3), 'good', src(3, 'fr'), NOW, 'operator');
    await job(s, {});
    expect(await listed(s, 'de')).toHaveLength(2);
    expect(await listed(s, 'global')).toHaveLength(3);
    const line = await wipe(s, { wipe_phone_good: true }, DEV_TABLE);
    expect(line).toMatchObject({ cleared: 1, replaced: 2 });
    expect(await listed(s, 'de')).toBeUndefined();
    expect(await listed(s, 'fr')).toStrictEqual([idOf(3)]);
    expect(await listed(s, 'global')).toStrictEqual([idOf(3)]);
    // The index names the scopes that have a list now.
    expect(await s.store.readPreparedScopes(DATE)).toStrictEqual(['fr', 'global']);
  });

  it('wipe every phone-good coffee of everything, replace: no list of the day is left, and the index is empty', async () => {
    const s = build();
    await s.store.setHighlightQuality(idOf(1), 'good', src(1, 'de'), NOW, 'phones');
    await s.store.setHighlightQuality(idOf(2), 'good', src(2, 'fr'), NOW, 'phones');
    await job(s, {});
    const line = await wipe(s, { wipe_phone_good: true }, DEV_TABLE);
    expect(line).toMatchObject({ countries: 0, global: 0, replaced: 0, cleared: 3 });
    for (const scope of ['de', 'fr', 'global']) expect(await listed(s, scope), scope).toBeUndefined();
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
    expect(await s.store.readPreparedScopes(DATE)).toStrictEqual([]);
  });

  it('the scheduled run never clears: with no good coffee left it writes nothing and deletes nothing on dev', async () => {
    const s = build();
    await s.store.setHighlightQuality(idOf(1), 'good', src(1, 'de'), NOW, 'phones');
    await job(s, {});
    // The flag goes without the wipe's replace (the store alone), so only the scheduled run is tested here.
    await s.store.deletePhoneGoodFlags();
    const line = await job(s, {});
    expect(line).toMatchObject({ cleared: 0 });
    expect(await listed(s, 'de')).toHaveLength(1);
  });

  it('on prod a replace never deletes a list, even one whose coffees are gone', async () => {
    const s = build();
    await s.store.setHighlightQuality(idOf(1), 'good', src(1, 'de'), NOW, 'phones');
    await job(s, {});
    await s.store.deletePhoneGoodFlags();
    const line = await job(s, { replace: true }, PROD_TABLE);
    expect(line).toMatchObject({ cleared: 0 });
    expect(await listed(s, 'de')).toHaveLength(1);
  });
});
