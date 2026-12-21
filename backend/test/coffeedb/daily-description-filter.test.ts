// "Highlight of the day" shows only coffees with a roaster's description and a picture (ADR 0095 addendum 2026-12-21).
// The real daily service and lookup over the in-memory condition table and a made-up CoffeeDB behind a fake fetch.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { DESCRIPTION_CHECKS_MAX, REQUEST_BUDGET_MS, createDailyService } from '../../src/coffeedb/daily.ts';
import type { DailyLogLine, DailyOutcome } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { DailySource } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec, World } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const TEXT = 'A washed lot from a small farm, roasted light for filter.';
const SECRET_WORDS = ['washed lot', 'small farm'];

/** Coffees 1..count: German, each its own roaster, a picture and a description unless the spec says otherwise. */
const lotsOf = (count: number, extra: (n: number) => Partial<LotSpec> = () => ({})): LotSpec[] =>
  Array.from({ length: count }, (_, i) => ({ n: i + 1, daysAgo: 1 + (i % 20), picture: true, description: TEXT, ...extra(i + 1) }));

interface Options {
  descriptionsOn?: boolean;
  flags?: number;
  /** Fake milliseconds added to the request clock by each coffee read. */
  coffeeMs?: number;
}

function setup(lots: LotSpec[], options: Options = {}) {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(T0) });
  const world: World = { ...newWorld(lots), singleReads: [] };
  const respond = respondWith(world);
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const logs: string[] = [];
  const state = { descriptionsOn: options.descriptionsOn ?? true };
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    descriptionsOn: () => Promise.resolve(state.descriptionsOn),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => T0,
    log: (line) => logs.push(JSON.stringify(line)),
    limits: DEFAULT_LIMITS,
    dailyJobCallCap: 200,
  });
  const clock = { ms: 0 };
  const source: DailySource = {
    ...lookup.daily,
    coffee: async (entry, asked) => {
      const found = await lookup.daily.coffee(entry, asked);
      clock.ms += options.coffeeMs ?? 0;
      return found;
    },
  };
  const lines: DailyLogLine[] = [];
  const service = createDailyService({
    source,
    store,
    dailyOn: () => Promise.resolve(true),
    log: (line) => {
      lines.push(line);
      logs.push(JSON.stringify(line));
    },
    logCandidates: (line) => logs.push(JSON.stringify(line)),
    clockMs: () => clock.ms,
  });
  const flag = async (count: number): Promise<void> => {
    for (let n = 1; n <= count; n += 1) {
      await store.setHighlightQuality(idOf(n), 'good', { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'de' }, new Date(T0 - n * 60_000));
    }
  };
  const get = (request: { picturesOn?: boolean } = { picturesOn: true }): Promise<DailyOutcome> => service.get(new Date(T0), request);
  return { world, state, flag, get, logs, lines, store };
}

const idsOf = (outcome: DailyOutcome): string[] => {
  if (outcome.kind !== 'ok') throw new Error('expected an answer');
  return outcome.items.map((item) => item.coffee.catalogueCoffeeId);
};

