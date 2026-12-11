// The phones' Highlight reports (M7-T146; ADR 0095 addendum): PUT
// /catalogue_coffees/{id}/look_result, the flag source, look_candidates and the
// top-up of GET /catalogue_daily, over the real store on the in-memory
// condition table and a made-up CoffeeDB. No test reaches CoffeeDB or AWS.
import { describe, expect, it } from 'vitest';
import { LOOK_REPORT_DAILY_CAP } from '../../src/api/look-result.ts';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { runHighlightJob } from '../../src/coffeedb/highlight.ts';
import { catalogueCoffeeId, countryId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { tombstoneKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BOB_SUB, entitled, harness } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { DAY, T0, germanLots, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import type { LotSpec } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = '2026-12-07';
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const path = (n: number): string => `/catalogue_coffees/${idOf(n)}/look_result`;

function setup(lots: LotSpec[], options: { readonly paid?: readonly string[]; readonly cap?: number } = {}) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const respond = respondWith(newWorld(lots));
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
  const fake = options.paid === undefined ? entitled(new FakeStore(), ALICE_SUB) : entitled(new FakeStore(), ...options.paid);
  const h = harness({
    store: fake,
    now: () => new Date(clock.now),
    daily,
    lookReports: store,
    ...(options.cap === undefined ? {} : { lookReportDailyCap: options.cap }),
    coffeeDb: { lookup, kept: store, picturesOn: () => Promise.resolve(true) },
  });
  const report = (n: number, result: unknown, sub = ALICE_SUB) => h.call('PUT', path(n), { sub, json: { result } });
  const daily200 = async (query?: string) => {
    const response = await h.call('GET', '/catalogue_daily', query === undefined ? {} : { query });
    expect(response.status).toBe(200);
    return CatalogueDailySchema.parse(response.body);
  };
  return { table, clock, store, h, report, daily200 };
}

describe('PUT /catalogue_coffees/{id}/look_result', () => {
  it('records the latest result for a coffee the server knows, 204, idempotent, newest wins', async () => {
    const s = setup(germanLots(5, 1, { picture: true }));
    await s.daily200(); // seeds the ways back of the candidates
    const first = await s.report(1, 'good');
    expect(first.status).toBe(204);
    expect(first.result.body).toBeUndefined();
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'good', by: 'phones', countryCode: 'de' });
    const setAt = (await s.store.readHighlightFlag(idOf(1)))?.setAt;
    s.clock.now += 60_000;
    expect((await s.report(1, 'good')).status).toBe(204);
    expect((await s.store.readHighlightFlag(idOf(1)))?.setAt).toBe(setAt);
    expect((await s.report(1, 'poor')).status).toBe(204);
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'poor', by: 'phones' });
  });

  it('stores no user id or device id in the flag', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    await s.daily200();
    await s.report(1, 'good');
    const flag = [...s.table.items.values()].find((i) => i.type === 'CDB_HIGHLIGHT');
    expect(JSON.stringify(flag)).not.toContain(ALICE_SUB);
    expect(JSON.stringify([...s.table.items.values()].filter((i) => String(i.pk).startsWith('CDB#')))).not.toContain(ALICE_SUB);
  });

  it('403 entitlement_required for a free account or none, before anything is read or written', async () => {
    const s = setup(germanLots(3, 1, { picture: true }), { paid: [BOB_SUB] });
    await s.daily200().catch(() => undefined);
    const free = await s.report(1, 'good');
    expect(free.status).toBe(403);
    expect(free.result.body).toBeUndefined();
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'putCatalogueCoffeeLookResult', status: 403, error: 'entitlement_required' });
    expect([...s.table.items.values()].filter((i) => i.type === 'CDB_HIGHLIGHT' || i.type === 'LOOK_REPORT_DAILY')).toHaveLength(0);
  });

  it('404 for a coffee the server does not know, and the report is not counted', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    expect((await s.report(99, 'good')).status).toBe(404);
    expect([...s.table.items.values()].filter((i) => i.type === 'LOOK_REPORT_DAILY')).toHaveLength(0);
  });

  it('400 for a result that is not good or poor, an extra property, a query, or an id that is not an id', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    await s.daily200();
    expect((await s.report(1, 'great')).status).toBe(400);
    expect((await s.h.call('PUT', path(1), { json: { result: 'good', user_id: 'x' } })).status).toBe(400);
    expect((await s.h.call('PUT', path(1), { json: { result: 'good' }, query: 'a=b' })).status).toBe(400);
    expect((await s.h.call('PUT', '/catalogue_coffees/not an id/look_result', { json: { result: 'good' } })).status).toBe(400);
    expect((await s.h.call('PUT', path(1), {})).status).toBe(400);
    expect(await s.store.readHighlightFlag(idOf(1))).toBeUndefined();
  });

  it('401 without a token', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    expect((await s.h.call('PUT', path(1), { sub: null, json: { result: 'good' } })).status).toBe(401);
  });

  it('429 after 30 reports of the UTC day, per account; the next day and another account are fine', async () => {
    const s = setup(germanLots(20, 1, { picture: true }), { paid: [ALICE_SUB, BOB_SUB] });
    await s.daily200();
    for (let n = 1; n <= LOOK_REPORT_DAILY_CAP; n += 1) expect((await s.report(1, n % 2 === 0 ? 'good' : 'poor')).status, `report ${String(n)}`).toBe(204);
    const over = await s.report(2, 'good');
    expect(over.status).toBe(429);
    expect(await s.store.readHighlightFlag(idOf(2))).toBeUndefined();
    expect((await s.report(2, 'good', BOB_SUB)).status).toBe(204);
    // The counter is in the caller's own partition, a count only, with a TTL.
    const counter = s.table.get(`USER#${ALICE_SUB}`, `LOOK_REPORT_DAILY#${DATE}`);
    expect(counter).toMatchObject({ type: 'LOOK_REPORT_DAILY', reports: 30 });
    expect(counter?.expires_at).toBeGreaterThan(T0 / 1000);
    expect(s.table.get(`USER#${BOB_SUB}`, `LOOK_REPORT_DAILY#${DATE}`)?.reports).toBe(1);
    s.clock.now += DAY;
    expect((await s.report(1, 'good')).status).toBe(204);
  });

  it('LOOK_REPORT_DAILY_CAP sets the account\'s daily cap (M7-T156): a lower cap answers 429 sooner, a dev cap of 1000 lets 31 reports through', async () => {
    const small = setup(germanLots(10, 1, { picture: true }), { paid: [ALICE_SUB], cap: 3 });
    await small.daily200();
    for (let n = 1; n <= 3; n += 1) expect((await small.report(n, 'good')).status, `report ${String(n)}`).toBe(204);
    expect((await small.report(4, 'good')).status).toBe(429);
    const large = setup(germanLots(40, 1, { picture: true }), { paid: [ALICE_SUB], cap: 1000 });
    await large.daily200();
    // The same known coffee each time: a report counts whether or not it changes the flag.
    for (let n = 1; n <= LOOK_REPORT_DAILY_CAP + 1; n += 1) expect((await large.report(1, 'poor')).status, `report ${String(n)}`).toBe(204);
    expect(large.table.get(`USER#${ALICE_SUB}`, `LOOK_REPORT_DAILY#${DATE}`)?.reports).toBe(LOOK_REPORT_DAILY_CAP + 1);
  });

  it('a flag the operator set is never changed by a report: 204, nothing changes', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    await s.daily200();
    await s.store.setHighlightQuality(idOf(1), 'poor', { coffeeId: uuidOf(1), roasterSlug: slugOf(1), countryCode: 'de' }, new Date(T0));
    const before = JSON.stringify(await s.store.readHighlightFlag(idOf(1)));
    s.clock.now += 5000;
    expect((await s.report(1, 'good')).status).toBe(204);
    expect(JSON.stringify(await s.store.readHighlightFlag(idOf(1)))).toBe(before);
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'poor', by: 'operator' });
  });

  it('the operator can set a flag over a phones flag, and then reports no longer change it', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    await s.daily200();
    await s.report(1, 'good');
    await s.store.setHighlightQuality(idOf(1), 'good', undefined, new Date(T0 + 1000));
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'good', by: 'operator' });
    await s.report(1, 'poor');
    expect(await s.store.readHighlightFlag(idOf(1))).toMatchObject({ quality: 'good', by: 'operator' });
  });

  it('a deleted account is 401 and counts nothing', async () => {
    const s = setup(germanLots(3, 1, { picture: true }));
    await s.daily200();
    s.table.put({ ...tombstoneKey(verifiedUserId(ALICE_SUB)), expires_at: Math.floor(T0 / 1000) + 3600 });
    const response = await s.report(1, 'good');
    expect(response.status).toBe(401);
    expect([...s.table.items.values()].filter((i) => i.type === 'LOOK_REPORT_DAILY')).toHaveLength(0);
    expect(await s.store.readHighlightFlag(idOf(1))).toBeUndefined();
  });
});

