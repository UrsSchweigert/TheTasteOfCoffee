// The roaster's description on GET /catalogue_coffees/{id} (M7-T116; ADR
// 0076), through the router with the real lookup service over a fake fetch, a
// fake clock and the in-memory condition table. No test reaches CoffeeDB or
// AWS; every record and text is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId, countryId, roasterId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import type { LookupLogLine } from '../../src/coffeedb/lookup.ts';
import { CatalogueCoffeeDetailSchema } from '../../src/generated/contract.ts';
import type { CoffeeDbLimits } from '../../src/repository/coffeedb-store.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbCoffeeKey, coffeeDbLookupCounterKey } from '../../src/repository/keys.ts';
import { COFFEE_ID, FAKE_KEY, ROASTER_SLUG, coffeeRecord, roasterRecord } from '../coffeedb/fixtures.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, entitled, harness } from './helpers.ts';

const T0 = Date.parse('2026-12-08T10:20:30.000Z');
const HOUR = 3600 * 1000;
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const ALICE = verifiedUserId(ALICE_SUB);
const DAY = '2026-12-08';
const TEXT = 'Zyzzyva made-up words.';

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** `console` is where the router and the lookup would write by default: everything written there is captured too. */
let written: unknown[] = [];
beforeEach(() => {
  written = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      written.push(...args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : a)));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

function setup(options: { readonly limits?: CoffeeDbLimits } = {}) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const calls: URL[] = [];
  const lookupLogs: LookupLogLine[] = [];
  const state: { lookupOn: boolean; descriptionsOn: boolean; description: unknown; down: boolean; gone: boolean } = {
    lookupOn: true,
    descriptionsOn: true,
    description: `<p>${TEXT}</p><script>x()</script>`,
    down: false,
    gone: false,
  };
  const coffeeStore = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    calls.push(url);
    if (state.down) return Promise.resolve(new Response('', { status: 500 }));
    const path = url.pathname.replace('/api/v1', '');
    // The fake source sends the description whether asked or not: the server must not take it unasked.
    const record = coffeeRecord({ description: state.description });
    if (path === `/coffee-lots/${COFFEE_ID}`) return Promise.resolve(state.gone ? json({}, 404) : json({ data: record }));
    if (path === `/roasters/${ROASTER_SLUG}/coffee-lots`) return Promise.resolve(json({ data: [record], pagination: { has_more: false } }));
    if (path === `/roasters/${ROASTER_SLUG}`) return Promise.resolve(json({ data: roasterRecord() }));
    if (path === '/roasters') return Promise.resolve(json({ data: [roasterRecord()], pagination: { has_more: false } }));
    return Promise.resolve(json({}, 404));
  };
  const lookup = createCoffeeDbLookup({
    store: coffeeStore,
    switchOn: () => Promise.resolve(state.lookupOn),
    descriptionsOn: () => Promise.resolve(state.descriptionsOn),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: (line) => lookupLogs.push(line),
    limits: options.limits ?? DEFAULT_LIMITS,
  });
  const store = entitled(new FakeStore());
  store.keptSink = (item) => {
    table.put(item);
  };
  const h = harness({ store, coffeeDb: { lookup, kept: coffeeStore }, now: () => new Date(clock.now) });
  const list = async (): Promise<string> => {
    expect((await h.call('GET', '/roasters', { query: `country_id=${countryId('de')}` })).status).toBe(200);
    const response = await h.call('GET', `/roasters/${ROASTER}/coffees`);
    expect(response.status).toBe(200);
    return response.result.body ?? '';
  };
  const detail = () => h.call('GET', `/catalogue_coffees/${COFFEE}`);
  const createBean = () => h.call('POST', '/beans', { json: { vocabulary_version: 5, catalogue_coffee_id: COFFEE, attributes: { process: 'natural', roast_level: 'medium' } } });
  const coffeeCalls = () => calls.filter((url) => url.pathname.endsWith(`/coffee-lots/${COFFEE_ID}`));
  const asked = () => coffeeCalls().map((url) => url.searchParams.get('fields')?.split(',').includes('description'));
  const cacheItem = () => table.get(coffeeDbCoffeeKey(COFFEE).pk, coffeeDbCoffeeKey(COFFEE).sk);
  const lookups = () => table.get(coffeeDbLookupCounterKey(ALICE, DAY).pk, coffeeDbLookupCounterKey(ALICE, DAY).sk)?.lookups;
  const allItems = (): string => JSON.stringify([...table.items.values()]);
  const logs = (): string => JSON.stringify([h.logs, lookupLogs, written]);
  return { h, table, clock, calls, state, store, list, detail, createBean, coffeeCalls, asked, cacheItem, lookups, allItems, logs };
}

const described = (body: unknown): string | undefined => CatalogueCoffeeDetailSchema.parse(body).roaster_description;

