// The Highlight of the day prepared on the server (M7-T146; ADR 0095): the pure rule, the
// daily job, the admin pool routes and GET /catalogue_daily with a prepared list, over the
// real store on the in-memory condition table and a made-up CoffeeDB. No test reaches
// CoffeeDB or AWS; every id and name is made up.
import { describe, expect, it } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { createAdminHighlightApi } from '../../src/admin/highlight-api.ts';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { createDailyService } from '../../src/coffeedb/daily.ts';
import { HIGHLIGHT_SIZE, highlightSeedText, pickHighlights, runHighlightJob } from '../../src/coffeedb/highlight.ts';
import type { HighlightJobLogLine } from '../../src/coffeedb/highlight.ts';
import { catalogueCoffeeId, countryId, roasterId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueDailySchema } from '../../src/generated/contract.ts';
import { AdminHighlightPoolItemSchema, AdminHighlightPoolPageSchema } from '../../src/generated/admin.ts';
import { CoffeeDbStore, HIGHLIGHT_FLAG_ATTRIBUTES } from '../../src/repository/coffeedb-store.ts';
import type { HighlightFlag } from '../../src/repository/coffeedb-store.ts';
import { adminEvent, ALICE, OPERATOR_CLAIMS } from '../admin/support.ts';
import { T0, germanLots, newWorld, respondWith, slugOf, uuidOf } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from '../api/fake-store.ts';
import { entitled, harness } from '../api/helpers.ts';

const DATE = '2026-12-07';
const NOW = new Date(T0);
const TABLE = 'cupmark-test-main';

const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
function flagFor(n: number, roaster = n, country: string | undefined = 'de'): HighlightFlag {
  return { catalogueCoffeeId: idOf(n), quality: 'good', by: 'operator', setAt: NOW.toISOString(), coffeeId: uuidOf(n), roasterSlug: slugOf(roaster), countryCode: country };
}

function setup() {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: TABLE, now: () => new Date(clock.now) });
  const flag = (n: number, quality: 'good' | 'poor' = 'good', country: string | null = 'de', roaster = n): Promise<unknown> =>
    store.setHighlightQuality(idOf(n), quality, { coffeeId: uuidOf(n), roasterSlug: slugOf(roaster), countryCode: country ?? undefined }, new Date(clock.now));
  return { table, clock, store, flag };
}

// ---- pure rule ----

describe('the daily choice', () => {
  const good = Array.from({ length: 12 }, (_, i) => flagFor(100 + i));

  it('seeds from cupmark-highlight|<country_id>|<date>|<coffee id>', () => {
    expect(highlightSeedText('abc', DATE, 'xyz')).toBe(`cupmark-highlight|abc|${DATE}|xyz`);
  });

  it('is the first three by the hash, ties by id, and the same for the same inputs', () => {
    const picks = pickHighlights(good, countryId('de'), DATE);
    expect(picks).toHaveLength(HIGHLIGHT_SIZE);
    expect(pickHighlights([...good].reverse(), countryId('de'), DATE).map((p) => p.catalogueCoffeeId)).toStrictEqual(picks.map((p) => p.catalogueCoffeeId));
    expect(pickHighlights(good, countryId('de'), '2026-12-08').map((p) => p.catalogueCoffeeId)).not.toStrictEqual(picks.map((p) => p.catalogueCoffeeId));
    expect(pickHighlights(good, countryId('fr'), DATE).map((p) => p.catalogueCoffeeId)).not.toStrictEqual(picks.map((p) => p.catalogueCoffeeId));
  });

  it('takes one coffee per roaster', () => {
    const sameRoaster = Array.from({ length: 6 }, (_, i) => flagFor(200 + i, 1));
    expect(pickHighlights(sameRoaster, countryId('de'), DATE)).toHaveLength(1);
    const mixed = [...sameRoaster, flagFor(300, 2), flagFor(301, 3), flagFor(302, 4)];
    const picks = pickHighlights(mixed, countryId('de'), DATE);
    expect(new Set(picks.map((p) => p.roasterSlug)).size).toBe(picks.length);
    expect(picks).toHaveLength(3);
  });

  it('gives fewer than three, or none, when there are fewer roasters', () => {
    expect(pickHighlights([flagFor(1), flagFor(2)], countryId('de'), DATE)).toHaveLength(2);
    expect(pickHighlights([], countryId('de'), DATE)).toStrictEqual([]);
  });
});

