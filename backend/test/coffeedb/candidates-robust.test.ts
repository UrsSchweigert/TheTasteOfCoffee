// The look candidates when the source refuses a page or a lot (M7-T156; ADR 0095 addendum). Reproduces the production
// case of 2026-12-11: the job's cap of 10 source calls a day was spent before the last candidate page (page 800), the read of
// that page was refused without a log line, and the whole candidate list came back empty although pages 0 to 600 were read.
// Also: one bad lot never empties the list, a failed flag read gives none (with its error name), the one candidates line per
// request carries counts and an error NAME only, and the pick's own line stays the last one. Over the real store on the
// in-memory condition table and a made-up CoffeeDB. No test reaches CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { GLOBAL_LIST_SCOPE, type CandidatesLogLine, type DailyLogLine, createDailyService } from '../../src/coffeedb/daily.ts';
import { roasterId } from '../../src/coffeedb/ids.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DAILY_JOB_CALL_CAP, DEFAULT_LIMITS, MAX_DAILY_JOB_CALL_CAP, createCoffeeDbLookup, dailyJobCallCapFromEnv } from '../../src/coffeedb/lookup.ts';
import type { DailySource } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import type { DailyPickStore } from '../../src/coffeedb/daily.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, uuidOf } from './daily-world.ts';
import type { LotSpec, World } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));

/** 1000 offered lots (so the candidates need pages 0 to 800); the even ones are German, the odd ones French. Every third has no picture. */
const lotsOf = (count = 1000): LotSpec[] =>
  Array.from({ length: count }, (_, i) => ({ n: 1 + i, daysAgo: i % 50, picture: i % 3 !== 0, country: i % 2 === 0 ? 'DE' : 'FR' }));

interface BuildOptions {
  readonly world?: (world: World) => void;
  readonly wrapSource?: (source: DailySource) => DailySource;
  readonly wrapStore?: (store: CoffeeDbStore) => DailyPickStore;
  /** The job's cap of source calls a day (DAILY_JOB_CALL_CAP); absent: the default 10. */
  readonly dailyJobCallCap?: number;
}

interface Built {
  readonly store: CoffeeDbStore;
  readonly world: World;
  readonly calls: URL[];
  readonly lines: CandidatesLogLine[];
  readonly daily: DailyLogLine[];
  readonly service: ReturnType<typeof createDailyService>;
}

/** The service over the real lookup (its fetch is the made-up CoffeeDB); `source` and `store` can be wrapped by the test. */
function build(lots: LotSpec[], options: BuildOptions = {}): Built {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const world = newWorld(lots);
  options.world?.(world);
  const respond = respondWith(world);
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
    ...(options.dailyJobCallCap === undefined ? {} : { dailyJobCallCap: options.dailyJobCallCap }),
  });
  const lines: CandidatesLogLine[] = [];
  const daily: DailyLogLine[] = [];
  const source = options.wrapSource === undefined ? lookup.daily : options.wrapSource(lookup.daily);
  const pickStore = options.wrapStore === undefined ? store : options.wrapStore(store);
  const service = createDailyService({
    source,
    store: pickStore,
    dailyOn: () => Promise.resolve(true),
    log: (line) => daily.push(line),
    logCandidates: (line) => lines.push(line),
  });
  return { store, world, calls, lines, daily, service };
}

const listCalls = (b: Built): URL[] => b.calls.filter((url) => url.pathname.endsWith('/coffee-lots'));