describe('GET /catalogue_coffees/{id}: roaster_description (M7-T116)', () => {
  it('asks for it, cleans it, answers it with no-store and keeps it in the one cache item for at most 24 h', async () => {
    const s = setup();
    await s.list();
    const response = await s.detail();
    expect(response.status).toBe(200);
    expect(described(response.body)).toBe(TEXT);
    expect(response.result.headers?.['cache-control']).toBe('private, no-store');
    expect(s.asked()).toEqual([true]);
    expect(s.cacheItem()).toMatchObject({ value: { description: TEXT }, expires_at: Math.floor(T0 / 1000) + 24 * 3600 });
    expect([...s.table.items.values()].filter((item) => JSON.stringify(item).includes('Zyzzyva'))).toHaveLength(1);
    // From the cache: no further call.
    expect(described((await s.detail()).body)).toBe(TEXT);
    expect(s.coffeeCalls()).toHaveLength(1);
    expect(s.logs()).not.toContain('Zyzzyva');
  });

  it('leaves the field out when the coffee has none, and does not ask again', async () => {
    const s = setup();
    s.state.description = '<p> </p>';
    await s.list();
    for (let n = 0; n < 2; n += 1) {
      const response = await s.detail();
      expect(response.status).toBe(200);
      expect(response.body).not.toHaveProperty('roaster_description');
    }
    expect(s.coffeeCalls()).toHaveLength(1);
  });

  it('switch off: not asked, not stored, not served', async () => {
    const s = setup();
    s.state.descriptionsOn = false;
    await s.list();
    const response = await s.detail();
    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('roaster_description');
    expect(s.asked()).toEqual([false]);
    expect(s.allItems()).not.toContain('Zyzzyva');
  });

  it('switch turned off: not served from the cache, and no call; on again serves it', async () => {
    const s = setup();
    await s.list();
    await s.detail();
    s.state.descriptionsOn = false;
    const off = await s.detail();
    expect(off.status).toBe(200);
    expect(off.body).not.toHaveProperty('roaster_description');
    s.state.descriptionsOn = true;
    expect(described((await s.detail()).body)).toBe(TEXT);
    expect(s.coffeeCalls()).toHaveLength(1);
  });

  it('the lookup switch off turns everything off', async () => {
    const s = setup();
    await s.list();
    await s.detail();
    s.state.lookupOn = false;
    const response = await s.detail();
    expect(response.status).toBe(404);
    expect(response.result.body ?? '').not.toContain('Zyzzyva');
  });

  it('an item written without it (switch off, or before this change) is read once more, counted like any lookup', async () => {
    const s = setup();
    s.state.descriptionsOn = false;
    await s.list();
    await s.detail();
    const before = s.lookups() as number;
    s.state.descriptionsOn = true;
    expect(described((await s.detail()).body)).toBe(TEXT);
    expect(described((await s.detail()).body)).toBe(TEXT);
    expect(s.asked()).toEqual([false, true]);
    expect(s.lookups()).toBe(before + 1);
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void, CoffeeDbLimits | undefined]>([
    ['the source is down', (s) => { s.state.down = true; }, undefined],
    // The two lists and the first read use the caller's three lookups.
    ['the caller cap is used up', () => undefined, { hourlyBudget: 800, userDailyCap: 3 }],
    ['the hour budget is spent', () => undefined, { hourlyBudget: 3, userDailyCap: 100 }],
  ])('such an item is answered without it when %s', async (_name, arrange, limits) => {
    const s = setup(limits === undefined ? {} : { limits });
    s.state.descriptionsOn = false;
    await s.list();
    await s.detail();
    s.state.descriptionsOn = true;
    arrange(s);
    const response = await s.detail();
    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('roaster_description');
  });

  it('such an item of a coffee the source no longer has is 404', async () => {
    const s = setup();
    s.state.descriptionsOn = false;
    await s.list();
    await s.detail();
    s.state.descriptionsOn = true;
    s.state.gone = true;
    expect((await s.detail()).status).toBe(404);
  });

  it('an expired item the TTL has not deleted is not served', async () => {
    const s = setup();
    await s.list();
    await s.detail();
    s.clock.now += 24 * HOUR;
    s.state.description = undefined;
    await s.list();
    const response = await s.detail();
    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('roaster_description');
    expect(s.coffeeCalls()).toHaveLength(2);
  });

  it('lists never ask for it, store it or answer it', async () => {
    const s = setup();
    expect(await s.list()).not.toContain('Zyzzyva');
    expect(s.calls.every((url) => !(url.searchParams.get('fields') ?? '').includes('description'))).toBe(true);
    expect(s.allItems()).not.toContain('Zyzzyva');
  });

  it('POST /beans neither asks for it nor stores or answers it', async () => {
    const s = setup();
    await s.list();
    const created = await s.createBean();
    expect(created.status).toBe(201);
    expect(s.asked()).toEqual([false]);
    expect(created.result.body).not.toContain('Zyzzyva');
    expect(s.allItems()).not.toContain('Zyzzyva');
  });

  it('with it in the cache, a new bean, its reads and the kept record hold none of it', async () => {
    const s = setup();
    await s.list();
    await s.detail();
    const created = await s.createBean();
    expect(created.status).toBe(201);
    const beanId = (created.body as { bean_id: string }).bean_id;
    const read = await s.h.call('GET', `/beans/${beanId}`);
    expect(read.status).toBe(200);
    expect(`${created.result.body ?? ''}${read.result.body ?? ''}`).not.toContain('Zyzzyva');
    expect([...s.table.items.values()].filter((item) => JSON.stringify(item).includes('Zyzzyva'))).toHaveLength(1);
    expect(s.logs()).not.toContain('Zyzzyva');
  });

  it('a failing cache write logs none of the text', async () => {
    const s = setup();
    await s.list();
    vi.spyOn(CoffeeDbStore.prototype, 'writeCoffee').mockRejectedValue(new Error(`write failed: ${TEXT}`));
    const response = await s.detail();
    expect(response.status).toBe(500);
    expect(s.logs()).not.toContain('Zyzzyva');
  });
});
