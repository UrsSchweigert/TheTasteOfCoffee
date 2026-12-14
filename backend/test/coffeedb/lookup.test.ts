// The CoffeeDB lookup service (M7-T74): the switch, the 24-hour cache, the way
// back (M7-T75) and the limits, with a fake fetch, a fake clock, a fake SSM
// client and the in-memory condition table. No test reaches CoffeeDB or AWS;
// every record and key is made up.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId, countryId, pictureId, roasterId } from '../../src/coffeedb/ids.ts';
import {
  COUNTRIES_BUILD_HOLD_MS,
  COUNTRIES_BUILD_MS,
  COUNTRIES_BUILD_RETRY_MS,
  DEFAULT_LIMITS,
  KEY_RETRY_MS,
  PROBE_GROUP_SIZE,
  coffeeDbLookupFromEnvironment,
  createCoffeeDbLookup,
} from '../../src/coffeedb/lookup.ts';
import type { CoffeeDbLookup, LookupLogLine, LookupStore } from '../../src/coffeedb/lookup.ts';
import { coffeeDbSwitch } from '../../src/coffeedb/switch.ts';
import type { CoffeeDbLimits } from '../../src/repository/coffeedb-store.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbCoffeeKeptKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { COFFEE_ID, FAKE_KEY, OTHER_COFFEE_ID, OTHER_ROASTER_SLUG, ROASTER_SLUG, coffeeRecord, countryRecord, roasterRecord } from './fixtures.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const T0 = Date.parse('2026-12-06T10:20:30.000Z');
const HOUR = 3600 * 1000;
const FIRST = 0;
const COFFEE_OUR_ID = catalogueCoffeeId(COFFEE_ID);
const ROASTER_OUR_ID = roasterId(ROASTER_SLUG);
const DE = countryId('de');

type Respond = (url: URL) => Response | Promise<Response>;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '900', ...headers } });
}

const page = (data: unknown[], hasMore = false): Response => json({ data, pagination: { has_more: hasMore } });

/** A made-up CoffeeDB: two roasters in de, two coffees of the first, countries de, et and fr (fr has no roaster). */
const source: Respond = (url) => {
  const path = url.pathname.replace('/api/v1', '');
  if (path === '/countries') return page([countryRecord(), countryRecord({ iso_code: 'ET', name: 'Otherland' }), countryRecord({ iso_code: 'FR', name: 'Thirdland' })]);
  if (path === '/roasters' && url.searchParams.get('limit') === '1') {
    return page(url.searchParams.get('country') === 'fr' ? [] : [{ id: '00000000-0000-4000-8000-0000000000a1' }]);
  }
  if (path === '/roasters') return page([roasterRecord(), roasterRecord({ slug: OTHER_ROASTER_SLUG, name: 'Other Roasters' })], true);
  if (path === `/roasters/${ROASTER_SLUG}/coffee-lots`) {
    return page([coffeeRecord({ roaster_slug: undefined }), coffeeRecord({ id: OTHER_COFFEE_ID, name: 'Other Coffee', roaster_slug: undefined })], true);
  }
  if (path === `/roasters/${ROASTER_SLUG}` || path === `/roasters/${OTHER_ROASTER_SLUG}`) return json({ data: roasterRecord({ slug: path.slice('/roasters/'.length) }) });
  if (path === `/coffee-lots/${COFFEE_ID}`) return json({ data: coffeeRecord() });
  if (path === `/coffee-lots/${OTHER_COFFEE_ID}`) return json({ data: coffeeRecord({ id: OTHER_COFFEE_ID, name: 'Other Coffee' }) });
  return json({ error: { code: 'not_found' } }, 404);
};

interface Setup {
  readonly lookup: CoffeeDbLookup;
  readonly table: ConditionTable;
  readonly calls: URL[];
  readonly logs: LookupLogLine[];
  readonly clock: { now: number };
  readonly state: { switchOn: boolean; keyReads: number; switchReads: number; keyFails: boolean; respond: Respond; switchTakesMs: number };
  readonly store: CoffeeDbStore;
}

interface SetupOptions {
  readonly limits?: CoffeeDbLimits;
  readonly timeoutMs?: number;
  readonly respond?: Respond;
  /** The store the lookup sees; default the CoffeeDB store itself. */
  readonly wrapStore?: (store: CoffeeDbStore) => LookupStore;
}

