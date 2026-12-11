// The Highlight without a prepared list (M7-T160; ADR 0095 addendum 2026-12-11), and the way back of a picture (M7-T160):
// - no prepared list for the day: the day's lists are built from the good flags, by the job's rule, once, with no CoffeeDB call;
// - no good flag at all: the answer is the look candidates marked look_unchecked, and no coffee is shown as checked (the old random
//   pick of ADR 0073 is gone from the answer);
// - the job's cap spent: the build still needs no call, and an uncached coffee is not served;
// - a cached coffee whose picture record is missing or expired is read again (the budget and the caller's cap respected; without
//   either the coffee is served without its picture id); a live record is not read again.
// Over the real store on the in-memory condition table and a made-up CoffeeDB behind a fake fetch. No test reaches CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService, GLOBAL_LIST_SCOPE } from '../../src/coffeedb/daily.ts';
import type { DailyLogLine, DailyOutcome, DailyPickStore } from '../../src/coffeedb/daily.ts';
import { buildDayListsIfMissing, pickHighlights } from '../../src/coffeedb/highlight.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { CoffeeDbLookupWithDaily } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import type { CoffeeDbLimits } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbCoffeeKey, coffeeDbPictureKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = '2026-12-07';
const TABLE = 'cupmark-test-main';
const USER = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));

/** Six coffees of six roasters, each with a picture, released one to six days ago (1 is the newest). */
const world = (): LotSpec[] => [1, 2, 3, 4, 5, 6].map((n) => ({ n, roaster: n, country: n === 3 || n === 4 ? 'FR' : n === 5 || n === 6 ? 'IT' : 'DE', daysAgo: n, picture: true }));

interface Setup {
  readonly table: ConditionTable;
  readonly store: CoffeeDbStore;
  readonly calls: URL[];
  readonly logs: DailyLogLine[];
  readonly clock: { now: number };
  readonly service: ReturnType<typeof createDailyService>;
  readonly lookup: CoffeeDbLookupWithDaily;
  readonly flag: (n: number, quality?: 'good' | 'poor', country?: string) => Promise<unknown>;
  readonly get: (asked?: string) => Promise<DailyOutcome>;
  readonly lots: LotSpec[];
}

function setup(lots: LotSpec[], options: { cap?: number; store?: (store: CoffeeDbStore) => DailyPickStore } = {}): Setup {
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
    ...(options.cap === undefined ? {} : { dailyJobCallCap: options.cap }),
  });
  const logs: DailyLogLine[] = [];
  const service = createDailyService({
    source: lookup.daily,
    store: options.store === undefined ? store : options.store(store),
    dailyOn: () => Promise.resolve(true),
    log: (line) => logs.push(line),
    logCandidates: () => undefined,
  });
  const flag = (n: number, quality: 'good' | 'poor' = 'good', country = 'de'): Promise<unknown> =>
    store.setHighlightQuality(idOf(n), quality, { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: country }, new Date(clock.now));
  const get = (asked?: string): Promise<DailyOutcome> => service.get(new Date(clock.now), asked === undefined ? undefined : { countryCode: asked });
  return { table, store, calls, logs, clock, service, lookup, flag, get, lots };
}

