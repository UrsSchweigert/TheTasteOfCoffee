// The CoffeeDB lookup calls (M7-T73) with a fake fetch only: no test reaches
// CoffeeDB, and every record and key is made up.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { COFFEEDB_BASE_URL, DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS, FIELDS, createCoffeeDbClient } from '../../src/coffeedb/client.ts';
import type { CoffeeDbClient, Fetch } from '../../src/coffeedb/client.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbConfigurationError, CoffeeDbRequestError } from '../../src/coffeedb/errors.ts';
import {
  COUNTRY_NAME_MAX_CODE_POINTS,
  ROASTER_CITY_MAX_CODE_POINTS,
  ROASTER_NAME_MAX_CODE_POINTS,
  ROASTER_WEBSITE_MAX_CODE_POINTS,
  parsePoolLot,
} from '../../src/coffeedb/schemas.ts';
import { COFFEE_ID, FAKE_KEY, OTHER_COFFEE_ID, ROASTER_SLUG, coffeeRecord, countryRecord, roasterRecord } from './fixtures.ts';

interface Recorded {
  readonly url: string;
  readonly init: RequestInit;
}

type Respond = (url: string, init: RequestInit) => Response | Promise<Response>;

interface Options {
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly now?: () => number;
}

function setup(respond: Respond, options: Options = {}): { client: CoffeeDbClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init);
  };
  return { client: createCoffeeDbClient({ apiKey: () => Promise.resolve(FAKE_KEY), fetch, ...options }), calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}

const page = (data: unknown[], pagination: Record<string, unknown> = {}, headers: Record<string, string> = {}): Response =>
  json({ data, pagination: { limit: 200, offset: 0, has_more: false, ...pagination } }, 200, headers);

const listBody = (...data: unknown[]): string => JSON.stringify({ data, pagination: { has_more: false } });

const raw = (body: string | Uint8Array<ArrayBuffer>): Response => new Response(body, { headers: { 'content-type': 'application/json' } });

const FIRST = { offset: 0, limit: 200 } as const;

/** Every call once, with a fixed answer for each. */
const EVERY_CALL: readonly [string, (client: CoffeeDbClient) => Promise<unknown>][] = [
  ['countries', (c) => c.countries()],
  ['hasRoasters', (c) => c.hasRoasters('de')],
  ['roastersOfCountry', (c) => c.roastersOfCountry('de', FIRST)],
  ['coffeesOfRoaster', (c) => c.coffeesOfRoaster(ROASTER_SLUG, FIRST)],
  ['coffee', (c) => c.coffee(COFFEE_ID)],
  ['roaster', (c) => c.roaster(ROASTER_SLUG)],
];

const roasters = (respond: Respond, options?: Options): ReturnType<CoffeeDbClient['roastersOfCountry']> =>
  setup(respond, options).client.roastersOfCountry('de', FIRST);

async function failureOf(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('expected a failure');
}

async function reasonOf(respond: Respond, options?: Options): Promise<string> {
  const error = await failureOf(roasters(respond, options));
  expect(error).toBeInstanceOf(CoffeeDbRequestError);
  return (error as CoffeeDbRequestError).reason;
}

