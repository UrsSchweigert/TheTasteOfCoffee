// The look candidates' time budget (M7-T164; ADR 0095 addendum). Reproduces the dev timeout of 2026-12-12: `look_limit` 100 took
// longer than the API function's 10 s, because the newest-lots pages were read one after another and then up to 100 lots were
// seeded. With a budget of CANDIDATES_BUDGET_MS measured from the start of the call, the page reads and the seeds stop starting
// once it is spent; the call answers the candidates it has (200, fewer than asked), and the next call goes on from there, because
// a lot already seeded is not written again. The clock is a fake: each fake source call moves it by the time the real call would
// take. No test reaches CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { CANDIDATES_BUDGET_MS, type CandidatesLogLine, type DailyLogLine, createDailyService, seedInGroups, SEED_GROUP_SIZE } from '../../src/coffeedb/daily.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { DailySource } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

/** 1000 offered lots, all with a picture, none flagged: the candidates are the newest 300 or so. */
const lotsOf = (count = 1000): LotSpec[] => Array.from({ length: count }, (_, i) => ({ n: 1 + i, daysAgo: i % 50, picture: true, country: i % 2 === 0 ? 'DE' : 'FR' }));

/** A fake clock in milliseconds, moved by the wrapped source calls. */
interface FakeClock {
  ms: number;
}

interface BuildOptions {
  /** Time each page read takes, in ms (the fake clock moves by this). */
  readonly pageMs?: number;
  /** Time each seeded lot takes, in ms, for a lot that is not yet cached (the clock moves by this). */
  readonly seedMs?: number;
}

interface Built {
  readonly store: CoffeeDbStore;
  readonly clock: FakeClock;
  readonly lines: CandidatesLogLine[];
  readonly daily: DailyLogLine[];
  readonly service: ReturnType<typeof createDailyService>;
  /** The source the service reads through (the real lookup, wrapped), for the seed calls. */
  readonly source: DailySource;
  /** The lots seeded so far, by our id, from the source's seed calls. */
  readonly seededIds: Set<string>;
  /** The offsets of the page reads asked of the source, in order. */
  readonly pageOffsets: number[];
}

function build(lots: LotSpec[], options: BuildOptions = {}): Built {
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
  });
  const clock: FakeClock = { ms: 0 };
  const seededIds = new Set<string>();
  const pageOffsets: number[] = [];
  // A page costs time once: the second read of a page is the cache's (the real pages are cached a day).
  const pagesPaid = new Set<number>();
  const seedRaw = lookup.daily.seed.bind(lookup.daily);
  const source: DailySource = {
    ...lookup.daily,
    newestOfferedLots: async (date, offset) => {
      pageOffsets.push(offset);
      const page = await lookup.daily.newestOfferedLots(date, offset);
      if (!pagesPaid.has(offset)) {
        pagesPaid.add(offset);
        clock.ms += options.pageMs ?? 0;
      }
      return page;
    },
    seed: async (seeding) => {
      // A lot that is already seeded costs nothing: the real seed skips it (readCoffee, no write).
      const fresh = seeding.filter((lot) => !seededIds.has(lot.catalogueCoffeeId));
      clock.ms += fresh.length * (options.seedMs ?? 0);
      const written = await seedRaw(seeding);
      for (const lot of written) seededIds.add(lot.catalogueCoffeeId);
      return written;
    },
  };
  const lines: CandidatesLogLine[] = [];
  const daily: DailyLogLine[] = [];
  const service = createDailyService({
    source,
    store,
    dailyOn: () => Promise.resolve(true),
    log: (line) => daily.push(line),
    logCandidates: (line) => lines.push(line),
    clockMs: () => clock.ms,
  });
  return { store, clock, lines, daily, service, source, seededIds, pageOffsets };
}