function okOf(outcome: DailyOutcome) {
  if (outcome.kind !== 'ok') throw new Error('expected an answer');
  return outcome;
}
const shownIds = (outcome: DailyOutcome): string[] => okOf(outcome).items.map((item) => item.coffee.catalogueCoffeeId);
/** The coffees shown as checked (a phone's look or the operator's flag), without the top-up. */
const checkedIds = (outcome: DailyOutcome): string[] => okOf(outcome).items.filter((item) => item.lookUnchecked !== true).map((item) => item.coffee.catalogueCoffeeId);
describe('no prepared list for the day: the day is built from the good flags (M7-T160)', () => {
  it('builds the list from the flags by the job\'s rule, one per roaster, and serves it checked', async () => {
    const s = setup(world());
    await s.flag(1);
    await s.flag(3, 'good', 'fr');
    await s.flag(5, 'good', 'it');
    const outcome = await s.get();
    const flags = [1, 3, 5].map((n) => ({ catalogueCoffeeId: idOf(n), roasterSlug: slugOf(n) }));
    expect(shownIds(outcome)).toStrictEqual(pickHighlights(flags, GLOBAL_LIST_SCOPE, DATE).map((f) => f.catalogueCoffeeId));
    expect(okOf(outcome).items.every((item) => item.lookUnchecked !== true)).toBe(true);
    expect(okOf(outcome).isDefaultList).toBe(true);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'built', picked: 3, shown: 3, dropped: 0 });
    expect((await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE))?.length).toBe(3);
  });

  it('building the day makes no CoffeeDB call; a second build the same day changes nothing', async () => {
    const s = setup(world());
    await s.flag(2);
    const now = new Date(s.clock.now);
    expect(await buildDayListsIfMissing(s.store, now)).toBe(true);
    expect(s.calls).toHaveLength(0);
    expect(await buildDayListsIfMissing(s.store, now)).toBe(false);
    expect(s.calls).toHaveLength(0);
  });

  it('the day\'s list stays as it was built; a flag set later the same day joins the shown list only as a fill (the list is short)', async () => {
    const s = setup(world());
    await s.flag(1);
    expect(checkedIds(await s.get())).toStrictEqual([idOf(1)]);
    await s.flag(4);
    expect(await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE)).toStrictEqual([expect.objectContaining({ catalogueCoffeeId: idOf(1) })]);
    // The list has one live coffee, so the other good flag fills it; the day's list itself is not changed.
    expect(checkedIds(await s.get())).toStrictEqual([idOf(1), idOf(4)]);
    // Two checked coffees, and the top-up adds one unchecked candidate to reach three.
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'prepared', shown: 3 });
  });

  it('a flag set after an empty first request fills the day: the next GET shows it checked', async () => {
    const s = setup(world());
    expect(checkedIds(await s.get())).toStrictEqual([]);
    expect(await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE)).toBeUndefined();
    await s.flag(2);
    expect(checkedIds(await s.get())).toStrictEqual([idOf(2)]);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'built' });
    expect(await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE)).toHaveLength(1);
  });

  it('a list the job already wrote is used as it is: no rebuild; a short list is filled from the other good flags', async () => {
    const s = setup(world());
    await s.flag(6);
    await s.store.setPreparedScopes(DATE, [GLOBAL_LIST_SCOPE]);
    await s.store.writePreparedList(GLOBAL_LIST_SCOPE, DATE, [{ catalogueCoffeeId: idOf(2), coffeeId: uuidOf(2), roasterSlug: slugOf(2) }], new Date(s.clock.now));
    expect(checkedIds(await s.get())).toStrictEqual([idOf(2), idOf(6)]);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'prepared' });
  });
});

describe('the shown list is live: dead coffees are dropped and the list is filled from the good flags (M7-T160)', () => {
  /** Makes a coffee not offered any more: CoffeeDB's record says so and the 24-hour cache is gone, so the next read asks again. */
  const withdraw = (s: Setup, n: number): void => {
    const spec = s.lots.find((lot) => lot.n === n);
    if (spec === undefined) throw new Error('no such lot');
    spec.available = false;
    const key = coffeeDbCoffeeKey(idOf(n));
    s.table.items.delete(`${key.pk}\u0000${key.sk}`);
  };

  it('a dead coffee of the list is left out and the list is filled from the other good flags, up to three', async () => {
    const s = setup(world());
    for (const n of [1, 2, 3, 4]) await s.flag(n);
    const first = checkedIds(await s.get());
    expect(first).toHaveLength(3);
    const dead = [1, 2, 3, 4].find((n) => idOf(n) === first[0]);
    if (dead === undefined) throw new Error('no such coffee');
    withdraw(s, dead);
    const after = checkedIds(await s.get());
    expect(after).toHaveLength(3);
    expect(after).not.toContain(idOf(dead));
    // The two live ones keep their order; the good flag that was waiting fills the end.
    expect(after.slice(0, 2)).toStrictEqual(first.slice(1));
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'prepared', dropped: 1, shown: 3 });
  });

  it('a country list whose coffees are all dead gives way to the global list', async () => {
    const s = setup(world());
    await s.flag(3, 'good', 'fr');
    await s.flag(1);
    await s.flag(2);
    expect(await s.get('fr')).toMatchObject({ kind: 'ok', countryCode: 'fr', isDefaultList: false });
    expect(await s.store.readPreparedList('fr', DATE)).toHaveLength(1);
    withdraw(s, 3);
    const answer = await s.get('fr');
    expect(okOf(answer).countryCode).toBeUndefined();
    expect(okOf(answer).isDefaultList).toBe(true);
    // The global list's live coffees, first; the rest of the list is the top-up (unchecked).
    expect(checkedIds(answer)).toStrictEqual([idOf(1), idOf(2)]);
  });
});

