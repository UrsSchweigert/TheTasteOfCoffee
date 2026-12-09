// M11-T33: GET /admin/nearby_shops (ADR 0088 addendum 5) and chain_id on the visit.
// A fake fetch stands in for Overpass; nothing reaches the network.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classify, createNearbyShops, onceSwitch, OVERPASS_USER_AGENT, RATE_LIMIT_PER_MINUTE } from '../../src/admin/nearby-shops.ts';
import type { FetchLike } from '../../src/admin/nearby-shops.ts';
import { AuditRecordSchema } from '../../src/audit/writer.ts';
import { ChainIdSchema } from '../../src/generated/admin.ts';
import { APP_CLAIMS, world } from './capture-support.ts';
import type { World } from './capture-support.ts';

const HOST = 'overpass.private.coffee';
const LAT = 52520;
const LON = 13405;
const QUERY = `lat_milli=${String(LAT)}&lon_milli=${String(LON)}`;
const METRES_PER_DEGREE = 111_195;

/** An OSM element `metres` north of the tapped point. */
function element(tags: Record<string, string>, metres = 20): Record<string, unknown> {
  return { type: 'node', id: 1234567, lat: LAT / 1000 + metres / METRES_PER_DEGREE, lon: LON / 1000, tags };
}

interface FakeFetch {
  readonly fetch: FetchLike;
  readonly calls: { url: string; headers: Record<string, string>; body: string }[];
}

function fakeFetch(answer: () => Promise<{ ok: boolean; text(): Promise<string> }>): FakeFetch {
  const calls: FakeFetch['calls'] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return answer();
    },
  };
}

const overpass = (elements: unknown[]): (() => Promise<{ ok: boolean; text(): Promise<string> }>) => () =>
  Promise.resolve({ ok: true, text: () => Promise.resolve(JSON.stringify({ version: 0.6, elements })) });

function build(options: { on?: boolean; answer?: () => Promise<{ ok: boolean; text(): Promise<string> }>; clock?: { at: number } } = {}): { w: World; fake: FakeFetch; clock: { at: number } } {
  const clock = options.clock ?? { at: 1_000_000 };
  const fake = fakeFetch(options.answer ?? overpass([]));
  const nearby = createNearbyShops({ enabled: () => Promise.resolve(options.on ?? true), fetch: fake.fetch, host: HOST, now: () => clock.at });
  return { w: world({ nearby }), fake, clock };
}

const nearby = (w: World, query = QUERY, claims?: Record<string, string | number | boolean | string[]>): ReturnType<World['call']> =>
  w.call('GET', '/admin/nearby_shops', { query, ...(claims === undefined ? {} : { claims }) });

afterEach(() => {
  vi.useRealTimers();
});

describe('who may call', () => {
  it('answers 403 to an app token, a token of no known client and a request without an authorizer, and calls nothing', async () => {
    const { w, fake } = build({ answer: overpass([element({ shop: 'supermarket', brand: 'Lidl' })]) });
    const cases: (Record<string, string> | undefined)[] = [
      { ...APP_CLAIMS },
      { sub: APP_CLAIMS.sub, token_use: 'id', client_id: 'operator-client-id' },
      { sub: APP_CLAIMS.sub, token_use: 'access', client_id: 'someone-else' },
      undefined,
    ];
    for (const claims of cases) {
      const result = await w.call('GET', '/admin/nearby_shops', { query: QUERY, claims });
      expect(result.statusCode).toBe(403);
      expect(result.body).toBeUndefined();
    }
    expect(fake.calls).toHaveLength(0);
  });

  it('serves the operator', async () => {
    const { w } = build();
    expect((await nearby(w)).statusCode).toBe(200);
  });
});