describe('requests', () => {
  it('builds exactly the six calls of the addendum on the fixed origin', async () => {
    const { client, calls } = setup(() => page([]));
    await client.countries();
    await client.hasRoasters('de');
    await client.roastersOfCountry('de', { offset: 400, limit: 50 });
    await client.coffeesOfRoaster(ROASTER_SLUG, { offset: 200, limit: 200 });
    await client.coffee(COFFEE_ID).catch(() => undefined);
    await client.roaster(ROASTER_SLUG).catch(() => undefined);
    const fields = (value: string): string => encodeURIComponent(value);
    expect(calls.map((call) => call.url)).toEqual([
      'https://www.coffeedb.pro/api/v1/countries',
      `https://www.coffeedb.pro/api/v1/roasters?country=de&limit=1&fields=${fields(FIELDS.probe)}`,
      `https://www.coffeedb.pro/api/v1/roasters?country=de&order=name&fields=${fields(FIELDS.roasterList)}&limit=50&offset=400`,
      `https://www.coffeedb.pro/api/v1/roasters/${ROASTER_SLUG}/coffee-lots?available=true&fields=${fields(FIELDS.coffeeList)}&limit=200&offset=200`,
      `https://www.coffeedb.pro/api/v1/coffee-lots/${COFFEE_ID}?fields=${fields(FIELDS.coffee)}`,
      `https://www.coffeedb.pro/api/v1/roasters/${ROASTER_SLUG}?fields=${fields(FIELDS.roaster)}`,
    ]);
    expect(COFFEEDB_BASE_URL).toBe('https://www.coffeedb.pro/api/v1');
  });

  it('asks for no price, logo, note or description field but the tasting notes, and for a picture address on coffees only', () => {
    const coffeeCalls = ['coffeeList', 'coffee', 'coffeeWithDescription', 'newestLots'];
    for (const [name, list] of Object.entries(FIELDS)) {
      // The one note field is `tasting_notes`, on the coffee calls only (M12-T23a): mapped to category ids at once, never kept as words.
      expect(list.replace('tasting_notes', '')).not.toMatch(/price|logo|note|instagram|(?<!image_)url/);
      expect(list.split(',').includes('tasting_notes')).toBe(coffeeCalls.includes(name));
      // The description is asked for by the one coffee-page read only (M7-T116).
      expect(list.includes('description')).toBe(name === 'coffeeWithDescription');
    }
    expect(FIELDS.coffeeWithDescription).toBe(`${FIELDS.coffee},description`);
    expect(FIELDS.coffee.split(',')).toContain('image_url');
    expect(FIELDS.coffeeList.split(',')).toContain('image_url');
    for (const list of [FIELDS.probe, FIELDS.roasterList, FIELDS.roaster]) expect(list).not.toContain('image');
  });

  it.each(EVERY_CALL)('%s sends only the fixed headers: the key, accept, nothing about a user', async (_name, run) => {
    const { client, calls } = setup(() => json({}, 404));
    await run(client);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    const headers = new Headers(call?.init.headers);
    expect([...headers.keys()].sort()).toEqual(['accept', 'x-api-key']);
    expect(headers.get('x-api-key')).toBe(FAKE_KEY);
    expect(headers.get('accept')).toBe('application/json');
    expect(call?.url).not.toContain(FAKE_KEY);
    expect(call?.init.method).toBe('GET');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.redirect).toBe('manual');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(call?.init ?? {}).sort()).toEqual(['headers', 'method', 'redirect', 'signal']);
    // Only the parameters of the calls: a country, a slug or id in the path, a page position and the field list.
    const url = new URL(call?.url ?? '');
    expect([...url.searchParams.keys()].every((key) => ['country', 'order', 'available', 'fields', 'limit', 'offset'].includes(key))).toBe(true);
  });

  it('has a 3 s deadline and a 2 MiB body limit by default', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(3_000);
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(2 * 1024 * 1024);
  });

  it.each<[string, (client: CoffeeDbClient) => Promise<unknown>]>([
    ['an upper-case country', (c) => c.hasRoasters('DE')],
    ['a three-letter country', (c) => c.roastersOfCountry('deu', FIRST)],
    ['a negative offset', (c) => c.roastersOfCountry('de', { offset: -1, limit: 10 })],
    ['a fractional offset', (c) => c.roastersOfCountry('de', { offset: 1.5, limit: 10 })],
    ['a limit of 0', (c) => c.roastersOfCountry('de', { offset: 0, limit: 0 })],
    ['a limit over a page', (c) => c.roastersOfCountry('de', { offset: 0, limit: 201 })],
    ['a position past the 1,000 results', (c) => c.coffeesOfRoaster(ROASTER_SLUG, { offset: 900, limit: 101 })],
    ['a slug with a path', (c) => c.coffeesOfRoaster('a/../b', FIRST)],
    ['a slug with a query', (c) => c.roaster('a?b=c')],
    ['an upper-case slug', (c) => c.roaster('Example')],
    ['an id that is no UUID', (c) => c.coffee('../me')],
    ['an upper-case UUID', (c) => c.coffee('ABCDEF00-0000-4000-8000-000000000001')],
  ])('refuses %s without a call', async (_name, run) => {
    const { client, calls } = setup(() => page([]));
    await expect(run(client)).rejects.toMatchObject({ name: 'CoffeeDbRequestError', reason: 'invalid_request' });
    expect(calls).toEqual([]);
  });

  it.each(EVERY_CALL)('%s makes no call without a key', async (_name, run) => {
    const calls: string[] = [];
    const client = createCoffeeDbClient({
      apiKey: () => Promise.reject(new CoffeeDbConfigurationError('malformed_key')),
      fetch: (url) => {
        calls.push(url);
        return Promise.resolve(page([]));
      },
    });
    await expect(run(client)).rejects.toBeInstanceOf(CoffeeDbConfigurationError);
    expect(calls).toEqual([]);
  });
});