describe('no good flag at all: no checked coffee, only the look candidates (M7-T160)', () => {
  it('answers the newest coffees with a picture, all marked look_unchecked, and no random pick is stored', async () => {
    const s = setup(world());
    const outcome = await s.get();
    expect(okOf(outcome).items).toHaveLength(3);
    expect(okOf(outcome).items.every((item) => item.lookUnchecked === true)).toBe(true);
    // The newest three (released 1, 2 and 3 days ago), not a German random pick.
    expect(shownIds(outcome)).toStrictEqual([idOf(1), idOf(2), idOf(3)]);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'empty', shown: 3 });
    expect(s.table.keys('CDB#DAILY#')).toStrictEqual([]);
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
  });

  it('an empty day is not indexed: each request reads the flags again, and the candidates stay the same', async () => {
    const s = setup(world());
    const first = shownIds(await s.get());
    expect(await s.store.readPreparedScopes(DATE)).toBeUndefined();
    expect(shownIds(await s.get())).toStrictEqual(first);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'empty' });
  });

  it('a poor flag is not good: no checked coffee and the candidates skip the flagged coffee', async () => {
    const s = setup(world());
    await s.flag(1, 'poor');
    const outcome = await s.get();
    expect(okOf(outcome).items.every((item) => item.lookUnchecked === true)).toBe(true);
    expect(shownIds(outcome)).not.toContain(idOf(1));
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'empty' });
  });

  it('no coffee with a picture and no flag gives an empty 200, not an error', async () => {
    const s = setup(world().map((lot) => ({ ...lot, picture: false })));
    const outcome = await s.get();
    expect(outcome.kind).toBe('ok');
    expect(okOf(outcome).items).toStrictEqual([]);
  });

  it('a failed flag read serves no checked coffee: outcome build_failed, the error name logged, the request answers', async () => {
    const s = setup(world(), {
      store: (store) => {
        const denied = Object.assign(new Error('access denied for a table key'), { name: 'AccessDeniedException' });
        return new Proxy(store, {
          get: (target, key) => {
            if (key === 'listHighlightFlags') return () => Promise.reject(denied);
            const value: unknown = Reflect.get(target, key, target);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
          },
        });
      },
    });
    const outcome = await s.get();
    expect(outcome.kind).toBe('ok');
    expect(okOf(outcome).items).toStrictEqual([]);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'build_failed', error: 'AccessDeniedException' });
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
  });
});

describe('the job\'s cap and the budget (M7-T160)', () => {
  it('with the cap spent the build still makes no call, and an uncached coffee is not served: 503', async () => {
    const s = setup(world(), { cap: 0 });
    await s.flag(1);
    expect(await s.get()).toStrictEqual({ kind: 'unavailable' });
    expect(s.calls).toHaveLength(0);
    // The day's list was built from the flags (no call), and is there for the next request.
    expect(await s.store.readPreparedList(GLOBAL_LIST_SCOPE, DATE)).toHaveLength(1);
  });
});