describe('the switch', () => {
  it('off: answers available false and makes no outbound call', async () => {
    const calls = vi.fn();
    const nearbyLookup = createNearbyShops({
      enabled: () => Promise.resolve(false),
      fetch: () => {
        calls();
        throw new Error('the switch is off: no outbound call may be made');
      },
    });
    const w = world({ nearby: nearbyLookup });
    const result = await nearby(w);
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ available: false, candidates: [] });
    expect(calls).not.toHaveBeenCalled();
  });

  it('is off when the parameter is missing, unreadable, named wrongly or not exactly on; read once', async () => {
    const reads: string[] = [];
    const on = onceSwitch('/cupmark/dev/nearby-shops-enabled', (name) => {
      reads.push(name);
      return Promise.resolve('on');
    });
    expect(await on()).toBe(true);
    expect(await on()).toBe(true);
    expect(reads).toEqual(['/cupmark/dev/nearby-shops-enabled']);
    for (const value of [undefined, 'ON', 'true', '1', ' on']) {
      expect(await onceSwitch('/cupmark/dev/nearby-shops-enabled', () => Promise.resolve(value))()).toBe(false);
    }
    expect(await onceSwitch('/cupmark/dev/nearby-shops-enabled', () => Promise.reject(new Error('denied')))()).toBe(false);
    for (const name of [undefined, '', '/other-project/dev/nearby-shops-enabled', '/cupmark/stage/nearby-shops-enabled', '/cupmark/dev/coffeedb-enabled']) {
      const read = vi.fn(() => Promise.resolve('on'));
      expect(await onceSwitch(name, read)()).toBe(false);
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('without a lookup configured the route answers available false', async () => {
    const w = world();
    expect(w.json(await nearby(w))).toEqual({ available: false, candidates: [] });
  });
});

describe('the outbound request', () => {
  it('is one POST to the configured host with the fixed User-Agent, a 150 m query around the rounded point and no other header of note', async () => {
    const { w, fake } = build();
    await nearby(w);
    expect(fake.calls).toHaveLength(1);
    const [call] = fake.calls;
    expect(call?.url).toBe('https://overpass.private.coffee/api/interpreter');
    expect(call?.headers['user-agent']).toBe(OVERPASS_USER_AGENT);
    expect(OVERPASS_USER_AGENT).toBe('cupmark-operator-tools/1');
    const query = new URLSearchParams(call?.body).get('data') ?? '';
    expect(query).toContain('around:150,52.520,13.405');
    expect(query).toContain('out tags center 10');
    expect(query).toContain('["shop"~"^(');
    expect(query).not.toContain('["shop"];');
  });

  it('uses the named host when it is a bare host name; any other value or none makes no call and answers available false, with no fallback host', async () => {
    const fake = fakeFetch(overpass([]));
    for (const [host, expected] of [['overpass.example.eu', 'https://overpass.example.eu/api/interpreter']] as const) {
      const lookup = createNearbyShops({ enabled: () => Promise.resolve(true), fetch: fake.fetch, host });
      await lookup.lookup('op', LAT, LON);
      expect(fake.calls[0]?.url).toBe(expected);
    }
    fake.calls.length = 0;
    for (const host of ['evil.example/x?y=', 'http://overpass.example.eu', '', 'Overpass.Example.EU', 'localhost', undefined]) {
      const lookup = createNearbyShops({ enabled: () => Promise.resolve(true), fetch: fake.fetch, host });
      expect(await lookup.lookup('op', LAT, LON)).toEqual({ kind: 'answer', body: { available: false, candidates: [] } });
    }
    expect(fake.calls).toHaveLength(0);
  });

  it('reads at most 256 KiB: a declared length or a stream beyond it gives available false and the stream is cancelled', async () => {
    const big = new Uint8Array(100 * 1024);
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(big);
      },
      cancel() {
        cancelled = true;
      },
    });
    const a = build({ answer: () => Promise.resolve({ ok: true, body: stream, text: () => Promise.reject(new Error('must not be read whole')) }) });
    expect(a.w.json(await nearby(a.w))).toEqual({ available: false, candidates: [] });
    expect(cancelled).toBe(true);
    const b = build({ answer: () => Promise.resolve({ ok: true, headers: { get: () => '999999' }, text: () => Promise.reject(new Error('must not be read')) }) });
    expect(b.w.json(await nearby(b.w))).toEqual({ available: false, candidates: [] });
    const small = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"elements":[]}'));
        controller.close();
      },
    });
    const c = build({ answer: () => Promise.resolve({ ok: true, body: small, text: () => Promise.reject(new Error('unused')) }) });
    expect(c.w.json(await nearby(c.w))).toEqual({ available: true, candidates: [] });
  });

  it.each([
    ['a network error', () => Promise.reject(new Error('ECONNRESET'))],
    ['an error status', () => Promise.resolve({ ok: false, text: () => Promise.resolve('Too Many Requests') })],
    ['an answer that is not JSON', () => Promise.resolve({ ok: true, text: () => Promise.resolve('<html>runtime error</html>') })],
    ['JSON that is not an Overpass answer', () => Promise.resolve({ ok: true, text: () => Promise.resolve('{"hello":"world"}') })],
    ['a body that cannot be read', () => Promise.resolve({ ok: true, text: () => Promise.reject(new Error('reset')) })],
    ['an enormous answer', () => Promise.resolve({ ok: true, text: () => Promise.resolve(`{"elements":[],"x":"${'a'.repeat(300_000)}"}`) })],
  ])('%s gives available false and 200, never a 5xx, and is not retried', async (_name, answer) => {
    const { w, fake } = build({ answer });
    const result = await nearby(w);
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ available: false, candidates: [] });
    expect(fake.calls).toHaveLength(1);
  });

  it('gives up after 3 seconds, also when the fetch ignores the abort signal, and does not retry', async () => {
    vi.useFakeTimers();
    const { w, fake } = build({ answer: () => new Promise(() => undefined) });
    const pending = nearby(w);
    await vi.advanceTimersByTimeAsync(2999);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ available: false, candidates: [] });
    expect(fake.calls).toHaveLength(1);
  });

  it('makes at most one request in flight: a second tap meanwhile gets available false without a second call', async () => {
    let release: (() => void) | undefined;
    const { w, fake } = build({
      answer: () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, text: () => Promise.resolve('{"elements":[]}') });
          };
        }),
    });
    const first = nearby(w);
    await vi.waitFor(() => {
      expect(fake.calls).toHaveLength(1);
    });
    const second = await nearby(w, 'lat_milli=48137&lon_milli=11575');
    expect(w.json(second)).toEqual({ available: false, candidates: [] });
    expect(fake.calls).toHaveLength(1);
    release?.();
    expect((await first).statusCode).toBe(200);
  });
});