describe('the look candidates within their time budget (M7-T164)', () => {
  it('the budget is 7 seconds, under the 10 second timeout of the API function', () => {
    expect(CANDIDATES_BUDGET_MS).toBe(7000);
    expect(SEED_GROUP_SIZE).toBe(16);
  });

  it('not spent: a fast call gives the full list, outcome ok, budget_spent false', async () => {
    const b = build(lotsOf());
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(100);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 100, budget_spent: false });
    expect(typeof b.lines[0]?.duration_ms).toBe('number');
  });

  it('spent before the second wave of pages: no further page is read, the call answers outcome partial with no seed', async () => {
    // 8 s for page 0 (M7-T165: the pages come in two waves, page 0 alone, then the rest together): the budget is spent before the
    // second wave, so only page 0 is read, and seeding starts at once spent. No candidates; the next call reads the rest.
    const b = build(lotsOf(), { pageMs: 8000 });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 300 });
    expect(outcome.kind).toBe('ok');
    expect(b.pageOffsets).toStrictEqual([0]);
    expect(b.lines[0]).toMatchObject({ outcome: 'partial', pages_read: 1, returned: 0, budget_spent: true });
    expect(b.seededIds.size).toBe(0);
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toStrictEqual([]);
  });

  it('a second wave that runs past the budget keeps its pages and seeds nothing (the call answers, outcome ok, budget_spent true)', async () => {
    // 3 s a page: page 0 ends at 3 s (not spent, so the second wave starts); the four pages of the wave together end at 15 s, past
    // the budget, so no seed starts. The pages are kept: the next call reads none of them again.
    const b = build(lotsOf(), { pageMs: 3000 });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 300 });
    expect(outcome.kind).toBe('ok');
    expect(b.pageOffsets).toStrictEqual([0, 200, 400, 600, 800]);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: 0, budget_spent: true });
    expect(b.seededIds.size).toBe(0);
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toStrictEqual([]);
  });

  it('the pages read in a call that runs out of time are kept: the next call reads only the page it did not read', async () => {
    const b = build(lotsOf(), { pageMs: 3000 });
    await b.service.get(new Date(T0), { lookLimit: 300 });
    b.pageOffsets.length = 0;
    const outcome = await b.service.get(new Date(T0), { lookLimit: 300 });
    // Pages 0, 200 and 400 come from the cache (no time); page 600 and 800 are read now, 3 s each, within the budget.
    expect(b.pageOffsets).toStrictEqual([0, 200, 400, 600, 800]);
    expect(outcome.kind).toBe('ok');
    expect(b.lines[1]).toMatchObject({ outcome: 'ok', pages_read: 5, budget_spent: false });
    expect(b.seededIds.size).toBeGreaterThan(0);
  });

  it('spent while seeding: no further group starts, the written lots are the answer (fewer than asked, not an error)', async () => {
    // Pages are free. A seeded lot takes 500 ms: group 1 (16 lots) ends at 8 s, past the budget, so no second group starts.
    const b = build(lotsOf(), { seedMs: 500 });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.lookCandidates).toHaveLength(SEED_GROUP_SIZE);
    expect(b.seededIds.size).toBe(SEED_GROUP_SIZE);
    expect(b.lines[0]).toMatchObject({ outcome: 'ok', pages_read: 5, returned: SEED_GROUP_SIZE, budget_spent: true });
    expect(b.lines[0]?.error).toBeUndefined();
  });

  it('a repeated call makes progress: the lots already seeded are not written again, the next ones are added', async () => {
    // 100 ms a new lot: 16-lot groups cost 1.6 s; groups start at 0, 1.6, 3.2, 4.8 and 6.4 s, so the first call seeds 80 lots.
    const b = build(lotsOf(), { seedMs: 100 });
    const first = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(b.lines[0]).toMatchObject({ returned: 80, budget_spent: true });
    expect(b.seededIds.size).toBe(80);
    if (first.kind !== 'ok') throw new Error('first call is not ok');
    expect(first.lookCandidates).toHaveLength(80);

    // The second call: the first 80 are cached (no write, no time), the next 20 are seeded within the budget.
    const writes: string[] = [];
    const realWrite = b.store.writeCoffee.bind(b.store);
    b.store.writeCoffee = (id, result, fetchedAt, options) => {
      writes.push(id);
      return realWrite(id, result, fetchedAt, options);
    };
    const again = await b.service.get(new Date(T0), { lookLimit: 100 });
    expect(again.kind).toBe('ok');
    if (again.kind !== 'ok') return;
    expect(b.lines[1]).toMatchObject({ returned: 100, budget_spent: false });
    expect(again.lookCandidates).toHaveLength(100);
    expect(again.lookCandidates.slice(0, 80)).toStrictEqual(first.lookCandidates);
    // Only the 20 new lots were written: the 80 seeded ones were skipped.
    expect(writes).toHaveLength(20);
    expect(new Set(writes).size).toBe(20);
    for (const id of writes) expect(first.lookCandidates.some((candidate) => candidate.catalogueCoffeeId === id)).toBe(false);
  });

  it('the day lists are unchanged by the budget: the list is served (a pick of checked coffees is not made here)', async () => {
    const b = build(lotsOf(), { seedMs: 500 });
    const outcome = await b.service.get(new Date(T0), { lookLimit: 300 });
    expect(outcome.kind).toBe('ok');
    expect(b.daily.at(-1)?.operation).toBe('coffeedb-daily');
  });
});