function setup(options: SetupOptions = {}): Setup {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const calls: URL[] = [];
  const logs: LookupLogLine[] = [];
  const state = { switchOn: true, keyReads: 0, switchReads: 0, keyFails: false, respond: options.respond ?? source, switchTakesMs: 0 };
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const fetch: Fetch = async (input) => {
    const url = new URL(input);
    calls.push(url);
    return state.respond(url);
  };
  const lookup = createCoffeeDbLookup({
    store: options.wrapStore === undefined ? store : options.wrapStore(store),
    switchOn: () => {
      state.switchReads += 1;
      clock.now += state.switchTakesMs;
      return Promise.resolve(state.switchOn);
    },
    apiKey: () => {
      state.keyReads += 1;
      return state.keyFails ? Promise.reject(new Error('no key')) : Promise.resolve(FAKE_KEY);
    },
    fetch,
    now: () => clock.now,
    log: (line) => logs.push(line),
    limits: options.limits ?? DEFAULT_LIMITS,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { lookup, table, calls, logs, clock, state, store };
}

/** The store's methods as the lookup sees them, with some replaced. */
function delegate(store: CoffeeDbStore, overrides: Partial<LookupStore> = {}): LookupStore {
  return {
    readCountries: () => store.readCountries(),
    writeCountries: (countries, at) => store.writeCountries(countries, at),
    readRoasterPage: (code, offset) => store.readRoasterPage(code, offset),
    writeRoasterPage: (code, offset, result, at) => store.writeRoasterPage(code, offset, result, at),
    readRoaster: (id) => store.readRoaster(id),
    writeRoaster: (id, result, at) => store.writeRoaster(id, result, at),
    readRoasterCoffees: (id, offset) => store.readRoasterCoffees(id, offset),
    writeRoasterCoffees: (id, offset, result, at) => store.writeRoasterCoffees(id, offset, result, at),
    readCoffee: (id) => store.readCoffee(id),
    writeCoffee: (id, result, at) => store.writeCoffee(id, result, at),
    readPicture: (imageId) => store.readPicture(imageId),
    writeRefs: (refs, at) => store.writeRefs(refs, at),
    reserve: (user, calls, limits) => store.reserve(user, calls, limits),
    pauseUntil: (until) => store.pauseUntil(until),
    claimCountriesBuild: (hold) => store.claimCountriesBuild(hold),
    releaseCountriesBuild: (id) => store.releaseCountriesBuild(id),
    failCountriesBuild: (id, hold) => store.failCountriesBuild(id, hold),
    ...overrides,
  };
}

/** Every lookup once, for the tests that hold for all of them. */
const EVERY: readonly [string, (lookup: CoffeeDbLookup) => Promise<{ kind: string }>][] = [
  ['roasterCountries', (l) => l.roasterCountries(ALICE)],
  ['roastersOfCountry', (l) => l.roastersOfCountry(ALICE, DE, FIRST)],
  ['offeredCoffeesOfRoaster', (l) => l.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST)],
  ['coffee', (l) => l.coffee(ALICE, COFFEE_OUR_ID)],
  ['roaster', (l) => l.roaster(ALICE, ROASTER_OUR_ID)],
];

/** Puts the way back to the first roaster and coffee in place, as a listing would. */
async function listed(store: CoffeeDbStore, at = T0): Promise<void> {
  await store.writeRefs(
    [
      { kind: 'roaster', roasterId: ROASTER_OUR_ID, slug: ROASTER_SLUG },
      { kind: 'coffee', catalogueCoffeeId: COFFEE_OUR_ID, coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG },
    ],
    new Date(at),
  );
}

describe('off: not available, no source call', () => {
  it.each(EVERY)('%s with the switch off: no call and no key read', async (_name, run) => {
    const { lookup, calls, state, table } = setup();
    state.switchOn = false;
    expect(await run(lookup)).toStrictEqual({ kind: 'not_available' });
    expect(calls).toEqual([]);
    expect(state.keyReads).toBe(0);
    expect(table.items.size).toBe(0);
  });

  it.each(EVERY)('%s with no usable key: no call', async (_name, run) => {
    const { lookup, calls, state, store } = setup();
    await listed(store);
    state.keyFails = true;
    expect(await run(lookup)).toStrictEqual({ kind: 'not_available' });
    expect(calls).toEqual([]);
  });

  it.each<[string, (send: () => Promise<unknown>) => Pick<SSMClient, 'send'>, () => Promise<unknown>]>([
    ['no switch value', (reply) => ({ send: reply }), () => Promise.reject(Object.assign(new Error('ParameterNotFound'), { name: 'ParameterNotFound' }))],
    ['a value other than on', (reply) => ({ send: reply }), () => Promise.resolve({ Parameter: { Value: 'yes' } })],
    ['an unreadable parameter', (reply) => ({ send: reply }), () => Promise.reject(new Error('AccessDenied'))],
  ])('with %s, through the real switch: no call and no key read', async (_name, client, reply) => {
    const calls: string[] = [];
    let keyReads = 0;
    const lookup = createCoffeeDbLookup({
      store: new CoffeeDbStore({ client: new ConditionTable().client, tableName: 't' }),
      switchOn: coffeeDbSwitch({ parameterName: '/cupmark/dev/coffeedb-enabled', client: client(reply) }),
      apiKey: () => {
        keyReads += 1;
        return Promise.resolve(FAKE_KEY);
      },
      fetch: (url) => {
        calls.push(url);
        return Promise.resolve(json({}));
      },
      log: () => undefined,
    });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_available' });
    expect(calls).toEqual([]);
    expect(keyReads).toBe(0);
  });

  it('from the environment: no parameter names means off, without any SSM read', async () => {
    const sent: unknown[] = [];
    const ssm: Pick<SSMClient, 'send'> = {
      send: (command: GetParameterCommand) => {
        sent.push(command.input);
        return Promise.resolve({ Parameter: { Type: 'SecureString', Value: FAKE_KEY } });
      },
    };
    const lookup = coffeeDbLookupFromEnvironment({}, { store: new CoffeeDbStore({ client: new ConditionTable().client, tableName: 't' }), ssm });
    expect(await lookup.coffee(ALICE, COFFEE_OUR_ID)).toStrictEqual({ kind: 'not_available' });
    expect(sent).toEqual([]);
  });

  it('a failed key read is remembered for a minute, then read again', async () => {
    const { lookup, state, clock, calls } = setup();
    state.keyFails = true;
    await lookup.roasterCountries(ALICE);
    await lookup.roasterCountries(ALICE);
    expect(state.keyReads).toBe(1);
    state.keyFails = false;
    clock.now += KEY_RETRY_MS - 1;
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_available' });
    expect(state.keyReads).toBe(1);
    clock.now += 1;
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('ok');
    expect(state.keyReads).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('switching on and off takes effect within 60 s without a deploy', async () => {
    let stored = 'off';
    const clock = { now: T0 };
    const calls: string[] = [];
    const ssm: Pick<SSMClient, 'send'> = { send: () => Promise.resolve({ Parameter: { Value: stored } }) };
    const lookup = createCoffeeDbLookup({
      store: new CoffeeDbStore({ client: new ConditionTable().client, tableName: 't', now: () => new Date(clock.now) }),
      switchOn: coffeeDbSwitch({ parameterName: '/cupmark/prod/coffeedb-enabled', client: ssm, now: () => clock.now }),
      apiKey: () => Promise.resolve(FAKE_KEY),
      fetch: (url) => {
        calls.push(url);
        return Promise.resolve(source(new URL(url)));
      },
      now: () => clock.now,
      log: () => undefined,
    });
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('not_available');
    stored = 'on';
    clock.now += 60_000;
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('ok');
    stored = 'off';
    clock.now += 60_000;
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('not_available');
  });
});

describe('the cache', () => {
  it.each(EVERY)('%s: a cache hit makes no source call and counts nothing', async (_name, run) => {
    const { lookup, calls, store, table } = setup({ limits: { hourlyBudget: 800, userDailyCap: 1 } });
    await listed(store);
    const first = await run(lookup);
    expect(first.kind).toBe('ok');
    const made = calls.length;
    const counted = table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06');
    expect(await run(lookup)).toStrictEqual(first);
    expect(calls).toHaveLength(made);
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')).toStrictEqual(counted);
  });

  it('an expired item that is still in the table is never served', async () => {
    const { lookup, calls, store, clock, table } = setup();
    await listed(store);
    await lookup.coffee(ALICE, COFFEE_OUR_ID);
    expect(calls).toHaveLength(1);
    clock.now = T0 + 24 * HOUR;
    // The way back has expired as well; a kept record still knows the coffee.
    table.put({ ...coffeeDbCoffeeKeptKey(COFFEE_OUR_ID), coffee_id: COFFEE_ID, roaster_slug: ROASTER_SLUG });
    expect(table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'META')).toBeDefined();
    expect((await lookup.coffee(ALICE, COFFEE_OUR_ID)).kind).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it.each<[string, Respond, string]>([
    ['a 500', () => json({}, 500), 'status'],
    ['a timeout', () => new Promise<Response>(() => undefined), 'timeout'],
    ['bad JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } }), 'malformed'],
    ['403 access_withdrawn', () => json({ error: { code: 'access_withdrawn' } }, 403), 'access_withdrawn'],
    ['401', () => json({}, 401), 'unauthorized'],
  ])('a failed call (%s) is not_reachable and caches nothing', async (_name, respond, outcome) => {
    const { lookup, calls, store, table, state, logs } = setup({ timeoutMs: 20 });
    await listed(store);
    state.respond = respond;
    expect(await lookup.coffee(ALICE, COFFEE_OUR_ID)).toStrictEqual({ kind: 'not_reachable' });
    expect(table.get(`CDB#COFFEE#${COFFEE_OUR_ID}`, 'META')).toBeUndefined();
    expect(logs.map((line) => line.outcome)).toEqual([outcome]);
    state.respond = source;
    expect((await lookup.coffee(ALICE, COFFEE_OUR_ID)).kind).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('a source 404 is not_found and cached for at most 1 h', async () => {
    const { lookup, calls, store, clock } = setup();
    const goneUuid = '00000000-0000-4000-8000-00000000dead';
    const gone = catalogueCoffeeId(goneUuid);
    await store.writeRefs([{ kind: 'coffee', catalogueCoffeeId: gone, coffeeId: goneUuid, roasterSlug: undefined }], new Date(T0));
    expect(await lookup.coffee(ALICE, gone)).toStrictEqual({ kind: 'not_found' });
    expect(await lookup.coffee(ALICE, gone)).toStrictEqual({ kind: 'not_found' });
    expect(calls).toHaveLength(1);
    clock.now = T0 + HOUR;
    expect(await lookup.coffee(ALICE, gone)).toStrictEqual({ kind: 'not_found' });
    expect(calls).toHaveLength(2);
  });
});

describe('the way back (M7-T75)', () => {
  it.each<[string, (lookup: CoffeeDbLookup) => Promise<{ kind: string }>]>([
    ['an unknown coffee', (l) => l.coffee(ALICE, catalogueCoffeeId(OTHER_COFFEE_ID))],
    ['an unknown roaster', (l) => l.roaster(ALICE, roasterId('nobody'))],
    ['the coffees of an unknown roaster', (l) => l.offeredCoffeesOfRoaster(ALICE, roasterId('nobody'), FIRST)],
    ['an id that names no country', (l) => l.roastersOfCountry(ALICE, ROASTER_OUR_ID, FIRST)],
    ['an id of the wrong form', (l) => l.coffee(ALICE, 'not-an-id')],
  ])('%s is not_found with no call and nothing counted', async (_name, run) => {
    const { lookup, calls, table } = setup();
    expect(await run(lookup)).toStrictEqual({ kind: 'not_found' });
    expect(calls).toEqual([]);
    expect(table.items.size).toBe(0);
  });

  it('a country, then its roasters, then a roaster coffees, then a coffee, then its roaster', async () => {
    const { lookup, calls } = setup();
    const countries = await lookup.roasterCountries(ALICE);
    expect(countries).toStrictEqual({
      kind: 'ok',
      value: [
        { countryId: DE, countryCode: 'de', sourceName: 'Exampleland' },
        { countryId: countryId('et'), countryCode: 'et', sourceName: 'Otherland' },
      ],
    });
    const roasters = await lookup.roastersOfCountry(ALICE, DE, FIRST);
    expect(roasters).toStrictEqual({
      kind: 'ok',
      value: {
        items: [
          { roasterId: ROASTER_OUR_ID, name: 'Example Roasters', city: 'Exampletown', coffeedbUrl: `https://coffeedb.pro/roasters/${ROASTER_SLUG}`, website: 'https://roaster.example' },
          { roasterId: roasterId(OTHER_ROASTER_SLUG), name: 'Other Roasters', city: 'Exampletown', coffeedbUrl: `https://coffeedb.pro/roasters/${OTHER_ROASTER_SLUG}`, website: 'https://roaster.example' },
        ],
        hasMore: true,
      },
    });
    const coffees = await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, 0);
    expect(coffees.kind === 'ok' ? coffees.value.items.map((coffee) => coffee.catalogueCoffeeId) : []).toEqual([COFFEE_OUR_ID, catalogueCoffeeId(OTHER_COFFEE_ID)]);
    const coffee = await lookup.coffee(ALICE, catalogueCoffeeId(OTHER_COFFEE_ID));
    expect(coffee).toStrictEqual({
      kind: 'ok',
      value: {
        catalogueCoffeeId: catalogueCoffeeId(OTHER_COFFEE_ID),
        name: 'Other Coffee',
        available: true,
        archived: false,
        originCountryCode: 'et',
        varietyId: 'example-variety',
        processId: 'washed',
        roastLevel: 'light',
        flavourCategories: ['fruity', 'herbal'],
        coffeedbUrl: `https://coffeedb.pro/coffees/${OTHER_COFFEE_ID}`,
        imageId: pictureId('https://images.example/coffee.jpg'),
        roasterId: ROASTER_OUR_ID,
        source: { coffeeId: OTHER_COFFEE_ID, roasterSlug: ROASTER_SLUG },
      },
    });
    const roaster = await lookup.roaster(ALICE, roasterId(OTHER_ROASTER_SLUG));
    expect(roaster).toStrictEqual({
      kind: 'ok',
      value: {
        roasterId: roasterId(OTHER_ROASTER_SLUG),
        name: 'Example Roasters',
        city: 'Exampletown',
        coffeedbUrl: `https://coffeedb.pro/roasters/${OTHER_ROASTER_SLUG}`,
        website: 'https://roaster.example',
        countryCode: 'de',
        countryId: DE,
      },
    });
    // Only what was asked: countries + 3 probes, one roaster page, one coffee page, one coffee, one roaster.
    expect(calls.map((url) => url.pathname.replace('/api/v1', ''))).toEqual([
      '/countries',
      '/roasters',
      '/roasters',
      '/roasters',
      '/roasters',
      `/roasters/${ROASTER_SLUG}/coffee-lots`,
      `/coffee-lots/${OTHER_COFFEE_ID}`,
      `/roasters/${OTHER_ROASTER_SLUG}`,
    ]);
  });

  it('a roaster read after a coffee read finds the roaster through the coffee', async () => {
    const { lookup, table } = setup();
    table.put({ ...coffeeDbCoffeeKeptKey(COFFEE_OUR_ID), coffee_id: COFFEE_ID, roaster_slug: ROASTER_SLUG });
    const coffee = await lookup.coffee(ALICE, COFFEE_OUR_ID);
    const roasterOfCoffee = coffee.kind === 'ok' ? coffee.value.roasterId : undefined;
    expect(roasterOfCoffee).toBe(ROASTER_OUR_ID);
    expect((await lookup.roaster(ALICE, ROASTER_OUR_ID)).kind).toBe('ok');
  });

  it('an expired way back is not_found with no call', async () => {
    const { lookup, calls, store, clock } = setup();
    await listed(store);
    clock.now = T0 + 24 * HOUR;
    expect(await lookup.coffee(ALICE, COFFEE_OUR_ID)).toStrictEqual({ kind: 'not_found' });
    expect(await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST)).toStrictEqual({ kind: 'not_found' });
    expect(calls).toEqual([]);
  });

  it('no CoffeeDB id or slug reaches anything but the source field and the URL', async () => {
    const { lookup, store } = setup();
    await listed(store);
    const roasters = await lookup.roastersOfCountry(ALICE, DE, FIRST);
    const coffees = await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST);
    const coffee = await lookup.coffee(ALICE, COFFEE_OUR_ID);
    const outward = JSON.stringify([roasters, coffees, coffee], (key, value: unknown) => (key === 'source' || key === 'coffeedbUrl' ? undefined : value));
    expect(outward).not.toContain(ROASTER_SLUG);
    expect(outward).not.toContain(COFFEE_ID);
  });
});

describe('the way back is written before the page is cached', () => {
  it.each<[string, (lookup: CoffeeDbLookup) => Promise<unknown>, string]>([
    ['a roaster page', (l) => l.roastersOfCountry(ALICE, DE, FIRST), 'CDB#COUNTRY#de'],
    ['a coffee page', (l) => l.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST), `CDB#ROASTER#${ROASTER_OUR_ID}`],
    ['a coffee', (l) => l.coffee(ALICE, COFFEE_OUR_ID), `CDB#COFFEE#${COFFEE_OUR_ID}`],
  ])('%s: a failed way-back write caches nothing, and the next request asks again', async (_name, run, pk) => {
    let refsFail = false;
    const { lookup, calls, store, table } = setup({
      wrapStore: (inner) => delegate(inner, { writeRefs: (refs, at) => (refsFail ? Promise.reject(new Error('refs failed')) : inner.writeRefs(refs, at)) }),
    });
    await listed(store);
    const metaBefore = table.keys(pk).filter((key) => !key.endsWith('| REF') && !key.endsWith('| KEPT'));
    refsFail = true;
    await expect(run(lookup)).rejects.toThrow('refs failed');
    expect(table.keys(pk).filter((key) => !key.endsWith('| REF') && !key.endsWith('| KEPT'))).toEqual(metaBefore);
    refsFail = false;
    const before = calls.length;
    await run(lookup);
    expect(calls).toHaveLength(before + 1);
  });
});

describe('only what was asked is fetched', () => {
  it('one page of roasters is one call for a whole source page of 200, and more pages are not fetched', async () => {
    const { lookup, calls } = setup();
    const result = await lookup.roastersOfCountry(ALICE, DE, 200);
    expect(result.kind === 'ok' && result.value.hasMore).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.searchParams.get('offset')).toBe('200');
    expect(calls[0]?.searchParams.get('limit')).toBe('200');
    expect(calls[0]?.searchParams.get('country')).toBe('de');
    expect(calls[0]?.searchParams.get('order')).toBe('name');
  });

  it('the coffees of a roaster are asked for offered ones only, in a source page of 200', async () => {
    const { lookup, calls, store } = setup();
    await listed(store);
    await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, 400);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.searchParams.get('available')).toBe('true');
    expect(calls[0]?.searchParams.get('offset')).toBe('400');
    expect(calls[0]?.searchParams.get('limit')).toBe('200');
  });

  it('a cached source page serves every app page: the second read makes no call, another offset one', async () => {
    const { lookup, calls, store } = setup();
    await listed(store);
    await lookup.roastersOfCountry(ALICE, DE, 0);
    await lookup.roastersOfCountry(ALICE, DE, 0);
    expect(calls).toHaveLength(1);
    await lookup.roastersOfCountry(ALICE, DE, 200);
    expect(calls).toHaveLength(2);
  });

  it('caches under the fixed-offset sort keys, and never reads an item of the old formats', async () => {
    const { lookup, calls, store, table } = setup();
    await listed(store);
    await lookup.roastersOfCountry(ALICE, DE, 200);
    await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, 0);
    expect(table.keys('CDB#COUNTRY#de')).toEqual(['CDB#COUNTRY#de | ROASTERS200#0200']);
    expect(table.keys(`CDB#ROASTER#${ROASTER_OUR_ID}`).filter((key) => key.includes('OFFERED#'))).toEqual([`CDB#ROASTER#${ROASTER_OUR_ID} | OFFERED#0000`]);
    // An item cached before the change, with an old sort key, is not served: the next read goes to the source.
    const oldRoasters = table.get('CDB#COUNTRY#de', 'ROASTERS200#0200');
    const oldCoffees = table.get(`CDB#ROASTER#${ROASTER_OUR_ID}`, 'OFFERED#0000');
    expect(oldRoasters).toBeDefined();
    expect(oldCoffees).toBeDefined();
    table.items.delete('CDB#COUNTRY#de\u0000ROASTERS200#0200');
    table.items.delete(`CDB#ROASTER#${ROASTER_OUR_ID}\u0000OFFERED#0000`);
    table.put({ ...oldRoasters, sk: 'ROASTERS#0200#200' });
    table.put({ ...oldCoffees, sk: 'COFFEES#0000#200' });
    const before = calls.length;
    await lookup.roastersOfCountry(ALICE, DE, 200);
    await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, 0);
    expect(calls).toHaveLength(before + 2);
  });

  it.each(EVERY.slice(1))('%s makes at most one call', async (_name, run) => {
    const { lookup, calls, store } = setup();
    await listed(store);
    await run(lookup);
    expect(calls.length).toBeLessThanOrEqual(1);
  });

  it('refuses a page position the source cannot give', async () => {
    const { lookup, calls } = setup();
    for (const offset of [990, 1000, 100, -200, 1.5, 200.5]) {
      await expect(lookup.roastersOfCountry(ALICE, DE, offset)).rejects.toThrow(RangeError);
      await expect(lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, offset)).rejects.toThrow(RangeError);
    }
    expect(calls).toEqual([]);
  });
});

