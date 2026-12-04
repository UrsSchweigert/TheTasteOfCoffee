// The CoffeeDB client (M7-T5) with a fake fetch only: no test reaches
// CoffeeDB, and every record and key is made up.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { COFFEEDB_BASE_URL, DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS, createCoffeeDbClient } from '../../src/coffeedb/client.ts';
import type { CoffeeDbClient, Fetch } from '../../src/coffeedb/client.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbConfigurationError, CoffeeDbRequestError } from '../../src/coffeedb/errors.ts';
import {
  MAX_TASTING_NOTES,
  ROASTER_CITY_MAX_CODE_POINTS,
  ROASTER_NAME_MAX_CODE_POINTS,
  ROASTER_WEBSITE_MAX_CODE_POINTS,
} from '../../src/coffeedb/schemas.ts';
import { FAKE_KEY, LOT_ID, OTHER_LOT_ID, ROASTER_ID, lotRecord, roasterRecord } from './fixtures.ts';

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

/** The envelope; by default one that suits an offset list and a finished cursor walk. */
const page = (data: unknown[], pagination: Record<string, unknown> = {}, headers: Record<string, string> = {}): Response =>
  json({ data, pagination: { limit: 200, has_more: false, next_cursor: null, ...pagination } }, 200, headers);

/** A roaster page body that is well formed apart from its records. */
const listOf = (...data: unknown[]): string => JSON.stringify({ data, pagination: { has_more: false } });

const raw = (body: string | Uint8Array<ArrayBuffer>): Response => new Response(body, { headers: { 'content-type': 'application/json' } });

const roasters = (respond: Respond, options?: Options): ReturnType<CoffeeDbClient['listRoasters']> =>
  setup(respond, options).client.listRoasters({ offset: 0 });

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

describe('request', () => {
  it('builds the three paths on the fixed origin', async () => {
    const { client, calls } = setup(() => page([]));
    await client.listRoasters({ offset: 400, updatedSince: '2026-12-01T00:00:00Z' });
    await client.listCoffeeLots({ cursor: 'start' });
    await client.listCoffeeLots({ cursor: 'a&b=c', updatedSince: '2026-12-01T00:00:00.000Z' });
    await client.coffeeLotsByIds([LOT_ID, OTHER_LOT_ID]);
    expect(calls.map((call) => call.url)).toEqual([
      'https://www.coffeedb.pro/api/v1/roasters?limit=200&offset=400&updated_since=2026-12-01T00%3A00%3A00Z',
      'https://www.coffeedb.pro/api/v1/coffee-lots?enriched=true&limit=200&cursor=start',
      'https://www.coffeedb.pro/api/v1/coffee-lots?enriched=true&limit=200&cursor=a%26b%3Dc&updated_since=2026-12-01T00%3A00%3A00.000Z',
      `https://www.coffeedb.pro/api/v1/coffee-lots/by-ids?ids=${LOT_ID}%2C${OTHER_LOT_ID}`,
    ]);
    expect(COFFEEDB_BASE_URL).toBe('https://www.coffeedb.pro/api/v1');
  });

  it('sends the key as X-API-Key only, follows no redirect and sets a deadline', async () => {
    const { client, calls } = setup(() => page([]));
    await client.listRoasters({ offset: 0 });
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get('x-api-key')).toBe(FAKE_KEY);
    expect([...headers.keys()].sort()).toEqual(['accept', 'x-api-key']);
    expect(calls[0]?.url).not.toContain(FAKE_KEY);
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.redirect).toBe('manual');
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    expect(DEFAULT_TIMEOUT_MS).toBe(10_000);
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBe(2 * 1024 * 1024);
  });

  it.each<[string, (client: CoffeeDbClient) => Promise<unknown>]>([
    ['a negative offset', (c) => c.listRoasters({ offset: -1 })],
    ['an offset over the limit', (c) => c.listRoasters({ offset: 10_001 })],
    ['a fractional offset', (c) => c.listRoasters({ offset: 1.5 })],
    ['a bad date', (c) => c.listRoasters({ offset: 0, updatedSince: 'yesterday' })],
    ['a date without a time', (c) => c.listRoasters({ offset: 0, updatedSince: '2026-12-01' })],
    ['an empty cursor',(c) => c.listCoffeeLots({ cursor: '' })],
    ['no ids', (c) => c.coffeeLotsByIds([])],
    ['201 ids', (c) => c.coffeeLotsByIds(Array.from({ length: 201 }, () => LOT_ID))],
    ['a path as an id', (c) => c.coffeeLotsByIds(['../me'])],
  ])('refuses %s without a call', async (_name, run) => {
    const { client, calls } = setup(() => page([]));
    await expect(run(client)).rejects.toMatchObject({ name: 'CoffeeDbRequestError', reason: 'invalid_request' });
    expect(calls).toEqual([]);
  });

  it('makes no call without a key', async () => {
    const calls: string[] = [];
    const client = createCoffeeDbClient({
      apiKey: () => Promise.reject(new CoffeeDbConfigurationError('malformed_key')),
      fetch: (url) => {
        calls.push(url);
        return Promise.resolve(page([]));
      },
    });
    await expect(client.listRoasters({ offset: 0 })).rejects.toBeInstanceOf(CoffeeDbConfigurationError);
    expect(calls).toEqual([]);
  });
});