describe('seedInGroups with a stop check (M7-T164)', () => {
  it('stops before the next group when the check says so, and reports it stopped', async () => {
    const lots = Array.from({ length: 50 }, (_, i) => i);
    let checks = 0;
    const result = await seedInGroups(
      lots,
      50,
      () => Promise.resolve(true),
      16,
      () => {
        checks += 1;
        return checks > 2;
      },
    );
    // Groups start after the first two checks: two groups of 16 are written, then the third check stops.
    expect(result.written).toStrictEqual(lots.slice(0, 32));
    expect(result.stopped).toBe(true);
  });

  it('a check that never says stop changes nothing: the limit is filled, not stopped', async () => {
    const lots = Array.from({ length: 50 }, (_, i) => i);
    const result = await seedInGroups(lots, 20, () => Promise.resolve(true), 16, () => false);
    expect(result.written).toStrictEqual(lots.slice(0, 20));
    expect(result.stopped).toBe(false);
  });

  it('no stop is reported when the lots run out, even if the check is asked again', async () => {
    let asks = 0;
    const result = await seedInGroups(['a', 'b'], 5, () => Promise.resolve(true), 16, () => {
      asks += 1;
      return asks > 1;
    });
    expect(result.written).toStrictEqual(['a', 'b']);
    expect(result.stopped).toBe(false);
    expect(asks).toBe(1);
  });
});

describe('the seed skip of a lot already cached (M7-T164)', () => {
  it('a coffee cached by coffee() (no coffee way back) is seeded again: the way back is written, not skipped', async () => {
    const b = build(lotsOf());
    const today = new Date(T0).toISOString().slice(0, 10);
    const page = await b.source.newestOfferedLots(today, 0);
    if (page.kind !== 'ok') throw new Error('page is not ok');
    const lot = page.value.items.find((item) => item.offered && item.imageId !== undefined);
    if (lot === undefined) throw new Error('no lot');
    // coffee() caches the coffee, its roaster and its picture, but writes no coffee way back: the lot is cached and not seeded.
    const read = await b.source.coffee({ catalogueCoffeeId: lot.catalogueCoffeeId, coffeeId: lot.coffeeId, roasterSlug: lot.roasterSlug });
    expect(read.kind).toBe('ok');
    expect(await b.store.hasLiveCoffeeRef(lot.catalogueCoffeeId)).toBe(false);
    const writtenRefs: unknown[][] = [];
    const writeRefs = b.store.writeRefs.bind(b.store);
    b.store.writeRefs = (refs, listedAt) => {
      writtenRefs.push([...refs]);
      return writeRefs(refs, listedAt);
    };
    expect(await b.source.seed([lot])).toHaveLength(1);
    // One write of the refs, and it holds the coffee's own way back.
    expect(writtenRefs).toHaveLength(1);
    expect(writtenRefs[0]).toContainEqual(expect.objectContaining({ kind: 'coffee', catalogueCoffeeId: lot.catalogueCoffeeId }));
    expect(await b.store.hasLiveCoffeeRef(lot.catalogueCoffeeId)).toBe(true);
    // Now all three are there: a second seed writes nothing.
    expect(await b.source.seed([lot])).toHaveLength(1);
    expect(writtenRefs).toHaveLength(1);
  });

  it('a second seed of the same lot writes nothing and still returns it as seeded', async () => {
    const b = build(lotsOf());
    const page = await b.source.newestOfferedLots(new Date(T0).toISOString().slice(0, 10), 0);
    if (page.kind !== 'ok') throw new Error('page is not ok');
    const lot = page.value.items.find((item) => item.offered && item.imageId !== undefined);
    if (lot === undefined) throw new Error('no lot');
    expect(await b.source.seed([lot])).toHaveLength(1);
    const writeRefs = b.store.writeRefs.bind(b.store);
    let refWrites = 0;
    b.store.writeRefs = (refs, listedAt) => {
      refWrites += 1;
      return writeRefs(refs, listedAt);
    };
    expect(await b.source.seed([lot])).toHaveLength(1);
    expect(refWrites).toBe(0);
  });
});
