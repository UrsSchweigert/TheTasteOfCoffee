// The pick flow (M7-T22), a bean from a catalogue coffee (M7-T23) and the kept
// name and roaster on bean reads (M7-T13), through the router with the real
// lookup service (M7-T74) over a fake fetch, a fake clock and the in-memory
// condition table, and the in-memory bean store. No test reaches CoffeeDB or
// AWS; every record is made up (test/coffeedb/fixtures.ts).
import { describe, expect, it } from 'vitest';
import { httpsWebsiteOf } from '../../src/api/catalogue-coffees.ts';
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
import { ALICE_SUB, BOB_SUB, beanBody, entitled, harness } from './helpers.ts';
import type { Harness, Response as ApiResponse } from './helpers.ts';

const T0 = Date.parse('2026-12-06T10:20:30.000Z');
const HOUR = 3600 * 1000;
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const OTHER_COFFEE = catalogueCoffeeId(OTHER_COFFEE_ID);
const ARCHIVED_COFFEE_ID = '00000000-0000-4000-8000-000000000003';
const ARCHIVED_COFFEE = catalogueCoffeeId(ARCHIVED_COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const OTHER_ROASTER_ID = roasterId(OTHER_ROASTER_SLUG);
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

const SOLD_OUT_COFFEE_ID = '00000000-0000-4000-8000-000000000004';

/** The made-up uuid of the n-th generated coffee (clear of the fixed ones above). */
const lotId = (n: number): string => `00000000-0000-4000-8000-${String(n + 1000).padStart(12, '0')}`;
const pad = (n: number): string => String(n).padStart(4, '0');

/** A made-up country of `count` roasters, named so that their A to Z order is their number. */
function generatedRoasters(count: number, url: URL): Response {
  const offset = Number(url.searchParams.get('offset'));
  const limit = Number(url.searchParams.get('limit'));
  // The source's own cap on plans with a catalogue limit.
  if (offset + limit > 1000) return json({ error: { code: 'bad_request' } }, 400);
  const items = [];
  for (let n = offset; n < Math.min(count, offset + limit); n += 1) {
    items.push(roasterRecord({ slug: `roaster-${pad(n)}`, name: `Roaster ${pad(n)}` }));
  }
  return page(items, offset + limit < count);
}

/** The lots a source answers: the `available` filter honoured as the real source does, then the page cut. */
function generatedLots(lots: readonly Record<string, unknown>[], url: URL): Response {
  const offset = Number(url.searchParams.get('offset'));
  const limit = Number(url.searchParams.get('limit'));
  const wanted = url.searchParams.get('available') === 'true' ? lots.filter((lot) => lot.available === true) : lots;
  return page(wanted.slice(offset, offset + limit), offset + limit < wanted.length);
}

/**
 * Made-up CoffeeDB: de and et have roasters, fr none; the first roaster has
 * four coffees listed out of order, one archived (and still marked available)
 * and one sold out, which this source returns even when asked for available
 * ones only (a source that does not filter; the server drops them).
 * `roasters` makes the country de a list of that many roasters; `lots` makes
 * the first roaster's coffee list those records, with the source's filter.
 */
function source(names: { coffee?: string; roasters?: number; lots?: readonly Record<string, unknown>[] } = {}): Respond {
  return (url) => {
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/countries') return page([countryRecord(), countryRecord({ iso_code: 'ET', name: 'Otherland' }), countryRecord({ iso_code: 'FR', name: 'Thirdland' })]);
    if (path === '/roasters' && url.searchParams.get('limit') === '1') return page(url.searchParams.get('country') === 'fr' ? [] : [{ id: '00000000-0000-4000-8000-0000000000a1' }]);
    if (path === '/roasters' && names.roasters !== undefined) return generatedRoasters(names.roasters, url);
    if (path === '/roasters') return page([roasterRecord(), roasterRecord({ slug: OTHER_ROASTER_SLUG, name: 'Other Roasters', city: null })], false);
    if (path === `/roasters/${ROASTER_SLUG}/coffee-lots` && names.lots !== undefined) return generatedLots(names.lots, url);
    if (path === `/roasters/${ROASTER_SLUG}/coffee-lots`) {
      return page(
        [
          coffeeRecord({ roaster_slug: undefined, name: 'Zebra Lot' }),
          coffeeRecord({ id: ARCHIVED_COFFEE_ID, name: 'Archived Lot', archived: true, roaster_slug: undefined }),
          coffeeRecord({ id: SOLD_OUT_COFFEE_ID, name: 'Sold Out Lot', available: false, roaster_slug: undefined }),
          coffeeRecord({ id: OTHER_COFFEE_ID, name: 'Éclair Lot', roaster_slug: undefined, process_id: 'black-honey', roast_level: 'omni', country_code: 'DE' }),
        ],
        false,
      );
    }
    if (path === `/roasters/${ROASTER_SLUG}`) return json({ data: roasterRecord() });
    if (path === `/coffee-lots/${SOLD_OUT_COFFEE_ID}`) return json({ data: coffeeRecord({ id: SOLD_OUT_COFFEE_ID, name: 'Sold Out Lot', available: false }) });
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
  const store = entitled(new FakeStore());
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
      { roaster_id: ROASTER, name: 'Example Roasters', city: 'Exampletown', website: 'https://roaster.example', coffeedb_url: `https://coffeedb.pro/roasters/${ROASTER_SLUG}` },
      { roaster_id: roasterId(OTHER_ROASTER_SLUG), name: 'Other Roasters', website: 'https://roaster.example', coffeedb_url: `https://coffeedb.pro/roasters/${OTHER_ROASTER_SLUG}` },
    ]);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]?.searchParams.get('country')).toBe('de');
    expect(s.calls[0]?.searchParams.get('offset')).toBe('0');
    // The source is always read in a page of 200, whatever the app asked for.
    expect(s.calls[0]?.searchParams.get('limit')).toBe('200');
    expect(s.calls[0]?.searchParams.get('order')).toBe('name');
    expect(body.next_cursor).toBeUndefined();
    expectNoSourceIds(first);
    expectNoTextInLogs(s);
  });

  it('fills website from the stored record, https only, with no extra request (M14-T77)', async () => {
    const long = `https://${'a'.repeat(200)}.example`;
    const cases: [string | null, string | undefined][] = [
      ['https://roaster.example/shop', 'https://roaster.example/shop'],
      ['  https://padded.example  ', 'https://padded.example'],
      ['http://roaster.example', undefined],
      ['javascript:alert(1)', undefined],
      ['https://user:pw@roaster.example', undefined],
      ['https://user@roaster.example', undefined],
      ['https://', undefined],
      ['', undefined],
      ['   ', undefined],
      [long, undefined],
      [null, undefined],
    ];
    const s = setup();
    const normal = source();
    s.state.respond = (url) => {
      if (url.pathname.replace('/api/v1', '') === '/roasters' && url.searchParams.get('limit') !== '1') {
        return page(cases.map(([website], n) => roasterRecord({ slug: `roaster-${pad(n)}`, name: `Roaster ${pad(n)}`, website })));
      }
      return normal(url);
    };
    const response = await s.h.call('GET', '/roasters', { query: `country_id=${DE}` });
    expect(response.status).toBe(200);
    const body = RoasterPageSchema.parse(response.body);
    expect(body.items.map((item) => item.website)).toEqual(cases.map(([, expected]) => expected));
    for (const item of body.items) {
      if (item.website === undefined) expect('website' in item).toBe(false);
    }
    expect(s.calls).toHaveLength(1);
    expect(JSON.stringify(s.lookupLogs)).not.toContain('roaster.example');
  });

  it('a smaller limit gives a signed cursor to the rest, which is cut from the cached source page', async () => {
    const s = setup();
    const first = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=1` })).body);
    expect(first.items.map((item) => item.name)).toEqual(['Example Roasters']);
    const cursor = first.next_cursor ?? '';
    expect(cursor).not.toBe('');
    const second = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=1&cursor=${cursor}` });
    expect(RoasterPageSchema.parse(second.body).items.map((item) => item.name)).toEqual(['Other Roasters']);
    expect(RoasterPageSchema.parse(second.body).next_cursor).toBeUndefined();
    expect(s.calls).toHaveLength(1);
  });

  it('keeps offset + limit within the source\'s 1,000 and issues no cursor past it', async () => {
    const s = setup();
    s.state.respond = source({ roasters: 1200 });
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '990');
    const response = await s.h.call('GET', '/roasters', { query: `country_id=${DE}&cursor=${cursor}` });
    expect(response.status).toBe(200);
    // The source's page at 800 holds the last of the 1,000 it gives; nothing beyond it is asked.
    expect(s.calls.map((url) => [url.searchParams.get('offset'), url.searchParams.get('limit')])).toEqual([['800', '200']]);
    const body = RoasterPageSchema.parse(response.body);
    expect(body.items.map((item) => item.name)).toEqual(Array.from({ length: 10 }, (_, n) => `Roaster ${pad(990 + n)}`));
    // The source says more follow, but 1,000 is its end.
    expect(body.next_cursor).toBeUndefined();
  });

  it.each([
    ['no country_id', ''],
    ['a country code instead of an id', 'country_id=de'],
    ['a limit over 200', `country_id=${DE}&limit=201`],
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
      s.h.signer.sign(`roasters#${DE}`, ALICE, '1001'),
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
    capped.state.respond = source({ roasters: 450 });
    const second = `country_id=${DE}&cursor=${capped.h.signer.sign(`roasters#${DE}`, ALICE, '200')}`;
    expect((await capped.h.call('GET', '/roasters', { query: `country_id=${DE}` })).status).toBe(200);
    // The cached page costs nothing, whatever the limit; a new source page is a new lookup over the cap.
    expect((await capped.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=7` })).status).toBe(200);
    const over = await capped.h.call('GET', '/roasters', { query: second });
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();
    // Another caller has a day of their own.
    const bobsCursor = capped.h.signer.sign(`roasters#${DE}`, verifiedUserId(BOB_SUB), '200');
    expect((await capped.h.call('GET', '/roasters', { sub: BOB_SUB, query: `country_id=${DE}&cursor=${bobsCursor}` })).status).toBe(200);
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
          available: true,
          vocabulary_version: 5,
          // black-honey maps to honey; omni and de are unmapped.
          prefill_attributes: { process: 'honey' },
          coffeedb_url: `https://coffeedb.pro/coffees/${OTHER_COFFEE_ID}`,
          // The fixture's tasting notes, peach and black tea (M12-T23a).
          flavour_categories: ['fruity', 'herbal'],
        },
        {
          catalogue_coffee_id: COFFEE,
          name: 'Zebra Lot',
          available: true,
          vocabulary_version: 5,
          // example-variety is not in the mapping: left out.
          prefill_attributes: { process: 'washed', roast_level: 'light', origin: 'ethiopia' },
          coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}`,
          flavour_categories: ['fruity', 'herbal'],
        },
      ],
    });
    expect(s.calls.map((url) => url.pathname)).toEqual(['/api/v1/roasters', `/api/v1/roasters/${ROASTER_SLUG}/coffee-lots`]);
    // Asked for offered coffees only, in the source page of 200; the archived and the sold-out one that still arrived are dropped (a count in the log).
    const asked = s.calls[1]?.searchParams;
    expect([asked?.get('available'), asked?.get('offset'), asked?.get('limit')]).toEqual(['true', '0', '200']);
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'listRoasterCoffees', status: 200, dropped: 2 });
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
    // A source 404 is cached for at most an hour.
    s.clock.now += 2 * HOUR;
    s.state.respond = down;
    expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).status).toBe(503);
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

/** The `[offset, limit]` of every call to the source's roaster list (the countries' probes ask for one record and are left out). */
function roasterPagesAsked(s: Setup): (readonly [string | null, string | null])[] {
  return s.calls
    .filter((url) => url.pathname === '/api/v1/roasters' && url.searchParams.get('limit') !== '1')
    .map((url) => [url.searchParams.get('offset'), url.searchParams.get('limit')] as const);
}

/** Reads a whole list by following next_cursor; `query` is the part before the cursor. */
async function readAll(s: Setup, path: string, query: string, field: 'roaster_id' | 'catalogue_coffee_id'): Promise<{ ids: string[]; names: string[]; pages: number[] }> {
  const ids: string[] = [];
  const names: string[] = [];
  const pages: number[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 120; guard += 1) {
    const response = await s.h.call('GET', path, { query: cursor === undefined ? query : `${query}&cursor=${cursor}` });
    expect(response.status).toBe(200);
    const body = path === '/roasters' ? RoasterPageSchema.parse(response.body) : CatalogueCoffeePageSchema.parse(response.body);
    for (const item of body.items) {
      ids.push(field === 'roaster_id' ? (item as { roaster_id: string }).roaster_id : (item as { catalogue_coffee_id: string }).catalogue_coffee_id);
      names.push(item.name);
    }
    pages.push(body.items.length);
    cursor = body.next_cursor;
    if (cursor === undefined) return { ids, names, pages };
  }
  throw new Error('a list that does not end');
}

describe('roaster pages read at fixed offsets of 200 (M7-T82)', () => {
  const country = (): Setup => {
    const s = setup();
    s.state.respond = source({ roasters: 450 });
    return s;
  };

  it.each([50, 100, 200])('limit %i over a country of 450 roasters reads 3 source pages in all, in order, with no gap or repeat', async (limit) => {
    const s = country();
    const all = await readAll(s, '/roasters', `country_id=${DE}&limit=${String(limit)}`, 'roaster_id');
    expect(all.names).toEqual(Array.from({ length: 450 }, (_, n) => `Roaster ${pad(n)}`));
    expect(new Set(all.ids).size).toBe(450);
    expect(roasterPagesAsked(s)).toEqual([['0', '200'], ['200', '200'], ['400', '200']]);
    // The same request again makes no source call.
    const before = s.calls.length;
    await readAll(s, '/roasters', `country_id=${DE}&limit=${String(limit)}`, 'roaster_id');
    expect(s.calls).toHaveLength(before);
  });

  it('different limits share the same cached source pages', async () => {
    const s = country();
    await readAll(s, '/roasters', `country_id=${DE}&limit=50`, 'roaster_id');
    const before = s.calls.length;
    await readAll(s, '/roasters', `country_id=${DE}&limit=200`, 'roaster_id');
    await readAll(s, '/roasters', `country_id=${DE}&limit=7`, 'roaster_id');
    expect(s.calls).toHaveLength(before);
  });

  it('a page that starts inside one source page and ends in the next reads both, and no more', async () => {
    const s = country();
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '150');
    const body = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${cursor}` })).body);
    expect(body.items.map((item) => item.name)).toEqual(Array.from({ length: 200 }, (_, n) => `Roaster ${pad(150 + n)}`));
    expect(roasterPagesAsked(s)).toEqual([['0', '200'], ['200', '200']]);
    expect(body.next_cursor).toBeDefined();
  });

  it('a page that ends exactly at the end of the list has no cursor, and at the end of a source page with more after it has one', async () => {
    const s = country();
    const exact = s.h.signer.sign(`roasters#${DE}`, ALICE, '400');
    const last = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=50&cursor=${exact}` })).body);
    expect(last.items).toHaveLength(50);
    expect(last.next_cursor).toBeUndefined();
    const edge = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200` })).body);
    expect(edge.items).toHaveLength(200);
    expect(edge.next_cursor).toBeDefined();
  });

  it('a country of more than 1,000 roasters ends at 1,000 without an error, and nothing beyond offset 800 is asked', async () => {
    const s = setup();
    s.state.respond = source({ roasters: 1250 });
    const all = await readAll(s, '/roasters', `country_id=${DE}&limit=200`, 'roaster_id');
    expect(all.names).toEqual(Array.from({ length: 1000 }, (_, n) => `Roaster ${pad(n)}`));
    expect(all.pages).toEqual([200, 200, 200, 200, 200]);
    expect(roasterPagesAsked(s)).toEqual([['0', '200'], ['200', '200'], ['400', '200'], ['600', '200'], ['800', '200']]);
    // A page that runs over the end is cut at 1,000.
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '900');
    const tail = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${cursor}` })).body);
    expect(tail.items).toHaveLength(100);
    expect(tail.next_cursor).toBeUndefined();
  });

  it('the order across pages is CoffeeDB\'s A to Z, and the cursor is signed and opaque', async () => {
    const s = country();
    const first = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=100` })).body);
    expect(first.items.map((item) => item.name)).toEqual(Array.from({ length: 100 }, (_, n) => `Roaster ${pad(n)}`));
    const cursor = first.next_cursor ?? '';
    expect(cursor).not.toMatch(/^\d+$/);
    // A forged cursor is refused: the position is not enough without the signature.
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=100&cursor=100` })).status).toBe(400);
    expect(roasterPagesAsked(s)).toHaveLength(1);
  });

  it('a limit of 200 is taken here and 201 is 400; every other list stays at 100', async () => {
    const s = country();
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200` })).status).toBe(200);
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=201` })).status).toBe(400);
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=1000` })).status).toBe(400);
    const other = setup();
    await listRoasters(other);
    for (const limit of ['101', '200']) {
      expect((await other.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=${limit}` })).status, limit).toBe(400);
    }
    expect((await other.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: 'limit=100' })).status).toBe(200);
    expect((await s.h.call('GET', '/shelf', { query: 'limit=101' })).status).toBe(400);
  });

  it('the per-user cap and the hourly budget count real source calls only', async () => {
    // Three source pages are three lookups; a cap of 3 lets the whole country be read, at any limit, and again.
    const capped = setup({ limits: { hourlyBudget: 800, userDailyCap: 3 } });
    capped.state.respond = source({ roasters: 450 });
    await readAll(capped, '/roasters', `country_id=${DE}&limit=50`, 'roaster_id');
    await readAll(capped, '/roasters', `country_id=${DE}&limit=100`, 'roaster_id');
    await readAll(capped, '/roasters', `country_id=${DE}&limit=200`, 'roaster_id');
    expect(roasterPagesAsked(capped)).toHaveLength(3);
    const counter = capped.table.get(`USER#${ALICE.value}`, coffeeDbLookupCounterKey(ALICE, '2026-12-06').sk);
    expect(counter).toMatchObject({ lookups: 3 });

    // A cap of 2 stops the read at the third source page, with 429 and no body.
    const tight = setup({ limits: { hourlyBudget: 800, userDailyCap: 2 } });
    tight.state.respond = source({ roasters: 450 });
    const reached = await tight.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${tight.h.signer.sign(`roasters#${DE}`, ALICE, '150')}` });
    expect(reached.status).toBe(200);
    const over = await tight.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${tight.h.signer.sign(`roasters#${DE}`, ALICE, '350')}` });
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();
  });

  it('a source page that fails fails the request; nothing short is answered', async () => {
    const s = country();
    const respond = source({ roasters: 450 });
    s.state.respond = (url) => (url.searchParams.get('offset') === '200' ? new Response('', { status: 500 }) : respond(url));
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '150');
    expect((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${cursor}` })).status).toBe(503);
  });

  it('a page after the first that the source no longer has ends the list', async () => {
    const s = country();
    const respond = source({ roasters: 450 });
    s.state.respond = (url) => (url.pathname === '/api/v1/roasters' && url.searchParams.get('offset') === '200' ? json({ error: { code: 'not_found' } }, 404) : respond(url));
    const cursor = s.h.signer.sign(`roasters#${DE}`, ALICE, '150');
    const body = RoasterPageSchema.parse((await s.h.call('GET', '/roasters', { query: `country_id=${DE}&limit=200&cursor=${cursor}` })).body);
    expect(body.items).toHaveLength(50);
    expect(body.next_cursor).toBeUndefined();
  });
});