describe('limits', () => {
  it('the caller cap is its own result, counted only for real source calls', async () => {
    const { lookup, calls, store } = setup({ limits: { hourlyBudget: 800, userDailyCap: 2 } });
    await listed(store);
    expect((await lookup.coffee(ALICE, COFFEE_OUR_ID)).kind).toBe('ok');
    expect((await lookup.coffee(ALICE, COFFEE_OUR_ID)).kind).toBe('ok');
    expect((await lookup.roaster(ALICE, ROASTER_OUR_ID)).kind).toBe('ok');
    expect(await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST)).toStrictEqual({ kind: 'caller_cap' });
    expect(calls).toHaveLength(2);
    expect((await lookup.offeredCoffeesOfRoaster(BOB, ROASTER_OUR_ID, FIRST)).kind).toBe('ok');
  });

  it('a spent shared budget is not_reachable, not the caller cap', async () => {
    const { lookup, calls, store } = setup({ limits: { hourlyBudget: 1, userDailyCap: 100 } });
    await listed(store);
    expect((await lookup.coffee(ALICE, COFFEE_OUR_ID)).kind).toBe('ok');
    expect(await lookup.roaster(BOB, ROASTER_OUR_ID)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1);
  });

  it('a 429 is one call, no retry and no sleep, then a pause as long as Retry-After', async () => {
    const { lookup, calls, store, state, clock, table } = setup();
    await listed(store);
    state.respond = () => json({ error: { code: 'rate_limited' } }, 429, { 'retry-after': '120', 'x-ratelimit-remaining': '0' });
    expect(await lookup.coffee(ALICE, COFFEE_OUR_ID)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1);
    expect(table.get('CDB#LIMIT', 'PAUSE')).toMatchObject({ until_ms: T0 + 120_000 });
    state.respond = source;
    clock.now = T0 + 119_999;
    expect(await lookup.roaster(BOB, ROASTER_OUR_ID)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1);
    clock.now = T0 + 120_000;
    expect((await lookup.roaster(BOB, ROASTER_OUR_ID)).kind).toBe('ok');
  });

  it('a 429 without Retry-After pauses for a minute', async () => {
    const { lookup, store, state, table } = setup();
    await listed(store);
    state.respond = () => json({}, 429);
    await lookup.coffee(ALICE, COFFEE_OUR_ID);
    expect(table.get('CDB#LIMIT', 'PAUSE')).toMatchObject({ until_ms: T0 + 60_000 });
  });

  it('a reservation that raced another is not_reachable, with no call and nothing counted', async () => {
    const { lookup, calls, store, table } = setup();
    await listed(store);
    table.beforeTransaction = () => {
      throw new TransactionCanceledException({ message: 'conflict', $metadata: {}, CancellationReasons: [{ Code: 'TransactionConflict' }, { Code: 'None' }] });
    };
    expect(await lookup.coffee(ALICE, COFFEE_OUR_ID)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toEqual([]);
    expect(table.keys('CDB#LIMIT')).toEqual([]);
  });

  it('parallel callers cannot overshoot the shared budget', async () => {
    const { lookup, calls, store } = setup({ limits: { hourlyBudget: 3, userDailyCap: 100 } });
    const ids = Array.from({ length: 10 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    await store.writeRefs(ids.map((coffeeId) => ({ kind: 'coffee' as const, catalogueCoffeeId: catalogueCoffeeId(coffeeId), coffeeId, roasterSlug: undefined })), new Date(T0));
    const results = await Promise.all(ids.map((coffeeId) => lookup.coffee(ALICE, catalogueCoffeeId(coffeeId))));
    expect(calls).toHaveLength(3);
    expect(results.filter((result) => result.kind === 'not_reachable')).toHaveLength(7);
  });
});

describe('the countries that have roasters', () => {
  const countries = (count: number): Response =>
    page(Array.from({ length: count }, (_, n) => countryRecord({ iso_code: `${'abcdefghijklmnopqrstuvwxyz'.charAt(Math.floor(n / 26))}${'abcdefghijklmnopqrstuvwxyz'.charAt(n % 26)}`, name: `Land ${String(n)}` })));

  it('is built once from the countries and one probe each, counts the caller once and the budget per call, and is cached', async () => {
    const { lookup, calls, table } = setup();
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('ok');
    expect(calls).toHaveLength(4);
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-06')?.lookups).toBe(1);
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls).toBe(4);
    expect(table.get('CDB#COUNTRIES', 'LIST')).toMatchObject({ source: 'coffeedb', value: [{ code: 'de', name: 'Exampleland' }, { code: 'et', name: 'Otherland' }] });
    expect((await lookup.roasterCountries(BOB)).kind).toBe('ok');
    expect(calls).toHaveLength(4);
  });

  it('probes are sent in reserved groups', async () => {
    const { lookup, calls, table } = setup({
      respond: (url) => (url.pathname.endsWith('/countries') ? countries(45) : page([{ id: '00000000-0000-4000-8000-0000000000a1' }])),
    });
    const result = await lookup.roasterCountries(ALICE);
    expect(result.kind === 'ok' ? result.value.length : 0).toBe(45);
    expect(calls).toHaveLength(46);
    expect(table.transactions.filter((items) => items.length === 2)).toHaveLength(Math.ceil(45 / PROBE_GROUP_SIZE));
  });

  it('a country whose probe fails is left out until the next build', async () => {
    const { lookup, table } = setup({
      respond: (url) => {
        if (url.pathname.endsWith('/countries')) return countries(10);
        return url.searchParams.get('country') === 'ab' ? json({}, 500) : page([{ id: '00000000-0000-4000-8000-0000000000a1' }]);
      },
    });
    const result = await lookup.roasterCountries(ALICE);
    expect(result.kind === 'ok' ? result.value.map((country) => country.countryCode) : []).not.toContain('ab');
    expect(result.kind === 'ok' ? result.value : []).toHaveLength(9);
    expect(table.get('CDB#COUNTRIES', 'LIST')).toBeDefined();
  });

  it('more than a quarter of failed probes caches nothing and is not_reachable', async () => {
    const { lookup, table } = setup({
      respond: (url) => {
        if (url.pathname.endsWith('/countries')) return countries(8);
        return ['aa', 'ab', 'ac'].includes(url.searchParams.get('country') ?? '') ? json({}, 503) : page([]);
      },
    });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(table.get('CDB#COUNTRIES', 'LIST')).toBeUndefined();
  });

  it('a 429 during the probes stops the build, pauses and caches nothing', async () => {
    const { lookup, calls, table } = setup({
      respond: (url) => {
        if (url.pathname.endsWith('/countries')) return countries(60);
        return url.searchParams.get('country') === 'ab' ? json({}, 429, { 'retry-after': '30' }) : page([]);
      },
    });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1 + PROBE_GROUP_SIZE);
    expect(table.get('CDB#COUNTRIES', 'LIST')).toBeUndefined();
    expect(table.get('CDB#LIMIT', 'PAUSE')).toBeDefined();
  });

  it('no probe group starts after the build time; the rest count as failed', async () => {
    const setupResult = setup({
      respond: (url) => {
        if (url.pathname.endsWith('/countries')) return countries(100);
        setupResult.clock.now += COUNTRIES_BUILD_MS / 40;
        return page([{ id: '00000000-0000-4000-8000-0000000000a1' }]);
      },
    });
    const { lookup, calls, table } = setupResult;
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toHaveLength(1 + 2 * PROBE_GROUP_SIZE);
    expect(table.get('CDB#COUNTRIES', 'LIST')).toBeUndefined();
  });

  it('the build time counts from the start of the request: a slow start leaves no time for probes', async () => {
    const { lookup, calls, state, table } = setup();
    state.switchTakesMs = COUNTRIES_BUILD_MS;
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls.map((url) => url.pathname.replace('/api/v1', ''))).toEqual(['/countries']);
    expect(table.get('CDB#COUNTRIES', 'LIST')).toBeUndefined();
  });

  it('a failed countries call is not_reachable', async () => {
    const { lookup } = setup({ respond: () => json({}, 404) });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
  });
});

