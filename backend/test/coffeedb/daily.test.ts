// The daily pick (M7-T100; ADR 0073): the pure parts (seed, weekly slot, order
// of choice) and the service over the real lookup, the real CoffeeDB store and
// the in-memory condition table, with a made-up CoffeeDB behind a fake fetch.
// No test reaches CoffeeDB or AWS; every record is made up.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import {
  DAILY_COUNTRY,
  FRESH_DAYS,
  GERMAN_LOT_TARGET,
  createDailyService,
  dayNumber,
  fnv1a,
  isGermanByLotRoaster,
  isGermanBySlugSet,
  mulberry32,
  pickDaily,
  seedText,
  weeklySlot,
} from '../../src/coffeedb/daily.ts';
import type { DailyLogLine, DailyOutcome, DailyService } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId, pictureId, roasterId } from '../../src/coffeedb/ids.ts';
import { DAILY_JOB_CALL_CAP, DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { DailyLot } from '../../src/coffeedb/lookup.ts';
import type { PictureService } from '../../src/pictures/service.ts';
import { CoffeeDbStore, DAILY_PICK_ATTRIBUTES } from '../../src/repository/coffeedb-store.ts';
import type { CoffeeDbLimits } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbCoffeeKey, coffeeDbDailyJobKey, coffeeDbDailyPickKey, coffeeDbHourBudgetKey, coffeeDbRoasterKey } from '../../src/repository/keys.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { DAY, T0, germanLots, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec, World } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = '2026-12-07';
const END_OF_DAY = Date.parse('2026-12-08T00:00:00.000Z');

// ---- pure: the pick ----

let counter = 0;
function lot(fields: Partial<DailyLot> & { roaster?: string; n?: number } = {}): DailyLot {
  counter += 1;
  const n = fields.n ?? counter;
  const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    catalogueCoffeeId: catalogueCoffeeId(uuid),
    coffeeId: uuid,
    roasterSlug: fields.roaster ?? `roaster-${String(n)}`,
    roasterCountryCode: 'de',
    releasedAtMs: Date.parse(DATE) - 2 * DAY,
    offered: true,
    imageId: undefined,
    fetchedAt: new Date(T0),
    source: { coffee: { id: uuid } as never, releasedAtMs: undefined, roasterCountryCode: 'de' },
    ...fields,
  };
}
const ids = (lots: readonly DailyLot[]): string[] => lots.map((l) => l.catalogueCoffeeId);
const pool = (count: number, from = 1000): DailyLot[] => Array.from({ length: count }, (_, i) => lot({ n: from + i }));

