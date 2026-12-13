// The Highlight answers fast (M7-T165; ADR 0095 addendum): one request-wide budget (REQUEST_BUDGET_MS, 6.5 s from the request's
// start) in which the list (the pick) always comes first and is never cut, while the fill, the look candidates and the top-up get
// what is left; the day's look candidates kept in the store (a hit reads no page, no flag beyond one query, no seed); the first
// request of a day reads its pages in two waves. Each fake source call moves a fake clock by the time the real call takes. No test
// reaches CoffeeDB or AWS: the store is the in-memory condition table, CoffeeDB a made-up fake fetch.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { CANDIDATES_CACHE_MS, CANDIDATES_BUDGET_MS, REQUEST_BUDGET_MS, createDailyService } from '../../src/coffeedb/daily.ts';
import type { CandidatesLogLine, DailyLogLine } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { DailySource } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import type { DailyLookCache } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec, World } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const MINUTE = 60 * 1000;
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
/** 1000 offered lots, all with a picture, none flagged: the candidates are the newest 300 or so. */
const lotsOf = (count = 1000): LotSpec[] => Array.from({ length: count }, (_, i) => ({ n: 1 + i, daysAgo: i % 50, picture: true, country: i % 2 === 0 ? 'DE' : 'FR' }));

/** What a real call costs, in milliseconds, on the fake clock. */
interface Costs {
  readonly coffeeMs?: number;
  readonly roasterMs?: number;
  readonly pageMs?: number;
  readonly seedMs?: number;
}

interface Built {
  readonly store: CoffeeDbStore;
  readonly clock: { ms: number };
  readonly lines: CandidatesLogLine[];
  readonly daily: DailyLogLine[];
  readonly service: ReturnType<typeof createDailyService>;
  readonly pageOffsets: number[];
  readonly coffeeCalls: string[];
  /** Lots the source has been asked to seed (called for each lot of a seed call). */
  readonly seedCalls: string[];
  readonly world: World;
  /** The fake's time of the request's `Date` argument; moved by the test when it asks later. */
  readonly nowMs: { ms: number };
}

/** The good flags the list is built from: coffees 1 to `count` of the fake, German, each with its own roaster. */
async function flagGood(store: CoffeeDbStore, count: number): Promise<void> {
  for (let n = 1; n <= count; n += 1) {
    await store.setHighlightQuality(idOf(n), 'good', { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'de' }, new Date(T0));
  }
}

function build(lots: LotSpec[], costs: Costs = {}, options: { store?: (store: CoffeeDbStore) => CoffeeDbStore; flags?: number } = {}): Built {
  const table = new ConditionTable();
  const cacheClock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(cacheClock.now) });
  const world = newWorld(lots);
  const respond = respondWith(world);
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => cacheClock.now,
    log: () => undefined,
    limits: DEFAULT_LIMITS,
    // Dev's job cap (M7-T156): the list's six calls and the five pages of a first request must all fit, as they would on dev.
    dailyJobCallCap: 40,
  });
  const clock = { ms: 0 };
  const nowMs = { ms: T0 };
  const pageOffsets: number[] = [];
  const coffeeCalls: string[] = [];
  const seedCalls: string[] = [];
  // A page costs its time once: the second read of a page is the store's (the real pages are cached a day).
  const pagesPaid = new Set<number>();
  const source: DailySource = {
    ...lookup.daily,
    coffee: async (entry) => {
      coffeeCalls.push(entry.catalogueCoffeeId);
      clock.ms += costs.coffeeMs ?? 0;
      return lookup.daily.coffee(entry);
    },
    roaster: async (slug) => {
      clock.ms += costs.roasterMs ?? 0;
      return lookup.daily.roaster(slug);
    },
    newestOfferedLots: async (date, offset) => {
      pageOffsets.push(offset);
      const page = await lookup.daily.newestOfferedLots(date, offset);
      if (!pagesPaid.has(offset)) {
        pagesPaid.add(offset);
        clock.ms += costs.pageMs ?? 0;
      }
      return page;
    },
    seed: async (lotsToSeed) => {
      seedCalls.push(...lotsToSeed.map((lot) => lot.catalogueCoffeeId));
      clock.ms += lotsToSeed.length * (costs.seedMs ?? 0);
      return lookup.daily.seed(lotsToSeed);
    },
  };
  const lines: CandidatesLogLine[] = [];
  const daily: DailyLogLine[] = [];
  const service = createDailyService({
    source,
    store: options.store === undefined ? store : options.store(store),
    dailyOn: () => Promise.resolve(true),
    log: (line) => daily.push(line),
    logCandidates: (line) => lines.push(line),
    clockMs: () => clock.ms,
  });
  return { store, clock, lines, daily, service, pageOffsets, coffeeCalls, seedCalls, world, nowMs };
}