describe('the shelf keeps only coffees with a description and a picture', () => {
  it('shows the coffees that have both, and reads each with its description', async () => {
    const s = setup(lotsOf(6));
    await s.flag(6);
    const ids = idsOf(await s.get());
    expect(ids).toHaveLength(3);
    expect(s.world.singleReads?.every((read) => read.described)).toBe(true);
  });

  it('a coffee read once with its description is not read again by a second request', async () => {
    const s = setup(lotsOf(6));
    await s.flag(6);
    await s.get();
    const reads = s.world.singleReads?.length ?? 0;
    expect(reads).toBeGreaterThan(0);
    await s.get();
    expect(s.world.singleReads).toHaveLength(reads);
  });

  it('leaves out a coffee known to have no description (null) and does not read it again', async () => {
    const s = setup(lotsOf(6, (n) => (n <= 3 ? { description: null } : {})));
    await s.flag(6);
    const first = idsOf(await s.get());
    expect(first.sort()).toStrictEqual([idOf(4), idOf(5), idOf(6)].sort());
    const reads = s.world.singleReads?.length ?? 0;
    expect(reads).toBeGreaterThanOrEqual(3);
    await s.get();
    expect(s.world.singleReads).toHaveLength(reads);
  });

  it('keeps the order: a coffee left out only makes the next ones take its place', async () => {
    const all = setup(lotsOf(8));
    await all.flag(8);
    const unfiltered = idsOf(await all.get());
    const gap = unfiltered[0] ?? '';
    const n = Number.parseInt(uuidOf(1).slice(-12), 10);
    expect(n).toBe(1);
    const which = [1, 2, 3, 4, 5, 6, 7, 8].find((k) => idOf(k) === gap) ?? 0;
    const cut = setup(lotsOf(8, (k) => (k === which ? { description: null } : {})));
    await cut.flag(8);
    const filtered = idsOf(await cut.get());
    expect(filtered).not.toContain(gap);
    expect(filtered).toHaveLength(3);
    expect(filtered.slice(0, 2)).toStrictEqual(unfiltered.slice(1, 3));
  });

  it('a coffee cached without a description state is read once with it, and then not again', async () => {
    const s = setup(lotsOf(6));
    await s.flag(6);
    // A first request with the switch off caches the coffees with no description state.
    s.state.descriptionsOn = false;
    const plain = idsOf(await s.get());
    expect(s.world.singleReads?.every((read) => !read.described)).toBe(true);
    s.world.singleReads = [];
    s.state.descriptionsOn = true;
    expect(idsOf(await s.get())).toStrictEqual(plain);
    const firstReads = [...(s.world.singleReads ?? [])];
    expect(firstReads.length).toBeGreaterThan(0);
    expect(firstReads.every((read) => read.described)).toBe(true);
    expect(new Set(firstReads.map((read) => read.n)).size).toBe(firstReads.length);
    await s.get();
    expect(s.world.singleReads).toHaveLength(firstReads.length);
  });

  it('with the descriptions switch off nothing is filtered and no described read is made', async () => {
    const s = setup(lotsOf(6, () => ({ description: null })), { descriptionsOn: false });
    await s.flag(6);
    const ids = idsOf(await s.get());
    expect(ids).toHaveLength(3);
    expect(s.world.singleReads?.every((read) => !read.described)).toBe(true);
    expect(s.lines.at(-1)?.filtered).toBe(0);
  });

  it('the picture rule applies while pictures are on, and only then', async () => {
    const s = setup(lotsOf(6, (n) => (n <= 3 ? { picture: false } : {})));
    await s.flag(6);
    const withPictures = idsOf(await s.get({ picturesOn: true }));
    expect(withPictures).toHaveLength(3);
    for (const id of withPictures) expect([idOf(4), idOf(5), idOf(6)]).toContain(id);
    const without = setup(lotsOf(6, (n) => (n <= 3 ? { picture: false } : {})));
    await without.flag(6);
    const ids = idsOf(await without.get({ picturesOn: false }));
    expect(ids).toHaveLength(3);
    expect(ids.some((id) => [idOf(1), idOf(2), idOf(3)].includes(id))).toBe(true);
  });

  it('answers fewer than three when fewer qualify', async () => {
    const s = setup(lotsOf(5, (n) => (n > 2 ? { description: null } : {})));
    await s.flag(5);
    const ids = idsOf(await s.get());
    expect(ids.sort()).toStrictEqual([idOf(1), idOf(2)].sort());
  });

  it('answers an empty list, not an error, when none qualify', async () => {
    const s = setup(lotsOf(5, () => ({ description: null })));
    await s.flag(5);
    const outcome = await s.get();
    expect(outcome.kind).toBe('ok');
    expect(idsOf(outcome)).toStrictEqual([]);
    expect(s.lines.at(-1)).toMatchObject({ shown: 0, filtered: 5 });
  });

  it('a read that fails leaves that coffee out of this request only, and nothing is cached for it', async () => {
    const s = setup(lotsOf(3));
    await s.flag(3);
    s.world.failSingle = new Set([1, 2, 3]);
    const failed = await s.get();
    expect(failed.kind === 'ok' ? failed.items : []).toHaveLength(0);
    s.world.failSingle = new Set();
    expect(idsOf(await s.get())).toHaveLength(3);
  });

  it('is the same for two requests of the day', async () => {
    const s = setup(lotsOf(10, (n) => (n % 3 === 0 ? { description: null } : {})));
    await s.flag(10);
    const first = idsOf(await s.get());
    const second = idsOf(await s.get());
    expect(second).toStrictEqual(first);
    const other = setup(lotsOf(10, (n) => (n % 3 === 0 ? { description: null } : {})));
    await other.flag(10);
    expect(idsOf(await other.get())).toStrictEqual(first);
  });

  it('checks at most the cap of coffees in one request (fill)', async () => {
    const s = setup(lotsOf(40, () => ({ description: null })));
    await s.flag(40);
    expect(idsOf(await s.get())).toStrictEqual([]);
    expect(s.world.singleReads).toHaveLength(DESCRIPTION_CHECKS_MAX);
  });

  it('checks at most the cap of coffees in one request (top-up from the look candidates)', async () => {
    const s = setup(lotsOf(60, () => ({ description: null })));
    expect(idsOf(await s.get())).toStrictEqual([]);
    expect(s.world.singleReads?.length ?? 0).toBeLessThanOrEqual(DESCRIPTION_CHECKS_MAX);
    expect(s.world.singleReads?.length ?? 0).toBeGreaterThan(0);
  });

  it('tops up an empty day with unflagged coffees that have both', async () => {
    const s = setup(lotsOf(10, (n) => (n <= 2 ? { description: null } : {})));
    const outcome = await s.get();
    const items = outcome.kind === 'ok' ? outcome.items : [];
    expect(items).toHaveLength(3);
    expect(items.every((item) => item.lookUnchecked === true)).toBe(true);
    expect(items.map((item) => item.coffee.catalogueCoffeeId)).not.toContain(idOf(1));
  });

  it('the request budget stops the checks', async () => {
    const s = setup(lotsOf(40, () => ({ description: null })), { coffeeMs: REQUEST_BUDGET_MS / 3 });
    await s.flag(40);
    // Nothing shown and the time spent: the answer is "try again" (503), not an empty shelf.
    expect((await s.get()).kind).toBe('unavailable');
    expect(s.world.singleReads?.length ?? 99).toBeLessThan(DESCRIPTION_CHECKS_MAX);
    expect(s.lines.at(-1)?.budget_stage).not.toBe('none');
  });

  it('keeps the description out of the shown items and out of every log line', async () => {
    const s = setup(lotsOf(6));
    await s.flag(6);
    const outcome = await s.get();
    if (outcome.kind !== 'ok') throw new Error('expected an answer');
    expect(outcome.items.length).toBeGreaterThan(0);
    for (const item of outcome.items) expect(item.coffee).not.toHaveProperty('description');
    expect(JSON.stringify(outcome)).not.toContain('washed lot');
    expect(s.logs.length).toBeGreaterThan(0);
    for (const line of s.logs) for (const word of SECRET_WORDS) expect(line).not.toContain(word);
  });
});