// ---- the store ----

describe('the flag store', () => {
  it('writes ids, a closed quality and a time, and nothing else', async () => {
    const s = setup();
    await s.flag(1);
    const item = [...s.table.items.values()].find((i) => i.type === 'CDB_HIGHLIGHT');
    expect(Object.keys(item ?? {}).sort()).toStrictEqual([...HIGHLIGHT_FLAG_ATTRIBUTES].sort());
    expect(item?.pk).toBe('CDB#HIGHLIGHT');
    expect(item).not.toHaveProperty('expires_at');
  });

  it('is idempotent: the same quality again keeps the time and writes nothing; another quality changes it', async () => {
    const s = setup();
    const first = await s.flag(1);
    s.clock.now += 5000;
    const puts = s.table.puts;
    const again = await s.flag(1);
    expect(again).toStrictEqual(first);
    expect(s.table.puts).toBe(puts);
    const poor = await s.flag(1, 'poor');
    expect(poor).toMatchObject({ quality: 'poor', setAt: new Date(s.clock.now).toISOString() });
    expect((await s.store.readHighlightFlag(idOf(1)))?.quality).toBe('poor');
  });

  it('knows nothing of an unknown coffee, and fills in a missing country', async () => {
    const s = setup();
    expect(await s.store.setHighlightQuality(idOf(9), 'good', undefined, NOW)).toBeUndefined();
    await s.flag(2, 'good', null);
    expect((await s.store.readHighlightFlag(idOf(2)))?.countryCode).toBeUndefined();
    await s.store.setHighlightCountry(idOf(2), 'de');
    await s.store.setHighlightCountry(idOf(2), 'fr');
    expect((await s.store.readHighlightFlag(idOf(2)))?.countryCode).toBe('de');
  });

  it('a prepared list is written once and expires with the day', async () => {
    const s = setup();
    const entries = [{ catalogueCoffeeId: idOf(1), coffeeId: uuidOf(1), roasterSlug: slugOf(1) }];
    expect(await s.store.writePreparedList('de', DATE, entries, NOW)).toBe('written');
    expect(await s.store.writePreparedList('de', DATE, [], NOW).catch(() => 'refused')).toBe('refused');
    expect(await s.store.writePreparedList('de', DATE, [{ catalogueCoffeeId: idOf(1), coffeeId: uuidOf(2), roasterSlug: slugOf(1) }], NOW)).toBe('exists');
    expect(await s.store.readPreparedList('de', DATE)).toStrictEqual(entries);
    expect(await s.store.readDailyPick('de', DATE)).toBeUndefined();
    s.clock.now = Date.parse('2026-12-08T00:00:00.000Z');
    expect(await s.store.readPreparedList('de', DATE)).toBeUndefined();
  });
});

// ---- the job ----