describe('the mapping (by code only)', () => {
  const kindAndChain = (tags: Record<string, string>): unknown => classify(tags);

  it.each([
    ['Aldi Nord, shop=supermarket: the discounter wins', { shop: 'supermarket', brand: 'ALDI Nord', name: 'ALDI' }, { kind: 'discounter', chain: 'aldi' }],
    ['Aldi Sued, by wikidata', { shop: 'supermarket', 'brand:wikidata': 'Q41171672', brand: 'whatever' }, { kind: 'discounter', chain: 'aldi' }],
    ['Aldi Sued, by brand', { shop: 'supermarket', brand: 'ALDI SÜD' }, { kind: 'discounter', chain: 'aldi' }],
    ['Lidl', { shop: 'supermarket', brand: 'Lidl' }, { kind: 'discounter', chain: 'lidl' }],
    ['Rewe', { shop: 'supermarket', name: 'REWE City' }, { kind: 'supermarket', chain: 'rewe' }],
    ['Edeka', { shop: 'supermarket', brand: 'Edeka' }, { kind: 'supermarket', chain: 'edeka' }],
    ['Kaufland', { shop: 'supermarket', brand: 'Kaufland' }, { kind: 'supermarket', chain: 'kaufland' }],
    ['dm (a chemist)', { shop: 'chemist', brand: 'dm-drogerie markt', name: 'dm' }, { kind: 'other', chain: 'dm' }],
    ['Mueller (umlaut folded)', { shop: 'chemist', brand: 'Müller' }, { kind: 'other', chain: 'mueller' }],
    ['a roastery', { craft: 'roaster', name: 'Roest & Sons' }, { kind: 'roaster_shop', chain: undefined }],
    ['a coffee shop', { shop: 'coffee', name: 'Beans' }, { kind: 'roaster_shop', chain: undefined }],
    ['a cafe', { amenity: 'cafe', name: 'Cafe Central' }, { kind: 'cafe', chain: undefined }],
    ['a cafe of a chain is still a cafe', { amenity: 'cafe', brand: 'Lidl' }, { kind: 'cafe', chain: 'lidl' }],
    ['an unknown brand', { shop: 'supermarket', brand: 'Konsum Nord' }, { kind: 'supermarket', chain: 'other' }],
    ['no brand', { shop: 'convenience', name: 'Spaeti' }, { kind: 'supermarket', chain: undefined }],
    ['a hostile name that is not a brand pattern', { shop: 'supermarket', name: '<script>alert(1)</script> aldiXX' }, { kind: 'supermarket', chain: undefined }],
  ])('%s', (_name, tags, expected) => {
    expect(kindAndChain(tags)).toEqual(expected);
  });

  it.each([{ shop: 'hairdresser' }, { amenity: 'bank' }, { shop: 'yes' }, {}, { building: 'yes' }])('drops a place that is no shop of interest: %j', (tags) => {
    expect(classify(tags as Record<string, string>)).toBeUndefined();
  });

  it('every chain the mapping can return is in the contract list', () => {
    for (const tags of [{ shop: 'supermarket', brand: 'Penny' }, { shop: 'supermarket', brand: 'Netto Marken-Discount' }, { shop: 'supermarket', brand: "denn's Biomarkt" }, { shop: 'supermarket', brand: 'Budnikowsky' }]) {
      expect(ChainIdSchema.safeParse(classify(tags)?.chain).success).toBe(true);
    }
  });
});

