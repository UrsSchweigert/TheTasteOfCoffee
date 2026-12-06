// The pick flow (M7-T22), a bean from a catalogue coffee (M7-T23) and the kept
// name and roaster on bean reads (M7-T13), through the router with the real
// lookup service (M7-T74) over a fake fetch, a fake clock and the in-memory
// condition table, and the in-memory bean store. No test reaches CoffeeDB or
// AWS; every record is made up (test/coffeedb/fixtures.ts).
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId, countryId, roasterId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { LookupLogLine } from '../../src/coffeedb/lookup.ts';
import {
  BeanSchema,
  CatalogueCoffeeDetailSchema,
  CatalogueCoffeePageSchema,
  RoasterCountryListSchema,
  RoasterPageSchema,
} from '../../src/generated/contract.ts';
import type { CoffeeDbLimits } from '../../src/repository/coffeedb-store.ts';
import { CoffeeDbStore, KEPT_COFFEE_ATTRIBUTES } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbCoffeeKeptKey, coffeeDbHourBudgetKey, coffeeDbLookupCounterKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { COFFEE_ID, FAKE_KEY, OTHER_COFFEE_ID, OTHER_ROASTER_SLUG, ROASTER_SLUG, coffeeRecord, countryRecord, roasterRecord } from '../coffeedb/fixtures.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, beanBody, harness } from './helpers.ts';
import type { Harness, Response as ApiResponse } from './helpers.ts';

const T0 = Date.parse('2026-12-06T10:20:30.000Z');
const HOUR = 3600 * 1000;
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const OTHER_COFFEE = catalogueCoffeeId(OTHER_COFFEE_ID);
const ARCHIVED_COFFEE_ID = '00000000-0000-4000-8000-000000000003';
const ARCHIVED_COFFEE = catalogueCoffeeId(ARCHIVED_COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const DE = countryId('de');
const ET = countryId('et');
const UNKNOWN_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ALICE = verifiedUserId(ALICE_SUB);
const PRIVATE = { 'content-type': 'application/json', 'cache-control': 'private, no-store' };

type Respond = (url: URL) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '900' } });
}

const page = (data: unknown[], hasMore = false): Response => json({ data, pagination: { has_more: hasMore } });

/** Made-up CoffeeDB: de and et have roasters, fr none; the first roaster has three coffees, one archived, listed out of order. */
function source(names: { coffee?: string } = {}): Respond {
  return (url) => {
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/countries') return page([countryRecord(), countryRecord({ iso_code: 'ET', name: 'Otherland' }), countryRecord({ iso_code: 'FR', name: 'Thirdland' })]);
    if (path === '/roasters' && url.searchParams.get('limit') === '1') return page(url.searchParams.get('country') === 'fr' ? [] : [{ id: '00000000-0000-4000-8000-0000000000a1' }]);
    if (path === '/roasters') return page([roasterRecord(), roasterRecord({ slug: OTHER_ROASTER_SLUG, name: 'Other Roasters', city: null })], true);
    if (path === `/roasters/${ROASTER_SLUG}/coffee-lots`) {
      return page(
        [
          coffeeRecord({ roaster_slug: undefined, name: 'Zebra Lot' }),
          coffeeRecord({ id: ARCHIVED_COFFEE_ID, name: 'Archived Lot', archived: true, roaster_slug: undefined }),
          coffeeRecord({ id: OTHER_COFFEE_ID, name: 'Éclair Lot', available: false, roaster_slug: undefined, process_id: 'black-honey', roast_level: 'omni', country_code: 'DE' }),
        ],
        false,
      );
    }
    if (path === `/roasters/${ROASTER_SLUG}`) return json({ data: roasterRecord() });
    if (path === `/coffee-lots/${COFFEE_ID}`) return json({ data: coffeeRecord({ name: names.coffee ?? 'Zebra Lot' }) });
    if (path === `/coffee-lots/${OTHER_COFFEE_ID}`) return json({ data: coffeeRecord({ id: OTHER_COFFEE_ID, name: 'Éclair Lot' }) });
    if (path === `/coffee-lots/${ARCHIVED_COFFEE_ID}`) return json({ data: coffeeRecord({ id: ARCHIVED_COFFEE_ID, name: 'Archived Lot', archived: true }) });
    return json({ error: { code: 'not_found' } }, 404);
  };
}