/** Coffee records for a generated roaster list: `n` numbers the lot, `fields` overrides. */
function lot(n: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return coffeeRecord({ id: lotId(n), name: `Lot ${pad(n)}`, roaster_slug: undefined, ...fields });
}
/** Offered, with `archived: true` (the source marks it available; the server drops it). */
const archived = (n: number): Record<string, unknown> => lot(n, { archived: true });
const soldOut = (n: number): Record<string, unknown> => lot(n, { available: false });

describe('only offered coffees, pages filled (M7-T81)', () => {
  const withLots = (lots: readonly Record<string, unknown>[]): Setup => {
    const s = setup();
    s.state.respond = source({ lots });
    return s;
  };
  const lotsCalls = (s: Setup): URL[] => s.calls.filter((url) => url.pathname.endsWith('/coffee-lots'));
  const offsetsAsked = (s: Setup): (string | null)[] => lotsCalls(s).map((url) => url.searchParams.get('offset'));
  const ask = async (s: Setup, query = ''): Promise<{ names: string[]; next: string | undefined; status: number }> => {
    await listRoasters(s);
    const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query });
    const body = CatalogueCoffeePageSchema.parse(response.body);
    return { names: body.items.map((item) => item.name), next: body.next_cursor, status: response.status };
  };

  it('asks the source for offered coffees only, and every listed item has available true', async () => {
    const s = withLots([lot(1), soldOut(2), lot(3)]);
    const { names } = await ask(s);
    expect(names).toEqual(['Lot 0001', 'Lot 0003']);
    expect(lotsCalls(s)).toHaveLength(1);
    expect(lotsCalls(s)[0]?.searchParams.get('available')).toBe('true');
    const items = CatalogueCoffeePageSchema.parse((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).body).items;
    expect(items.every((item) => item.available)).toBe(true);
  });

  it('anything archived or not available that still arrives is dropped, and the log counts it (a number only)', async () => {
    const s = setup();
    await listRoasters(s);
    const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    const body = CatalogueCoffeePageSchema.parse(response.body);
    expect(body.items.map((item) => item.name)).toEqual(['Éclair Lot', 'Zebra Lot']);
    expect(body.items.every((item) => item.available)).toBe(true);
    const line = s.h.logs.at(-1);
    expect(line).toMatchObject({ operation: 'listRoasterCoffees', status: 200, dropped: 2 });
    expect(Object.keys(line ?? {}).sort()).toEqual(['dropped', 'operation', 'request_id', 'status']);
    expectNoTextInLogs(s);
  });

  it('nothing dropped logs dropped 0', async () => {
    const s = withLots([lot(1), lot(2)]);
    await ask(s);
    expect(s.h.logs.at(-1)).toMatchObject({ operation: 'listRoasterCoffees', dropped: 0 });
  });

  it('a full page after dropping: one source call, no read-on, no prefetch', async () => {
    const s = withLots([archived(1), lot(2), lot(3), archived(4), lot(5), lot(6)]);
    const { names, next } = await ask(s, 'limit=3');
    expect(names).toEqual(['Lot 0002', 'Lot 0003', 'Lot 0005']);
    // More offered coffees follow in the same source page: a cursor into it, and not a call more.
    expect(next).toBeDefined();
    expect(offsetsAsked(s)).toEqual(['0']);
    const rest = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=3&cursor=${next ?? ''}` });
    expect(CatalogueCoffeePageSchema.parse(rest.body).items.map((item) => item.name)).toEqual(['Lot 0006']);
    expect(CatalogueCoffeePageSchema.parse(rest.body).next_cursor).toBeUndefined();
    // The cached source page serves the second request.
    expect(offsetsAsked(s)).toEqual(['0']);
  });

  it('a short page is filled from the next source page in the same request (one extra call)', async () => {
    // 300 lots: in the first source page of 200, 120 are archived; the second holds 100 offered.
    const lots = [...Array.from({ length: 200 }, (_, i) => (i < 120 ? archived(i) : lot(i))), ...Array.from({ length: 100 }, (_, i) => lot(200 + i))];
    const s = withLots(lots);
    const { names, next } = await ask(s, 'limit=100');
    // The source filter in the fake drops nothing here (archived are marked available), the server does: 80 offered in page 0, 20 from page 200.
    expect(names).toHaveLength(100);
    expect(offsetsAsked(s)).toEqual(['0', '200']);
    expect(next).toBeDefined();
    // Reading on from the cursor finishes the list without a further source call (both pages are cached).
    const rest = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=100&cursor=${next ?? ''}` });
    const after = CatalogueCoffeePageSchema.parse(rest.body);
    expect(after.items).toHaveLength(80);
    expect(after.next_cursor).toBeUndefined();
    expect(offsetsAsked(s)).toEqual(['0', '200']);
  });

  it('a page that spans two source pages is sorted A to Z as a whole', async () => {
    // Page 0: M-names, 190 of them archived (dropped); page 200: A-names, which sort before.
    const lots = [
      ...Array.from({ length: 200 }, (_, i) => (i < 190 ? archived(i) : lot(i, { name: `M${pad(i)}` }))),
      ...Array.from({ length: 50 }, (_, i) => lot(200 + i, { name: `A${pad(i)}` })),
    ];
    const s = withLots(lots);
    const { names } = await ask(s, 'limit=30');
    expect(offsetsAsked(s)).toEqual(['0', '200']);
    expect(names).toHaveLength(30);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe('A0000');
    expect(names.at(-1)).toBe('M0199');
  });

  it('a short page whose read-on ends the list has no cursor', async () => {
    const lots = [...Array.from({ length: 200 }, (_, i) => (i < 190 ? archived(i) : lot(i))), ...Array.from({ length: 50 }, (_, i) => archived(200 + i))];
    const s = withLots(lots);
    const { names, next } = await ask(s, 'limit=50');
    expect(names).toHaveLength(10);
    expect(next).toBeUndefined();
    expect(offsetsAsked(s)).toEqual(['0', '200']);
  });

  it('after two extra source calls the page is short and carries next_cursor; no third call', async () => {
    // 1,000 lots; only the first 10 are offered, the rest archived.
    const lots = Array.from({ length: 1000 }, (_, i) => (i < 10 ? lot(i) : archived(i)));
    const s = withLots(lots);
    const { names, next } = await ask(s, 'limit=50');
    expect(names).toHaveLength(10);
    expect(next).toBeDefined();
    expect(offsetsAsked(s)).toEqual(['0', '200', '400']);
    // The cursor points at the next source page: following it reads that page and two more.
    const more = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=50&cursor=${next ?? ''}` });
    const body = CatalogueCoffeePageSchema.parse(more.body);
    expect(body.items).toEqual([]);
    expect(offsetsAsked(s)).toEqual(['0', '200', '400', '600', '800']);
    // The page at 800 is the source's last (1,000): the list ends there, with no cursor.
    expect(body.next_cursor).toBeUndefined();
  });

  it('a page that is full exactly at the end of a source page points at the next one, with no call for it', async () => {
    const lots = Array.from({ length: 300 }, (_, i) => lot(i));
    const s = withLots(lots);
    const first = await ask(s, 'limit=100');
    const second = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=100&cursor=${first.next ?? ''}` });
    const secondBody = CatalogueCoffeePageSchema.parse(second.body);
    expect(secondBody.items).toHaveLength(100);
    expect(offsetsAsked(s)).toEqual(['0']);
    const third = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=100&cursor=${secondBody.next_cursor ?? ''}` });
    const thirdBody = CatalogueCoffeePageSchema.parse(third.body);
    expect(thirdBody.items).toHaveLength(100);
    expect(offsetsAsked(s)).toEqual(['0', '200']);
    // The source said nothing more follows the page at 200: the list ends.
    expect(thirdBody.next_cursor).toBeUndefined();
  });

  it('a whole list of 450 offered coffees reads each source page once, in pages of any limit', async () => {
    const lots = Array.from({ length: 450 }, (_, i) => lot(i));
    for (const limit of [25, 100]) {
      const s = withLots(lots);
      await listRoasters(s);
      const all = await readAll(s, `/roasters/${ROASTER}/coffees`, `limit=${String(limit)}`, 'catalogue_coffee_id');
      expect(all.names).toHaveLength(450);
      expect(new Set(all.ids).size).toBe(450);
      expect(offsetsAsked(s)).toEqual(['0', '200', '400']);
    }
  });

  it('the cache holds for 24 hours: a page is read again after that', async () => {
    const s = withLots([lot(1)]);
    await ask(s);
    await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(lotsCalls(s)).toHaveLength(1);
    s.clock.now += 23 * HOUR;
    await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(lotsCalls(s)).toHaveLength(1);
    s.clock.now += 2 * HOUR;
    await listRoasters(s);
    await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(lotsCalls(s)).toHaveLength(2);
  });

  it('an item cached under the old sort key is not served as an offered-only page', async () => {
    const s = withLots([lot(1)]);
    await ask(s);
    const key = `CDB#ROASTER#${ROASTER}`;
    const stored = s.table.get(key, 'OFFERED#0000');
    expect(stored).toBeDefined();
    s.table.items.delete(`${key}\u0000OFFERED#0000`);
    s.table.put({ ...stored, sk: 'COFFEES#0000#200' });
    await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(lotsCalls(s)).toHaveLength(2);
  });

  it('a read-on that fails answers the page so far with a cursor to the page it could not read', async () => {
    const lots = [...Array.from({ length: 200 }, (_, i) => (i < 190 ? archived(i) : lot(i))), ...Array.from({ length: 50 }, (_, i) => lot(200 + i))];
    const s = withLots(lots);
    await listRoasters(s);
    const respond = s.state.respond;
    s.state.respond = (url) => (url.pathname.endsWith('/coffee-lots') && url.searchParams.get('offset') === '200' ? new Response('', { status: 500 }) : respond(url));
    const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: 'limit=50' });
    expect(response.status).toBe(200);
    const body = CatalogueCoffeePageSchema.parse(response.body);
    expect(body.items).toHaveLength(10);
    expect(body.next_cursor).toBeDefined();
    // The cursor leads on once the source answers again.
    s.state.respond = respond;
    const again = CatalogueCoffeePageSchema.parse((await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `limit=50&cursor=${body.next_cursor ?? ''}` })).body);
    expect(again.items).toHaveLength(50);
  });

  it('a first page that cannot be read is 503 or 429, not an empty page', async () => {
    const s = withLots([lot(1)]);
    await listRoasters(s);
    s.state.respond = down;
    expect((await s.h.call('GET', `/roasters/${ROASTER}/coffees`)).status).toBe(503);
  });

  it('a cursor that this server did not issue for this list is 400 before any lookup', async () => {
    const s = withLots([lot(1)]);
    await listRoasters(s);
    const before = s.calls.length;
    const bad = [
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '50'),
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '0-0'),
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '100-5'),
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '200-200'),
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '1000-0'),
      s.h.signer.sign(`coffees#${ROASTER}`, ALICE, '200-x'),
      s.h.signer.sign(`coffees#${ROASTER}`, verifiedUserId(BOB_SUB), '200-5'),
      s.h.signer.sign(`coffees#${OTHER_ROASTER_ID}`, ALICE, '200-5'),
      s.h.signer.sign(`roasters#${DE}`, ALICE, '200-5'),
      'AAAA',
    ];
    for (const cursor of bad) {
      const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`, { query: `cursor=${cursor}` });
      expect(response.status, cursor).toBe(400);
    }
    expect(s.calls).toHaveLength(before);
  });

  it('GET /catalogue_coffees/{id} still answers a coffee that is no longer offered, with available false', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const sold = await s.h.call('GET', `/catalogue_coffees/${catalogueCoffeeId(SOLD_OUT_COFFEE_ID)}`);
    expect(sold.status).toBe(200);
    expect(CatalogueCoffeeDetailSchema.parse(sold.body).available).toBe(false);
    const archivedOne = await s.h.call('GET', `/catalogue_coffees/${ARCHIVED_COFFEE}`);
    expect(CatalogueCoffeeDetailSchema.parse(archivedOne.body).available).toBe(false);
  });

  it('POST /beans with a coffee that is no longer offered still works', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const created = await createFromCoffee(s, ALICE_SUB, catalogueCoffeeId(SOLD_OUT_COFFEE_ID));
    expect(created.status).toBe(201);
    expect(BeanSchema.parse(created.body).catalogue_coffee?.name).toBe('Sold Out Lot');
  });
});

describe('flavour_categories from the roaster\'s tasting notes (M12-T23a)', () => {
  const MAPPED_ID = '00000000-0000-4000-8000-000000000011';
  const UNMAPPED_ID = '00000000-0000-4000-8000-000000000012';
  const NO_NOTES_ID = '00000000-0000-4000-8000-000000000013';
  const NOT_A_LIST_ID = '00000000-0000-4000-8000-000000000014';
  const WORDS = ['Dunkle Schokolade', 'Haselnuss', 'Orange blossom', 'Xylophone'];
  const lots = [
    coffeeRecord({ id: MAPPED_ID, name: 'Alpha Lot', roaster_slug: undefined, tasting_notes: WORDS }),
    coffeeRecord({ id: UNMAPPED_ID, name: 'Beta Lot', roaster_slug: undefined, tasting_notes: ['xylophone', 'mysterious'] }),
    coffeeRecord({ id: NO_NOTES_ID, name: 'Gamma Lot', roaster_slug: undefined, tasting_notes: null }),
    coffeeRecord({ id: NOT_A_LIST_ID, name: 'Delta Lot', roaster_slug: undefined, tasting_notes: 'peach' }),
  ];

  it('a list item carries the mapped ids in the vocabulary\'s order, and leaves the field out when nothing maps', async () => {
    const s = setup();
    s.state.respond = source({ lots });
    await listRoasters(s);
    const response = await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(response.status).toBe(200);
    const items = CatalogueCoffeePageSchema.parse(response.body).items;
    const byName = new Map(items.map((item) => [item.name, item]));
    // German and English words; "orange blossom" is floral and not citrus too; the unknown word is dropped.
    expect(byName.get('Alpha Lot')?.flavour_categories).toEqual(['floral', 'chocolate', 'nutty']);
    for (const name of ['Beta Lot', 'Gamma Lot', 'Delta Lot']) expect(byName.get(name), name).not.toHaveProperty('flavour_categories');
    // The roaster's words reach no answer, no log and no cache item: only ids are kept.
    const everything = JSON.stringify([response.body, s.h.logs, s.lookupLogs, [...s.table.items.values()]]);
    for (const word of [...WORDS, 'mysterious', 'Schokolade', 'blossom']) expect(everything).not.toContain(word);
    expectNoTextInLogs(s);
  });

  it('the cached page answers the same ids without a source call', async () => {
    const s = setup();
    s.state.respond = source({ lots });
    await listRoasters(s);
    const first = await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    const calls = s.calls.length;
    const second = await s.h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(s.calls).toHaveLength(calls);
    expect(second.body).toStrictEqual(first.body);
  });

  it('the coffee read carries them too, from its own lookup', async () => {
    const s = setup();
    await listRoasters(s);
    await listCoffees(s);
    const plain = source();
    s.state.respond = (url) =>
      url.pathname.endsWith(`/coffee-lots/${COFFEE_ID}`) ? json({ data: coffeeRecord({ name: 'Zebra Lot', tasting_notes: ['Zitrone', 'Jasmin', 'honey'] }) }) : plain(url);
    const response = await s.h.call('GET', `/catalogue_coffees/${COFFEE}`);
    expect(response.status).toBe(200);
    expect(CatalogueCoffeeDetailSchema.parse(response.body).flavour_categories).toEqual(['citrus', 'floral', 'sweet']);
  });
});

describe('httpsWebsiteOf (M14-T77)', () => {
  it('keeps 200 characters, drops 201, and drops anything but https with a host and no userinfo', () => {
    const edge = `https://${'a'.repeat(192)}`;
    expect(edge).toHaveLength(200);
    expect(httpsWebsiteOf(edge)).toBe(edge);
    expect(httpsWebsiteOf(`${edge}a`)).toBeUndefined();
    expect(httpsWebsiteOf(' https://x.example ')).toBe('https://x.example');
    for (const bad of [undefined, '', ' ', 'http://x.example', 'javascript:alert(1)', 'https://u:p@x.example', 'https://u@x.example', 'https://', 'x.example', 'ftp://x.example', 'https://a.example/x\ty', 'https://a.example/x y', 'https://a.example/\nx']) {
      expect(httpsWebsiteOf(bad)).toBeUndefined();
    }
  });
});