describe('success', () => {
  it('reads roasters, ignores unknown keys and hands on the remaining quota', async () => {
    const result = await roasters(() =>
      page(
        [roasterRecord({ logo_image_url: 'x', instagram: 'y', extra: { deep: 1 } })],
        { offset: 0, total: 201, has_more: true },
        { 'x-ratelimit-remaining': '987' },
      ),
    );
    expect(result).toStrictEqual({
      kind: 'page',
      items: [
        {
          id: ROASTER_ID,
          slug: 'example-roasters',
          name: 'Example Roasters',
          city: 'Exampletown',
          countryCode: 'de',
          website: 'https://roaster.example',
        },
      ],
      nextCursor: undefined,
      hasMore: true,
      rateLimitRemaining: 987,
    });
  });

  it('reads lots and the next cursor', async () => {
    const { client } = setup(() => page([lotRecord()], { has_more: true, next_cursor: 'abc123' }));
    const result = await client.listCoffeeLots({ cursor: 'start' });
    expect(result).toStrictEqual({
      kind: 'page',
      items: [
        {
          id: LOT_ID,
          roasterId: ROASTER_ID,
          name: 'Example Lot',
          available: true,
          archived: false,
          countryCode: 'et',
          varietyId: 'example-variety',
          processId: 'washed',
          roastLevel: 'light',
          tastingNotes: ['peach', 'black tea'],
          imageUrl: 'https://images.example/lot.jpg',
        },
      ],
      nextCursor: 'abc123',
      hasMore: true,
      rateLimitRemaining: undefined,
    });
  });

  it('ends a cursor walk on a null next_cursor', async () => {
    const { client } = setup(() => page([]));
    expect(await client.listCoffeeLots({ cursor: 'abc123' })).toMatchObject({ nextCursor: undefined, hasMore: false });
  });

  it('needs no pagination for by-ids', async () => {
    const { client } = setup(() => json({ data: [lotRecord()] }));
    expect(await client.coffeeLotsByIds([LOT_ID])).toMatchObject({ kind: 'page', nextCursor: undefined, hasMore: false });
  });

  it.each<[string, Record<string, unknown>]>([
    ['no pagination', {}],
    ['no next_cursor', { pagination: { has_more: false } }],
    ['more to come but no cursor', { pagination: { has_more: true, next_cursor: null } }],
    ['a cursor with a space', { pagination: { has_more: true, next_cursor: 'a b' } }],
    ['the cursor at the top level', { next_cursor: 'abc123' }],
  ])('does not take a cursor page with %s for the end', async (_name, extra) => {
    const { client } = setup(() => json({ data: [lotRecord()], ...extra }));
    await expect(client.listCoffeeLots({ cursor: 'start' })).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('refuses an offset page that does not say whether more follows', async () => {
    expect(await reasonOf(() => json({ data: [] }))).toBe('malformed');
  });

  it.each(['light', 'medium-light', 'medium', 'medium-dark', 'dark', 'omni'])('keeps the roast level %s', async (level) => {
    const { client } = setup(() => page([lotRecord({ roast_level: level })]));
    expect(await client.listCoffeeLots({ cursor: 'start' })).toMatchObject({ items: [{ roastLevel: level }] });
  });

  it('reads a lot whose nullable fields are all null', async () => {
    const nulls = { country_code: null, variety_id: null, process_id: null, roast_level: null, tasting_notes: null, image_url: null };
    const { client } = setup(() => page([lotRecord({ ...nulls, roaster_slug: null, roaster_name: null })]));
    expect(await client.listCoffeeLots({ cursor: 'start' })).toMatchObject({ items: [{ tastingNotes: [], imageUrl: undefined }] });
  });

  it('cleans text and leaves out optional values it cannot use', async () => {
    const { client } = setup(() =>
      page([
        lotRecord({
          name: '  Example‮ \n Lot ',
          country_code: 'multi',
          variety_id: 'two words',
          process_id: null,
          roast_level: undefined,
          tasting_notes: ['', ' a\tb ', ...Array.from({ length: 40 }, () => 'c')],
          image_url: 'http://images.example/lot.jpg',
        }),
      ]),
    );
    const result = await client.listCoffeeLots({ cursor: 'start' });
    const lot = result.kind === 'page' ? result.items[0] : undefined;
    expect(lot).toMatchObject({
      name: 'Example Lot',
      countryCode: undefined,
      varietyId: undefined,
      processId: undefined,
      roastLevel: undefined,
      imageUrl: undefined,
    });
    expect(lot?.tastingNotes).toHaveLength(MAX_TASTING_NOTES);
    expect(lot?.tastingNotes[0]).toBe('a b');
  });

  it('cuts roaster text to the contract lengths and drops, not cuts, a long website', async () => {
    const result = await roasters(() =>
      page([roasterRecord({ name: 'n'.repeat(500), city: 'c'.repeat(500), website: `https://roaster.example/${'w'.repeat(300)}` })]),
    );
    const roaster = result.kind === 'page' ? result.items[0] : undefined;
    expect(roaster?.name).toHaveLength(ROASTER_NAME_MAX_CODE_POINTS);
    expect(roaster?.city).toHaveLength(ROASTER_CITY_MAX_CODE_POINTS);
    expect(roaster).toBeDefined();
    expect(roaster?.website).toBeUndefined();
  });

  it('the roaster limits are the contract maxLength', () => {
    const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as {
      components: { schemas: { Roaster: { properties: Record<string, { maxLength?: number }> } } };
    };
    const properties = contract.components.schemas.Roaster.properties;
    expect(properties.name?.maxLength).toBe(ROASTER_NAME_MAX_CODE_POINTS);
    expect(properties.city?.maxLength).toBe(ROASTER_CITY_MAX_CODE_POINTS);
    expect(properties.website?.maxLength).toBe(ROASTER_WEBSITE_MAX_CODE_POINTS);
  });
});

describe('failures', () => {
  it.each([301, 302, 307])('treats %i as an error and never follows it', async (status) => {
    const { client, calls } = setup(() => new Response(null, { status, headers: { location: 'https://elsewhere.example/' } }));
    await expect(client.listRoasters({ offset: 0 })).rejects.toMatchObject({ reason: 'redirect' });
    expect(calls).toHaveLength(1);
  });

  it('401 is unauthorized', async () => {
    expect(await reasonOf(() => json({ error: { code: 'invalid_key', message: 'no' } }, 401))).toBe('unauthorized');
  });

  it('403 access_withdrawn has its own error type', async () => {
    const error = await failureOf(roasters(() => json({ error: { code: 'access_withdrawn', message: 'gone' } }, 403)));
    expect(error).toBeInstanceOf(CoffeeDbAccessWithdrawnError);
  });

  it.each<[string, Respond]>([
    ['another code', () => json({ error: { code: 'plan_required', message: 'no' } }, 403)],
    ['no JSON', () => new Response('Forbidden', { status: 403 })],
  ])('403 with %s is only forbidden', async (_name, respond) => {
    expect(await reasonOf(respond)).toBe('forbidden');
  });

  it('names the refusal of a cursor walk', async () => {
    expect(await reasonOf(() => json({ error: { code: 'bulk_export_not_allowed', message: 'no' } }, 403))).toBe('bulk_export_not_allowed');
  });

  it.each([404, 500, 503])('%i is a status error', async (status) => {
    expect(await reasonOf(() => json({ data: [] }, status))).toBe('status');
  });

  const now = Date.parse('2026-12-04T10:00:00Z');
  it.each<[string, Record<string, string>, number | undefined]>([
    ['seconds', { 'retry-after': '1800' }, 1800],
    ['a date', { 'retry-after': 'Fri, 04 Dec 2026 10:05:00 GMT' }, 300],
    ['a past date', { 'retry-after': 'Fri, 04 Dec 2026 09:00:00 GMT' }, 0],
    ['nothing usable', { 'retry-after': 'soon' }, undefined],
    ['no header', {}, undefined],
  ])('429 with Retry-After as %s is a typed stop after one call', async (_name, headers, seconds) => {
    const { client, calls } = setup(() => json({ error: { code: 'rate_limited' } }, 429, { 'x-ratelimit-remaining': '0', ...headers }), {
      now: () => now,
    });
    expect(await client.listRoasters({ offset: 0 })).toStrictEqual({ kind: 'rate_limited', retryAfterSeconds: seconds, rateLimitRemaining: 0 });
    expect(calls).toHaveLength(1);
  });

  it('gives up on a fetch that never answers', async () => {
    expect(await reasonOf(() => new Promise<Response>(() => undefined), { timeoutMs: 20 })).toBe('timeout');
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
    ['a record of the wrong type', listOf(roasterRecord({ name: 7 }))],
    ['a record without a name after cleaning', listOf(roasterRecord(), roasterRecord({ name: ' ​ ' }))],
    ['an id that is no UUID', listOf(roasterRecord({ id: 'roaster-1' }))],
    ['a slug the CoffeeDB URL cannot hold', listOf(roasterRecord({ slug: 'a/b' }))],
    ['more than a page', listOf(...Array.from({ length: 201 }, () => roasterRecord()))],
  ])('refuses the whole page for %s', async (_name, body) => {
    expect(await reasonOf(() => raw(body))).toBe('malformed');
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

describe('the key is never logged', () => {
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
      () => page([roasterRecord()]),
      () => new Response(null, { status: 302 }),
      () => json({ error: { code: 'invalid_key', message: FAKE_KEY } }, 401),
      () => json({ error: { code: 'access_withdrawn', message: FAKE_KEY } }, 403),
      () => json({}, 429),
      () => raw(FAKE_KEY),
      () => Promise.reject(new TypeError(FAKE_KEY)),
    ];
    const errors: Error[] = [];
    for (const respond of responses) {
      await roasters(respond).catch((error: unknown) => errors.push(error as Error));
    }
    // The success and the 429 are results, the other five are errors.
    expect(errors).toHaveLength(5);
    expect(errors.map((error) => `${JSON.stringify(error)} ${error.stack ?? ''}`).join('\n')).not.toContain(FAKE_KEY);
    expect(written.join('\n')).not.toContain(FAKE_KEY);
  });
});
