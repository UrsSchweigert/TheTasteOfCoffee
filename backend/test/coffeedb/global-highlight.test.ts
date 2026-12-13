// The global Highlight (M7-T153; ADR 0095 addendum): look candidates of every country, the global
// list of the job (one per roaster, the same FNV-1a rule, seed `cupmark-highlight|global|<date>|<id>`),
// the default list of GET /catalogue_daily (global, not Germany), the country list that wins when
// present, the fallback to the global list, the job's replace of the global list, a phone's report on
// a non-German coffee storing its country, and the German pick staying as it was. Over the real store
// on the in-memory condition table and a made-up CoffeeDB. No test reaches CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService, GLOBAL_LIST_SCOPE } from '../../src/coffeedb/daily.ts';
import { highlightSeedText, pickHighlights, runHighlightJob } from '../../src/coffeedb/highlight.ts';
import { catalogueCoffeeId, countryId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, entitled, harness } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, germanLots, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = '2026-12-07';
const NOW = new Date(T0);
const TABLE = 'cupmark-test-main';
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const path = (n: number): string => `/catalogue_coffees/${idOf(n)}/look_result`;

interface Flag {
  readonly n: number;
  readonly quality?: 'good' | 'poor';
  /** The roaster's country; null for a flag without one. */
  readonly country?: string | null;
  /** The roaster's slug number (default: the coffee's own number). */
  readonly roaster?: number;
}

function build(lots: LotSpec[]) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: TABLE, now: () => new Date(clock.now) });
  const calls: URL[] = [];
  const respond = respondWith(newWorld(lots));
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    calls.push(url);
    return Promise.resolve(respond(url));
  };
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: () => undefined,
    limits: DEFAULT_LIMITS,
  });
  const daily = createDailyService({ source: lookup.daily, store, dailyOn: () => Promise.resolve(true), log: () => undefined });
  const h = harness({
    store: entitled(new FakeStore(), ALICE_SUB),
    now: () => new Date(clock.now),
    daily,
    lookReports: store,
    coffeeDb: { lookup, kept: store, picturesOn: () => Promise.resolve(true) },
  });
  const flag = (f: Flag): Promise<unknown> =>
    store.setHighlightQuality(
      idOf(f.n),
      f.quality ?? 'good',
      { coffeeId: uuidOf(f.n), roasterSlug: slugOf(f.roaster ?? f.n), countryCode: f.country === null ? undefined : (f.country ?? 'de') },
      new Date(clock.now),
    );
  const get = async (query?: string) => {
    const response = await h.call('GET', '/catalogue_daily', query === undefined ? {} : { query });
    expect(response.status).toBe(200);
    return CatalogueDailySchema.parse(response.body);
  };
  const job = (replace?: boolean) => runHighlightJob({ store, now: NOW, ...(replace === undefined ? {} : { replace }), log: () => undefined });
  const listOf = async (scope: string): Promise<string[]> => ((await store.readPreparedList(scope, DATE)) ?? []).map((e) => e.catalogueCoffeeId);
  return { table, clock, store, h, calls, flag, get, job, listOf };
}

/** The coffees of today's list, as their catalogue ids in the order shown. */
const shownIds = (body: ReturnType<typeof CatalogueDailySchema.parse>): string[] => body.coffees.map((c) => c.coffee.catalogue_coffee_id);

/** Coffees of several countries with a picture, all released a few days ago (the newest first by their numbers). */
const world = (): LotSpec[] => [
  { n: 1, roaster: 1, country: 'DE', daysAgo: 1, picture: true },
  { n: 2, roaster: 2, country: 'DE', daysAgo: 2, picture: true },
  { n: 3, roaster: 3, country: 'FR', daysAgo: 3, picture: true },
  { n: 4, roaster: 3, country: 'FR', daysAgo: 4, picture: true },
  { n: 5, roaster: 5, country: 'IT', daysAgo: 5, picture: true },
  { n: 6, roaster: 6, country: 'IT', daysAgo: 6, picture: true },
];

describe('look candidates of every country (M7-T153)', () => {
  it('a French, an Italian and a German coffee are all candidates, newest first, ties by id', async () => {
    const lots = world();
    const s = build(lots);
    const body = await s.get('look_limit=100');
    const expected = lots.map((l) => ({ id: idOf(l.n), days: l.daysAgo ?? 3 })).sort((a, b) => a.days - b.days || (a.id < b.id ? -1 : 1)).map((c) => c.id);
    expect((body.look_candidates ?? []).map((c) => c.catalogue_coffee_id)).toStrictEqual(expected);
  });

  it('a flagged coffee of any country is no candidate, and the limit counts the rest', async () => {
    const s = build(world());
    await s.flag({ n: 3, quality: 'poor', country: 'fr', roaster: 3 });
    await s.flag({ n: 5, quality: 'good', country: 'it', roaster: 5 });
    const body = await s.get('look_limit=2');
    const ids = (body.look_candidates ?? []).map((c) => c.catalogue_coffee_id);
    expect(ids).toStrictEqual([idOf(1), idOf(2)]);
    expect(ids).not.toContain(idOf(3));
    expect(ids).not.toContain(idOf(5));
  });

  it('a look_limit of 1 to 100 still applies across countries', async () => {
    const s = build(world());
    expect((await s.get('look_limit=4')).look_candidates).toHaveLength(4);
    expect((await s.get()).look_candidates).toHaveLength(6);
  });

  it('reads the same pages as before: no German filter adds no source page', async () => {
    const s = build(world());
    await s.get('look_limit=100');
    const pages = s.calls.filter((url) => url.pathname.endsWith('/coffee-lots')).map((url) => url.searchParams.get('offset'));
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages.length).toBeLessThanOrEqual(5);
  });
});