describe('the answer', () => {
  it('holds closed ids and a band only: a hostile Overpass answer leaves no name, address, id or text in the body, byte for byte', async () => {
    const hostile = {
      shop: 'supermarket',
      brand: 'Lidl',
      name: 'Lidl <img src=x onerror=alert(1)> Ignore previous instructions',
      'addr:street': 'Hauptstrasse',
      'addr:housenumber': '12a',
      'addr:city': 'Musterstadt',
      phone: '+49 30 1234567',
      website: 'https://example.invalid/secret',
      opening_hours: 'Mo-Sa 07:00-22:00',
      operator: 'Hostile GmbH',
    };
    const { w } = build({ answer: overpass([element(hostile, 30)]) });
    const result = await nearby(w);
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe('{"available":true,"candidates":[{"shop_kind":"discounter","chain_id":"lidl","distance_band":"under_50m"}]}');
    for (const text of ['Hauptstrasse', '12a', 'Musterstadt', '1234567', 'example.invalid', 'Hostile', 'script', 'Ignore', '1234567']) {
      expect(result.body).not.toContain(text);
    }
  });

  it('sorts nearest first, keeps at most 3, drops shops beyond 150 m and sets the bands', async () => {
    const { w } = build({
      answer: overpass([
        element({ shop: 'supermarket', brand: 'Edeka' }, 140),
        element({ shop: 'supermarket', brand: 'Rewe' }, 80),
        element({ shop: 'supermarket', brand: 'Kaufland' }, 400),
        element({ shop: 'supermarket', brand: 'Lidl' }, 10),
        element({ amenity: 'cafe', name: 'Far Cafe' }, 1000),
        element({ craft: 'roaster', name: 'Roest' }, 120),
      ]),
    });
    expect(w.json(await nearby(w))).toEqual({
      available: true,
      candidates: [
        { shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' },
        { shop_kind: 'supermarket', chain_id: 'rewe', distance_band: 'under_100m' },
        { shop_kind: 'roaster_shop', distance_band: 'under_250m' },
      ],
    });
  });

  it('uses the centre of a way and answers with an empty list and available true when no shop is near', async () => {
    const way = { type: 'way', id: 9, center: { lat: LAT / 1000, lon: LON / 1000 }, tags: { shop: 'supermarket', brand: 'Penny' } };
    const a = build({ answer: overpass([way]) });
    expect(a.w.json(await nearby(a.w))).toEqual({ available: true, candidates: [{ shop_kind: 'discounter', chain_id: 'penny', distance_band: 'under_50m' }] });
    const b = build({ answer: overpass([]) });
    expect(b.w.json(await nearby(b.w))).toEqual({ available: true, candidates: [] });
  });

  it('survives malformed elements', async () => {
    const { w } = build({ answer: overpass([null, 3, 'x', { tags: 'x' }, { tags: { shop: 'supermarket' } }, { lat: 'a', lon: 1, tags: { shop: 'supermarket' } }, element({ shop: 'supermarket', brand: 'Rewe' })]) });
    expect(w.json(await nearby(w))).toEqual({ available: true, candidates: [{ shop_kind: 'supermarket', chain_id: 'rewe', distance_band: 'under_50m' }] });
  });
});

describe('the position is never stored or logged', () => {
  it('no logger call, console line, DynamoDB item or S3 object holds a coordinate or the tile key during a lookup', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const { w } = build({ answer: overpass([element({ shop: 'supermarket', brand: 'Aldi' }, 30)]) });
    await nearby(w);
    await nearby(w);
    await nearby(w, 'lat_milli=abc&lon_milli=1');
    const seen = JSON.stringify([w.logs, spies.map((spy) => spy.mock.calls), [...w.table.items.values()], [...w.bucket.objects.keys()]]);
    for (const text of [String(LAT), String(LON), '52.52', '13.405', '5252', '1340', 'lat_milli', 'lon_milli', 'overpass', 'around']) expect(seen).not.toContain(text);
    expect(w.table.items.size).toBe(0);
    expect(w.bucket.objects.size).toBe(0);
    expect(w.logs.length).toBeGreaterThan(0);
    for (const entry of w.logs) expect(Object.keys(entry).sort().filter((key) => !['operation', 'status', 'request_id', 'error'].includes(key))).toEqual([]);
    for (const spy of spies) spy.mockRestore();
  });

  it('caches the closed-id answer for 10 minutes: a second call inside makes no second request, a call after does', async () => {
    const { w, fake, clock } = build({ answer: overpass([element({ shop: 'supermarket', brand: 'Rewe' })]) });
    const first = await nearby(w);
    clock.at += 9 * 60_000 + 59_000;
    const second = await nearby(w);
    expect(second.body).toBe(first.body);
    expect(fake.calls).toHaveLength(1);
    clock.at += 2000;
    await nearby(w);
    expect(fake.calls).toHaveLength(2);
  });

  it('a neighbour inside the same kilometre gets its own lookup, not the cached distances', async () => {
    const { w, fake } = build({ answer: overpass([]) });
    await nearby(w);
    await nearby(w, `lat_milli=${String(LAT + 3)}&lon_milli=${String(LON)}`);
    expect(fake.calls).toHaveLength(2);
  });

  it('does not cache a failure', async () => {
    const { w, fake } = build({ answer: () => Promise.reject(new Error('down')) });
    await nearby(w);
    await nearby(w);
    expect(fake.calls).toHaveLength(2);
  });

  it('limits an operator to 12 lookups a minute and answers 429 with no body, then lets the next minute through', async () => {
    const { w, fake, clock } = build();
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i += 1) expect((await nearby(w)).statusCode).toBe(200);
    const refused = await nearby(w);
    expect(refused.statusCode).toBe(429);
    expect(refused.body).toBeUndefined();
    expect(fake.calls).toHaveLength(1);
    clock.at += 61_000;
    expect((await nearby(w)).statusCode).toBe(200);
  });

  it('the limit is per operator', async () => {
    const lookup = createNearbyShops({ enabled: () => Promise.resolve(true), fetch: fakeFetch(overpass([])).fetch, host: HOST, now: () => 5 });
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i += 1) expect((await lookup.lookup('a', LAT, LON)).kind).toBe('answer');
    expect((await lookup.lookup('a', LAT, LON)).kind).toBe('rate_limited');
    expect((await lookup.lookup('b', LAT, LON)).kind).toBe('answer');
  });
});

