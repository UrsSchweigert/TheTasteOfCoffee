// The Highlight is filled up to three from earlier flagged coffees, newest first (ADR 0095 addendum 2026-12-15).
// Over the real store on the in-memory condition table and a made-up CoffeeDB behind a fake fetch.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import type { DailyOutcome } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const HOUR = 60 * 60 * 1000;

/** Coffees 1 to 6; roaster is the number, except `sameRoaster` (coffee 6 shares the roaster of coffee 5). No pictures: no look top-up. */
function setup(lots: LotSpec[]) {
  const roasterOf = (n: number): number => lots.find((spec) => spec.n === n)?.roaster ?? n;
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const respond = respondWith(newWorld(lots));
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const lookup = createCoffeeDbLookup({ store, daily: store, switchOn: () => Promise.resolve(true), apiKey: () => Promise.resolve(FAKE_KEY), fetch, now: () => clock.now, log: () => undefined, limits: DEFAULT_LIMITS });
  const service = createDailyService({ source: lookup.daily, store, dailyOn: () => Promise.resolve(true), log: () => undefined, logCandidates: () => undefined });
  /** Flags coffee n as good at the given hours before the test's now. */
  const flag = (n: number, hoursAgo: number): Promise<unknown> =>
    store.setHighlightQuality(idOf(n), 'good', { coffeeId: uuidOf(n), roasterSlug: slugOf(roasterOf(n)), countryCode: 'de' }, new Date(T0 - hoursAgo * HOUR));
  const get = (): Promise<DailyOutcome> => service.get(new Date(clock.now));
  /** Writes the day's global list from the given coffees. */
  const list = async (...ns: number[]): Promise<void> => {
    await store.writePreparedList('global', '2026-12-07', ns.map((n) => ({ catalogueCoffeeId: idOf(n), coffeeId: uuidOf(n), roasterSlug: slugOf(roasterOf(n)) })), new Date(T0));
    await store.setPreparedScopes('2026-12-07', ['global']);
  };
  return { store, flag, get, list };
}

const checked = (outcome: DailyOutcome): string[] => {
  if (outcome.kind !== 'ok') throw new Error('expected an answer');
  return outcome.items.map((item) => item.coffee.catalogueCoffeeId);
};
const lots = (dead: number[] = []): LotSpec[] =>
  [1, 2, 3, 4, 5, 6].map((n) => ({ n, roaster: n, country: 'DE', daysAgo: n, picture: false, ...(dead.includes(n) ? { available: false } : {}) }));

describe('the Highlight is filled up to three', () => {
  it('two live coffees today and older flags: three, today\'s two first, then the newest earlier one', async () => {
    const s = setup(lots([1]));
    // Today's list: coffees 1 (dead) and 2, 3 only; older flags 4 (newest), 5, 6.
    await s.flag(4, 10);
    await s.flag(5, 20);
    await s.flag(6, 30);
    await s.flag(2, 1);
    await s.flag(3, 2);
    await s.flag(1, 3);
    await s.list(1, 2, 3);
    const ids = checked(await s.get());
    expect(ids).toStrictEqual([idOf(2), idOf(3), idOf(4)]);
  });

  it('skips dead coffees and repeats, newest first', async () => {
    const s = setup(lots([4]));
    await s.flag(2, 1);
    await s.flag(3, 2);
    await s.flag(4, 3);
    await s.flag(5, 4);
    await s.flag(6, 5);
    await s.list(2);
    const ids = checked(await s.get());
    expect(ids).toStrictEqual([idOf(2), idOf(3), idOf(5)]);
    expect(new Set(ids).size).toBe(3);
  });

  it('keeps one coffee per roaster where possible, and takes a second of a roaster only when still short', async () => {
    const two = lots().map((spec) => (spec.n === 3 ? { ...spec, roaster: 2 } : spec));
    const s = setup(two);
    await s.flag(2, 1);
    await s.flag(3, 2);
    await s.flag(4, 3);
    await s.flag(5, 4);
    await s.list(2);
    expect(checked(await s.get())).toStrictEqual([idOf(2), idOf(4), idOf(5)]);
    const only = setup(two);
    await only.flag(2, 1);
    await only.flag(3, 2);
    await only.flag(4, 3);
    await only.list(2);
    expect(checked(await only.get())).toStrictEqual([idOf(2), idOf(4), idOf(3)]);
  });

  it('with only two coffees in all, two', async () => {
    const s = setup(lots());
    await s.flag(2, 1);
    await s.flag(3, 2);
    await s.list(2);
    expect(checked(await s.get())).toStrictEqual([idOf(2), idOf(3)]);
  });
});