describe('each call', () => {
  it('countries: lower-case codes, cleaned names, unusable and repeated records skipped', async () => {
    const { client } = setup(() =>
      page([
        countryRecord(),
        countryRecord({ iso_code: 'et', name: ' Example‮land\nTwo ' }),
        countryRecord({ iso_code: 'de', name: 'Repeated' }),
        countryRecord({ iso_code: 'XXX' }),
        countryRecord({ iso_code: null }),
        countryRecord({ iso_code: 'fr', name: ' ' }),
        countryRecord({ iso_code: 'nl', name: 'n'.repeat(300) }),
      ]),
    );
    const result = await client.countries();
    expect(result.kind).toBe('ok');
    const countries = result.kind === 'ok' ? result.value : [];
    expect(countries.map((country) => country.code)).toEqual(['de', 'et', 'nl']);
    expect(countries[0]).toStrictEqual({ code: 'de', name: 'Exampleland' });
    expect(countries[1]?.name).toBe('Exampleland Two');
    expect(countries[2]?.name).toHaveLength(COUNTRY_NAME_MAX_CODE_POINTS);
  });

  it('countries: a list longer than the contract allows is refused', async () => {
    const { client } = setup(() => page(Array.from({ length: 301 }, () => countryRecord())));
    await expect(client.countries()).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('countries: no pagination is needed', async () => {
    const { client } = setup(() => json({ data: [countryRecord()] }));
    expect(await client.countries()).toMatchObject({ kind: 'ok', value: [{ code: 'de' }] });
  });

  it.each<[string, unknown[], boolean]>([
    ['one roaster', [{ id: '00000000-0000-4000-8000-0000000000a1' }], true],
    ['none', [], false],
  ])('hasRoasters: %s', async (_name, data, expected) => {
    const { client } = setup(() => page(data, {}, { 'x-ratelimit-remaining': '700' }));
    expect(await client.hasRoasters('de')).toStrictEqual({ kind: 'ok', value: expected, rateLimitRemaining: 700 });
  });

  it('hasRoasters: more than the one record asked for is refused', async () => {
    const { client } = setup(() => page([{}, {}]));
    await expect(client.hasRoasters('de')).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('roastersOfCountry: reads the asked fields only, ignores the rest, hands on the remaining quota', async () => {
    const result = await roasters(() => page([roasterRecord({ extra: { deep: 1 } })], { has_more: true, total: 999 }, { 'x-ratelimit-remaining': '987' }));
    expect(result).toStrictEqual({
      kind: 'ok',
      value: {
        items: [{ slug: ROASTER_SLUG, name: 'Example Roasters', city: 'Exampletown', countryCode: 'de', website: 'https://roaster.example' }],
        hasMore: true,
      },
      rateLimitRemaining: 987,
    });
  });

  it('roastersOfCountry: a page longer than the limit asked for is refused', async () => {
    const { client } = setup(() => page([roasterRecord(), roasterRecord()]));
    await expect(client.roastersOfCountry('de', { offset: 0, limit: 1 })).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('coffeesOfRoaster: reads the coffees and leaves out what it does not ask for', async () => {
    const { client } = setup(() => page([coffeeRecord({ roaster_slug: undefined })]));
    expect(await client.coffeesOfRoaster(ROASTER_SLUG, FIRST)).toStrictEqual({
      kind: 'ok',
      value: {
        items: [
          {
            id: COFFEE_ID,
            roasterSlug: undefined,
            name: 'Example Coffee',
            available: true,
            archived: false,
            countryCode: 'et',
            varietyId: 'example-variety',
            processId: 'washed',
            roastLevel: 'light',
            imageUrl: 'https://images.example/coffee.jpg',
            // tasting_notes ['peach', 'black tea'] of the fixture, as ids in the vocabulary's order; the words are not kept.
            flavourCategories: ['fruity', 'herbal'],
          },
        ],
        hasMore: false,
      },
      rateLimitRemaining: undefined,
    });
  });

  it.each<[string, unknown]>([
    ['wrapped in data', { data: coffeeRecord() }],
    ['bare', coffeeRecord()],
  ])('coffee: reads one record %s', async (_name, body) => {
    const { client } = setup(() => json(body));
    expect(await client.coffee(COFFEE_ID)).toMatchObject({
      kind: 'ok',
      value: { id: COFFEE_ID, roasterSlug: ROASTER_SLUG, name: 'Example Coffee', available: true, archived: false },
    });
  });

  it('coffee: an archived coffee that is still answered is read', async () => {
    const { client } = setup(() => json({ data: coffeeRecord({ available: false, archived: true }) }));
    expect(await client.coffee(COFFEE_ID)).toMatchObject({ kind: 'ok', value: { available: false, archived: true } });
  });

  it('coffee: a record of another coffee is refused', async () => {
    const { client } = setup(() => json({ data: coffeeRecord({ id: OTHER_COFFEE_ID }) }));
    await expect(client.coffee(COFFEE_ID)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('coffee: nullable fields may all be null', async () => {
    const nulls = { country_code: null, variety_id: null, process_id: null, roast_level: null, roaster_slug: null };
    const { client } = setup(() => json({ data: coffeeRecord(nulls) }));
    expect(await client.coffee(COFFEE_ID)).toMatchObject({ kind: 'ok', value: { roasterSlug: undefined, countryCode: undefined, roastLevel: undefined } });
  });

  it('coffee: cleans the name and leaves out values it cannot use', async () => {
    const { client } = setup(() =>
      json({ data: coffeeRecord({ name: '  Example‮ \n Coffee ', country_code: 'multi', variety_id: 'two words', roaster_slug: 'A/B' }) }),
    );
    expect(await client.coffee(COFFEE_ID)).toMatchObject({
      kind: 'ok',
      value: { name: 'Example Coffee', countryCode: undefined, varietyId: undefined, roasterSlug: undefined },
    });
  });

  it('roaster: reads one record, cut to the contract lengths, and drops, not cuts, a long website', async () => {
    const { client } = setup(() =>
      json({ data: roasterRecord({ name: 'n'.repeat(500), city: 'c'.repeat(500), website: `https://roaster.example/${'w'.repeat(300)}` }) }),
    );
    const result = await client.roaster(ROASTER_SLUG);
    const roaster = result.kind === 'ok' ? result.value : undefined;
    expect(roaster?.name).toHaveLength(ROASTER_NAME_MAX_CODE_POINTS);
    expect(roaster?.city).toHaveLength(ROASTER_CITY_MAX_CODE_POINTS);
    expect(roaster?.countryCode).toBe('de');
    expect(roaster?.website).toBeUndefined();
  });

  it('roaster: a record of another roaster is refused', async () => {
    const { client } = setup(() => json({ data: roasterRecord({ slug: 'someone-else' }) }));
    await expect(client.roaster(ROASTER_SLUG)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('the roaster and country limits are the contract maxLength', () => {
    const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as {
      components: { schemas: Record<string, { properties: Record<string, { maxLength?: number }> }> };
    };
    const roaster = contract.components.schemas.Roaster?.properties ?? {};
    expect(roaster.name?.maxLength).toBe(ROASTER_NAME_MAX_CODE_POINTS);
    expect(roaster.city?.maxLength).toBe(ROASTER_CITY_MAX_CODE_POINTS);
    expect(roaster.website?.maxLength).toBe(ROASTER_WEBSITE_MAX_CODE_POINTS);
    expect(contract.components.schemas.RoasterCountry?.properties.label?.maxLength).toBe(COUNTRY_NAME_MAX_CODE_POINTS);
  });
});

describe('failures', () => {
  it.each(EVERY_CALL)('%s: a source 404 is its own result', async (_name, run) => {
    const { client } = setup(() => json({ error: { code: 'not_found', message: 'no' } }, 404, { 'x-ratelimit-remaining': '12' }));
    expect(await run(client)).toStrictEqual({ kind: 'not_found', rateLimitRemaining: 12 });
  });

  it.each([301, 302, 307])('treats %i as an error and never follows it', async (status) => {
    const { client, calls } = setup(() => new Response(null, { status, headers: { location: 'https://elsewhere.example/' } }));
    await expect(client.coffee(COFFEE_ID)).rejects.toMatchObject({ reason: 'redirect' });
    expect(calls).toHaveLength(1);
  });

  it('401 is unauthorized', async () => {
    expect(await reasonOf(() => json({ error: { code: 'invalid_key', message: 'no' } }, 401))).toBe('unauthorized');
  });

  it.each(EVERY_CALL)('%s: 403 access_withdrawn has its own error type', async (_name, run) => {
    const { client } = setup(() => json({ error: { code: 'access_withdrawn', message: 'gone' } }, 403));
    expect(await failureOf(run(client))).toBeInstanceOf(CoffeeDbAccessWithdrawnError);
  });

  it.each<[string, Respond]>([
    ['another code', () => json({ error: { code: 'plan_required', message: 'no' } }, 403)],
    ['the refused bulk export', () => json({ error: { code: 'bulk_export_not_allowed', message: 'no' } }, 403)],
    ['no JSON', () => new Response('Forbidden', { status: 403 })],
  ])('403 with %s is only forbidden', async (_name, respond) => {
    expect(await reasonOf(respond)).toBe('forbidden');
  });

  it.each([400, 500, 503])('%i is a status error', async (status) => {
    expect(await reasonOf(() => json({ data: [] }, status))).toBe('status');
  });

  const now = Date.parse('2026-12-06T10:00:00Z');
  it.each<[string, Record<string, string>, number | undefined]>([
    ['seconds', { 'retry-after': '1800' }, 1800],
    ['a date', { 'retry-after': 'Sun, 06 Dec 2026 10:05:00 GMT' }, 300],
    ['a past date', { 'retry-after': 'Sun, 06 Dec 2026 09:00:00 GMT' }, 0],
    ['nothing usable', { 'retry-after': 'soon' }, undefined],
    ['no header', {}, undefined],
  ])('429 with Retry-After as %s is a typed stop after one call', async (_name, headers, seconds) => {
    const { client, calls } = setup(() => json({ error: { code: 'rate_limited' } }, 429, { 'x-ratelimit-remaining': '0', ...headers }), {
      now: () => now,
    });
    expect(await client.coffee(COFFEE_ID)).toStrictEqual({ kind: 'rate_limited', retryAfterSeconds: seconds, rateLimitRemaining: 0 });
    expect(calls).toHaveLength(1);
  });

  it.each(EVERY_CALL)('%s: gives up on a fetch that never answers', async (_name, run) => {
    const { client } = setup(() => new Promise<Response>(() => undefined), { timeoutMs: 20 });
    expect(await failureOf(run(client))).toMatchObject({ name: 'CoffeeDbRequestError', reason: 'timeout' });
  });

  it('gives up on a slow body', async () => {
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        // One chunk, then nothing: the stream is never closed.
        controller.enqueue(new TextEncoder().encode('{"data":['));
      },
    });
    const respond = (): Response => new Response(slow, { headers: { 'content-type': 'application/json' } });
    expect(await reasonOf(respond, { timeoutMs: 20 })).toBe('timeout');
  });

  it.each<[string, Record<string, string>, string]>([
    ['declared', { 'content-length': '999999' }, '{}'],
    ['streamed', {}, JSON.stringify({ data: [], pad: 'x'.repeat(500) })],
  ])('refuses an oversized body (%s)', async (_name, headers, body) => {
    const respond = (): Response => new Response(body, { headers: { 'content-type': 'application/json', ...headers } });
    expect(await reasonOf(respond, { maxResponseBytes: 100 })).toBe('too_large');
  });

  it('refuses another content type', async () => {
    expect(await reasonOf(() => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }))).toBe('content_type');
  });

  it.each([
    ['bad JSON', '{"data":['],
    ['no data list', '{"items":[]}'],
    ['no word on whether more follows', JSON.stringify({ data: [] })],
    ['a record of the wrong type', listBody(roasterRecord({ name: 7 }))],
    ['a record without a name after cleaning', listBody(roasterRecord(), roasterRecord({ name: ' ​ ' }))],
    ['a slug the CoffeeDB URL cannot hold', listBody(roasterRecord({ slug: 'a/b' }))],
    ['more than a page', listBody(...Array.from({ length: 201 }, () => roasterRecord()))],
  ])('refuses the whole page for %s', async (_name, body) => {
    expect(await reasonOf(() => raw(body))).toBe('malformed');
  });

  it.each([
    ['bad JSON', '{"data":{'],
    ['a list instead of a record', JSON.stringify({ data: [coffeeRecord()] })],
    ['an id that is no UUID', JSON.stringify({ data: coffeeRecord({ id: 'coffee-1' }) })],
    ['no availability', JSON.stringify({ data: coffeeRecord({ available: undefined }) })],
  ])('refuses one coffee for %s', async (_name, body) => {
    const { client } = setup(() => raw(body));
    await expect(client.coffee(COFFEE_ID)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('refuses a body that is not UTF-8', async () => {
    expect(await reasonOf(() => raw(new Uint8Array([0xff, 0xfe])))).toBe('malformed');
  });

  it('a network error keeps nothing of the original', async () => {
    const error = await failureOf(roasters(() => Promise.reject(new TypeError(`bad header ${FAKE_KEY}`))));
    expect(error).toMatchObject({ reason: 'network' });
    expect((error as Error).cause).toBeUndefined();
    expect(`${String(error)} ${(error as Error).stack ?? ''}`).not.toContain(FAKE_KEY);
  });
});

describe('the key is never logged nor part of an error', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes nothing with the key on success or on any failure', async () => {
    const written: string[] = [];
    const record = (...values: unknown[]): void => {
      written.push(values.map(String).join(' '));
    };
    for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
      vi.spyOn(console, method).mockImplementation(record);
    }
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
        record(chunk);
        return true;
      });
    }
    const responses: Respond[] = [
      () => json({ data: coffeeRecord() }),
      () => new Response(null, { status: 302 }),
      () => json({ error: { code: 'invalid_key', message: FAKE_KEY } }, 401),
      () => json({ error: { code: 'access_withdrawn', message: FAKE_KEY } }, 403),
      () => json({ error: { code: 'not_found', message: FAKE_KEY } }, 404),
      () => json({}, 429),
      () => raw(FAKE_KEY),
      () => Promise.reject(new TypeError(FAKE_KEY)),
      () => new Promise<Response>(() => undefined),
    ];
    const errors: Error[] = [];
    for (const respond of responses) {
      await setup(respond, { timeoutMs: 20 })
        .client.coffee(COFFEE_ID)
        .catch((error: unknown) => errors.push(error as Error));
    }
    // The success, the 404 and the 429 are results; the other six are errors.
    expect(errors).toHaveLength(6);
    expect(errors.map((error) => `${JSON.stringify(error)} ${error.message} ${error.stack ?? ''}`).join('\n')).not.toContain(FAKE_KEY);
    expect(written.join('\n')).not.toContain(FAKE_KEY);
  });
});

describe('the newest offered lots (M7-T100, "New today")', () => {
  it('asks for offered lots newest first, one page at a time, with the lot fields and the roaster', async () => {
    const { client, calls } = setup(() => page([]));
    await client.newestOfferedLots({ offset: 200, limit: 200 });
    const url = new URL(calls[0]?.url ?? '');
    expect(url.pathname).toBe('/api/v1/coffee-lots');
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({ available: 'true', order: '-released', fields: FIELDS.newestLots, limit: '200', offset: '200' });
    expect(calls[0]?.init.method).toBe('GET');
    expect(FIELDS.newestLots.split(',')).toEqual(expect.arrayContaining(['released_at', 'roaster', 'image_url', 'roaster_slug']));
  });

  it('reads released_at and the country of the roaster the lot carries (nested or flat), skipping lots it cannot use', async () => {
    const { client } = setup(() =>
      page(
        [
          coffeeRecord({ released_at: '2026-12-01T08:00:00Z', roaster: { slug: ROASTER_SLUG, country_code: 'DE' } }),
          coffeeRecord({ id: OTHER_COFFEE_ID, roaster_slug: undefined, released_at: 'not a date', roaster: { slug: 'other-roaster', country: 'fr' } }),
          coffeeRecord({ id: '00000000-0000-4000-8000-000000000003', released_at: null, roaster: null, roaster_country_code: 'at' }),
          coffeeRecord({ id: '00000000-0000-4000-8000-000000000004', roaster_slug: undefined, roaster: null }),
          coffeeRecord({ id: 'not-a-uuid' }),
          coffeeRecord({ id: '00000000-0000-4000-8000-000000000005', name: '   ' }),
        ],
        { has_more: true },
      ),
    );
    const result = await client.newestOfferedLots(FIRST);
    if (result.kind !== 'ok') throw new Error('expected ok');
    expect(result.value.hasMore).toBe(true);
    expect(result.value.items.map((l) => [l.coffee.id, l.coffee.roasterSlug, l.releasedAtMs, l.roasterCountryCode])).toStrictEqual([
      [COFFEE_ID, ROASTER_SLUG, Date.parse('2026-12-01T08:00:00Z'), 'de'],
      [OTHER_COFFEE_ID, 'other-roaster', undefined, 'fr'],
      ['00000000-0000-4000-8000-000000000003', ROASTER_SLUG, undefined, 'at'],
    ]);
  });

  it('refuses a page that does not say whether more follows, and a position past the source limit', async () => {
    const noMore = setup(() => json({ data: [] }));
    await expect(noMore.client.newestOfferedLots(FIRST)).rejects.toThrow(CoffeeDbRequestError);
    await expect(setup(() => page([])).client.newestOfferedLots({ offset: 900, limit: 200 })).rejects.toThrow(CoffeeDbRequestError);
  });
});

describe('the roaster a lot carries is read leniently (M7-T100)', () => {
  const lotWith = (extra: Record<string, unknown>): ReturnType<typeof parsePoolLot> => parsePoolLot(coffeeRecord(extra));

  it.each<[string, Record<string, unknown>, string | undefined]>([
    ['a code', { roaster: { country_code: 'DE' } }, 'de'],
    ['a name', { roaster: { country: 'Germany' } }, 'de'],
    ['a German name', { roaster: { country: ' Deutschland ' } }, 'de'],
    ['an object with a code', { roaster: { country: { code: 'DE', name: 'Germany' } } }, 'de'],
    ['an object with an iso code', { roaster: { country: { iso_code: 'at' } } }, 'at'],
    ['an object with only a name', { roaster: { country: { name: 'Germany' } } }, 'de'],
    ['a flat code', { roaster: null, roaster_country_code: 'DE' }, 'de'],
    ['a name that is no country we know', { roaster: { country: 'Atlantis' } }, undefined],
    ['a roaster that is a string', { roaster: 'nonsense' }, undefined],
    ['a roaster that is a list', { roaster: [1, 2] }, undefined],
    ['a country that is a number', { roaster: { country: 7 } }, undefined],
  ])('%s', (_name, extra, expected) => {
    const parsed = lotWith(extra);
    // An unparsable roaster never drops the lot (its slug is on the lot itself).
    expect(parsed).toBeDefined();
    expect(parsed?.roasterCountryCode).toBe(expected);
  });
});