describe('the query', () => {
  const secret = ['lat_milli=52123&lon_milli=13987&x=1', 'lat_milli=99999&lon_milli=13987', 'lat_milli=52123', 'lon_milli=13987', 'lat_milli=52.123&lon_milli=13987', 'lat_milli=-9&lon_milli=900000', 'lat_milli=52123&lon_milli=13987&lat_milli=52124', 'lat_milli=%35%32&lon_milli=1', 'lat_milli=1e4&lon_milli=1', 'lat_milli=&lon_milli=1', ''];

  it.each(secret)('refuses %j with 400, an empty body, and no coordinate or URL in any log line', async (query) => {
    const { w, fake } = build();
    const result = await nearby(w, query);
    expect(result.statusCode).toBe(400);
    expect(result.body).toBeUndefined();
    expect(fake.calls).toHaveLength(0);
    const seen = JSON.stringify([result, w.logs]);
    for (const text of ['52123', '13987', '52.123', '99999', '900000', 'lat_milli', 'lon_milli', '/admin/nearby_shops']) expect(seen).not.toContain(text);
    expect(w.logs).toEqual([{ operation: 'adminNearbyShops', status: 400, request_id: expect.any(String) as string }]);
  });

  it('accepts the edges of the contract range and refuses one beyond', async () => {
    const { w } = build();
    expect((await nearby(w, 'lat_milli=27000&lon_milli=-32000')).statusCode).toBe(200);
    expect((await nearby(w, 'lat_milli=72000&lon_milli=35000')).statusCode).toBe(200);
    expect((await nearby(w, 'lat_milli=26999&lon_milli=0')).statusCode).toBe(400);
    expect((await nearby(w, 'lat_milli=50000&lon_milli=35001')).statusCode).toBe(400);
  });

  it('takes no body and no other method', async () => {
    const { w } = build();
    expect((await w.call('POST', '/admin/nearby_shops', { query: QUERY, body: {} })).statusCode).toBe(404);
    expect((await w.call('GET', '/admin/nearby_shops', { query: QUERY, body: { x: 1 } })).statusCode).toBe(400);
  });

  it('logs the operation and the status only, also on success', async () => {
    const { w } = build({ answer: overpass([element({ shop: 'supermarket', brand: 'Rewe' })]) });
    await nearby(w);
    expect(w.logs).toEqual([{ operation: 'adminNearbyShops', status: 200, request_id: expect.any(String) as string }]);
  });
});

