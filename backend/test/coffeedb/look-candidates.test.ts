// The look candidates of GET /catalogue_daily (M7-T150; ADR 0095 addendum): the
// older coffees fill up behind today's new ones, the look_limit query (1 to 300
// since M7-T162, default 30), the order, no flagged coffee and no duplicate, the source calls
// (at most one per page a day, cached), and the 400s of the query. Over the real
// store on the in-memory condition table and a made-up CoffeeDB. No test reaches
// CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, entitled, harness } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, germanLots, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));

interface Setup {
  readonly h: ReturnType<typeof harness>;
  readonly store: CoffeeDbStore;
  readonly calls: URL[];
  readonly daily200: (query?: string) => Promise<ReturnType<typeof CatalogueDailySchema.parse>>;
}

function setup(lots: LotSpec[]): Setup {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const respond = respondWith(newWorld(lots));
  const calls: URL[] = [];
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
  const daily200 = async (query?: string) => {
    const response = await h.call('GET', '/catalogue_daily', query === undefined ? {} : { query });
    expect(response.status).toBe(200);
    return CatalogueDailySchema.parse(response.body);
  };
  return { h, store, calls, daily200 };
}

/**
 * The expected candidates by a plain rule, written apart from the code: the lots with a picture and no
 * flag, newest release first (a lower `daysAgo` is newer), ties by our id, the first `limit`.
 */
function expected(lots: readonly LotSpec[], limit: number, flagged: ReadonlySet<number> = new Set()): string[] {
  return lots
    .filter((lot) => lot.picture === true && lot.available !== false && !flagged.has(lot.n))
    .map((lot) => ({ id: idOf(lot.n), daysAgo: lot.daysAgo ?? 3 }))
    .sort((a, b) => a.daysAgo - b.daysAgo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, limit)
    .map((c) => c.id);
}

const ids = (body: ReturnType<typeof CatalogueDailySchema.parse>): string[] => (body.look_candidates ?? []).map((c) => c.catalogue_coffee_id);

// Today's new coffees (released today, daysAgo 0), then older ones with a picture, a German roaster each.
const todaysNew = (count: number): LotSpec[] => Array.from({ length: count }, (_, i) => ({ n: 1 + i, daysAgo: 0, picture: true }));
const older = (count: number, from: number): LotSpec[] => Array.from({ length: count }, (_, i) => ({ n: from + i, daysAgo: 30 + i, picture: true }));

describe('GET /catalogue_daily: the look candidates reach back to older coffees (M7-T150)', () => {
  it('keeps the default of 30 when no look_limit is sent, newest first, today\'s new ones before the older ones', async () => {
    const lots = [...todaysNew(10), ...older(40, 11)];
    const s = setup(lots);
    const body = await s.daily200();
    expect(ids(body)).toHaveLength(30);
    expect(ids(body)).toStrictEqual(expected(lots, 30));
    // The first ten are today's new ones (released the same day, so in id order), then the older ones from the newest down.
    expect(new Set(ids(body).slice(0, 10))).toStrictEqual(new Set(todaysNew(10).map((l) => idOf(l.n))));
    expect(ids(body).slice(10)).toStrictEqual(older(20, 11).map((l) => idOf(l.n)));
    expect(new Set(ids(body)).size).toBe(30);
  });

  it('fills up with older coffees only when today\'s new ones are fewer than the limit', async () => {
    const s = setup([...todaysNew(3), ...older(5, 10)]);
    const body = await s.daily200();
    expect(ids(body)).toStrictEqual(expected([...todaysNew(3), ...older(5, 10)], 30));
    expect(ids(body)).toHaveLength(8);
  });

  it('gives no older coffee without a picture, nor an offered-no-more one', async () => {
    const lots: LotSpec[] = [...todaysNew(2), { n: 50, daysAgo: 60, picture: false }, { n: 51, daysAgo: 61, picture: true, available: false }, { n: 52, daysAgo: 62, picture: true }];
    const s = setup(lots);
    const body = await s.daily200();
    expect(ids(body)).toStrictEqual(expected(lots, 30));
    expect(ids(body)).toHaveLength(3);
    expect(ids(body)).toContain(idOf(52));
    expect(ids(body)).not.toContain(idOf(50));
    expect(ids(body)).not.toContain(idOf(51));
  });
});

describe('GET /catalogue_daily: look_limit (M7-T150)', () => {
  it('asks for up to 100 candidates; a coffee past the first 40 German lots is reached', async () => {
    const lots = germanLots(120, 1, { picture: true });
    const s = setup(lots);
    const body = await s.daily200('look_limit=100');
    expect(ids(body)).toHaveLength(100);
    expect(ids(body)).toStrictEqual(expected(lots, 100));
    expect(new Set(ids(body)).size).toBe(100);
    // The same caller asking again gets the same list.
    expect(ids(await s.daily200('look_limit=100'))).toStrictEqual(ids(body));
  });

  it('gives exactly the asked number, and one with look_limit=1', async () => {
    const lots = germanLots(60, 1, { picture: true });
    const s = setup(lots);
    expect(ids(await s.daily200('look_limit=45'))).toHaveLength(45);
    expect(ids(await s.daily200('look_limit=1'))).toStrictEqual(expected(lots, 1));
  });

  it('gives up to 300 candidates, the pool of 1,000 lots reached past the second page (M7-T162)', async () => {
    const lots = germanLots(320, 1, { picture: true });
    const s = setup(lots);
    const body = await s.daily200('look_limit=300');
    expect(ids(body)).toHaveLength(300);
    expect(ids(body)).toStrictEqual(expected(lots, 300));
    expect(new Set(ids(body)).size).toBe(300);
    // One more than the ceiling is a 400; 300 itself is not.
    expect((await s.h.call('GET', '/catalogue_daily', { query: 'look_limit=301' })).status).toBe(400);
  });

  it('answers 400 for 0, 301, a non-number, a fraction, an empty value, a repeat, and an unknown query', async () => {
    const s = setup(germanLots(5, 1, { picture: true }));
    for (const query of ['look_limit=0', 'look_limit=301', 'look_limit=abc', 'look_limit=1.5', 'look_limit=', 'look_limit=10&look_limit=20', 'look_limit=-3', 'look_limit=1000', 'look_limits=10']) {
      const response = await s.h.call('GET', '/catalogue_daily', { query });
      expect(response.status, query).toBe(400);
      expect(response.result.body, query).toBeUndefined();
    }
    // The country stays a query of its own, next to look_limit.
    expect((await s.h.call('GET', '/catalogue_daily', { query: 'look_limit=5&country_id=x' })).status).toBe(400);
  });
});