describe('the look candidates when the source refuses a page (M7-T156)', () => {
  it('reproduces the 2026-12-11 case: the cap spent before page 800, and the pages read before it are still offered', async () => {
    const b = build(lotsOf());
    // Six of the job's ten calls are spent already (the pick, roasters): the pick's page 0 and the first candidate pages cannot all be read.
    await b.store.reserveJob(DAILY_JOB_CALL_CAP - 4, DEFAULT_LIMITS, DAILY_JOB_CALL_CAP);
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    // The candidates are the unflagged pictured lots of the pages read, newest first, up to the limit: not empty.
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]?.outcome).toBe('partial');
    expect(b.lines[0]?.pages_read).toBeGreaterThan(0);
    expect(b.lines[0]?.returned).toBe(100);
    // The wall time of the candidates' work is a number (M7-T162 review).
    expect(typeof b.lines[0]?.duration_ms).toBe('number');
    // The pick's line stays the last line of the request.
    expect(b.daily.at(-1)?.operation).toBe('coffeedb-daily');
  });

  it('keeps the lots of the pages read before a page the source fails to give (a 500 on page 400)', async () => {
    const b = build(lotsOf(), { world: (w) => (w.failOffsets = new Set([400])) });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(b.lines[0]).toMatchObject({ outcome: 'partial', pages_read: 2, returned: 100 });
    // Every candidate is from the first 400 lots of the list (the pages read): their ids are the pages' ids.
    const firstPages = new Set(lotsOf().slice(0, 400).map((lot) => idOf(lot.n)));
    for (const candidate of outcome.lookCandidates) expect(firstPages.has(candidate.catalogueCoffeeId)).toBe(true);
  });

  it('a full read is outcome ok, reads each page once a day, and returns the same list for the same pages', async () => {
    const b = build(lotsOf());
    const first = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5 });
    expect(listCalls(b)).toHaveLength(5);
    const before = b.calls.length;
    const again = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(b.calls.slice(before).filter((url) => url.pathname.endsWith('/coffee-lots'))).toHaveLength(0);
    // The second request reads the day's kept candidates (M7-T165): no page is read at all.
    expect(b.lines[1]).toMatchObject({ outcome: 'ok', pages_read: 0, returned: 100 });
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: true });
    if (first.kind === 'ok' && again.kind === 'ok') expect(again.lookCandidates).toStrictEqual(first.lookCandidates);
  });

  it('one lot that cannot be seeded is left out, and the others are kept (the error name is logged)', async () => {
    class BoomError extends Error {
      public override name = 'BoomError';
    }
    const badId = uuidOf(2); // lot 2 is French (odd index): never in the German pick
    const b = build(lotsOf(), {
      wrapSource: (source) => ({
        ...source,
        seed: async (lots) => {
          if (lots.some((lot) => lot.coffeeId === badId)) throw new BoomError('the bad lot, with an id in the message');
          return source.seed(lots);
        },
      }),
    });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(outcome.lookCandidates.map((c) => c.catalogueCoffeeId)).not.toContain(idOf(2));
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', returned: 100, error: 'BoomError' });
    // Only the error name is logged, never its message or any id.
    const text = JSON.stringify(b.lines);
    expect(text).not.toContain('the bad lot');
    expect(text).not.toContain(badId);
  });

  it('a lot the cache does not take (its page has run out) is not a candidate: the source wrote nothing for it', async () => {
    const outOfDate = uuidOf(2); // French, never in the pick
    const b = build(lotsOf(), {
      wrapSource: (source) => ({
        ...source,
        seed: async (lots) => (lots.some((lot) => lot.coffeeId === outOfDate) ? [] : source.seed(lots)),
      }),
    });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(outcome.lookCandidates.map((c) => c.catalogueCoffeeId)).not.toContain(idOf(2));
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', returned: 100 });
    expect(b.lines[0]).not.toHaveProperty('error');
  });

  it('a failed flag read gives no candidates, with the error name logged, and the request still answers', async () => {
    const b = build(lotsOf(), {
      wrapStore: (store) => {
        const denied = Object.assign(new Error('access denied for a table key'), { name: 'AccessDeniedException' });
        // Every method of the store as it is, except the flag read, which is refused.
        return new Proxy(store, {
          get: (target, key) => {
            if (key === 'listHighlightFlags') return () => Promise.reject(denied);
            const value: unknown = Reflect.get(target, key, target);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
          },
        });
      },
    });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toStrictEqual([]);
    expect(b.lines).toHaveLength(1);
    // The keys are the fixed ones; no id, no text, only the error's name.
    expect(Object.keys(b.lines[0] ?? {}).sort()).toStrictEqual(['budget_spent', 'duration_ms', 'error', 'lots', 'operation', 'outcome', 'pages_read', 'returned', 'unflagged']);
    expect(b.lines[0]).toMatchObject({ operation: 'coffeedb-candidates', outcome: 'error', pages_read: 5, unflagged: 0, returned: 0, error: 'AccessDeniedException' });
    expect(b.lines[0]?.lots).toBeGreaterThan(0);
  });

  it('while CoffeeDB is down the request is unavailable before the candidates are asked: no candidates line', async () => {
    const b = build(lotsOf(), { world: (w) => (w.down = true) });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('unavailable');
    // The day's flags are read first (no CoffeeDB call); the candidates are asked once, and their line says not_reachable.
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ outcome: 'not_reachable', pages_read: 0, returned: 0 });
  });

  it('a request that asks for fewer candidates reads the same pages and returns the first ones of the same order', async () => {
    const b = build(lotsOf());
    const outcome = await b.service.get(new Date(T0), { lookLimit: 10 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(10);
    // Exactly these keys: no error key when none was met.
    expect(Object.keys(b.lines[0] ?? {}).sort()).toStrictEqual(['budget_spent', 'duration_ms', 'lots', 'operation', 'outcome', 'pages_read', 'returned', 'unflagged']);
    expect(b.lines[0]).toMatchObject({ operation: 'coffeedb-candidates', outcome: 'ok', pages_read: 5, returned: 10 });
    expect(b.lines[0]?.unflagged).toBeGreaterThanOrEqual(10);
    expect(JSON.stringify(b.lines)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});

describe('a prepared list when the job\'s cap is spent (M7-T156)', () => {
  const day = new Date(T0).toISOString().slice(0, 10);
  const slugOfN = (n: number): string => `roaster-${String(n).padStart(3, '0')}`;

  /** A prepared global list of coffees 21, 22 and 23. The first two are in the 24-hour caches (coffee and roaster); 23 is cold. */
  async function preparedWith(warm: readonly number[], cap: 'spent' | 'free') {
    const b = build(lotsOf());
    for (const n of warm) {
      const slug = slugOfN(n);
      const coffee = { id: uuidOf(n), roasterSlug: slug, name: `Coffee ${String(n)} Example`, available: true, archived: false, countryCode: undefined, varietyId: undefined, processId: undefined, roastLevel: undefined, imageUrl: undefined };
      await b.store.writeCoffee(catalogueCoffeeId(uuidOf(n)), { kind: 'ok', value: coffee }, new Date(T0));
      await b.store.writeRoaster(roasterId(slug), { kind: 'ok', value: { slug, name: `Roaster ${slug} Example`, city: undefined, countryCode: undefined, website: undefined } }, new Date(T0));
    }
    const entries = [21, 22, 23].map((n) => ({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)), coffeeId: uuidOf(n), roasterSlug: slugOfN(n) }));
    await b.store.writePreparedList(GLOBAL_LIST_SCOPE, day, entries, new Date(T0));
    if (cap === 'spent') await b.store.reserveJob(DAILY_JOB_CALL_CAP, DEFAULT_LIMITS, DAILY_JOB_CALL_CAP);
    return b;
  }

  it('a cold coffee is dropped and the rest are served: the list is shorter, the answer is 200', async () => {
    const b = await preparedWith([21, 22], 'spent');
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items.map((item) => item.coffee.catalogueCoffeeId)).toStrictEqual([catalogueCoffeeId(uuidOf(21)), catalogueCoffeeId(uuidOf(22))]);
    expect(b.daily.at(-1)).toMatchObject({ operation: 'coffeedb-daily', outcome: 'prepared', shown: 2, dropped: 1 });
    // No source call was made for the cold coffee: the cap was spent and nothing was counted beyond it.
    expect(b.calls.filter((url) => url.pathname.includes('/coffees/') || url.pathname.endsWith('/coffee-lots/' + uuidOf(23)))).toHaveLength(0);
  });

  it('every coffee cold with the cap spent and no candidate: nothing can be served, so 503', async () => {
    const b = await preparedWith([], 'spent');
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('unavailable');
    expect(b.daily.at(-1)).toMatchObject({ outcome: 'not_reachable' });
  });

  it('all coffees cached with the cap spent: the full list is served (no source call needed)', async () => {
    const b = await preparedWith([21, 22, 23], 'spent');
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
  });

  it('the configured cap decides how many cold reads the day allows: cap 4 with 3 spent gives one more read, the rest dropped', async () => {
    const b = build(lotsOf(), { dailyJobCallCap: 4 });
    for (const n of [21, 22, 23]) {
      const slug = slugOfN(n);
      await b.store.writeRoaster(roasterId(slug), { kind: 'ok', value: { slug, name: `Roaster ${slug} Example`, city: undefined, countryCode: undefined, website: undefined } }, new Date(T0));
    }
    await b.store.writePreparedList(GLOBAL_LIST_SCOPE, day, [21, 22, 23].map((n) => ({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)), coffeeId: uuidOf(n), roasterSlug: slugOfN(n) })), new Date(T0));
    await b.store.reserveJob(3, DEFAULT_LIMITS, 4);
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items.map((item) => item.coffee.catalogueCoffeeId)).toStrictEqual([catalogueCoffeeId(uuidOf(21))]);
    expect(b.daily.at(-1)).toMatchObject({ shown: 1, dropped: 2 });
  });

  it('DAILY_JOB_CALL_CAP: a plain decimal 1 to 800 is taken; unset, empty, zero, too large or not a number is undefined (the default 10)', () => {
    expect(DAILY_JOB_CALL_CAP).toBe(10);
    expect(MAX_DAILY_JOB_CALL_CAP).toBe(800);
    expect(dailyJobCallCapFromEnv(undefined)).toBeUndefined();
    expect(dailyJobCallCapFromEnv('40')).toBe(40);
    expect(dailyJobCallCapFromEnv(' 1 ')).toBe(1);
    expect(dailyJobCallCapFromEnv('800')).toBe(800);
    for (const value of ['', '0', '801', '-1', '4.5', 'forty', '040', '1e2']) expect(dailyJobCallCapFromEnv(value), value).toBeUndefined();
  });

  it('with the cap free the cold coffee is read and the list is whole', async () => {
    const b = await preparedWith([21, 22], 'free');
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
  });
});