describe('only one countries build at a time, and none right after a failed one', () => {
  const countries = (count: number): Response =>
    page(Array.from({ length: count }, (_, n) => countryRecord({ iso_code: `${'abcdefghijklmnopqrstuvwxyz'.charAt(Math.floor(n / 26))}${'abcdefghijklmnopqrstuvwxyz'.charAt(n % 26)}`, name: `Land ${String(n)}` })));
  const probesFail: Respond = (url) => (url.pathname.endsWith('/countries') ? countries(8) : json({}, 503));
  const USERS = Array.from({ length: 8 }, (_, n) => verifiedUserId(`3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f6071${String(n)}`));

  it('parallel callers on a cold cache: one builds, the others are not_reachable with no call, and the claim is released', async () => {
    const { lookup, calls, table } = setup();
    const results = await Promise.all(USERS.map((user) => lookup.roasterCountries(user)));
    expect(results.filter((result) => result.kind === 'ok')).toHaveLength(1);
    expect(results.filter((result) => result.kind === 'not_reachable')).toHaveLength(USERS.length - 1);
    expect(calls).toHaveLength(4);
    expect(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls).toBe(4);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
    // Afterwards everybody reads the cache.
    expect((await Promise.all(USERS.map((user) => lookup.roasterCountries(user)))).every((result) => result.kind === 'ok')).toBe(true);
    expect(calls).toHaveLength(4);
  });

  it('parallel callers with about 200 countries spend one build, within a quarter of the hour budget', async () => {
    const { lookup, table } = setup({
      respond: (url) => (url.pathname.endsWith('/countries') ? countries(199) : page([{ id: '00000000-0000-4000-8000-0000000000a1' }])),
    });
    await Promise.all(USERS.map((user) => lookup.roasterCountries(user)));
    const spent = Number(table.get('CDB#LIMIT', 'HOUR#2026-12-06T10')?.calls);
    expect(spent).toBe(200);
    expect(spent).toBeLessThanOrEqual(DEFAULT_LIMITS.hourlyBudget / 4);
  });

  it('a failed build is remembered: retries in the window make no call; after it, one new build', async () => {
    const { lookup, calls, clock, state, table } = setup({ respond: probesFail });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    const spent = calls.length;
    expect(spent).toBe(9);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toMatchObject({ state: 'failed', until_ms: T0 + COUNTRIES_BUILD_RETRY_MS });
    for (let retry = 0; retry < 10; retry += 1) {
      expect(await lookup.roasterCountries(retry % 2 === 0 ? ALICE : BOB)).toStrictEqual({ kind: 'not_reachable' });
      clock.now += (COUNTRIES_BUILD_RETRY_MS - 1) / 10;
    }
    expect(calls).toHaveLength(spent);
    clock.now = T0 + COUNTRIES_BUILD_RETRY_MS;
    state.respond = source;
    expect((await lookup.roasterCountries(BOB)).kind).toBe('ok');
    expect(calls).toHaveLength(spent + 4);
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
  });

  it('retries against a failing source spend at most one build per window', async () => {
    const { lookup, calls, clock } = setup({ respond: probesFail });
    // An hour of retries every 10 s: 12 windows of 5 minutes, one build of 9 calls each.
    for (let at = 0; at < HOUR; at += 10_000) {
      clock.now = T0 + at;
      await lookup.roasterCountries(ALICE);
    }
    expect(calls.length).toBeLessThanOrEqual(9 * Math.ceil(HOUR / COUNTRIES_BUILD_RETRY_MS));
  });

  it('a running build (or one whose function died) holds others off until its claim expires', async () => {
    const { lookup, calls, clock, table } = setup();
    table.put({ pk: 'CDB#COUNTRIES', sk: 'BUILD', type: 'CDB_BUILD', source: 'coffeedb', state: 'building', build_id: 'X', until_ms: T0 + COUNTRIES_BUILD_HOLD_MS, expires_at: T0 / 1000 + 120 });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'not_reachable' });
    expect(calls).toEqual([]);
    clock.now = T0 + COUNTRIES_BUILD_HOLD_MS;
    expect((await lookup.roasterCountries(ALICE)).kind).toBe('ok');
  });

  it('the caller cap releases the claim, so another caller can build at once', async () => {
    const { lookup, calls, table } = setup();
    const day = '2026-12-06';
    table.put({ pk: `USER#${ALICE.value}`, sk: `CDB_LOOKUPS#${day}`, type: 'CDB_LOOKUPS', lookups: DEFAULT_LIMITS.userDailyCap, expires_at: T0 / 1000 + 7200 });
    expect(await lookup.roasterCountries(ALICE)).toStrictEqual({ kind: 'caller_cap' });
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
    expect((await lookup.roasterCountries(BOB)).kind).toBe('ok');
    expect(calls).toHaveLength(4);
  });

  it('a table failure during the build releases the claim and is thrown', async () => {
    const { lookup, table } = setup();
    table.beforeTransaction = () => {
      throw new Error('table down');
    };
    await expect(lookup.roasterCountries(ALICE)).rejects.toThrow('table down');
    expect(table.get('CDB#COUNTRIES', 'BUILD')).toBeUndefined();
  });

  it('a build that ended between the cache read and the claim is not repeated', async () => {
    let built = false;
    const { lookup, calls } = setup({
      wrapStore: (store) =>
        delegate(store, {
          readCountries: () => (built ? store.readCountries() : Promise.resolve(undefined)),
          claimCountriesBuild: async (hold) => {
            // Another function cached the list just now.
            await store.writeCountries([{ code: 'de', name: 'Exampleland' }], new Date(T0));
            built = true;
            return store.claimCountriesBuild(hold);
          },
        }),
    });
    const result = await lookup.roasterCountries(ALICE);
    expect(result.kind === 'ok' ? result.value.map((country) => country.countryCode) : []).toEqual(['de']);
    expect(calls).toEqual([]);
  });
});