describe('look candidates: order, flagged coffees and source calls (M7-T150)', () => {
  it('never lists a flagged coffee, good or poor, and never one twice', async () => {
    const lots = germanLots(120, 1, { picture: true });
    const s = setup(lots);
    const flagged = new Set([1, 2, 3, 7, 60]);
    for (const n of flagged) {
      await s.store.setHighlightQuality(idOf(n), n % 2 === 0 ? 'good' : 'poor', { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'de' }, new Date(T0));
    }
    const body = await s.daily200('look_limit=100');
    expect(ids(body)).toHaveLength(100);
    expect(new Set(ids(body)).size).toBe(100);
    for (const n of flagged) expect(ids(body)).not.toContain(idOf(n));
    expect(ids(body)).toStrictEqual(expected(lots, 100, flagged));
  });

  it('a flagged coffee does not shorten the default list: the next newest unflagged one takes its place', async () => {
    const lots = [...todaysNew(4), ...older(40, 5)];
    const s = setup(lots);
    await s.store.setHighlightQuality(idOf(2), 'poor', { coffeeId: uuidOf(2), roasterSlug: slugOf(2), countryCode: 'de' }, new Date(T0));
    const body = await s.daily200();
    expect(ids(body)).toHaveLength(30);
    expect(ids(body)).not.toContain(idOf(2));
    expect(ids(body)).toStrictEqual(expected(lots, 30, new Set([2])));
  });

  it('takes candidates of every country (M7-T153): French lots on the first page are candidates, and each page is read once a day', async () => {
    // 200 French lots on the first page (the newest), then 60 German ones on the second.
    const french: LotSpec[] = Array.from({ length: 200 }, (_, i) => ({ n: 1000 + i, daysAgo: 1, picture: true, country: 'FR' }));
    const german = Array.from({ length: 60 }, (_, i) => ({ n: 2000 + i, daysAgo: 5, picture: true }));
    const lots = [...french, ...german];
    const s = setup(lots);
    const body = await s.daily200('look_limit=100');
    expect(ids(body)).toHaveLength(100);
    expect(ids(body)).toStrictEqual(expected(lots, 100));
    expect(ids(body).every((id) => french.some((lot) => idOf(lot.n) === id))).toBe(true);
    const listed = s.calls.filter((url) => url.pathname.endsWith('/coffee-lots'));
    const pages = listed.map((url) => Number(url.searchParams.get('offset')));
    expect(new Set(pages).size).toBe(pages.length);
    const before = s.calls.length;
    await s.daily200('look_limit=100');
    expect(s.calls.slice(before).filter((url) => url.pathname.endsWith('/coffee-lots'))).toHaveLength(0);
  });

  it('reaches the older German coffees behind the French ones, newest first across countries', async () => {
    const french: LotSpec[] = Array.from({ length: 70 }, (_, i) => ({ n: 1000 + i, daysAgo: 1, picture: true, country: 'FR' }));
    const german: LotSpec[] = Array.from({ length: 40 }, (_, i) => ({ n: 2000 + i, daysAgo: 10 + i, picture: true }));
    const lots = [...french, ...german];
    const s = setup(lots);
    const body = await s.daily200('look_limit=100');
    expect(ids(body)).toHaveLength(100);
    expect(ids(body)).toStrictEqual(expected(lots, 100));
    expect(ids(body).slice(0, 70)).toStrictEqual(french.map((lot) => idOf(lot.n)).sort());
  });

  it('makes at most five source calls a day for the candidates, however many are asked for', async () => {
    const lots = germanLots(1000, 1, { picture: true });
    const s = setup(lots);
    const body = await s.daily200('look_limit=100');
    expect(ids(body)).toHaveLength(100);
    expect(ids(body)).toStrictEqual(expected(lots, 100));
    const listed = s.calls.filter((url) => url.pathname.endsWith('/coffee-lots'));
    expect(listed.length).toBeLessThanOrEqual(5);
    // The second request, and a request with the default limit, read the day's pages from the cache.
    const before = s.calls.length;
    await s.daily200();
    await s.daily200('look_limit=100');
    expect(s.calls.slice(before).filter((url) => url.pathname.endsWith('/coffee-lots'))).toHaveLength(0);
  });

  it('an empty pool gives no candidates and no error', async () => {
    const s = setup([]);
    expect((await s.daily200('look_limit=100')).look_candidates).toBeUndefined();
  });

  it('keeps the day\'s three coffees as before: the look limit does not change the list shown', async () => {
    const lots = germanLots(40, 1, { picture: true });
    const plain = setup(lots);
    const asked = setup(lots);
    const a = await plain.daily200();
    const b = await asked.daily200('look_limit=100');
    expect(b.coffees.map((c) => c.coffee.catalogue_coffee_id)).toStrictEqual(a.coffees.map((c) => c.coffee.catalogue_coffee_id));
    expect(b.coffees).toHaveLength(3);
  });
});
