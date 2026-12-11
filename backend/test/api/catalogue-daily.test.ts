// GET /catalogue_daily (M7-T100; ADR 0073) through the router, with the real
// daily service, lookup and CoffeeDB store over the in-memory condition table
// and a made-up CoffeeDB (test/coffeedb/daily-world.ts). No test reaches
// CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { pictureId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { DAY, T0, germanLots, newWorld, respondWith } from '../coffeedb/daily-world.ts';
import { FAKE_KEY } from '../coffeedb/fixtures.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, entitled, harness } from './helpers.ts';

const PRIVATE = { 'content-type': 'application/json', 'cache-control': 'private, no-store' };

function setup(options: { readonly pictures?: boolean; readonly wired?: boolean } = {}) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const world = newWorld(germanLots(30, 1, { picture: true }));
  const state = { dailyOn: true, lookupOn: true };
  const calls: URL[] = [];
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
    limits: DEFAULT_LIMITS,
  });
  const daily = createDailyService({ source: lookup.daily, store, dailyOn: () => Promise.resolve(state.dailyOn), log: () => undefined });
  const h = harness({
    store: entitled(new FakeStore()),
    now: () => new Date(clock.now),
    ...(options.wired === false ? {} : { daily, coffeeDb: { lookup, kept: store, picturesOn: () => Promise.resolve(options.pictures === true) } }),
  });
  return { h, table, clock, state, calls, world, store };
}

describe('GET /catalogue_daily', () => {
  it('answers up to three coffees with their roasters, as the contract says, private and not cached', async () => {
    const s = setup();
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(200);
    expect(response.result.headers).toEqual(PRIVATE);
    const body = CatalogueDailySchema.parse(response.body);
    expect(body.date).toBe('2026-12-07');
    expect(body.next_change_at).toBe('2026-12-08T00:00:00.000Z');
    expect(body.coffees).toHaveLength(3);
    for (const item of body.coffees) {
      expect(item.coffee.available).toBe(true);
      expect(item.roaster.name).toMatch(/Example$/);
      expect(item.coffee.coffeedb_url).toMatch(/^https:\/\/coffeedb\.pro\/coffees\//);
      expect(item.coffee).not.toHaveProperty('image_id');
    }
    const text = response.result.body ?? '';
    for (const key of ['"coffee_id"', '"roaster_slug"', '"slug"', '"image_url"', 'images.example']) expect(text).not.toContain(key);
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'getCatalogueDaily', status: 200 });
  });

  it('is the same for every caller, and no user id is read, stored or counted', async () => {
    const s = setup();
    const alice = await s.h.call('GET', '/catalogue_daily', { sub: ALICE_SUB });
    const bob = await s.h.call('GET', '/catalogue_daily', { sub: BOB_SUB });
    expect(bob.body).toStrictEqual(alice.body);
    expect(JSON.stringify([...s.table.items.values()])).not.toContain(ALICE_SUB);
    expect(JSON.stringify([...s.table.items.values()])).not.toContain(BOB_SUB);
    expect(s.table.keys('USER#')).toStrictEqual([]);
    // The second caller made no source call.
    const after = s.calls.length;
    await s.h.call('GET', '/catalogue_daily', { sub: BOB_SUB });
    expect(s.calls).toHaveLength(after);
  });

  it('needs a token', async () => {
    const s = setup();
    const response = await s.h.call('GET', '/catalogue_daily', { sub: null });
    expect(response.status).toBe(401);
    expect(s.calls).toHaveLength(0);
  });

  it('a query or a body is 400, before anything is read', async () => {
    const s = setup();
    expect((await s.h.call('GET', '/catalogue_daily', { query: 'country_id=x' })).status).toBe(400);
    expect((await s.h.call('GET', '/catalogue_daily', { body: '{}' })).status).toBe(400);
    expect((await s.h.call('POST', '/catalogue_daily', { json: {} })).status).toBe(404);
    expect(s.calls).toHaveLength(0);
  });

  it('carries image_id while pictures are on, and leaves it out while they are off', async () => {
    const on = setup({ pictures: true });
    const body = CatalogueDailySchema.parse((await on.h.call('GET', '/catalogue_daily')).body);
    for (const item of body.coffees) {
      expect(item.coffee.image_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      // The id stands for a picture whose way back exists and hashes to it.
      const back = await on.store.readPicture(item.coffee.image_id ?? '');
      expect(back?.imageUrl).toMatch(/^https:\/\/images\.example\/lot-\d+\.jpg$/);
      expect(pictureId(back?.imageUrl ?? '')).toBe(item.coffee.image_id);
    }
    expect(new Set(body.coffees.map((c) => c.coffee.image_id)).size).toBe(3);
    const off = setup({ pictures: false });
    const without = CatalogueDailySchema.parse((await off.h.call('GET', '/catalogue_daily')).body);
    for (const item of without.coffees) expect(item.coffee).not.toHaveProperty('image_id');
  });

  it('answers 503 with no body and no source call when the daily switch or the lookup switch is off', async () => {
    const s = setup();
    s.state.dailyOn = false;
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(503);
    expect(response.result.body).toBeUndefined();
    s.state.dailyOn = true;
    s.state.lookupOn = false;
    expect((await s.h.call('GET', '/catalogue_daily')).status).toBe(503);
    expect(s.calls).toHaveLength(0);
    expect(s.h.logs.at(-1)).toStrictEqual({ operation: 'getCatalogueDaily', status: 503, request_id: 'request-1', error: 'CoffeeDbNotReachableError' });
  });

  it('answers 503 when the feature is not set up at all', async () => {
    const s = setup({ wired: false });
    expect((await s.h.call('GET', '/catalogue_daily')).status).toBe(503);
  });

  it('answers 503 when CoffeeDB cannot be asked and no pick exists, then 200 once it can', async () => {
    const s = setup();
    s.world.down = true;
    expect((await s.h.call('GET', '/catalogue_daily')).status).toBe(503);
    s.world.down = false;
    expect((await s.h.call('GET', '/catalogue_daily')).status).toBe(200);
  });

  it('answers an empty list as a normal 200', async () => {
    const s = setup();
    s.world.lots = [];
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(200);
    expect(CatalogueDailySchema.parse(response.body).coffees).toStrictEqual([]);
  });

  it('shows the next day\'s date after midnight UTC', async () => {
    const s = setup();
    await s.h.call('GET', '/catalogue_daily');
    s.clock.now = T0 + DAY;
    const next = CatalogueDailySchema.parse((await s.h.call('GET', '/catalogue_daily')).body);
    expect(next.date).toBe('2026-12-08');
    expect(next.next_change_at).toBe('2026-12-09T00:00:00.000Z');
  });
});
