// A PUT .../look_result whose write raced another write (M7-T159; ADR 0095
// addendum): the raced write is repeated (three tries in all), a report whose
// write keeps racing answers 503 (not 500), and only a report that took effect
// counts against the daily cap. The real store runs on the in-memory condition
// table; the race is injected in front of the two writes of the route.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { UserId } from '../../src/auth/user-id.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { WriteConflictError } from '../../src/repository/errors.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, entitled, harness } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, germanLots, newWorld, respondWith, uuidOf } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = '2026-12-07';
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const path = (n: number): string => `/catalogue_coffees/${idOf(n)}/look_result`;

/** How many of the first calls of each write race (Infinity: every call). */
interface RacePlan {
  readonly reserve: number;
  readonly flag: number;
}

function setup(plan: RacePlan, cap?: number) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const respond = respondWith(newWorld(germanLots(5, 1, { picture: true })));
  const fetch: Fetch = (input) => Promise.resolve(respond(new URL(input)));
  const lookup = createCoffeeDbLookup({
    store,
    daily: store,
    switchOn: () => Promise.resolve(true),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: () => undefined,
    limits: DEFAULT_LIMITS,
  });
  const daily = createDailyService({ source: lookup.daily, store, dailyOn: () => Promise.resolve(true), log: () => undefined });
  const calls = { reserve: 0, flag: 0 };
  // The real store, with the two writes of the route failing with WriteConflictError while the plan says so.
  const racing = new Proxy(store, {
    get(target, prop) {
      if (prop === 'reserveLookReport') {
        return async (user: UserId, cap: number) => {
          calls.reserve += 1;
          if (calls.reserve <= plan.reserve) throw new WriteConflictError('raced');
          return target.reserveLookReport(user, cap);
        };
      }
      if (prop === 'setHighlightQuality') {
        return async (...args: Parameters<CoffeeDbStore['setHighlightQuality']>) => {
          calls.flag += 1;
          if (calls.flag <= plan.flag) throw new WriteConflictError('raced');
          return target.setHighlightQuality(...args);
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  const h = harness({
    store: entitled(new FakeStore(), ALICE_SUB),
    now: () => new Date(clock.now),
    daily,
    lookReports: racing,
    retryDelayMs: () => 0,
    ...(cap === undefined ? {} : { lookReportDailyCap: cap }),
    coffeeDb: { lookup, kept: store, picturesOn: () => Promise.resolve(true) },
  });
  const report = (n: number, result: unknown) => h.call('PUT', path(n), { sub: ALICE_SUB, json: { result } });
  const counter = () => table.get(`USER#${ALICE_SUB}`, `LOOK_REPORT_DAILY#${DATE}`)?.reports;
  return { store, h, calls, report, counter };
}

describe('PUT look_result: a write that raced another is repeated, and a report that keeps racing is 503', () => {
  it('a raced count is repeated and the report is recorded once', async () => {
    const s = setup({ reserve: 1, flag: 0 });
    await s.h.call('GET', '/catalogue_daily', {});
    const response = await s.report(1, 'good');
    expect(response.status).toBe(204);
    expect(s.calls.reserve).toBe(2);
    expect(s.counter()).toBe(1);
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'good', by: 'phones' });
  });

  it('a raced flag write is repeated; the report is counted once, not twice', async () => {
    const s = setup({ reserve: 0, flag: 2 });
    await s.h.call('GET', '/catalogue_daily', {});
    const response = await s.report(1, 'poor');
    expect(response.status).toBe(204);
    expect(s.calls.reserve).toBe(1);
    expect(s.calls.flag).toBe(3);
    expect(s.counter()).toBe(1);
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'poor', by: 'phones' });
  });

  it('a count that keeps racing is 503 after three tries, and nothing is counted or written', async () => {
    const s = setup({ reserve: Number.POSITIVE_INFINITY, flag: 0 });
    await s.h.call('GET', '/catalogue_daily', {});
    const response = await s.report(1, 'good');
    expect(response.status).toBe(503);
    expect(response.result.body).toBeUndefined();
    expect(s.calls.reserve).toBe(3);
    expect(s.calls.flag).toBe(0);
    expect(s.counter()).toBeUndefined();
    expect(await s.store.readHighlightFlag(idOf(1))).toBeUndefined();
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'putCatalogueCoffeeLookResult', status: 503, error: 'WriteConflictError' });
  });

  it('a flag write that keeps racing is 503 and gives its count back, so the cap still counts only reports that took effect', async () => {
    const s = setup({ reserve: 0, flag: Number.POSITIVE_INFINITY }, 1);
    await s.h.call('GET', '/catalogue_daily', {});
    const failed = await s.report(1, 'good');
    expect(failed.status).toBe(503);
    expect(s.calls.flag).toBe(3);
    // The count was given back: the one report of the day is still free.
    expect(s.counter()).toBe(0);
    expect(await s.store.readHighlightFlag(idOf(1))).toBeUndefined();
  });

  it('after a flag write that stops racing, the report is 204 and counted once', async () => {
    const s = setup({ reserve: 0, flag: 2 }, 1);
    await s.h.call('GET', '/catalogue_daily', {});
    expect((await s.report(1, 'good')).status).toBe(204);
    expect(s.counter()).toBe(1);
    expect((await s.report(2, 'good')).status).toBe(429);
  });
});