describe('the log', () => {
  it('one line per source call, with fixed keys and no id, name, text, URL or key', async () => {
    const { lookup, logs, calls } = setup();
    await lookup.roasterCountries(ALICE);
    await lookup.roastersOfCountry(ALICE, DE, FIRST);
    await lookup.offeredCoffeesOfRoaster(ALICE, ROASTER_OUR_ID, FIRST);
    await lookup.coffee(ALICE, COFFEE_OUR_ID);
    await lookup.roaster(ALICE, roasterId(OTHER_ROASTER_SLUG));
    expect(logs).toHaveLength(calls.length);
    for (const line of logs) {
      expect(Object.keys(line).sort()).toEqual(['call', 'duration_ms', 'operation', 'outcome', 'quota_left']);
      expect(line).toMatchObject({ operation: 'coffeedb-lookup', outcome: 'ok', quota_left: 900 });
    }
    expect(logs.map((line) => line.call)).toEqual(['countries', 'probe', 'probe', 'probe', 'roasters', 'coffees', 'coffee', 'roaster']);
    const text = JSON.stringify(logs);
    for (const secret of [ALICE.value, FAKE_KEY, ROASTER_SLUG, COFFEE_ID, COFFEE_OUR_ID, ROASTER_OUR_ID, 'Example', 'Exampleland', 'coffeedb.pro', 'http']) {
      expect(text).not.toContain(secret);
    }
  });

  it('no line without a source call', async () => {
    const { lookup, logs, state } = setup();
    await lookup.coffee(ALICE, COFFEE_OUR_ID);
    state.switchOn = false;
    await lookup.roasterCountries(ALICE);
    expect(logs).toEqual([]);
  });
});