const down: Respond = () => new Response('', { status: 500 });

interface Setup {
  readonly h: Harness;
  readonly store: FakeStore;
  readonly table: ConditionTable;
  readonly coffeeStore: CoffeeDbStore;
  readonly calls: URL[];
  readonly lookupLogs: LookupLogLine[];
  readonly clock: { now: number };
  readonly state: { switchOn: boolean; switchReads: number; respond: Respond };
}

/** `wired`: true (default) the lookup and the kept records; 'kept' the kept records only (no lookup set up); false none. */
function setup(options: { readonly limits?: CoffeeDbLimits; readonly wired?: boolean | 'kept' } = {}): Setup {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const calls: URL[] = [];
  const lookupLogs: LookupLogLine[] = [];
  const state = { switchOn: true, switchReads: 0, respond: source() };
  const coffeeStore = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const fetch: Fetch = async (input) => {
    const url = new URL(input);
    calls.push(url);
    return state.respond(url);
  };
  const lookup = createCoffeeDbLookup({
    store: coffeeStore,
    switchOn: () => {
      state.switchReads += 1;
      return Promise.resolve(state.switchOn);
    },
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: (line) => lookupLogs.push(line),
    limits: options.limits ?? DEFAULT_LIMITS,
  });
  const store = new FakeStore();
  // The bean store's transaction writes the kept record into the same table the CoffeeDB store reads.
  store.keptSink = (item) => {
    table.put(item);
  };
  const wired = options.wired ?? true;
  const coffeeDb = wired === false ? {} : wired === 'kept' ? { coffeeDb: { kept: coffeeStore } } : { coffeeDb: { lookup, kept: coffeeStore } };
  const h = harness({ store, ...coffeeDb, now: () => new Date(clock.now) });
  return { h, store, table, coffeeStore, calls, lookupLogs, clock, state };
}

/** Lists the roaster's coffees through the API, which puts the way back to each in place. */
async function listCoffees(s: Setup): Promise<void> {
  expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).status).toBe(200);
}

