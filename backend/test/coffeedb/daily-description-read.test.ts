// The daily source's described read (ADR 0095 addendum, ADR 0076): a coffee is asked with its description while the switch is on,
// a coffee cached without a description state is read once more, one cached as having none is not, and with the switch off
// no described read is made. Over the real store on the in-memory condition table and a made-up CoffeeDB behind a fake fetch.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec, World } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const entryOf = (n: number) => ({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)), coffeeId: uuidOf(n), roasterSlug: slugOf(n) });

function setup(lots: LotSpec[], options: { descriptionsOn?: boolean | 'throws'; jobCap?: number } = {}) {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(T0) });
  const world: World = { ...newWorld(lots), singleReads: [] };
  const respond = respondWith(world);
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const logs: string[] = [];
  const on = options.descriptionsOn ?? true;
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    descriptionsOn: () => (on === 'throws' ? Promise.reject(new Error('unreadable')) : Promise.resolve(on)),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => T0,
    log: (line) => logs.push(JSON.stringify(line)),
    limits: DEFAULT_LIMITS,
    ...(options.jobCap === undefined ? {} : { dailyJobCallCap: options.jobCap }),
  });
  return { lookup, store, world, logs };
}

const text = 'A washed lot from a small farm, roasted light for filter.';

describe('the daily source reads a description', () => {
  it('asks with the description field and answers it', async () => {
    const s = setup([{ n: 1, description: text }]);
    const found = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(found).toMatchObject({ kind: 'ok', value: { description: text } });
    expect(s.world.singleReads).toStrictEqual([{ n: 1, described: true }]);
  });

  it('a coffee cached with a description is served from the cache', async () => {
    const s = setup([{ n: 1, description: text }]);
    await s.lookup.daily.coffee(entryOf(1), { description: true });
    const again = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(again).toMatchObject({ kind: 'ok', value: { description: text } });
    expect(s.world.singleReads).toHaveLength(1);
  });

  it('a coffee cached as having none (null) is not read again and answers none', async () => {
    const s = setup([{ n: 1, description: null }]);
    const first = await s.lookup.daily.coffee(entryOf(1), { description: true });
    const second = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(first.kind === 'ok' && first.value.description).toBe(undefined);
    expect(second.kind === 'ok' && second.value.description).toBe(undefined);
    expect(s.world.singleReads).toHaveLength(1);
  });

  it('a coffee cached without a description state is read once more, then not again', async () => {
    const s = setup([{ n: 1, description: text }]);
    // A plain read (no description asked) caches the coffee with no description state.
    await s.lookup.daily.coffee(entryOf(1));
    expect(s.world.singleReads).toStrictEqual([{ n: 1, described: false }]);
    const asked = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(asked).toMatchObject({ kind: 'ok', value: { description: text } });
    await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(s.world.singleReads).toStrictEqual([
      { n: 1, described: false },
      { n: 1, described: true },
    ]);
  });

  it('a coffee seeded from a list page is read once more when asked', async () => {
    const s = setup([{ n: 1, daysAgo: 1, country: 'DE', description: text }]);
    const page = await s.lookup.daily.newestOfferedLots('2026-12-07', 0);
    if (page.kind !== 'ok') throw new Error('expected a page');
    await s.lookup.daily.seed(page.value.items);
    expect(s.world.singleReads).toHaveLength(0);
    const asked = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(asked).toMatchObject({ kind: 'ok', value: { description: text } });
    expect(s.world.singleReads).toStrictEqual([{ n: 1, described: true }]);
  });

  it('with the switch off no described read is made, and nothing is re-read', async () => {
    const s = setup([{ n: 1, description: text }], { descriptionsOn: false });
    await s.lookup.daily.coffee(entryOf(1), { description: true });
    const again = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(again.kind === 'ok' && again.value.description).toBe(undefined);
    expect(s.world.singleReads).toStrictEqual([{ n: 1, described: false }]);
    expect(await s.lookup.daily.descriptionsOn()).toBe(false);
  });

  it('an unreadable switch is off', async () => {
    const s = setup([{ n: 1, description: text }], { descriptionsOn: 'throws' });
    expect(await s.lookup.daily.descriptionsOn()).toBe(false);
    await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(s.world.singleReads).toStrictEqual([{ n: 1, described: false }]);
  });

  it('a failed re-read serves the cached coffee without a description and caches nothing new', async () => {
    const s = setup([{ n: 1, description: text }]);
    await s.lookup.daily.coffee(entryOf(1));
    s.world.failSingle = new Set([1]);
    const failed = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(failed.kind === 'ok' && failed.value.description).toBe(undefined);
    s.world.failSingle = new Set();
    const later = await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(later).toMatchObject({ kind: 'ok', value: { description: text } });
  });

  it('a described read is counted against the job cap', async () => {
    const s = setup([{ n: 1, description: text }, { n: 2, description: text }], { jobCap: 1 });
    expect((await s.lookup.daily.coffee(entryOf(1), { description: true })).kind).toBe('ok');
    expect((await s.lookup.daily.coffee(entryOf(2), { description: true })).kind).toBe('not_reachable');
    expect(s.world.singleReads).toHaveLength(1);
  });

  it('the description is in no log line', async () => {
    const s = setup([{ n: 1, description: text }]);
    await s.lookup.daily.coffee(entryOf(1), { description: true });
    expect(s.logs.length).toBeGreaterThan(0);
    for (const line of s.logs) expect(line).not.toContain('washed lot');
  });
});
