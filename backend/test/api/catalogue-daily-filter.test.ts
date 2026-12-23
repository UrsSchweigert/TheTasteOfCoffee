// GET /catalogue_daily with the descriptions switch on: only coffees with a description and a picture, an empty list is a normal 200
// (ADR 0095 addendum 2026-12-21). The description reaches neither the body nor a log line.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { T0, newWorld, respondWith, slugOf, uuidOf } from '../coffeedb/daily-world.ts';
import type { LotSpec } from '../coffeedb/daily-world.ts';
import { FAKE_KEY } from '../coffeedb/fixtures.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { entitled, harness } from './helpers.ts';

const TEXT = 'A washed lot from a small farm, roasted light for filter.';

async function setup(lots: LotSpec[], options: { descriptionsOn?: boolean; pictures?: boolean } = {}) {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(T0) });
  const respond = respondWith(newWorld(lots));
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const logs: string[] = [];
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    descriptionsOn: () => Promise.resolve(options.descriptionsOn ?? true),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => T0,
    log: (line) => logs.push(JSON.stringify(line)),
    limits: DEFAULT_LIMITS,
    dailyJobCallCap: 200,
  });
  const daily = createDailyService({
    source: lookup.daily,
    store,
    dailyOn: () => Promise.resolve(true),
    log: (line) => logs.push(JSON.stringify(line)),
    logCandidates: (line) => logs.push(JSON.stringify(line)),
  });
  const h = harness({
    store: entitled(new FakeStore()),
    now: () => new Date(T0),
    daily,
    coffeeDb: { lookup, kept: store, picturesOn: () => Promise.resolve(options.pictures ?? true) },
  });
  for (let n = 1; n <= lots.length; n += 1) {
    await store.setHighlightQuality(catalogueCoffeeId(uuidOf(n)), 'good', { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'de' }, new Date(T0 - n * 60_000));
  }
  return { h, logs };
}

const lots = (count: number, extra: (n: number) => Partial<LotSpec> = () => ({})): LotSpec[] =>
  Array.from({ length: count }, (_, i) => ({ n: i + 1, daysAgo: 1 + i, picture: true, description: TEXT, ...extra(i + 1) }));

describe('GET /catalogue_daily with descriptions on', () => {
  it('answers coffees with a picture and keeps the description out of the body and the logs', async () => {
    const s = await setup(lots(5));
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(200);
    const body = CatalogueDailySchema.parse(response.body);
    expect(body.coffees).toHaveLength(3);
    for (const item of body.coffees) expect(item.coffee.image_id).toBeDefined();
    const text = JSON.stringify([response.result.body, s.logs, s.h.logs]);
    expect(text).not.toContain('washed lot');
    expect(text).not.toContain('description');
  });

  it('answers 200 with an empty list when no coffee qualifies', async () => {
    const s = await setup(lots(5, () => ({ description: null })));
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(200);
    expect(CatalogueDailySchema.parse(response.body).coffees).toStrictEqual([]);
  });

  it('with pictures off the picture rule is not applied', async () => {
    const noPicture = lots(5, () => ({ picture: false }));
    const off = await setup(noPicture, { pictures: false });
    expect(CatalogueDailySchema.parse((await off.h.call('GET', '/catalogue_daily')).body).coffees).toHaveLength(3);
    const on = await setup(noPicture, { pictures: true });
    expect(CatalogueDailySchema.parse((await on.h.call('GET', '/catalogue_daily')).body).coffees).toStrictEqual([]);
  });

  it('with descriptions off the shelf is unfiltered', async () => {
    const s = await setup(lots(5, () => ({ description: null })), { descriptionsOn: false });
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(CatalogueDailySchema.parse(response.body).coffees).toHaveLength(3);
  });
});