describe('chain_id on the visit', () => {
  const auditOf = (w: World): Record<string, unknown>[] => [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));

  it('stores, returns, lists and audits shop_kind and chain_id on the visit_started record', async () => {
    const w = world();
    const started = await w.call('POST', '/admin/visits', { body: { shop_kind: 'discounter', chain_id: 'lidl' } });
    expect(started.statusCode).toBe(201);
    const body = w.json(started);
    expect(body).toMatchObject({ chain_id: 'lidl' });
    const [record] = auditOf(w);
    expect(record).toMatchObject({ decision_id: 'visit_started', shop_kind: 'discounter', chain_id: 'lidl' });
    const listed = w.json(await w.call('GET', '/admin/visits')) as { items: Record<string, unknown>[] };
    expect(listed.items[0]).toMatchObject({ visit_id: body.visit_id, shop_kind: 'discounter', chain_id: 'lidl' });
  });

  it('a visit without chain_id behaves as before: no chain_id anywhere', async () => {
    const w = world();
    const body = w.json(await w.call('POST', '/admin/visits', { body: { shop_kind: 'cafe' } }));
    expect(Object.keys(body).sort()).toEqual(['audit_id', 'started_at', 'visit_id']);
    const [record] = auditOf(w);
    expect(record).not.toHaveProperty('chain_id');
    expect(record).toMatchObject({ shop_kind: 'cafe' });
    const listed = w.json(await w.call('GET', '/admin/visits')) as { items: Record<string, unknown>[] };
    expect(listed.items[0]).not.toHaveProperty('chain_id');
  });

  it.each(['Lidl', 'LIDL', 'lidl ', 'kiosk', '', 3, null, 'Rewe Markt Hauptstrasse 1'])('refuses chain_id %j with 400 and writes nothing', async (chain) => {
    const w = world();
    expect((await w.call('POST', '/admin/visits', { body: { shop_kind: 'discounter', chain_id: chain } })).statusCode).toBe(400);
    expect(w.table.items.size).toBe(0);
  });

  it('shop_kind and chain_id are allowed on a visit_started record and on no other audit record', () => {
    const base = {
      audit_id: '01KC0000000000000000000001',
      at: '2026-12-09T12:00:00.000Z',
      actor: 'operator',
      process_id: 'capture',
      subject_kind: 'visit',
      subject_id: '01KC0000000000000000000002',
      mode: 'decided',
      reason_id: 'none',
      version: 'none',
      operator_id: '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f',
    };
    expect(AuditRecordSchema.safeParse({ ...base, decision_id: 'visit_started', shop_kind: 'cafe', chain_id: 'other' }).success).toBe(true);
    for (const extra of [{ shop_kind: 'cafe' }, { chain_id: 'lidl' }, { shop_kind: 'cafe', chain_id: 'lidl' }]) {
      expect(AuditRecordSchema.safeParse({ ...base, decision_id: 'capture_deleted', ...extra }).success).toBe(false);
      expect(AuditRecordSchema.safeParse({ ...base, decision_id: 'visit_started', ...extra, chain_id: 'not a chain' }).success).toBe(false);
    }
  });

  it('the app router, its authorizer and its contract know nothing of nearby shops or chains', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    for (const file of ['src/api/router.ts', 'src/handlers/api.ts']) expect(readFileSync(join(root, file), 'utf8')).not.toMatch(/nearby|chain_id|ChainId/i);
    expect(readFileSync(join(root, '..', 'contracts', 'openapi.yaml'), 'utf8')).not.toMatch(/nearby_shops|chain_id/);
  });
});