/** Asks the service at `nowMs`, a Date on the fake day. */
const ask = (b: Built, lookLimit?: number) => b.service.get(new Date(b.nowMs.ms), lookLimit === undefined ? undefined : { lookLimit });

describe('the request budget (M7-T165)', () => {
  it('the request budget is 6.5 seconds, the candidates still at most 7, and the cache lives 15 minutes', () => {
    expect(REQUEST_BUDGET_MS).toBe(6500);
    expect(CANDIDATES_BUDGET_MS).toBe(7000);
    expect(CANDIDATES_CACHE_MS).toBe(15 * MINUTE);
  });

  it('a slow candidate step (8 s for the first page) still returns the three coffees of the list', async () => {
    const b = build(lotsOf(), { pageMs: 8000 });
    await flagGood(b.store, 3);
    const outcome = await ask(b);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
    expect(outcome.items.every((item) => item.lookUnchecked !== true)).toBe(true);
    // The page took 8 s: the budget is spent before the second wave, so the candidates are empty (fewer than asked, not an error).
    expect(outcome.lookCandidates).toStrictEqual([]);
    expect(b.lines[0]).toMatchObject({ outcome: 'partial', pages_read: 1, budget_spent: true });
    // The first request of the day builds the day's list from the flags (outcome built).
    expect(b.daily.at(-1)).toMatchObject({ outcome: 'built', shown: 3, budget_stage: 'candidates', candidates_from_cache: false });
    expect(b.daily.at(-1)?.duration_ms).toBeGreaterThanOrEqual(8000);
  });

  it('the list comes first and is never cut: a list that takes 7.5 s is returned in full, the candidates get none of the budget', async () => {
    // Three coffees read together, 2.5 s each: the list is ready at 7.5 s, past the 6.5 s budget. The list is still served in full.
    const b = build(lotsOf(), { coffeeMs: 2500 });
    await flagGood(b.store, 3);
    const outcome = await ask(b);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
    expect(outcome.lookCandidates).toStrictEqual([]);
    expect(b.pageOffsets).toStrictEqual([]);
    expect(b.lines[0]).toMatchObject({ outcome: 'not_reachable', pages_read: 0, returned: 0, budget_spent: true });
    expect(b.daily.at(-1)).toMatchObject({ outcome: 'built', shown: 3, budget_stage: 'list' });
    expect(b.daily.at(-1)?.duration_ms).toBeGreaterThanOrEqual(7500);
  });

  it('the candidates get what is left of the request: 6 s of list leaves 0.5 s, so one group of seeds at most', async () => {
    // Each list coffee costs 1 s and its roaster 1 s (read one after the other per coffee, the three together): 6 s on the clock.
    // The candidates get min(7 s, 6.5 s - 6 s) = 0.5 s: the pages are free, the first group of seeds (16 lots, 300 ms each) starts,
    // and no further group does.
    const b = build(lotsOf(), { coffeeMs: 1000, roasterMs: 1000, seedMs: 300 });
    await flagGood(b.store, 3);
    const outcome = await ask(b);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 16, budget_spent: true });
    expect(outcome.lookCandidates).toHaveLength(16);
    expect(b.seedCalls).toHaveLength(16);
  });

  it('nothing cut: the request is unchanged when every step is fast (no budget stage, the candidates from the pages)', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    const outcome = await ask(b, 30);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
    expect(outcome.lookCandidates).toHaveLength(30);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 30, budget_spent: false });
    expect(b.daily.at(-1)).toMatchObject({ outcome: 'built', shown: 3, budget_stage: 'none', candidates_from_cache: false });
    expect(typeof b.daily.at(-1)?.duration_ms).toBe('number');
  });

  it('a failed candidate cache read does not fail the answer: the candidates are computed', async () => {
    const b = build(lotsOf(), {}, {
      store: (real) => {
        real.readDailyLook = () => Promise.reject(new Error('read refused'));
        return real;
      },
    });
    await flagGood(b.store, 3);
    const outcome = await ask(b, 10);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(10);
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: false });
  });

  it('a failed candidate cache write does not fail the answer', async () => {
    const b = build(lotsOf(), {}, {
      store: (real) => {
        real.writeDailyLook = () => Promise.reject(new Error('write refused'));
        return real;
      },
    });
    await flagGood(b.store, 3);
    const outcome = await ask(b, 10);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(10);
  });
});