describe('the daily job', () => {
  const run = (s: ReturnType<typeof setup>, log: HighlightJobLogLine[] = []) => runHighlightJob({ store: s.store, now: new Date(s.clock.now), log: (line) => log.push(line) });

  it('writes a list per country from its good coffees only, one per roaster, and none for a country without', async () => {
    const s = setup();
    for (let n = 1; n <= 6; n += 1) await s.flag(n, 'good', 'de');
    for (let n = 11; n <= 12; n += 1) await s.flag(n, 'good', 'fr');
    await s.flag(21, 'poor', 'it');
    await s.flag(7, 'poor', 'de');
    const log: HighlightJobLogLine[] = [];
    const line = await run(s, log);
    expect(line).toMatchObject({ flags: 10, good: 8, countries: 2, global: 1, written: 3, existing: 0 });
    expect(log).toHaveLength(1);
    const de = await s.store.readPreparedList('de', DATE);
    const fr = await s.store.readPreparedList('fr', DATE);
    expect(de).toHaveLength(3);
    expect(fr).toHaveLength(2);
    expect(de?.map((e) => e.catalogueCoffeeId)).not.toContain(idOf(7));
    expect(await s.store.readPreparedList('it', DATE)).toBeUndefined();
    expect(de?.map((e) => e.catalogueCoffeeId)).toStrictEqual(pickHighlights(Array.from({ length: 6 }, (_, i) => flagFor(i + 1)), countryId('de'), DATE).map((p) => p.catalogueCoffeeId));
    expect(JSON.stringify(log)).not.toContain(uuidOf(1));
  });

  it('a second run on the same day with the same input changes nothing, even if the pool grew', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    await run(s);
    const before = JSON.stringify([...s.table.items.entries()]);
    const again = await run(s);
    expect(again).toMatchObject({ written: 0, existing: 2 });
    expect(JSON.stringify([...s.table.items.entries()])).toBe(before);
    await s.flag(5);
    await run(s);
    expect(JSON.stringify([...s.table.items.entries()].filter(([, item]) => item.type === 'CDB_HIGHLIGHT_LIST'))).toBe(JSON.stringify([...JSON.parse(before) as [string, unknown][]].filter(([, item]) => (item as { type: string }).type === 'CDB_HIGHLIGHT_LIST')));
  });

  it('with no good coffee it writes nothing', async () => {
    const s = setup();
    await s.flag(1, 'poor');
    const line = await run(s);
    expect(line).toMatchObject({ countries: 0, written: 0 });
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
  });

  it('fails closed: a failed read of the flags writes nothing and throws', async () => {
    const s = setup();
    await s.flag(1);
    const puts = s.table.puts;
    const broken = {
      listHighlightFlags: () => Promise.reject(new Error('scan failed')),
      readRoaster: s.store.readRoaster.bind(s.store),
      setHighlightCountry: s.store.setHighlightCountry.bind(s.store),
      writePreparedList: s.store.writePreparedList.bind(s.store),
      replacePreparedList: s.store.replacePreparedList.bind(s.store),
      readPreparedScopes: s.store.readPreparedScopes.bind(s.store),
      setPreparedScopes: s.store.setPreparedScopes.bind(s.store),
      deletePreparedList: s.store.deletePreparedList.bind(s.store),
    };
    await expect(runHighlightJob({ store: broken, now: NOW, log: () => undefined })).rejects.toThrow('scan failed');
    expect(s.table.puts).toBe(puts);
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
  });

  it('finds a missing country in the cached roaster and keeps it on the flag', async () => {
    const s = setup();
    await s.flag(1, 'good', null);
    await s.flag(2, 'good', null);
    await s.store.writeRoaster(roasterId(slugOf(1)), { kind: 'ok', value: { slug: slugOf(1), name: 'Made Up', city: undefined, countryCode: 'fr', website: undefined } }, NOW);
    const line = await run(s);
    expect(line).toMatchObject({ good: 2, countries: 1, global: 1, written: 2 });
    expect((await s.store.readPreparedList('fr', DATE))?.map((e) => e.catalogueCoffeeId)).toStrictEqual([idOf(1)]);
    expect((await s.store.readHighlightFlag(idOf(1)))?.countryCode).toBe('fr');
    expect((await s.store.readHighlightFlag(idOf(2)))?.countryCode).toBeUndefined();
  });
});

// ---- the admin routes ----