describe('the seeded generator', () => {
  it('fnv1a and mulberry32 are fixed functions', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
    const a = mulberry32(42);
    const b = mulberry32(42);
    const first = [a(), a(), a()];
    expect(first).toStrictEqual([b(), b(), b()]);
    for (const value of first) expect(value >= 0 && value < 1).toBe(true);
    expect(mulberry32(43)()).not.toBe(first[0]);
  });

  it('the seed text is cupmark-daily|<country>|<date>; day numbers count from 1970-01-01', () => {
    expect(seedText('de', DATE)).toBe('cupmark-daily|de|2026-12-07');
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(dayNumber('1970-01-08')).toBe(7);
    expect(dayNumber(DATE)).toBe(20794);
  });

  it('the weekly slot is hash(id) mod 7 and covers all seven values', () => {
    const slots = new Set(pool(200).map((l) => weeklySlot(l.catalogueCoffeeId)));
    expect([...slots].sort()).toStrictEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('pickDaily', () => {
  it('gives the same three for the same date and pool, whatever the order of the pool, and other ones for another date', () => {
    const candidates = pool(60);
    const first = pickDaily(candidates, 'de', DATE);
    expect(first).toHaveLength(3);
    expect(ids(pickDaily(candidates, 'de', DATE))).toStrictEqual(ids(first));
    expect(ids(pickDaily([...candidates].reverse(), 'de', DATE))).toStrictEqual(ids(first));
    const days = new Set(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => ids(pickDaily(candidates, 'de', d)).join()));
    expect(days.has(ids(first).join())).toBe(false);
    expect(days.size).toBeGreaterThan(1);
    // Another country is another seed.
    expect(ids(pickDaily(candidates, 'at', DATE))).not.toStrictEqual(ids(first));
  });

  it('takes one coffee per roaster', () => {
    const candidates = [...pool(30).map((l) => ({ ...l, roasterSlug: `roaster-${l.coffeeId.slice(-1)}` })), ...pool(3, 5000)];
    for (const date of ['2026-12-07', '2026-12-08', '2026-12-09']) {
      const picked = pickDaily(candidates, 'de', date);
      expect(new Set(picked.map((l) => l.roasterSlug)).size).toBe(picked.length);
    }
    const oneRoaster = pickDaily(pool(10).map((l) => ({ ...l, roasterSlug: 'only' })), 'de', DATE);
    expect(oneRoaster).toHaveLength(1);
  });

  it('puts coffees with a picture first', () => {
    const withPicture = pool(3, 100).map((l) => ({ ...l, imageId: pictureId(`https://images.example/${l.coffeeId}.jpg`) }));
    const picked = pickDaily([...pool(40, 200), ...withPicture], 'de', DATE);
    expect(ids(picked).sort()).toStrictEqual(ids(withPicture).sort());
    // With only two pictures the third is one without.
    const two = pickDaily([...pool(40, 200), ...withPicture.slice(0, 2)], 'de', DATE);
    expect(two.filter((l) => l.imageId !== undefined)).toHaveLength(2);
    expect(two).toHaveLength(3);
  });

  it('prefers the coffees whose weekly slot is today, then falls back to others', () => {
    const slot = dayNumber(DATE) % 7;
    const candidates = pool(70);
    const today = candidates.filter((l) => weeklySlot(l.catalogueCoffeeId) === slot);
    expect(today.length).toBeGreaterThanOrEqual(3);
    for (const date of [DATE, '2026-12-08', '2026-12-09']) {
      const wanted = dayNumber(date) % 7;
      for (const picked of pickDaily(candidates, 'de', date)) expect(weeklySlot(picked.catalogueCoffeeId)).toBe(wanted);
    }
    // Too few of today's slot: the rest come from the other slots (the walk ends, never loops).
    const few = [...today.slice(0, 1), ...candidates.filter((l) => weeklySlot(l.catalogueCoffeeId) !== slot).slice(0, 10)];
    const picked = pickDaily(few, 'de', DATE);
    expect(picked).toHaveLength(3);
    expect(ids(picked)).toContain(today[0]?.catalogueCoffeeId);
  });

  it('uses fresh coffees (released within 30 days) before older ones, and fills with the newest', () => {
    const start = Date.parse(DATE);
    const fresh = pool(2, 100).map((l) => ({ ...l, releasedAtMs: start - (FRESH_DAYS - 1) * DAY }));
    const oldNewer = lot({ n: 300, releasedAtMs: start - (FRESH_DAYS + 5) * DAY });
    const oldOlder = lot({ n: 301, releasedAtMs: start - 400 * DAY });
    const noDate = lot({ n: 302, releasedAtMs: undefined });
    const picked = pickDaily([oldOlder, noDate, ...fresh, oldNewer], 'de', DATE);
    expect(ids(picked).slice(0, 2).sort()).toStrictEqual(ids(fresh).sort());
    expect(ids(picked)[2]).toBe(oldNewer.catalogueCoffeeId);
    // Just outside the window is not fresh; a coffee with no release time is the last fill.
    expect(ids(pickDaily([noDate, oldOlder], 'de', DATE))).toStrictEqual([oldOlder.catalogueCoffeeId, noDate.catalogueCoffeeId]);
  });

  it('gives fewer than three, or none, without failing; a repeated coffee counts once', () => {
    const two = pool(2);
    expect(pickDaily(two, 'de', DATE)).toHaveLength(2);
    expect(pickDaily([], 'de', DATE)).toStrictEqual([]);
    const l = lot();
    expect(pickDaily([l, l, l], 'de', DATE)).toHaveLength(1);
  });

  it('knows a German lot by its roaster, or by the cached slug set (the fallback)', () => {
    expect(isGermanByLotRoaster({ roasterCountryCode: 'de' })).toBe(true);
    expect(isGermanByLotRoaster({ roasterCountryCode: 'fr' })).toBe(false);
    expect(isGermanByLotRoaster({ roasterCountryCode: undefined })).toBe(false);
    expect(isGermanBySlugSet({ roasterSlug: 'a' }, new Set(['a']))).toBe(true);
    expect(isGermanBySlugSet({ roasterSlug: 'b' }, new Set(['a']))).toBe(false);
  });
});

// ---- the service over a made-up CoffeeDB ----

interface Setup {
  readonly service: DailyService;
  readonly table: ConditionTable;
  readonly store: CoffeeDbStore;
  readonly world: World;
  readonly clock: { now: number };
  readonly calls: URL[];
  readonly logs: DailyLogLine[];
  readonly state: { dailyOn: boolean; lookupOn: boolean };
  readonly warmed: string[];
}

interface SetupOptions {
  readonly lots?: LotSpec[];
  readonly table?: ConditionTable;
  readonly world?: World;
  readonly limits?: CoffeeDbLimits;
  readonly germanSource?: 'lot_roaster' | 'roaster_list';
  readonly clock?: { now: number };
  readonly monotonicMs?: () => number;
  readonly warmAnswer?: (n: number) => 'made' | 'cap';
}

function setup(options: SetupOptions = {}): Setup {
  const table = options.table ?? new ConditionTable();
  const clock = options.clock ?? { now: T0 };
  const world = options.world ?? newWorld(options.lots ?? germanLots(30));
  const calls: URL[] = [];
  const logs: DailyLogLine[] = [];
  const warmed: string[] = [];
  const state = { dailyOn: true, lookupOn: true };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const respond = respondWith(world);
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    calls.push(url);
    return Promise.resolve(respond(url));
  };
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(state.lookupOn),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: () => undefined,
    limits: options.limits ?? DEFAULT_LIMITS,
  });
  const pictures: Pick<PictureService, 'warm'> = {
    warm: (imageId) => {
      warmed.push(imageId);
      return Promise.resolve(options.warmAnswer?.(warmed.length) ?? 'made');
    },
  };
  const service = createDailyService({
    source: lookup.daily,
    store,
    dailyOn: () => Promise.resolve(state.dailyOn),
    pictures,
    ...(options.monotonicMs === undefined ? {} : { monotonicMs: options.monotonicMs }),
    ...(options.germanSource === undefined ? {} : { germanSource: options.germanSource }),
    log: (line) => logs.push(line),
  });
  return { service, table, store, world, clock, calls, logs, state, warmed };
}