/** The way back to the roaster as a roaster list leaves it (one API call). */
async function listRoasters(s: Setup): Promise<void> {
  expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}` })).status).toBe(200);
}

async function createFromCoffee(s: Setup, sub = ALICE_SUB, id = COFFEE): Promise<ApiResponse> {
  return s.h.call('POST', '/beans', { sub, json: { vocabulary_version: 5, catalogue_coffee_id: id, attributes: { process: 'natural', roast_level: 'medium' } } });
}

/** No CoffeeDB id, slug, or field the contract does not have, in any answer (the strict schemas refuse unknown keys). */
function expectNoSourceIds(response: ApiResponse): void {
  const text = response.result.body ?? '';
  for (const key of ['"source"', '"coffee_id"', '"roaster_slug"', '"slug"', '"image_id"', '"image_url"']) expect(text).not.toContain(key);
  // CoffeeDB's UUID and slug appear only inside the server-built coffeedb_url.
  const outsideUrls = text.replace(/https:\/\/coffeedb\.pro\/[^"]+/g, '');
  for (const id of [COFFEE_ID, OTHER_COFFEE_ID, ARCHIVED_COFFEE_ID, ROASTER_SLUG]) expect(outsideUrls).not.toContain(id);
}

function expectNoTextInLogs(s: Setup): void {
  const logs = JSON.stringify([s.h.logs, s.lookupLogs]);
  for (const text of ['Zebra', 'Éclair', 'Example Roasters', 'Exampleland', 'Exampletown', ROASTER_SLUG, COFFEE_ID, FAKE_KEY, ALICE_SUB]) expect(logs).not.toContain(text);
}

describe('GET /roaster_countries (M7-T22)', () => {
  it('lists the countries with roasters: our English name where the vocabulary has the country, else CoffeeDB\'s', async () => {
    const s = setup();
    const response = await s.h.call('GET', '/roaster_countries');
    expect(response.status).toBe(200);
    expect(response.result.headers).toEqual(PRIVATE);
    const body = RoasterCountryListSchema.parse(response.body);
    expect(body).toStrictEqual({
      status: 'ok',
      items: [
        { country_id: DE, label: 'Exampleland', country_code: 'de' },
        { country_id: ET, label: 'Ethiopia', country_code: 'et' },
      ],
    });
    // The countries call and one probe per country, nothing else.
    expect(s.calls).toHaveLength(4);
    // A second request is answered from the cache.
    expect((await s.h.call('GET', '/roaster_countries')).body).toStrictEqual(body);
    expect(s.calls).toHaveLength(4);
    expectNoTextInLogs(s);
  });

  it('a query or body is 400 before any lookup', async () => {
    const s = setup();
    expect((await s.h.call('GET', '/roaster_countries', { query: 'limit=5' })).status).toBe(400);
    expect((await s.h.call('GET', '/roaster_countries', { body: '{}' })).status).toBe(400);
    expect(s.state.switchReads).toBe(0);
  });

  it('CoffeeDB down is 503 and the caller cap 429, both with no body', async () => {
    const s = setup();
    s.state.respond = down;
    const unreachable = await s.h.call('GET', '/roaster_countries');
    expect(unreachable.status).toBe(503);
    expect(unreachable.result.body).toBeUndefined();
    expect(s.h.logs.at(-1)).toStrictEqual({ operation: 'listRoasterCountries', status: 503, request_id: 'request-1', error: 'CoffeeDbNotReachableError' });

    const capped = setup({ limits: { hourlyBudget: 800, userDailyCap: 0 } });
    const response = await capped.h.call('GET', '/roaster_countries');
    expect(response.status).toBe(429);
    expect(response.result.body).toBeUndefined();
    expect(capped.calls).toEqual([]);
  });
});

describe('off or not set up (M7-T22, M7-T23): no source call, nothing written', () => {
  it.each([
    ['the switch off', (s: Setup): void => {
      s.state.switchOn = false;
    }],
    ['no CoffeeDB dependencies', (): void => undefined],
    ['the kept records but no lookup', (): void => undefined],
  ])('%s: not_available, an empty page, 404 for the coffee reads and the create', async (name, off) => {
    const s = setup(name === 'no CoffeeDB dependencies' ? { wired: false } : name === 'the kept records but no lookup' ? { wired: 'kept' } : {});
    off(s);
    const countries = await s.h.call('GET', '/roaster_countries');
    expect(countries.status).toBe(200);
    expect(countries.body).toStrictEqual({ status: 'not_available', items: [] });
    const roasters = await s.h.call('GET', '/roasters', { query: `country_id=${DE}` });
    expect(roasters.status).toBe(200);
    expect(roasters.body).toStrictEqual({ items: [] });
    for (const path of [`/roasters/${ROASTER}/coffees`, `/catalogue_coffees/${COFFEE}`]) {
      const response = await s.h.call('GET', path);
      expect(response.status).toBe(404);
      expect(response.result.body).toBeUndefined();
    }
    const created = await createFromCoffee(s);
    expect(created.status).toBe(404);
    expect(created.result.body).toBeUndefined();
    expect(s.calls).toEqual([]);
    expect(s.store.catalogue.size).toBe(0);
    expect(s.store.catalogueCoffees.size).toBe(0);
    expect(s.table.items.size).toBe(0);
  });
});

describe('GET /roasters (M7-T22)', () => {
  it('one page in CoffeeDB\'s order with one source call, and a signed cursor to the next', async () => {
    const s = setup();
    const first = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=2` });
    expect(first.status).toBe(200);
    expect(first.result.headers).toEqual(PRIVATE);
    const body = RoasterPageSchema.parse(first.body);
    expect(body.items).toStrictEqual([
      { roaster_id: ROASTER, name: 'Example Roasters', city: 'Exampletown', coffeedb_url: `https://coffeedb.pro/roasters/${ROASTER_SLUG}` },
      { roaster_id: roasterId(OTHER_ROASTER_SLUG), name: 'Other Roasters', coffeedb_url: `https://coffeedb.pro/roasters/${OTHER_ROASTER_SLUG}` },
    ]);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]?.searchParams.get('country')).toBe('de');
    expect(s.calls[0]?.searchParams.get('offset')).toBe('0');
    expect(s.calls[0]?.searchParams.get('limit')).toBe('2');
    expectNoSourceIds(first);

    const cursor = body.next_cursor ?? '';
    expect(cursor).not.toBe('');
    const second = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=2&cursor=${cursor}` });
    expect(second.status).toBe(200);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]?.searchParams.get('offset')).toBe('2');
    expectNoTextInLogs(s);
  });

  it('keeps offset + limit within the source\'s 1,000 and issues no cursor past it', async () => {
    const s = setup();
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '990');
    const response = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&cursor=${cursor}` });
    expect(response.status).toBe(200);
    expect(s.calls[0]?.searchParams.get('offset')).toBe('990');
    expect(s.calls[0]?.searchParams.get('limit')).toBe('10');
    // The source says more follow, but 1,000 is its end.
    expect(RoasterPageSchema.parse(response.body).next_cursor).toBeUndefined();
  });

  it.each([
    ['no country_id', ''],
    ['a country code instead of an id', 'country_id=de'],
    ['a limit over 100', `country_id=${DE}&limit=101`],
    ['limit 0', `country_id=${DE}&limit=0`],
    ['an unknown parameter', `country_id=${DE}&country=de`],
    ['a repeated country_id', `country_id=${DE}&country_id=${ET}`],
    ['a cursor this server did not sign', `country_id=${DE}&cursor=AAAA`],
  ])('%s is 400 before any lookup', async (_name, query) => {
    const s = setup();
    expect((await s.h.call('GET', '/roasters', { query })).status).toBe(400);
    expect(s.state.switchReads).toBe(0);
    expect(s.calls).toEqual([]);
  });

  it('a cursor of another country, another caller or another list, or past 1,000, is 400', async () => {
    const s = setup();
    const cases = [
      s.h.signer.sign(`roasters#${ET}`, ALICE, '50'),
      s.h.signer.sign(`roasters#${DE}`, verifiedUserId(BOB_SUB), '50'),
      s.h.signer.sign(`coffees#${DE}`, ALICE, '50'),
      s.h.signer.sign('shelf', ALICE, '50'),
      s.h.signer.sign(`roasters#${DE}`, ALICE, '1000'),
      s.h.signer.sign(`roasters#${DE}`, ALICE, '0'),
      s.h.signer.sign(`roasters#${DE}`, ALICE, 'abc'),
    ];
    for (const cursor of cases) {
      const response = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&cursor=${cursor}` });
      expect(response.status).toBe(400);
      expect(s.h.logs.at(-1)?.error).toBe('InvalidCursorError');
    }
    expect(s.calls).toEqual([]);
  });

  it('an id that names no country is an empty page, with no source call', async () => {
    const s = setup();
    const response = await s.h.call('GET', '/roasters', { query: `country_id=${UNKNOWN_ID}` });
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({ items: [] });
    expect(s.calls).toEqual([]);
  });

  it('not reachable is 503 and the caller cap 429; neither changes another route', async () => {
    const s = setup();
    s.state.respond = down;
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}` })).status).toBe(503);
    expect((await s.h.call('GET', '/shelf')).status).toBe(200);
    const plain = BeanSchema.parse((await s.h.call('POST', '/beans', { json: beanBody() })).body);
    expect((await s.h.call('GET', `/beans/${plain.bean_id}`)).status).toBe(200);

    const capped = setup({ limits: { hourlyBudget: 800, userDailyCap: 1 } });
    expect((await capped.h.call('GET', '/roasters', { query: `country_id=${DE}` })).status).toBe(200);
    // The cached page costs nothing; a new page is a new lookup over the cap.
    expect((await capped.h.call('GET', '/roasters', { query: `country_id=${DE}` })).status).toBe(200);
    const over = await capped.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=7` });
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();
    // Another caller has a day of their own.
    expect((await capped.h.call('GET', '/roasters', { sub: BOB_SUB, query: `country_id=${DE}&limit=7` })).status).toBe(200);
  });

  it('the shared hourly budget spent is 503, not 429', async () => {
    const s = setup({ limits: { hourlyBudget: 0, userDailyCap: 100 } });
    const response = await s.h.call('GET', '/roasters', { query: `country_id=${DE}` });
    expect(response.status).toBe(503);
    expect(s.calls).toEqual([]);
  });
});

describe('GET /roasters/{roaster_id}/coffees (M7-T22)', () => {
  it('A to Z within the page, archived left out, prefill from the mappings, no image', async () => {
    const s = setup();
    await listRoasters(s);
    const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(response.status).toBe(200);
    expect(response.result.headers).toEqual(PRIVATE);
    const body = CatalogueCoffeePageSchema.parse(response.body);
    expect(body).toStrictEqual({
      items: [
        {
          catalogue_coffee_id: OTHER_COFFEE,
          name: 'Éclair Lot',
          available: false,
          vocabulary_version: 5,
          // black-honey maps to honey; omni and de are unmapped.
          prefill_attributes: { process: 'honey' },
          coffeedb_url: `https://coffeedb.pro/coffees/${OTHER_COFFEE_ID}`,
        },
        {
          catalogue_coffee_id: COFFEE,
          name: 'Zebra Lot',
          available: true,
          vocabulary_version: 5,
          // example-variety is not in the mapping: left out.
          prefill_attributes: { process: 'washed', roast_level: 'light', origin: 'ethiopia' },
          coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}`,
        },
      ],
    });
    expect(s.calls.map((url) => url.pathname)).toEqual(['/api/v1/roasters', `/api/v1/roasters/${ROASTER_SLUG}/coffee-lots`]);
    expectNoSourceIds(response);
    expectNoTextInLogs(s);
  });

  it('an unknown roaster id (never listed, or listed over 24 hours ago) is 404 with no source call', async () => {
    const s = setup();
    expect((await s.h.call('GET', `/roasters/${UNKNOWN_ID}/coffees`)).status).toBe(404);
    await listRoasters(s);
    s.clock.now += 25 * HOUR;
    const calls = s.calls.length;
    expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).status).toBe(404);
    expect(s.calls).toHaveLength(calls);
  });

  it('CoffeeDB without the roaster is 404; down is 503', async () => {
    const s = setup();
    await listRoasters(s);
    s.state.respond = () => json({ error: { code: 'not_found' } }, 404);
    expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).status).toBe(404);
    s.state.respond = down;
    expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: 'limit=3' })).status).toBe(503);
  });

  it('a path id that is not an Id is 400', async () => {
    const s = setup();
    expect((await s.h.call('GET', `/roasters/${ROASTER_SLUG}/coffees`)).status).toBe(400);
    expect(s.state.switchReads).toBe(0);
  });
});

describe('GET /catalogue_coffees/{id} (M7-T22)', () => {
  it('the coffee after a listing, without bean_id until a bean is made, then with it', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const first = await s.h.call('GET', `/catalogue_coffees/${COFFEE}`);
    expect(first.status).toBe(200);
    expect(first.result.headers).toEqual(PRIVATE);
    const detail = CatalogueCoffeeDetailSchema.parse(first.body);
    expect(detail.bean_id).toBeUndefined();
    expect(detail.name).toBe('Zebra Lot');
    expectNoSourceIds(first);

    const created = BeanSchema.parse((await createFromCoffee(s)).body);
    expect(CatalogueCoffeeDetailSchema.parse((await s.h.call('GET', `/catalogue_coffees/${COFFEE}`)).body).bean_id).toBe(created.bean_id);
  });

  it('an archived coffee is answered, with available false', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const response = await s.h.call('GET', `/catalogue_coffees/${ARCHIVED_COFFEE}`);
    expect(response.status).toBe(200);
    expect(CatalogueCoffeeDetailSchema.parse(response.body).available).toBe(false);
  });

  it('an unknown or expired id is 404 with no source call', async () => {
    const s = setup();
    expect((await s.h.call('GET', `/catalogue_coffees/${COFFEE}`)).status).toBe(404);
    expect(s.calls).toEqual([]);
    await listRoasters(s);
    await listCoffees(s);
    s.clock.now += 25 * HOUR;
    const calls = s.calls.length;
    expect((await s.h.call('GET', `/catalogue_coffees/${COFFEE}`)).status).toBe(404);
    expect(s.calls).toHaveLength(calls);
  });
});

describe('POST /beans with a catalogue coffee (M7-T23)', () => {
  it('creates the bean, the pointer and the kept record together, and answers catalogue_coffee and the roaster', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const response = await createFromCoffee(s);
    expect(response.status).toBe(201);
    expect(response.result.headers).toEqual(PRIVATE);
    const bean = BeanSchema.parse(response.body);
    expect(bean).toStrictEqual({
      bean_id: bean.bean_id,
      vocabulary_version: 5,
      verified: false,
      open_food_facts_match: false,
      // The user's confirmed values, not the prefill.
      picked_attributes: { process: 'natural', roast_level: 'medium' },
      operator_attributes: {},
      catalogue_coffee: { catalogue_coffee_id: COFFEE, name: 'Zebra Lot', coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}` },
      roaster: {
        roaster_id: ROASTER,
        name: 'Example Roasters',
        city: 'Exampletown',
        website: 'https://roaster.example',
        country_id: DE,
        country_code: 'de',
        coffeedb_url: `https://coffeedb.pro/roasters/${ROASTER_SLUG}`,
        link_source: 'catalogue',
      },
    });
    expectNoSourceIds(response);

    // The stored bean holds our ids only; no CoffeeDB text.
    const record = s.store.catalogue.get(bean.bean_id);
    expect(record?.catalogueCoffee).toStrictEqual({ catalogueCoffeeId: COFFEE, roasterId: ROASTER });
    expect(record?.bean).not.toHaveProperty('catalogue_coffee');
    expect(record?.bean).not.toHaveProperty('roaster');
    expect(s.store.catalogueCoffees.get(COFFEE)).toBe(bean.bean_id);

    // The kept record: ids, CoffeeDB's coffee id, the roaster's slug and our roaster id, the name; no TTL, no user id.
    const kept = s.table.get(coffeeDbCoffeeKeptKey(COFFEE).pk, 'KEPT');
    expect(kept).toStrictEqual({
      ...coffeeDbCoffeeKeptKey(COFFEE),
      type: 'CDB_KEPT',
      source: 'coffeedb',
      catalogue_coffee_id: COFFEE,
      coffee_id: COFFEE_ID,
      roaster_id: ROASTER,
      roaster_slug: ROASTER_SLUG,
      name: 'Zebra Lot',
      kept_at: new Date(T0).toISOString(),
    });
    expect(Object.keys(kept ?? {}).every((name) => (KEPT_COFFEE_ATTRIBUTES as readonly string[]).includes(name))).toBe(true);
    expect(JSON.stringify(kept)).not.toContain(ALICE_SUB);
    expectNoTextInLogs(s);
  });

  it('a second create of the same coffee is 409 with no body, and the coffee names the existing bean', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const first = BeanSchema.parse((await createFromCoffee(s)).body);
    const second = await createFromCoffee(s, BOB_SUB);
    expect(second.status).toBe(409);
    expect(second.result.body).toBeUndefined();
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'createBean', status: 409, error: 'CatalogueCoffeeTakenError' });
    expect(s.store.catalogue.size).toBe(1);
    expect(CatalogueCoffeeDetailSchema.parse((await s.h.call('GET', `/catalogue_coffees/${COFFEE}`, { sub: BOB_SUB })).body).bean_id).toBe(first.bean_id);
  });

  it('rejecting the bean frees the coffee: no bean_id, and a new create is 201', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const first = BeanSchema.parse((await createFromCoffee(s)).body);
    s.store.rejectBean(first.bean_id);
    expect(CatalogueCoffeeDetailSchema.parse((await s.h.call('GET', `/catalogue_coffees/${COFFEE}`)).body).bean_id).toBeUndefined();
    const again = await createFromCoffee(s, BOB_SUB);
    expect(again.status).toBe(201);
    expect(BeanSchema.parse(again.body).bean_id).not.toBe(first.bean_id);
  });

  it('an unknown id is 404, CoffeeDB down 503, the caller cap 429; nothing is written in any case', async () => {
    const unknown = setup();
    expect((await createFromCoffee(unknown, ALICE_SUB, UNKNOWN_ID)).status).toBe(404);

    const unreachable = setup();
    await listRoasters(unreachable);
    await listCoffees(unreachable);
    unreachable.state.respond = down;
    const response = await createFromCoffee(unreachable);
    expect(response.status).toBe(503);
    expect(response.result.body).toBeUndefined();
    expect(unreachable.h.logs.at(-1)).toMatchObject({ operation: 'createBean', status: 503, error: 'CoffeeDbNotReachableError' });

    const capped = setup({ limits: { hourlyBudget: 800, userDailyCap: 2 } });
    await listRoasters(capped);
    await listCoffees(capped);
    const over = await createFromCoffee(capped);
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();

    for (const s of [unknown, unreachable, capped]) {
      expect(s.store.calls).not.toContain('createBean');
      expect(s.store.catalogue.size).toBe(0);
      expect(s.table.keys('CDB#COFFEE#').filter((key) => key.endsWith('KEPT'))).toEqual([]);
    }
  });

  it('a body with a barcode and a catalogue coffee is 400, before any lookup', async () => {
    const s = setup();
    const response = await s.h.call('POST', '/beans', { json: { vocabulary_version: 5, barcode: '4006381333931', catalogue_coffee_id: COFFEE, attributes: {} } });
    expect(response.status).toBe(400);
    expect(s.state.switchReads).toBe(0);
  });

  it('the caller\'s export is unchanged by a bean from a catalogue coffee', async () => {
    const s = setup();
    const before = await s.h.call('GET', '/export');
    await listRoasters(s);
    await listCoffees(s);
    expect((await createFromCoffee(s)).status).toBe(201);
    const after = await s.h.call('GET', '/export');
    expect(after.result.body).toBe(before.result.body);
  });
});