describe('the admin pool routes', () => {
  function adminSetup() {
    const s = setup();
    const logs: unknown[] = [];
    const api = createAdminHighlightApi({ store: s.store, operatorClientId: 'operator-client-id', now: () => new Date(s.clock.now), log: (e) => logs.push(e) });
    const call = async (method: string, path: string, o: { query?: string; body?: unknown; claims?: Record<string, string> | undefined } = {}) => {
      const event = {
        ...adminEvent(path, o.query ?? '', 'claims' in o ? o.claims : OPERATOR_CLAIMS, method),
        headers: o.body === undefined ? {} : { 'content-type': 'application/json' },
        body: o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body),
      } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
      const result = await api(event);
      return { status: result.statusCode ?? 0, body: result.body === undefined ? undefined : (JSON.parse(result.body) as unknown), logs };
    };
    /** Makes the server know coffee n: the way back, the cached coffee and its roaster. */
    const know = async (n: number, country = 'de', name = `Coffee ${String(n)} Example`): Promise<void> => {
      await s.store.writeRefs([{ kind: 'coffee', catalogueCoffeeId: idOf(n), coffeeId: uuidOf(n), roasterSlug: slugOf(n) }], NOW);
      await s.store.writeCoffee(idOf(n), { kind: 'ok', value: { id: uuidOf(n), roasterSlug: slugOf(n), name, available: true, archived: false, countryCode: undefined, varietyId: undefined, processId: undefined, roastLevel: undefined, imageUrl: undefined } }, NOW);
      await s.store.writeRoaster(roasterId(slugOf(n)), { kind: 'ok', value: { slug: slugOf(n), name: 'Made Up Roasters', city: undefined, countryCode: country, website: undefined } }, NOW);
    };
    return { ...s, call, know, logs };
  }
  const put = (n: number, quality: unknown) => ({ body: { quality } as unknown, path: `/admin/highlight_pool/${idOf(n)}` });

  it('PUT flags a known coffee, answers the stored item with country and name, and repeating it changes nothing', async () => {
    const a = adminSetup();
    await a.know(1, 'fr');
    const first = await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' } });
    expect(first.status).toBe(200);
    const item = AdminHighlightPoolItemSchema.parse(first.body);
    expect(item).toStrictEqual({ catalogue_coffee_id: idOf(1), quality: 'good', source: 'operator', set_at: NOW.toISOString(), country_id: countryId('fr'), country_code: 'fr', name: 'Coffee 1 Example' });
    a.clock.now += 60_000;
    const snapshot = JSON.stringify([...a.table.items.entries()].filter(([, i]) => i.type === 'CDB_HIGHLIGHT'));
    const again = await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' } });
    expect(again.body).toStrictEqual(first.body);
    expect(JSON.stringify([...a.table.items.entries()].filter(([, i]) => i.type === 'CDB_HIGHLIGHT'))).toBe(snapshot);
    const poor = await a.call('PUT', put(1, 'poor').path, { body: { quality: 'poor' } });
    expect(AdminHighlightPoolItemSchema.parse(poor.body)).toMatchObject({ quality: 'poor' });
  });

  it('a flag stays after the cache and the way back are gone', async () => {
    const a = adminSetup();
    await a.know(1);
    await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' } });
    a.clock.now += 3 * 24 * 3600 * 1000;
    const poor = await a.call('PUT', put(1, 'poor').path, { body: { quality: 'poor' } });
    expect(poor.status).toBe(200);
    expect(AdminHighlightPoolItemSchema.parse(poor.body).name).toBeUndefined();
  });

  it('PUT of an unknown coffee is 404 and stores nothing', async () => {
    const a = adminSetup();
    const result = await a.call('PUT', put(5, 'good').path, { body: { quality: 'good' } });
    expect(result.status).toBe(404);
    expect(a.table.keys('CDB#HIGHLIGHT')).toStrictEqual([]);
  });

  it.each([
    ['an unknown property', { quality: 'good', extra: 1 }],
    ['a quality outside the enum', { quality: 'great' }],
    ['a missing quality', {}],
    ['free text', { quality: 'good because the picture is nice' }],
    ['not json', 'quality=good'],
  ])('PUT with %s is 400', async (_name, body) => {
    const a = adminSetup();
    await a.know(1);
    expect((await a.call('PUT', put(1, 'x').path, { body })).status).toBe(400);
    expect(a.table.keys('CDB#HIGHLIGHT')).toStrictEqual([]);
  });

  it('PUT with a bad path id, a query or no body is 400', async () => {
    const a = adminSetup();
    await a.know(1);
    expect((await a.call('PUT', '/admin/highlight_pool/not%20an%20id', { body: { quality: 'good' } })).status).toBe(400);
    expect((await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' }, query: 'a=b' })).status).toBe(400);
    expect((await a.call('PUT', put(1, 'good').path)).status).toBe(400);
  });

  it.each([
    ['no authorizer context', undefined],
    ['an app user', { sub: ALICE, token_use: 'access', client_id: 'app-client-id' }],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
  ])('both routes refuse %s with 403 and change nothing', async (_name, claims) => {
    const a = adminSetup();
    await a.know(1);
    expect((await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' }, claims })).status).toBe(403);
    expect((await a.call('GET', '/admin/highlight_pool', { claims })).status).toBe(403);
    expect(a.table.keys('CDB#HIGHLIGHT')).toStrictEqual([]);
  });

  it('an unconfigured operator client refuses everyone, and other routes and methods are 404', async () => {
    const s = setup();
    const api = createAdminHighlightApi({ store: s.store, operatorClientId: undefined });
    const event = adminEvent('/admin/highlight_pool', '', OPERATOR_CLAIMS);
    expect((await api(event)).statusCode).toBe(403);
    const a = adminSetup();
    expect((await a.call('POST', '/admin/highlight_pool', { body: {} })).status).toBe(404);
    expect((await a.call('DELETE', `/admin/highlight_pool/${idOf(1)}`)).status).toBe(404);
    expect((await a.call('GET', '/admin/highlight_pools')).status).toBe(404);
  });

  it('GET carries country_code with country_id, and neither for a flag without a country', async () => {
    const a = adminSetup();
    await a.know(1, 'fr');
    await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' } });
    await a.flag(2, 'good', null);
    const page = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool')).body);
    const withCountry = page.items.find((i) => i.catalogue_coffee_id === idOf(1));
    const without = page.items.find((i) => i.catalogue_coffee_id === idOf(2));
    expect(withCountry).toMatchObject({ country_id: countryId('fr'), country_code: 'fr' });
    expect(without).toBeDefined();
    expect(without).not.toHaveProperty('country_id');
    expect(without).not.toHaveProperty('country_code');
  });

  it('GET keeps the quality and country filters while paging, and a new filter starts at the top', async () => {
    const a = adminSetup();
    for (let n = 1; n <= 6; n += 1) {
      await a.know(n, n <= 4 ? 'fr' : 'de');
      a.clock.now += 1000;
      await a.call('PUT', put(n, 'good').path, { body: { quality: n === 3 || n === 5 ? 'poor' : 'good' } });
    }
    const fr = countryId('fr');
    const first = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `quality=good&country_id=${fr}&limit=1` })).body);
    expect(first.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([idOf(4)]);
    const second = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `quality=good&country_id=${fr}&limit=1&cursor=${first.next_cursor ?? ''}` })).body);
    expect(second.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([idOf(2)]);
    expect(second.next_cursor).toBeDefined();
    const last = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `quality=good&country_id=${fr}&limit=1&cursor=${second.next_cursor ?? ''}` })).body);
    expect(last.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([idOf(1)]);
    expect(last.next_cursor).toBeUndefined();
    const poor = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: 'quality=poor' })).body);
    expect(poor.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([idOf(5), idOf(3)]);
    expect(poor.items.every((i) => i.quality === 'poor')).toBe(true);
  });

  it('GET lists newest flag first, filters by quality and country, pages by cursor, and never shows ids of the source', async () => {
    const a = adminSetup();
    for (let n = 1; n <= 5; n += 1) {
      await a.know(n, n % 2 === 0 ? 'fr' : 'de');
      a.clock.now += 1000;
      await a.call('PUT', put(n, 'good').path, { body: { quality: n === 4 ? 'poor' : 'good' } });
    }
    const all = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool')).body);
    expect(all.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([5, 4, 3, 2, 1].map(idOf));
    const good = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: 'quality=good' })).body);
    expect(good.items).toHaveLength(4);
    const french = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `country_id=${countryId('fr')}` })).body);
    expect(french.items.map((i) => i.catalogue_coffee_id)).toStrictEqual([idOf(4), idOf(2)]);
    const none = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: 'country_id=AAAAAAAAAAAAAAAAAAAAAAAAAA' })).body);
    expect(none.items).toStrictEqual([]);
    const first = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: 'limit=2' })).body);
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).toBeDefined();
    const second = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `limit=2&cursor=${first.next_cursor ?? ''}` })).body);
    const third = AdminHighlightPoolPageSchema.parse((await a.call('GET', '/admin/highlight_pool', { query: `limit=2&cursor=${second.next_cursor ?? ''}` })).body);
    expect([...first.items, ...second.items, ...third.items].map((i) => i.catalogue_coffee_id)).toStrictEqual([5, 4, 3, 2, 1].map(idOf));
    expect(third.next_cursor).toBeUndefined();
    const text = JSON.stringify(all);
    expect(text).not.toContain(uuidOf(1));
    expect(text).not.toContain(slugOf(1));
  });

  it('GET rejects a bad query, a forged cursor and a body with 400', async () => {
    const a = adminSetup();
    for (const query of ['quality=great', 'limit=0', 'limit=101', 'colour=red', 'cursor=!!', 'country_id=x y', `cursor=${Buffer.from('nonsense').toString('base64url')}`]) {
      expect((await a.call('GET', '/admin/highlight_pool', { query })).status, query).toBe(400);
    }
    expect((await a.call('GET', '/admin/highlight_pool', { body: {} })).status).toBe(400);
  });

  it('logs the operation and status only', async () => {
    const a = adminSetup();
    await a.know(1);
    await a.call('PUT', put(1, 'good').path, { body: { quality: 'good' } });
    const text = JSON.stringify(a.logs);
    expect(text).toContain('adminSetHighlightQuality');
    expect(text).not.toContain(idOf(1));
    expect(text).not.toContain('good');
  });
});