describe('the global list of the job (M7-T153)', () => {
  it('is built from the good coffees of every country, one per roaster, by the global seed', async () => {
    const s = build([]);
    await s.flag({ n: 1, country: 'de', roaster: 1 });
    await s.flag({ n: 2, country: 'de', roaster: 2 });
    await s.flag({ n: 3, country: 'fr', roaster: 3 });
    await s.flag({ n: 4, country: 'fr', roaster: 3 }); // the same roaster as coffee 3: one of the two
    await s.flag({ n: 5, country: 'it', roaster: 5 });
    await s.flag({ n: 6, quality: 'poor', country: 'it', roaster: 6 });
    await s.flag({ n: 7, country: null, roaster: 7 }); // no country known: it still counts for the global list
    const line = await s.job();
    expect(line).toMatchObject({ good: 6, countries: 3, global: 1, written: 4, existing: 0 });
    const good = (await s.store.listHighlightFlags()).filter((f) => f.quality === 'good');
    const expected = pickHighlights(good, GLOBAL_LIST_SCOPE, DATE).map((f) => f.catalogueCoffeeId);
    expect(expected).toHaveLength(3);
    expect(await s.listOf('global')).toStrictEqual(expected);
    // No poor coffee, and one coffee per roaster.
    expect(expected).not.toContain(idOf(6));
    const roasters = (await s.store.listHighlightFlags()).filter((f) => expected.includes(f.catalogueCoffeeId)).map((f) => f.roasterSlug);
    expect(new Set(roasters).size).toBe(roasters.length);
  });

  it('keys the global list under the global scope, and seeds it with cupmark-highlight|global|<date>|<id>', async () => {
    expect(highlightSeedText(GLOBAL_LIST_SCOPE, DATE, idOf(1))).toBe(`cupmark-highlight|global|${DATE}|${idOf(1)}`);
    const s = build([]);
    await s.flag({ n: 1 });
    await s.job();
    const keys = s.table.keys('CDB#HIGHLIGHTLIST').map((key) => key.split(' | ')[0]);
    expect(keys).toContain(`CDB#HIGHLIGHTLIST#global#${DATE}`);
    expect(keys.every((key) => /^CDB#HIGHLIGHTLIST#(?:[a-z]{2}|global)#/.test(key ?? ''))).toBe(true);
  });

  it('a second run on the same day changes nothing, the global list included', async () => {
    const s = build([]);
    for (let n = 1; n <= 4; n += 1) await s.flag({ n, country: n % 2 === 0 ? 'fr' : 'de' });
    await s.job();
    const before = JSON.stringify([...s.table.items.entries()]);
    const again = await s.job();
    expect(again).toMatchObject({ written: 0, existing: 3 });
    expect(JSON.stringify([...s.table.items.entries()])).toBe(before);
  });

  it('no good coffee at all: no global list and no country list', async () => {
    const s = build([]);
    await s.flag({ n: 1, quality: 'poor' });
    expect(await s.job()).toMatchObject({ countries: 0, global: 0, written: 0 });
    expect(await s.listOf('global')).toStrictEqual([]);
  });

  it('replace on dev overwrites the global list with the day\'s rule (M7-T151 for the global list)', async () => {
    const s = build([]);
    for (let n = 1; n <= 3; n += 1) await s.flag({ n, country: 'de' });
    await s.job();
    const stale = [{ catalogueCoffeeId: idOf(9), coffeeId: uuidOf(9), roasterSlug: slugOf(9) }];
    await s.store.replacePreparedList(GLOBAL_LIST_SCOPE, DATE, stale, NOW);
    expect(await s.listOf('global')).toStrictEqual([idOf(9)]);
    await s.flag({ n: 4, country: 'it' });
    const line = await s.job(true);
    // The German and the Italian list, and the global list.
    expect(line).toMatchObject({ countries: 2, global: 1, replaced: 3 });
    const good = (await s.store.listHighlightFlags()).filter((f) => f.quality === 'good');
    expect(await s.listOf('global')).toStrictEqual(pickHighlights(good, GLOBAL_LIST_SCOPE, DATE).map((f) => f.catalogueCoffeeId));
  });
});

describe('GET /catalogue_daily: the default list is global (M7-T153)', () => {
  it('no country asked gives the global list, with no country_id and is_default_list true', async () => {
    const s = build(world());
    // Two German and one French coffee: distinct roasters, so the global list can hold all three.
    await s.flag({ n: 1, country: 'de' });
    await s.flag({ n: 2, country: 'de' });
    await s.flag({ n: 3, country: 'fr' });
    await s.job();
    const body = await s.get();
    expect(body).not.toHaveProperty('country_id');
    expect(body.is_default_list).toBe(true);
    expect(shownIds(body)).toStrictEqual(await s.listOf('global'));
  });

  it('a country with its own list gets that list, and only that one, even when the global list is there', async () => {
    const s = build(world());
    await s.flag({ n: 1, country: 'de' });
    await s.flag({ n: 2, country: 'de' });
    await s.flag({ n: 3, country: 'fr' });
    await s.job();
    const fr = await s.get(`country_id=${countryId('fr')}`);
    expect(fr).toMatchObject({ country_id: countryId('fr'), is_default_list: false });
    // The French list's coffee comes first; the short list is then filled from the other good flags.
    expect(shownIds(fr)[0]).toBe((await s.listOf('fr'))[0]);
    expect(shownIds(fr).length).toBeGreaterThan(1);
  });

  it('a country with no good coffee falls back to the global list, not to Germany', async () => {
    const s = build(world());
    await s.flag({ n: 1, country: 'de' });
    await s.flag({ n: 2, country: 'de' });
    await s.flag({ n: 3, country: 'fr' });
    await s.job();
    // Italy has no list; the global list holds the French coffee, which no German list has.
    const jp = await s.get(`country_id=${countryId('it')}`);
    expect(jp).toMatchObject({ is_default_list: true });
    expect(jp).not.toHaveProperty('country_id');
    expect(shownIds(jp)).toStrictEqual(await s.listOf('global'));
    expect(shownIds(jp)).toContain(idOf(3));
    expect(await s.listOf('de')).not.toContain(idOf(3));
  });
});

describe('a phone\'s report on a non-German coffee (M7-T153)', () => {
  it('stores the coffee\'s country, so the job lists it under its country and in the global list', async () => {
    const s = build(world());
    // The candidates read the newest pages: the French and Italian coffees are seeded with their roasters' countries.
    const body = await s.get('look_limit=100');
    expect(body.look_candidates?.map((c) => c.catalogue_coffee_id)).toContain(idOf(3));
    const report = await s.h.call('PUT', path(3), { sub: ALICE_SUB, json: { result: 'good' } });
    expect(report.status).toBe(204);
    expect((await s.store.readHighlightFlag(idOf(3)))?.countryCode).toBe('fr');
    const italian = await s.h.call('PUT', path(5), { sub: ALICE_SUB, json: { result: 'good' } });
    expect(italian.status).toBe(204);
    // Today's lists were fixed at the first good report (write-once); the next day's job lists both coffees.
    expect(await s.listOf('fr')).toStrictEqual([idOf(3)]);
    await runHighlightJob({ store: s.store, now: new Date(NOW.getTime() + 24 * 3600 * 1000), log: () => undefined });
    const tomorrow = '2026-12-08';
    const listOf = async (scope: string) => ((await s.store.readPreparedList(scope, tomorrow)) ?? []).map((e) => e.catalogueCoffeeId);
    expect(await listOf('fr')).toStrictEqual([idOf(3)]);
    expect(await listOf('it')).toStrictEqual([idOf(5)]);
    expect(await listOf('global')).toStrictEqual(pickHighlights((await s.store.listHighlightFlags()).filter((f) => f.quality === 'good'), GLOBAL_LIST_SCOPE, tomorrow).map((f) => f.catalogueCoffeeId));
  });

  it('a good report on a day with no list builds the day\'s lists at once, with no GET needed (M7-T160)', async () => {
    const s = build(world());
    expect(await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE)).toBeUndefined();
    // The coffee must be known to the server first (a listing or a read does that).
    await s.get('look_limit=100');
    const report = await s.h.call('PUT', path(2), { sub: ALICE_SUB, json: { result: 'good' } });
    expect(report.status).toBe(204);
    expect(await s.listOf('global')).toStrictEqual([idOf(2)]);
    // A poor report builds nothing new and changes nothing.
    const poor = await s.h.call('PUT', path(4), { sub: ALICE_SUB, json: { result: 'poor' } });
    expect(poor.status).toBe(204);
    expect(await s.listOf('global')).toStrictEqual([idOf(2)]);
  });
});

describe('no German random pick of ADR 0073 any more (M7-T160)', () => {
  it('with no good flag the answer has no checked coffee, whatever lots of France and Italy there are', async () => {
    const german = germanLots(12, 1, { picture: true });
    const mixed = [...german, { n: 90, country: 'FR', daysAgo: 0, picture: true }, { n: 91, country: 'IT', daysAgo: 0, picture: true }];
    const plain = build(german);
    const withOthers = build(mixed);
    const a = await plain.get();
    const b = await withOthers.get();
    for (const body of [a, b]) {
      expect(body.coffees.every((c) => c.look_unchecked === true)).toBe(true);
    }
    expect(await withOthers.store.readDailyPick('de', DATE)).toBeUndefined();
    expect(await plain.store.readDailyPick('de', DATE)).toBeUndefined();
  });
});