describe('a cached coffee whose picture record is gone is read again (M7-T160)', () => {
  /** Lists the six coffees once, so each one has its way back and its 24-hour cache, as a request does. */
  const prime = async (s: Setup): Promise<void> => {
    await s.get();
  };
  const imageIdOf = async (s: Setup, n: number): Promise<string> => {
    const answer = await s.lookup.coffee(USER, idOf(n));
    if (answer.kind !== 'ok' || answer.value.imageId === undefined) throw new Error('expected a coffee with a picture');
    return answer.value.imageId;
  };
  const pictureKeyOf = (imageId: string): { pk: string; sk: string } => coffeeDbPictureKey(imageId);
  const coffeeCallsOf = (s: Setup, n: number): number => s.calls.filter((url) => url.pathname.endsWith(`/coffee-lots/${uuidOf(n)}`)).length;

  it('a missing picture record is read again: the coffee is fetched once more and its picture is live again', async () => {
    const s = setup(world());
    await prime(s);
    const imageId = await imageIdOf(s, 2);
    const before = coffeeCallsOf(s, 2);
    expect(await imageIdOf(s, 2)).toBe(imageId);
    expect(coffeeCallsOf(s, 2)).toBe(before);
    const key = pictureKeyOf(imageId);
    s.table.items.delete(`${key.pk}\u0000${key.sk}`);
    expect(await s.lookup.coffee(USER, idOf(2))).toMatchObject({ kind: 'ok', value: { imageId } });
    expect(coffeeCallsOf(s, 2)).toBe(before + 1);
    expect(s.table.get(key.pk, key.sk)).toBeDefined();
  });

  it('an expired picture record (the coffee\'s own cache still live) is read again too', async () => {
    const s = setup(world());
    await prime(s);
    const imageId = await imageIdOf(s, 3);
    const key = pictureKeyOf(imageId);
    const record = s.table.get(key.pk, key.sk);
    if (record === undefined) throw new Error('no picture record');
    s.table.put({ ...record, expires_at: 1 });
    const before = coffeeCallsOf(s, 3);
    expect(await s.lookup.coffee(USER, idOf(3))).toMatchObject({ kind: 'ok', value: { imageId } });
    expect(coffeeCallsOf(s, 3)).toBe(before + 1);
  });

  it('with the caller\'s cap spent the coffee is served without its dead picture id, and no call is made', async () => {
    const s = setup(world());
    await prime(s);
    const imageId = await imageIdOf(s, 4);
    const key = pictureKeyOf(imageId);
    s.table.items.delete(`${key.pk}\u0000${key.sk}`);
    const capped = createCoffeeDbLookup({
      store: s.store,
      daily: s.store,
      switchOn: () => Promise.resolve(true),
      apiKey: () => Promise.resolve(FAKE_KEY),
      fetch: () => Promise.reject(new Error('no call expected')),
      now: () => s.clock.now,
      log: () => undefined,
      limits: { hourlyBudget: 800, userDailyCap: 0 } satisfies CoffeeDbLimits,
    });
    const before = s.calls.length;
    const answer = await capped.coffee(USER, idOf(4));
    expect(answer).toMatchObject({ kind: 'ok', value: { catalogueCoffeeId: idOf(4) } });
    if (answer.kind !== 'ok') throw new Error('expected a coffee');
    expect(answer.value.imageId).toBeUndefined();
    expect(s.calls.length).toBe(before);
  });

  it('a live picture record is not read again: no call for a coffee whose picture is there', async () => {
    const s = setup(world());
    await prime(s);
    await imageIdOf(s, 5);
    const before = s.calls.length;
    await imageIdOf(s, 5);
    expect(s.calls.length).toBe(before);
  });

  it('the daily list reads a listed coffee again when its picture record is gone', async () => {
    const s = setup(world());
    await s.flag(2);
    expect(checkedIds(await s.get())).toStrictEqual([idOf(2)]);
    const imageId = await imageIdOf(s, 2);
    const key = pictureKeyOf(imageId);
    s.table.items.delete(`${key.pk}\u0000${key.sk}`);
    const before = coffeeCallsOf(s, 2);
    expect(checkedIds(await s.get())).toStrictEqual([idOf(2)]);
    expect(coffeeCallsOf(s, 2)).toBe(before + 1);
    expect(s.table.get(key.pk, key.sk)).toBeDefined();
  });
});