describe('the first request of a day (M7-T165)', () => {
  it('a long pool is read in two waves: page 0 first, then the other four together', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b);
    expect(b.pageOffsets).toStrictEqual([0, 200, 400, 600, 800]);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5 });
  });

  it('a short pool costs one page call (the second wave is not asked when page 0 has no more)', async () => {
    const b = build(lotsOf(40));
    await flagGood(b.store, 3);
    await ask(b);
    expect(b.pageOffsets).toStrictEqual([0]);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 1, lots: 40 });
  });

  it('a day with no prepared list builds it from the good flags, and the list is served in full', async () => {
    const b = build(lotsOf(40));
    await flagGood(b.store, 3);
    const outcome = await ask(b);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.items).toHaveLength(3);
    expect(b.daily.at(-1)).toMatchObject({ outcome: 'built', shown: 3, budget_stage: 'none' });
  });
});

describe('the day\'s look candidates kept in the store (M7-T165)', () => {
  it('a repeat request reads the kept candidates: no page, no seed, no time, and the line says so', async () => {
    const b = build(lotsOf(), { pageMs: 500 });
    await flagGood(b.store, 3);
    const first = await ask(b, 30);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 30 });
    expect(b.clock.ms).toBeGreaterThan(0);

    const pagesBefore = b.pageOffsets.length;
    const seedsBefore = b.seedCalls.length;
    const clockBefore = b.clock.ms;
    const again = await ask(b, 30);
    expect(b.pageOffsets).toHaveLength(pagesBefore);
    expect(b.seedCalls).toHaveLength(seedsBefore);
    expect(b.clock.ms).toBe(clockBefore);
    expect(b.lines[1]).toMatchObject({ outcome: 'ok', pages_read: 0, lots: 0, returned: 30, budget_spent: false, duration_ms: 0 });
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: true, budget_stage: 'none' });
    if (first.kind === 'ok' && again.kind === 'ok') expect(again.lookCandidates).toStrictEqual(first.lookCandidates);
  });

  it('a kept candidate flagged since is no candidate any more (the flags are read again on a hit)', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b, 30);
    const outcome = await ask(b, 30);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    const flaggedAfter = outcome.lookCandidates[0]?.catalogueCoffeeId;
    expect(flaggedAfter).toBeDefined();
    if (flaggedAfter === undefined) return;
    await b.store.setHighlightQuality(flaggedAfter, 'poor', { coffeeId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', roasterSlug: 'roaster-999', countryCode: 'de' }, new Date(T0));
    const after = await ask(b, 30);
    expect(after.kind === 'ok' && after.lookCandidates.map((c) => c.catalogueCoffeeId)).not.toContain(flaggedAfter);
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: true });
  });

  it('a larger look limit than the kept one is computed again (the pages are the store\'s, no CoffeeDB call)', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b, 30);
    const outcome = await ask(b, 100);
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: false });
    expect(b.lines.at(-1)).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 100 });
  });

  it('a kept set older than 15 minutes is computed again', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b, 30);
    b.nowMs.ms = T0 + CANDIDATES_CACHE_MS;
    await ask(b, 30);
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: false });
    expect(b.lines.at(-1)).toMatchObject({ pages_read: 5 });
  });

  it('a set kept by a call the budget cut short is read on by the next call (it holds fewer than asked)', async () => {
    // 3 s a page: the second wave ends past the budget, so no seed starts and the kept set is incomplete with no lots.
    const b = build(lotsOf(), { pageMs: 3000 });
    await flagGood(b.store, 3);
    await ask(b, 30);
    expect(b.lines[0]).toMatchObject({ budget_spent: true, returned: 0 });
    const again = await ask(b, 30);
    expect(again.kind).toBe('ok');
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: false });
    expect(b.lines[1]).toMatchObject({ returned: 30, budget_spent: false });
  });

  it('the kept set is for its own day: the next day computes its own', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b, 30);
    b.nowMs.ms = T0 + 20 * 60 * 60 * 1000 + 5 * MINUTE;
    const next = b.nowMs.ms;
    expect(new Date(next).toISOString().slice(0, 10)).toBe('2026-12-08');
    await ask(b, 30);
    expect(b.daily.at(-1)).toMatchObject({ candidates_from_cache: false });
  });

  it('a kept set is stored as ids only, and reads back as it was written', async () => {
    const b = build(lotsOf());
    await flagGood(b.store, 3);
    await ask(b, 30);
    const kept: DailyLookCache | undefined = await b.store.readDailyLook('2026-12-07');
    expect(kept?.limit).toBe(30);
    expect(kept?.complete).toBe(true);
    expect(kept?.entries).toHaveLength(30);
    for (const entry of kept?.entries ?? []) {
      expect(Object.keys(entry).sort()).toStrictEqual(['catalogueCoffeeId', 'coffeeId', 'imageId', 'roasterSlug']);
    }
    expect(await b.store.readDailyLook('2026-12-08')).toBeUndefined();
  });
});