describe('bean reads with a catalogue coffee (M7-T13)', () => {
  async function savedBean(s: Setup): Promise<string> {
    await listRoasters(s);
    await listCoffees(s);
    return BeanSchema.parse((await createFromCoffee(s)).body).bean_id;
  }

  it('within the cache: the cached name and the roaster, with no source call', async () => {
    const s = setup();
    const bean = await savedBean(s);
    const calls = s.calls.length;
    const response = await s.h.call('GET', `/beans/${bean}`, { sub: BOB_SUB });
    expect(response.status).toBe(200);
    expect(response.result.headers).toEqual(PRIVATE);
    const body = BeanSchema.parse(response.body);
    expect(body.catalogue_coffee?.name).toBe('Zebra Lot');
    expect(body.roaster?.link_source).toBe('catalogue');
    expect(s.calls).toHaveLength(calls);
    expectNoSourceIds(response);
  });

  it('after the cache: a lookup with a new name answers it and renames the kept record', async () => {
    const s = setup();
    const bean = await savedBean(s);
    s.clock.now += 25 * HOUR;
    s.state.respond = source({ coffee: 'Zebra Lot Renamed' });
    const body = BeanSchema.parse((await s.h.call('GET', `/beans/${bean}`)).body);
    expect(body.catalogue_coffee?.name).toBe('Zebra Lot Renamed');
    expect(body.roaster?.name).toBe('Example Roasters');
    expect(s.table.get(coffeeDbCoffeeKeptKey(COFFEE).pk, 'KEPT')?.name).toBe('Zebra Lot Renamed');
    // Switched off later: the renamed kept name.
    s.state.switchOn = false;
    expect(BeanSchema.parse((await s.h.call('GET', `/beans/${bean}`)).body).catalogue_coffee?.name).toBe('Zebra Lot Renamed');
  });

  const degraded: readonly [string, (s: Setup) => void][] = [
    ['the switch off', (s) => {
      s.state.switchOn = false;
    }],
    ['a source error', (s) => {
      s.state.respond = down;
    }],
    ['a source 404', (s) => {
      s.state.respond = () => json({ error: { code: 'not_found' } }, 404);
    }],
    ['a spent hourly budget', (s) => {
      s.table.put({ ...coffeeDbHourBudgetKey(new Date(s.clock.now)), type: 'CDB_BUDGET', calls: DEFAULT_LIMITS.hourlyBudget, expires_at: Math.floor(s.clock.now / 1000) + 7200 });
    }],
    ['the pause after a 429', (s) => {
      s.table.put({ pk: 'CDB#LIMIT', sk: 'PAUSE', type: 'CDB_PAUSE', until_ms: s.clock.now + HOUR, expires_at: Math.floor(s.clock.now / 1000) + 7200 });
    }],
    ['the caller\'s day cap', (s) => {
      const day = new Date(s.clock.now).toISOString().slice(0, 10);
      s.table.put({ ...coffeeDbLookupCounterKey(ALICE, day), type: 'CDB_LOOKUPS', lookups: DEFAULT_LIMITS.userDailyCap, expires_at: Math.floor(s.clock.now / 1000) + 7200 });
    }],
  ];

  it.each(degraded)('%s after the cache: 200 with the kept name and no roaster', async (_name, degrade) => {
    const s = setup();
    const bean = await savedBean(s);
    s.clock.now += 25 * HOUR;
    degrade(s);
    for (const read of [() => s.h.call('GET', `/beans/${bean}`)]) {
      const response = await read();
      expect(response.status).toBe(200);
      expect(response.result.headers).toEqual(PRIVATE);
      const body = BeanSchema.parse(response.body);
      expect(body.catalogue_coffee).toStrictEqual({ catalogue_coffee_id: COFFEE, name: 'Zebra Lot', coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}` });
      expect(body).not.toHaveProperty('roaster');
    }
  });

  it('a bean without a catalogue coffee causes no lookup: no switch read, no item read, no source call', async () => {
    const s = setup();
    const plain = BeanSchema.parse((await s.h.call('POST', '/beans', { json: beanBody() })).body);
    const before = { gets: s.table.gets, switchReads: s.state.switchReads, calls: s.calls.length };
    const response = await s.h.call('GET', `/beans/${plain.bean_id}`);
    expect(response.status).toBe(200);
    expect(response.result.headers).toEqual({ 'content-type': 'application/json', 'cache-control': 'no-store' });
    expect(response.body).toStrictEqual(plain);
    const barcode = BeanSchema.parse((await s.h.call('POST', '/beans', { json: beanBody({ barcode: '4006381333931' }) })).body);
    expect((await s.h.call('GET', '/barcodes/4006381333931')).body).toStrictEqual(barcode);
    expect({ gets: s.table.gets, switchReads: s.state.switchReads, calls: s.calls.length }).toStrictEqual(before);
  });

  it('no lookup set up (the kept records only): 200 with the kept name and no roaster, as lookups off', async () => {
    const s = setup();
    const bean = await savedBean(s);
    const calls = s.calls.length;
    const h = harness({ store: s.store, coffeeDb: { kept: s.coffeeStore } });
    const response = await h.call('GET', `/beans/${bean}`);
    expect(response.status).toBe(200);
    const body = BeanSchema.parse(response.body);
    expect(body.catalogue_coffee).toStrictEqual({ catalogue_coffee_id: COFFEE, name: 'Zebra Lot', coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}` });
    expect(body).not.toHaveProperty('roaster');
    expect(s.calls).toHaveLength(calls);
  });

  it('no CoffeeDB dependencies at all: 200 with the bean as stored, never 500', async () => {
    const s = setup();
    const bean = await savedBean(s);
    const calls = s.calls.length;
    const h = harness({ store: s.store });
    const response = await h.call('GET', `/beans/${bean}`);
    expect(response.status).toBe(200);
    const body = BeanSchema.parse(response.body);
    expect(body.bean_id).toBe(bean);
    expect(body).not.toHaveProperty('roaster');
    expect(body).not.toHaveProperty('catalogue_coffee');
    expect(s.calls).toHaveLength(calls);
  });

  it('a lookup that throws (a table failure) does not fail the read', async () => {
    const s = setup();
    const bean = await savedBean(s);
    s.clock.now += 25 * HOUR;
    const lookup = createCoffeeDbLookup({
      store: s.coffeeStore,
      switchOn: () => Promise.reject(new Error('switch unreadable')),
      apiKey: () => Promise.resolve(FAKE_KEY),
      now: () => s.clock.now,
      log: () => undefined,
    });
    const h = harness({ store: s.store, coffeeDb: { lookup, kept: s.coffeeStore } });
    const response = await h.call('GET', `/beans/${bean}`);
    expect(response.status).toBe(200);
    expect(BeanSchema.parse(response.body).catalogue_coffee?.name).toBe('Zebra Lot');
  });
});