// ---- GET /catalogue_daily ----

describe('GET /catalogue_daily with a prepared list', () => {
  function apiSetup() {
    const s = setup();
    const world = newWorld(germanLots(40, 1, { picture: false }));
    const calls: URL[] = [];
    const respond = respondWith(world);
    const fetch: Fetch = (input) => {
      const url = new URL(input);
      calls.push(url);
      return Promise.resolve(respond(url));
    };
    const lookup = createCoffeeDbLookup({
      store: s.store,
      daily: s.store,
      switchOn: () => Promise.resolve(true),
      apiKey: () => Promise.resolve(FAKE_KEY),
      fetch,
      now: () => s.clock.now,
      log: () => undefined,
      limits: DEFAULT_LIMITS,
    });
    const daily = createDailyService({ source: lookup.daily, store: s.store, dailyOn: () => Promise.resolve(true), log: () => undefined });
    const h = harness({ store: entitled(new FakeStore()), now: () => new Date(s.clock.now), daily, coffeeDb: { lookup, kept: s.store, picturesOn: () => Promise.resolve(false) } });
    const get = async (query?: string) => {
      const response = await h.call('GET', '/catalogue_daily', query === undefined ? {} : { query });
      return { status: response.status, body: response.status === 200 ? CatalogueDailySchema.parse(response.body) : response.body };
    };
    return { ...s, h, get, calls };
  }
  const names = (body: unknown): string[] => CatalogueDailySchema.parse(body).coffees.map((c) => c.coffee.name);

  it('serves the asked country prepared list, with country_id and is_default_list false', async () => {
    const s = apiSetup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n, 'good', 'de');
    for (let n = 11; n <= 13; n += 1) await s.flag(n, 'good', 'fr');
    await runHighlightJob({ store: s.store, now: NOW, log: () => undefined });
    const fr = await s.get(`country_id=${countryId('fr')}`);
    expect(fr.status).toBe(200);
    expect(fr.body).toMatchObject({ country_id: countryId('fr'), is_default_list: false });
    const expected = (await s.store.readPreparedList('fr', DATE)) ?? [];
    expect(names(fr.body).sort()).toStrictEqual(expected.map((e) => `Coffee ${String(Number(e.coffeeId.slice(-12)))} Example`).sort());
    // No first-request build ran.
    expect(await s.store.readDailyPick('de', DATE)).toBeUndefined();
  });

  it('serves the global list (all countries, M7-T153, not Germany) when no country is asked or the asked one has none', async () => {
    const s = apiSetup();
    // Three good coffees of two countries: the cold display data of the three (coffee and roaster each) stays within the job's cap of ten calls.
    for (let n = 1; n <= 2; n += 1) await s.flag(n, 'good', 'de');
    await s.flag(11, 'good', 'fr');
    await runHighlightJob({ store: s.store, now: NOW, log: () => undefined });
    const globalNames = ((await s.store.readPreparedList('global', DATE)) ?? []).map((e) => `Coffee ${String(Number(e.coffeeId.slice(-12)))} Example`);
    expect(globalNames).toHaveLength(3);
    const unknown = await s.get(`country_id=${countryId('jp')}`);
    expect(unknown.body).toMatchObject({ is_default_list: true });
    expect(unknown.body).not.toHaveProperty('country_id');
    const none = await s.get();
    expect(none.body).toMatchObject({ is_default_list: true });
    expect(none.body).not.toHaveProperty('country_id');
    expect(names(none.body)).toStrictEqual(globalNames);
    expect(names(unknown.body)).toStrictEqual(globalNames);
    const notACountry = await s.get('country_id=AAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(notACountry.body).toMatchObject({ is_default_list: true });
    expect(notACountry.body).not.toHaveProperty('country_id');
    // A country with a list of its own gets that list, and only that one.
    const fr = await s.get(`country_id=${countryId('fr')}`);
    expect(fr.body).toMatchObject({ country_id: countryId('fr'), is_default_list: false });
    const frList = ((await s.store.readPreparedList('fr', DATE)) ?? []).map((e) => `Coffee ${String(Number(e.coffeeId.slice(-12)))} Example`);
    // The list's coffees come first; a short list is filled from the other good flags.
    expect(names(fr.body).slice(0, frList.length)).toStrictEqual(frList);
    const de = await s.get(`country_id=${countryId('de')}`);
    expect(de.body).toMatchObject({ country_id: countryId('de'), is_default_list: false });
    const deList = ((await s.store.readPreparedList('de', DATE)) ?? []).map((e) => `Coffee ${String(Number(e.coffeeId.slice(-12)))} Example`);
    expect(names(de.body).slice(0, deList.length)).toStrictEqual(deList);
  });

  it('serves a prepared list with one read per country list and no source call for a cached coffee', async () => {
    const s = apiSetup();
    for (let n = 1; n <= 3; n += 1) await s.flag(n, 'good', 'de');
    await runHighlightJob({ store: s.store, now: NOW, log: () => undefined });
    await s.get();
    const after = s.calls.length;
    await s.get(`country_id=${countryId('de')}`);
    expect(s.calls).toHaveLength(after);
  });

  it('with no list prepared for the day and no good coffee, nothing is shown checked and no ADR 0073 pick is stored (M7-T160)', async () => {
    const s = apiSetup();
    const result = await s.get(`country_id=${countryId('fr')}`);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ is_default_list: true });
    expect(result.body).not.toHaveProperty('country_id');
    // This world has no picture to test (no look candidate), so the list is empty; the German lots are not picked.
    expect(CatalogueDailySchema.parse(result.body).coffees).toStrictEqual([]);
    expect(await s.store.readDailyPick('de', DATE)).toBeUndefined();
  });

  it('a prepared list of yesterday is not served today', async () => {
    const s = apiSetup();
    for (let n = 1; n <= 3; n += 1) await s.flag(n, 'good', 'de');
    await runHighlightJob({ store: s.store, now: NOW, log: () => undefined });
    s.clock.now += 24 * 3600 * 1000;
    const result = await s.get();
    expect(result.body).toMatchObject({ date: '2026-12-08', is_default_list: true });
    expect(result.body).not.toHaveProperty('country_id');
  });

  it('a bad, empty or repeated country_id, and any other query, is 400 before anything is read', async () => {
    const s = apiSetup();
    for (let n = 1; n <= 3; n += 1) await s.flag(n, 'good', 'de');
    await runHighlightJob({ store: s.store, now: NOW, log: () => undefined });
    for (const query of ['country_id=x y', 'country_id=', `country_id=${countryId('de')}&country_id=${countryId('de')}`, 'other=1']) {
      expect((await s.h.call('GET', '/catalogue_daily', { query })).status, query).toBe(400);
    }
    expect(s.calls).toHaveLength(0);
  });
});