describe('the daily job and the pool', () => {
  it('uses good flags of either source and ignores poor ones', async () => {
    const s = setup(germanLots(8, 1, { picture: true }));
    await s.daily200();
    await s.report(1, 'good');
    await s.report(2, 'poor');
    await s.store.setHighlightQuality(idOf(3), 'good', { coffeeId: uuidOf(3), roasterSlug: slugOf(3), countryCode: 'de' }, new Date(T0));
    await s.store.setHighlightQuality(idOf(4), 'poor', { coffeeId: uuidOf(4), roasterSlug: slugOf(4), countryCode: 'de' }, new Date(T0));
    // The day's lists were built at the first good report (write-once); the job of the next day sees all good flags.
    await runHighlightJob({ store: s.store, now: new Date(T0 + 24 * 3600 * 1000), log: () => undefined });
    const list = (await s.store.readPreparedList('de', '2026-12-08'))?.map((e) => e.catalogueCoffeeId).sort();
    expect(list).toStrictEqual([idOf(1), idOf(3)].sort());
  });
});

describe('GET /catalogue_daily: look_candidates and the top-up', () => {
  it('lists up to 30 coffees with a picture and no flag, of all countries (M7-T153), newest first; the country asked changes nothing', async () => {
    const lots: LotSpec[] = [...germanLots(35, 1, { picture: true }), { n: 100, picture: false, daysAgo: 1 }, ...germanLots(3, 200, { picture: true, country: 'FR' })];
    const s = setup(lots);
    const de = await s.daily200();
    expect(de.look_candidates).toHaveLength(30);
    const ids = (de.look_candidates ?? []).map((c) => c.catalogue_coffee_id);
    expect(new Set(ids).size).toBe(30);
    expect(ids).not.toContain(idOf(100));
    for (const c of de.look_candidates ?? []) expect(c.image_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // The plain rule, apart from the code: newest first, ties by our id, the first 30 with a picture.
    const plain = lots
      .filter((lot) => lot.picture === true)
      .map((lot) => ({ id: idOf(lot.n), daysAgo: lot.daysAgo ?? 3 }))
      .sort((a, b) => a.daysAgo - b.daysAgo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, 30)
      .map((c) => c.id);
    expect(ids).toStrictEqual(plain);
    // The French coffees are candidates too, and asking for France gives the same candidates.
    const fr = await s.daily200(`country_id=${countryId('fr')}`);
    expect(fr.look_candidates).toStrictEqual(de.look_candidates);
    // A flagged coffee (either result, either source) is no candidate any more.
    await s.report(1, 'poor');
    await s.report(2, 'good');
    const after = await s.daily200();
    const left = (after.look_candidates ?? []).map((c) => c.catalogue_coffee_id);
    expect(left).not.toContain(idOf(1));
    expect(left).not.toContain(idOf(2));
  });

  it('carries no candidates while pictures are off, and an empty pool gives none', async () => {
    const s = setup(germanLots(5, 1, { picture: false }));
    expect((await s.daily200()).look_candidates).toBeUndefined();
    const none = setup([]);
    expect((await none.daily200()).look_candidates).toBeUndefined();
  });

  it('tops the list up with unflagged candidates marked look_unchecked until three', async () => {
    const s = setup(germanLots(10, 1, { picture: true }));
    await s.daily200();
    for (let n = 1; n <= 10; n += 1) await s.report(n, n === 1 ? 'good' : 'poor');
    await runHighlightJob({ store: s.store, now: new Date(T0), log: () => undefined });
    // One good coffee: the prepared list has one; every other coffee is flagged poor, so nothing to add.
    const one = await s.daily200();
    expect(one.coffees).toHaveLength(1);
    expect(one.coffees[0]?.look_unchecked).toBeUndefined();

    // Fresh world: one good coffee, the rest unflagged.
    const t = setup(germanLots(10, 1, { picture: true }));
    await t.daily200();
    await t.report(1, 'good');
    await runHighlightJob({ store: t.store, now: new Date(T0), log: () => undefined });
    const topped = await t.daily200();
    expect(topped.coffees).toHaveLength(3);
    expect(topped.coffees.filter((c) => c.look_unchecked === true)).toHaveLength(2);
    expect(topped.coffees.filter((c) => c.look_unchecked !== true)).toHaveLength(1);
    const shown = topped.coffees.map((c) => c.coffee.catalogue_coffee_id);
    expect(new Set(shown).size).toBe(3);
    for (const c of topped.coffees.filter((x) => x.look_unchecked === true)) {
      expect((topped.look_candidates ?? []).map((l) => l.catalogue_coffee_id)).toContain(c.coffee.catalogue_coffee_id);
    }
  });

  it('does not top up a list that already has three, and leaves old apps unaffected (fields are additive)', async () => {
    const s = setup(germanLots(10, 1, { picture: true }));
    await s.daily200();
    for (let n = 1; n <= 4; n += 1) await s.report(n, 'good');
    await runHighlightJob({ store: s.store, now: new Date(T0), log: () => undefined });
    const full = await s.daily200();
    expect(full.coffees).toHaveLength(3);
    expect(full.coffees.some((c) => c.look_unchecked === true)).toBe(false);
  });
});

describe('GET /catalogue_daily is paid (ADR 0093)', () => {
  it('403 for a free account, before any lookup', async () => {
    const s = setup(germanLots(5, 1, { picture: true }), { paid: [BOB_SUB] });
    const response = await s.h.call('GET', '/catalogue_daily');
    expect(response.status).toBe(403);
    expect(response.result.body).toBeUndefined();
    expect(s.table.items.size).toBe(0);
  });
});