function shown(outcome: DailyOutcome): string[] {
  if (outcome.kind !== 'ok') throw new Error('expected a pick');
  return outcome.items.map((item) => item.coffee.catalogueCoffeeId);
}
const at = (clock: { now: number }, ms: number): Date => {
  clock.now = ms;
  return new Date(ms);
};
const listCalls = (s: Setup): URL[] => s.calls.filter((url) => url.pathname.endsWith('/coffee-lots'));

describe('the daily service', () => {
  it('builds three coffees of three roasters, each with its roaster, for the UTC day', async () => {
    const s = setup();
    const outcome = await s.service.get(new Date(T0));
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.date).toBe(DATE);
    expect(outcome.nextChangeAt.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(outcome.items).toHaveLength(3);
    expect(new Set(outcome.items.map((i) => i.roaster.roasterId)).size).toBe(3);
    for (const item of outcome.items) expect(item.roaster.name).toMatch(/Example$/);
    // One list page, one read of each roaster; the coffees' data came with the list.
    expect(listCalls(s)).toHaveLength(1);
    expect(s.calls.filter((u) => u.pathname.includes('/roasters/'))).toHaveLength(3);
    expect(s.calls.filter((u) => /\/coffee-lots\/[^/]+$/.test(u.pathname))).toHaveLength(0);
    expect(s.logs.at(-1)).toStrictEqual({ operation: 'coffeedb-daily', outcome: 'built', scanned: 30, german: 30, picked: 3, shown: 3, dropped: 0 });
  });

  it('every later request is a read of the stored pick: no source call', async () => {
    const s = setup();
    const first = shown(await s.service.get(new Date(T0)));
    const before = s.calls.length;
    expect(shown(await s.service.get(at(s.clock, T0 + 3 * 3600 * 1000)))).toStrictEqual(first);
    expect(s.calls).toHaveLength(before);
    expect(s.logs.at(-1)?.outcome).toBe('stored');
  });

  it('the same day and pool give the same three in another table; another date gives other ones', async () => {
    const a = shown(await setup().service.get(new Date(T0)));
    const b = shown(await setup().service.get(new Date(T0 + 3600 * 1000)));
    expect(b).toStrictEqual(a);
    const nextDay = setup({ clock: { now: T0 + DAY } });
    expect(shown(await nextDay.service.get(new Date(T0 + DAY)))).not.toStrictEqual(a);
  });

  it('a pool that changes later the same day does not change the stored pick', async () => {
    const s = setup();
    const first = shown(await s.service.get(new Date(T0)));
    s.world.lots = germanLots(30, 500);
    s.world.gone.clear();
    expect(shown(await s.service.get(at(s.clock, T0 + 5 * 3600 * 1000)))).toStrictEqual(first);
    // Not even a read of the new pool.
    expect(listCalls(s)).toHaveLength(1);
  });

  it('keeps only German lots (by the roaster the lot carries), scans up to three pages and stops at 40 German lots', async () => {
    // 200 lots of which 50 are German: one page is enough.
    const plenty = setup({ lots: Array.from({ length: 200 }, (_, i) => ({ n: i + 1, country: i % 4 === 0 ? 'DE' : 'FR' })) });
    await plenty.service.get(new Date(T0));
    expect(listCalls(plenty)).toHaveLength(1);
    expect(plenty.logs.at(-1)).toMatchObject({ scanned: 200, german: 50 });

    // Few German lots: the pick reads three pages (scanned 600). The look candidates then read on through the newest
    // lots (ADR 0095 addendum, M7-T150): at most five pages a day in all, each cached for the day. This world has 800 lots,
    // so the list ends after the fourth page.
    const few = setup({ lots: Array.from({ length: 800 }, (_, i) => ({ n: i + 1, country: i % 100 === 0 ? 'DE' : 'FR' })) });
    await few.service.get(new Date(T0));
    expect(listCalls(few)).toHaveLength(4);
    expect(few.logs.at(-1)).toMatchObject({ scanned: 600, german: 6 });
    expect(GERMAN_LOT_TARGET).toBe(40);

    // A lot that does not carry its roaster's country is not German; only German roasters are ever shown.
    const odd = setup({ lots: [{ n: 1, country: null }, { n: 2, country: 'FR' }, { n: 3, country: 'DE' }] });
    expect(shown(await odd.service.get(new Date(T0)))).toStrictEqual([catalogueCoffeeId(uuidOf(3))]);
  });

  it('drops a sold-out lot and an archived one from the pool', async () => {
    const s = setup({ lots: [{ n: 1 }, { n: 2, available: false }, { n: 3 }] });
    expect(shown(await s.service.get(new Date(T0))).sort()).toStrictEqual([catalogueCoffeeId(uuidOf(1)), catalogueCoffeeId(uuidOf(3))].sort());
  });

  it('the fallback reads the cached German roaster list as a set of slugs (lots that carry no roaster country)', async () => {
    const lots: LotSpec[] = [{ n: 1, country: 'FR' }, { n: 2, country: null }, { n: 3, country: 'FR' }];
    // By the lot's roaster none is German; by the list, the roasters it names are.
    const byLot = setup({ lots });
    expect(shown(await byLot.service.get(new Date(T0)))).toStrictEqual([]);
    const byList = setup({ lots, germanSource: 'roaster_list' });
    byList.world.germanRoasters = [slugOf(1), slugOf(2)];
    expect(shown(await byList.service.get(new Date(T0))).sort()).toStrictEqual([catalogueCoffeeId(uuidOf(1)), catalogueCoffeeId(uuidOf(2))].sort());
    expect(byList.calls.some((u) => u.pathname === '/api/v1/roasters' && u.searchParams.get('country') === 'de')).toBe(true);
  });

  it('answers fewer than three, or an empty list, as a normal answer; an empty pick lives one hour', async () => {
    const two = setup({ lots: germanLots(2) });
    expect(shown(await two.service.get(new Date(T0)))).toHaveLength(2);

    const none = setup({ lots: [{ n: 1, country: 'FR' }] });
    const outcome = await none.service.get(new Date(T0));
    expect(outcome).toMatchObject({ kind: 'ok', items: [] });
    const item = none.table.get(coffeeDbDailyPickKey(DAILY_COUNTRY, DATE).pk, 'PICK');
    expect(item?.expires_at).toBe(Math.floor(T0 / 1000) + 3600);
    // Within the hour the empty pick stands (no new read); after it, a new build.
    const calls = none.calls.length;
    await none.service.get(at(none.clock, T0 + 1800 * 1000));
    expect(none.calls).toHaveLength(calls);
    // After the hour the pick is built again, from the day's cached pool pages (so no source call is made for it).
    none.world.lots = germanLots(3);
    expect(shown(await none.service.get(at(none.clock, T0 + 3601 * 1000)))).toHaveLength(0);
    expect(none.logs.at(-1)?.outcome).toBe('built');
    expect(none.calls).toHaveLength(calls);
    // The next day is a new pool and a new pick.
    expect(shown(await none.service.get(at(none.clock, T0 + DAY)))).toHaveLength(3);
  });

  it('an empty pick built late in the day ends with the day', async () => {
    const late = Date.parse('2026-12-07T23:50:00.000Z');
    const s = setup({ lots: [], clock: { now: late } });
    await s.service.get(new Date(late));
    expect(s.table.get(coffeeDbDailyPickKey(DAILY_COUNTRY, DATE).pk, 'PICK')?.expires_at).toBe(END_OF_DAY / 1000);
  });

  it('stores ids only, with the end of the UTC day as its TTL (no name, no address, nothing kept past the day)', async () => {
    const s = setup({ lots: germanLots(10, 1, { picture: true }) });
    const outcome = await s.service.get(new Date(T0));
    const item = s.table.get(coffeeDbDailyPickKey(DAILY_COUNTRY, DATE).pk, 'PICK');
    expect(item).toBeDefined();
    expect(Object.keys(item ?? {}).sort()).toStrictEqual([...DAILY_PICK_ATTRIBUTES].sort());
    expect(item?.expires_at).toBe(END_OF_DAY / 1000);
    const text = JSON.stringify(item);
    for (const word of ['Example', 'https', 'images', 'Exampletown']) expect(text).not.toContain(word);
    const picks = item?.picks as { catalogue_coffee_id: string; coffee_id: string; roaster_slug: string }[];
    expect(picks.map((p) => p.catalogue_coffee_id)).toStrictEqual(shown(outcome));
    for (const p of picks) expect(Object.keys(p).sort()).toStrictEqual(['catalogue_coffee_id', 'coffee_id', 'roaster_slug']);
  });

  it('ignores a pick of another day that the TTL sweep has not removed yet', async () => {
    const s = setup();
    await s.service.get(new Date(T0));
    const next = T0 + DAY;
    const stale = s.table.get(coffeeDbDailyPickKey(DAILY_COUNTRY, DATE).pk, 'PICK');
    expect(stale).toBeDefined();
    expect(await s.store.readDailyPick(DAILY_COUNTRY, DATE)).toBeDefined();
    s.clock.now = next;
    expect(await s.store.readDailyPick(DAILY_COUNTRY, DATE)).toBeUndefined();
    expect(await s.store.readDailyPick(DAILY_COUNTRY, '2026-12-08')).toBeUndefined();
    expect((await s.service.get(new Date(next))).kind).toBe('ok');
    expect(s.table.get(coffeeDbDailyPickKey(DAILY_COUNTRY, '2026-12-08').pk, 'PICK')).toBeDefined();
  });

  it('drops a coffee CoffeeDB no longer has (404) from the answer and does not replace it', async () => {
    const s = setup();
    const first = shown(await s.service.get(new Date(T0)));
    // The cache is gone (as after an eviction): the display data is read again, by the stored UUID.
    for (const id of first) s.table.items.delete(`${coffeeDbCoffeeKey(id).pk}\u0000${coffeeDbCoffeeKey(id).sk}`);
    const goneN = [...s.world.lots].find((l) => catalogueCoffeeId(uuidOf(l.n)) === first[1])?.n ?? 0;
    s.world.gone.add(goneN);
    const calls = s.calls.length;
    const after = shown(await s.service.get(at(s.clock, T0 + 3600 * 1000)));
    expect(after).toStrictEqual([first[0], first[2]]);
    expect(s.calls.slice(calls).filter((u) => /\/coffee-lots\/[^/]+$/.test(u.pathname))).toHaveLength(3);
    expect(s.logs.at(-1)).toMatchObject({ outcome: 'stored', picked: 3, shown: 2, dropped: 1 });
  });

  it('drops a coffee that is no longer offered, and one whose roaster is gone', async () => {
    const s = setup();
    const first = shown(await s.service.get(new Date(T0)));
    for (const id of first) s.table.items.delete(`${coffeeDbCoffeeKey(id).pk}\u0000${coffeeDbCoffeeKey(id).sk}`);
    const [a, b] = first.map((id) => s.world.lots.find((l) => catalogueCoffeeId(uuidOf(l.n)) === id));
    if (a === undefined || b === undefined) throw new Error('pick not found');
    a.available = false;
    s.world.roasterGone.add(slugOf(b.roaster ?? b.n));
    const roasterCache = coffeeDbRoasterKey(roasterId(slugOf(b.roaster ?? b.n)));
    s.table.items.delete(`${roasterCache.pk}\u0000${roasterCache.sk}`);
    const after = shown(await s.service.get(at(s.clock, T0 + 3600 * 1000)));
    expect(after).toStrictEqual([first[2]]);
  });

  it('is unavailable (503) with no source call when its switch or the lookup switch is off', async () => {
    const s = setup();
    s.state.dailyOn = false;
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    s.state.dailyOn = true;
    s.state.lookupOn = false;
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    expect(s.calls).toHaveLength(0);
    expect(s.table.keys('CDB#DAILY')).toStrictEqual([]);
    expect(s.logs.map((l) => l.outcome)).toStrictEqual(['off', 'not_available']);
    // A stored pick is not served while the lookup is off.
    s.state.lookupOn = true;
    await s.service.get(new Date(T0));
    s.state.lookupOn = false;
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
  });

  it('is unavailable while the source is paused, and writes no pick', async () => {
    const s = setup();
    await s.store.pauseUntil(T0 + 60_000);
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    expect(s.calls).toHaveLength(0);
    expect(s.table.keys('CDB#DAILY#')).toStrictEqual([]);
    // After the pause the build works.
    expect((await s.service.get(at(s.clock, T0 + 120_000))).kind).toBe('ok');
  });

  it('a failed build writes no pick, and the next request tries again', async () => {
    const s = setup();
    s.world.down = true;
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    expect(s.table.keys('CDB#DAILY#')).toStrictEqual([]);
    s.world.down = false;
    expect((await s.service.get(at(s.clock, T0 + 1000))).kind).toBe('ok');
  });

  it('counts its source calls against the shared hour and its own daily cap, never a caller', async () => {
    const s = setup();
    await s.service.get(new Date(T0));
    const hour = s.table.get(coffeeDbHourBudgetKey(new Date(T0)).pk, coffeeDbHourBudgetKey(new Date(T0)).sk);
    expect(hour?.calls).toBe(s.calls.length);
    expect(s.table.get(coffeeDbDailyJobKey(DATE).pk, coffeeDbDailyJobKey(DATE).sk)?.calls).toBe(s.calls.length);
    expect(s.table.keys('USER#')).toStrictEqual([]);
  });

  it('stops at the job cap of ten calls a day: no call, no pick', async () => {
    expect(DAILY_JOB_CALL_CAP).toBe(10);
    const s = setup();
    for (let i = 0; i < DAILY_JOB_CALL_CAP; i += 1) expect(await s.store.reserveJob(1, DEFAULT_LIMITS, DAILY_JOB_CALL_CAP)).toBe('reserved');
    expect(await s.store.reserveJob(1, DEFAULT_LIMITS, DAILY_JOB_CALL_CAP)).toBe('job_cap');
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    expect(s.calls).toHaveLength(0);
    expect(s.table.keys('CDB#DAILY#')).toStrictEqual([]);
    // The cap is per UTC day: the next day it is clear again.
    expect((await s.service.get(at(s.clock, T0 + DAY))).kind).toBe('ok');
  });

  it('the shared hourly budget also stops it', async () => {
    const s = setup({ limits: { hourlyBudget: 0, userDailyCap: 100 } });
    expect(await s.service.get(new Date(T0))).toStrictEqual({ kind: 'unavailable' });
    expect(s.calls).toHaveLength(0);
  });

  it('two first requests at once give one pick, and both see it', async () => {
    const table = new ConditionTable();
    const clock = { now: T0 };
    const a = setup({ table, clock, lots: germanLots(30) });
    // The second server sees another pool (it read a moment later).
    const b = setup({ table, clock, lots: germanLots(30, 700) });
    const [one, two] = await Promise.all([a.service.get(new Date(T0)), b.service.get(new Date(T0))]);
    expect(shown(one)).toStrictEqual(shown(two));
    const stored = await a.store.readDailyPick(DAILY_COUNTRY, DATE);
    expect(stored?.map((e) => e.catalogueCoffeeId)).toStrictEqual(shown(one));
    expect([a.logs.at(-1)?.outcome, b.logs.at(-1)?.outcome].filter((o) => o === 'built').length).toBeLessThanOrEqual(1);
  });

  it('the conditional put lets exactly one writer win', async () => {
    const s = setup();
    const entry = (n: number) => ({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)), coffeeId: uuidOf(n), roasterSlug: slugOf(n) });
    const results = await Promise.all([1, 2, 3, 4].map((n) => s.store.writeDailyPick(DAILY_COUNTRY, DATE, [entry(n)], new Date(T0))));
    expect(results.filter((r) => r === 'written')).toHaveLength(1);
    const winner = results.indexOf('written') + 1;
    expect((await s.store.readDailyPick(DAILY_COUNTRY, DATE))?.[0]?.coffeeId).toBe(uuidOf(winner));
    // A pick that was built on another day than its date is refused.
    await expect(s.store.writeDailyPick(DAILY_COUNTRY, '2026-12-08', [], new Date(T0))).rejects.toThrow();
  });

  it('makes the picture copies at build time, once per pick with a picture, and never at a later read', async () => {
    const s = setup({ lots: germanLots(10, 1, { picture: true }) });
    const outcome = await s.service.get(new Date(T0));
    if (outcome.kind !== 'ok') throw new Error('expected a pick');
    const imageIds = outcome.items.map((i) => i.coffee.imageId);
    expect(imageIds.every((id) => id !== undefined)).toBe(true);
    expect([...s.warmed].sort()).toStrictEqual([...imageIds].sort());
    // The way back from the picture id exists, written with the pick.
    for (const id of imageIds) expect((await s.store.readPicture(id ?? ''))?.imageUrl).toMatch(/^https:\/\/images\.example\/lot-\d+\.jpg$/);
    await s.service.get(new Date(T0 + 1000));
    expect(s.warmed).toHaveLength(3);
  });

  it('logs counts and fixed words only', async () => {
    const s = setup({ lots: germanLots(10, 1, { picture: true }) });
    await s.service.get(new Date(T0));
    await s.service.get(new Date(T0));
    const text = JSON.stringify(s.logs);
    for (const word of ['Example', 'roaster-', uuidOf(1), 'https', FAKE_KEY]) expect(text).not.toContain(word);
    for (const line of s.logs) expect(Object.keys(line).sort()).toStrictEqual(['dropped', 'german', 'operation', 'outcome', 'picked', 'scanned', 'shown']);
  });

  it('seeds the cache with the fetch time of the pool page, never with now: nothing outlives 24 h from its fetch (partial build)', async () => {
    const lots: LotSpec[] = Array.from({ length: 400 }, (_, i) =>
      i < 200 ? { n: i + 1, country: i % 50 === 0 ? 'DE' : 'FR', daysAgo: 1 } : { n: i + 1, country: 'DE', daysAgo: 100 },
    );
    const early = Date.parse('2026-12-07T00:05:00.000Z');
    const late = Date.parse('2026-12-07T23:00:00.000Z');
    const s = setup({ lots, clock: { now: early } });
    // Page 0 has four German lots, so page 1 is read: it fails, and nothing is stored.
    s.world.failOffsets = new Set([200]);
    expect(await s.service.get(new Date(early))).toStrictEqual({ kind: 'unavailable' });
    expect(s.table.keys('CDB#DAILY#')).toStrictEqual([]);
    // Retried at 23:00: page 0 comes from the cache (fetched 00:05), page 1 is fetched now.
    s.world.failOffsets = new Set();
    const outcome = await s.service.get(at(s.clock, late));
    expect(outcome.kind).toBe('ok');
    const cacheItems = [...s.table.items.values()].filter((item) => typeof item.pk === 'string' && (item.pk.startsWith('CDB#COFFEE#') || item.pk.startsWith('CDB#PICTURE#')));
    expect(cacheItems.length).toBeGreaterThan(0);
    for (const item of cacheItems) {
      const expires = Number(item.expires_at);
      expect(expires).toBeLessThanOrEqual(Math.floor(early / 1000) + 86400);
      expect(expires).toBeGreaterThan(Math.floor(late / 1000));
    }
    // Nothing is held longer than 24 h from the fetch of the data it carries, for any item the build wrote.
    for (const item of s.table.items.values()) {
      if (typeof item.pk === 'string' && item.pk.startsWith('CDB#') && typeof item.expires_at === 'number' && item.type !== 'CDB_DAILY') {
        expect(item.expires_at).toBeLessThanOrEqual(Math.floor(late / 1000) + 2 * 86400);
      }
    }
  });

  it('does not make picture copies once the first request has used its time budget, and stops at the job cap', async () => {
    let tick = 0;
    const slow = setup({ lots: germanLots(10, 1, { picture: true }), monotonicMs: () => (tick += 3000) });
    await slow.service.get(new Date(T0));
    // began at 3000; each check adds 3000: the first check (6000 - 3000 = 3000) passes, the second (9000 - 3000) does not.
    expect(slow.warmed).toHaveLength(1);
    const capped = setup({ lots: germanLots(10, 1, { picture: true }), warmAnswer: (n) => (n >= 2 ? 'cap' : 'made') });
    await capped.service.get(new Date(T0));
    expect(capped.warmed).toHaveLength(2);
  });
});

describe('pickDaily with several lots that have no release date', () => {
  it('sorts them after the dated ones and gives a stable answer', () => {
    const undated = [1, 2, 3, 4].map((n) => lot({ n: 900 + n, releasedAtMs: undefined }));
    const dated = lot({ n: 950, releasedAtMs: Date.parse(DATE) - 90 * DAY });
    const first = pickDaily([...undated, dated], 'de', DATE);
    expect(first[0]?.catalogueCoffeeId).toBe(dated.catalogueCoffeeId);
    expect(ids(pickDaily([dated, ...[...undated].reverse()], 'de', DATE))).toStrictEqual(ids(first));
  });
});
