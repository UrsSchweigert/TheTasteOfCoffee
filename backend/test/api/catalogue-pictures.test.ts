// The pictures of CoffeeDB coffees, end to end through the router (M7-T93;
// ADR 0072 option A2): a coffee list that names `image_id` when pictures are
// on, and GET /catalogue_pictures/{image_id} that fetches, shrinks, keeps and
// serves. Real lookup service, real tile maker, real picture service and
// store over the in-memory condition table; a fake CoffeeDB, a fake source for
// the pictures and a fake bucket. Nothing reaches the network or AWS.
import { describe, expect, it } from 'vitest';
import { CATALOGUE_PICTURE_HEADERS } from '../../src/api/catalogue-pictures.ts';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { catalogueCoffeeId, countryId, pictureId, roasterId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, createCoffeeDbLookup } from '../../src/coffeedb/lookup.ts';
import { CatalogueCoffeeDetailSchema, CatalogueCoffeePageSchema } from '../../src/generated/contract.ts';
import type { CatalogueCoffee } from '../../src/generated/contract.ts';
import type { PictureFetchResult } from '../../src/pictures/fetcher.ts';
import { createPictureService } from '../../src/pictures/service.ts';
import type { PictureCopy, PictureStorage } from '../../src/pictures/store.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { WriteConflictError } from '../../src/repository/errors.ts';
import { COFFEE_ID, FAKE_KEY, OTHER_COFFEE_ID, ROASTER_SLUG, coffeeRecord, roasterRecord } from '../coffeedb/fixtures.ts';
import { contains } from '../images/jpeg-fixtures.ts';
import { busyPixels, jpegOf, withCameraMetadata } from '../pictures/picture-fixtures.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, entitled, harness } from './helpers.ts';
import type { Response as ApiResponse } from './helpers.ts';

const T0 = Date.parse('2026-12-07T10:20:30.000Z');
const HOUR = 3600 * 1000;
const ROASTER = roasterId(ROASTER_SLUG);
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ADDRESS = 'https://images.example/coffee.jpg';
const OTHER_ADDRESS = 'https://shop.example/pictures/other.jpg?v=3';
const IMAGE_ID = pictureId(ADDRESS);
const OTHER_IMAGE_ID = pictureId(new URL(OTHER_ADDRESS).href);
const UNKNOWN_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const CAMERA_JPEG = withCameraMetadata(jpegOf(busyPixels(900, 600)));

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '900' } });
const page = (data: unknown[]): Response => json({ data, pagination: { has_more: false } });

class Bucket implements PictureStorage {
  public readonly copies = new Map<string, PictureCopy>();
  public readonly puts: string[] = [];
  readonly #clock: { now: number };
  public constructor(clock: { now: number }) {
    this.#clock = clock;
  }
  public get(imageId: string): Promise<PictureCopy | undefined> {
    return Promise.resolve(this.copies.get(imageId));
  }
  public put(imageId: string, jpeg: Uint8Array): Promise<void> {
    this.puts.push(imageId);
    this.copies.set(imageId, { bytes: jpeg, storedAt: new Date(this.#clock.now) });
    return Promise.resolve();
  }
}

interface Rig {
  readonly h: ReturnType<typeof harness>;
  readonly table: ConditionTable;
  readonly coffeeStore: CoffeeDbStore;
  readonly clock: { now: number };
  readonly bucket: Bucket;
  readonly pictureFetches: string[];
  readonly coffeeDbCalls: URL[];
  readonly state: { pictures: boolean; coffeeRecords: Record<string, unknown>[]; pictureAnswer: PictureFetchResult };
}

function rig(options: { dailyCap?: number; retryDelayMs?: (retry: number) => number } = {}): Rig {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const coffeeDbCalls: URL[] = [];
  const pictureFetches: string[] = [];
  const state: Rig['state'] = {
    pictures: true,
    coffeeRecords: [
      coffeeRecord({ roaster_slug: undefined, name: 'Zebra Lot' }),
      coffeeRecord({ id: OTHER_COFFEE_ID, roaster_slug: undefined, name: 'Éclair Lot', image_url: OTHER_ADDRESS }),
    ],
    pictureAnswer: { kind: 'ok', bytes: CAMERA_JPEG },
  };
  const coffeeStore = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    coffeeDbCalls.push(url);
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/countries') return Promise.resolve(page([{ iso_code: 'DE', name: 'Exampleland' }]));
    if (path === '/roasters') return Promise.resolve(page([roasterRecord()]));
    if (path === `/roasters/${ROASTER_SLUG}/coffee-lots`) return Promise.resolve(page(state.coffeeRecords));
    const coffee = state.coffeeRecords.find((record) => path === `/coffee-lots/${String(record.id)}`);
    return Promise.resolve(coffee === undefined ? json({ error: { code: 'not_found' } }, 404) : json({ data: coffee }));
  };
  const lookup = createCoffeeDbLookup({
    store: coffeeStore,
    switchOn: () => Promise.resolve(true),
    apiKey: () => Promise.resolve(FAKE_KEY),
    fetch,
    now: () => clock.now,
    log: () => undefined,
    limits: DEFAULT_LIMITS,
  });
  const bucket = new Bucket(clock);
  const pictures = createPictureService({
    switchOn: () => Promise.resolve(state.pictures),
    store: coffeeStore,
    storage: bucket,
    fetch: (address) => {
      pictureFetches.push(address);
      return Promise.resolve(state.pictureAnswer);
    },
    now: () => clock.now,
    ...(options.dailyCap === undefined ? {} : { dailyCap: options.dailyCap }),
  });
  const h = harness({
    store: entitled(new FakeStore()),
    coffeeDb: { lookup, kept: coffeeStore, picturesOn: () => pictures.enabled() },
    pictures,
    now: () => new Date(clock.now),
    retryDelayMs: options.retryDelayMs ?? (() => 0),
  });
  return { h, table, clock, bucket, pictureFetches, coffeeDbCalls, state, coffeeStore };
}

async function coffees(r: Rig): Promise<CatalogueCoffee[]> {
  // The way back to the roaster, as a roaster list leaves it (cached for the day, so a repeat costs no call).
  expect((await r.h.call('GET', '/roasters', { query: `country_id=${countryId('de')}` })).status).toBe(200);
  const response = await r.h.call('GET', `/roasters/${ROASTER}/coffees`);
  expect(response.status).toBe(200);
  return CatalogueCoffeePageSchema.parse(response.body).items;
}

function text(response: ApiResponse): string {
  return response.result.body ?? '';
}

describe('image_id on a coffee', () => {
  it('is there when pictures are on: ours, derived from the address, never the address', async () => {
    const r = rig();
    const items = await coffees(r);
    expect(items.map((item) => item.name)).toEqual(['Éclair Lot', 'Zebra Lot']);
    expect(items.map((item) => item.image_id)).toEqual([OTHER_IMAGE_ID, IMAGE_ID]);
    const answered = JSON.stringify((await r.h.call('GET', `/roasters/${ROASTER}/coffees`)).body);
    for (const secret of ['images.example', 'shop.example', 'coffee.jpg', 'other.jpg', 'image_url', 'imageUrl']) expect(answered).not.toContain(secret);
  });

  it('is on the coffee read too, and the same id', async () => {
    const r = rig();
    await coffees(r);
    const response = await r.h.call('GET', `/catalogue_coffees/${COFFEE}`);
    expect(response.status).toBe(200);
    expect(CatalogueCoffeeDetailSchema.parse(response.body).image_id).toBe(IMAGE_ID);
  });

  it('is the same id every time, from the cache and from a fresh read (stable)', async () => {
    const r = rig();
    const first = (await coffees(r)).map((item) => item.image_id);
    expect((await coffees(r)).map((item) => item.image_id)).toEqual(first);
    r.clock.now = T0 + 25 * HOUR;
    expect((await coffees(r)).map((item) => item.image_id)).toEqual(first);
    // A new address is a new picture.
    r.clock.now = T0 + 50 * HOUR;
    r.state.coffeeRecords = [coffeeRecord({ roaster_slug: undefined, image_url: 'https://images.example/new.jpg' })];
    expect((await coffees(r)).map((item) => item.image_id)).toEqual([pictureId('https://images.example/new.jpg')]);
  });

  it('is left out when the coffee has no picture or its address is not usable', async () => {
    const r = rig();
    r.state.coffeeRecords = [
      coffeeRecord({ roaster_slug: undefined, name: 'A', image_url: null }),
      coffeeRecord({ id: OTHER_COFFEE_ID, roaster_slug: undefined, name: 'B', image_url: 'http://insecure.example/a.jpg' }),
      coffeeRecord({ id: '00000000-0000-4000-8000-000000000009', roaster_slug: undefined, name: 'C', image_url: 'https://user:pw@shop.example/a.jpg' }),
      coffeeRecord({ id: '00000000-0000-4000-8000-00000000000a', roaster_slug: undefined, name: 'D', image_url: 'https://10.0.0.1/a.jpg' }),
      coffeeRecord({ id: '00000000-0000-4000-8000-00000000000b', roaster_slug: undefined, name: 'E', image_url: `https://shop.example/${'a'.repeat(600)}.jpg` }),
      coffeeRecord({ id: '00000000-0000-4000-8000-00000000000c', roaster_slug: undefined, name: 'F' }),
    ];
    r.state.coffeeRecords = r.state.coffeeRecords.map((record, index) => (index === 5 ? { ...record, image_url: undefined } : record));
    const items = await coffees(r);
    expect(items).toHaveLength(6);
    expect(items.every((item) => item.image_id === undefined)).toBe(true);
  });

  it('is left out of every answer when the switch is off, and the route answers 404', async () => {
    const r = rig();
    r.state.pictures = false;
    const items = await coffees(r);
    expect(items.every((item) => item.image_id === undefined)).toBe(true);
    expect(text(await r.h.call('GET', `/catalogue_coffees/${COFFEE}`))).not.toContain('image_id');
    expect(text(await r.h.call('GET', `/roasters/${ROASTER}/coffees`))).not.toContain('image_id');
    // Even a known id is "no picture" now.
    r.state.pictures = true;
    await coffees(r);
    r.state.pictures = false;
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(response.status).toBe(404);
    expect(response.result.body).toBeUndefined();
    expect(r.pictureFetches).toEqual([]);
    expect(r.bucket.puts).toEqual([]);
  });

  it('comes back when the switch is turned on, with no new CoffeeDB call (the cache holds the address)', async () => {
    const r = rig();
    r.state.pictures = false;
    await coffees(r);
    const calls = r.coffeeDbCalls.length;
    r.state.pictures = true;
    expect((await coffees(r)).map((item) => item.image_id)).toEqual([OTHER_IMAGE_ID, IMAGE_ID]);
    expect(r.coffeeDbCalls).toHaveLength(calls);
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
  });

  it('keeps a cached page of 200 coffees with the longest addresses under the 400 KB item limit', async () => {
    const r = rig();
    r.state.coffeeRecords = Array.from({ length: 200 }, (_, n) =>
      coffeeRecord({ id: `00000000-0000-4000-8000-${String(n + 100).padStart(12, '0')}`, roaster_slug: undefined, name: `Coffee ${String(n).padStart(3, '0')} ${'x'.repeat(130)}`, image_url: `https://shop.example/${String(n).padStart(3, '0')}-${'a'.repeat(400)}.jpg` }),
    );
    await coffees(r);
    const cached = r.table.get(`CDB#ROASTER#${ROASTER}`, 'OFFERED#0000');
    expect(cached).toBeDefined();
    expect(JSON.stringify(cached).length).toBeLessThan(400 * 1024);
  });
});

describe('GET /catalogue_pictures/{image_id}', () => {
  it('fetches the picture once, serves a small JPEG with no metadata, and then serves the copy', async () => {
    const r = rig();
    await coffees(r);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(response.status).toBe(200);
    expect(response.result.isBase64Encoded).toBe(true);
    expect(response.result.headers).toStrictEqual({ ...CATALOGUE_PICTURE_HEADERS });
    const bytes = Buffer.from(response.result.body ?? '', 'base64');
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(bytes.byteLength).toBeLessThan(40 * 1024);
    expect(contains(CAMERA_JPEG, 'CAM-SECRET-123')).toBe(true);
    for (const secret of ['CAM-SECRET-123', 'GPSLatitude', 'XMP-AUTHOR', 'COMMENT-SECRET', 'Exif']) expect(contains(bytes, secret)).toBe(false);
    expect(r.pictureFetches).toEqual([ADDRESS]);
    expect(r.bucket.puts).toEqual([IMAGE_ID]);

    const again = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`, { sub: BOB_SUB });
    expect(again.status).toBe(200);
    expect(again.result.body).toBe(response.result.body);
    expect(r.pictureFetches).toHaveLength(1);
    expect(r.bucket.puts).toHaveLength(1);
  });

  it('fetches only the address the server holds for the id, and an address with a query as normalised', async () => {
    const r = rig();
    await coffees(r);
    await r.h.call('GET', `/catalogue_pictures/${OTHER_IMAGE_ID}`);
    expect(r.pictureFetches).toEqual([OTHER_ADDRESS]);
  });

  it('404 for an id nobody listed, and for a bad id 400, with no fetch', async () => {
    const r = rig();
    await coffees(r);
    expect((await r.h.call('GET', `/catalogue_pictures/${UNKNOWN_ID}`)).status).toBe(404);
    for (const bad of ['abc', 'https%3A%2F%2Fimages.example%2Fcoffee.jpg', IMAGE_ID.toLowerCase(), `${IMAGE_ID}x`]) {
      expect((await r.h.call('GET', `/catalogue_pictures/${bad}`)).status).toBe(400);
    }
    expect(r.pictureFetches).toEqual([]);
  });

  it('404 when the record\'s 24-hour cache has run out, even with a copy in the bucket; 200 again after the list is read anew', async () => {
    const r = rig();
    await coffees(r);
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
    r.clock.now = T0 + 24 * HOUR - 1000;
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
    r.clock.now = T0 + 24 * HOUR;
    const expired = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(expired.status).toBe(404);
    expect(expired.result.body).toBeUndefined();
    expect(r.bucket.copies.has(IMAGE_ID)).toBe(true);
    // The list is read again (a new CoffeeDB read): the picture is made anew, not served from the old copy.
    await coffees(r);
    const fetchesBefore = r.pictureFetches.length;
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
    expect(r.pictureFetches.length).toBe(fetchesBefore + 1);
  });

  it('503 with no body when the picture cannot be fetched or is no picture; nothing kept, and no address anywhere', async () => {
    const r = rig();
    await coffees(r);
    r.state.pictureAnswer = { kind: 'failed', reason: 'blocked_address' };
    const blocked = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(blocked.status).toBe(503);
    expect(blocked.result.body).toBeUndefined();
    r.state.pictureAnswer = { kind: 'ok', bytes: Uint8Array.from(Buffer.from('<html>login required</html>')) };
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(503);
    expect(r.bucket.puts).toEqual([]);
    expect(r.h.logs.filter((entry) => entry.operation === 'getCataloguePicture').map((entry) => [entry.status, entry.error, entry.reason])).toEqual([
      [503, 'PictureUnavailable', 'fetch_blocked_address'],
      [503, 'PictureUnavailable', 'image_not_image'],
    ]);
    expect(JSON.stringify(r.h.logs)).not.toMatch(/images\.example|shop\.example|coffee\.jpg/);
  });

  it('429 over the caller\'s own daily picture cap, with Retry-After to the next UTC midnight; other callers are not affected', async () => {
    const r = rig({ dailyCap: 1 });
    await coffees(r);
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
    const over = await r.h.call('GET', `/catalogue_pictures/${OTHER_IMAGE_ID}`);
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();
    expect(over.result.headers).toStrictEqual({ 'retry-after': String(Math.ceil((Date.parse('2026-12-08T00:00:00.000Z') - T0) / 1000)) });
    expect((await r.h.call('GET', `/catalogue_pictures/${OTHER_IMAGE_ID}`, { sub: BOB_SUB })).status).toBe(200);
    // A copy that exists is served to the capped caller: only fetches count.
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(200);
    // The cap is its own count in the caller's partition, not the CoffeeDB lookups'.
    expect(r.table.get(`USER#${ALICE_SUB}`, 'PICTURE_DAILY#2026-12-07')?.pictures).toBe(1);
    expect(r.table.get(`USER#${ALICE_SUB}`, 'CDB_LOOKUPS#2026-12-07')?.lookups).toBeGreaterThan(0);
    expect(r.h.logs.at(-3)).toMatchObject({ status: 429, error: 'PictureCapReached' });
  });

  it('repeats a picture counter write that raced another, and serves the picture', async () => {
    const r = rig();
    await coffees(r);
    const original = r.coffeeStore.reservePicture.bind(r.coffeeStore);
    let conflicts = 2;
    r.coffeeStore.reservePicture = (...args: Parameters<CoffeeDbStore['reservePicture']>) =>
      conflicts-- > 0 ? Promise.reject(new WriteConflictError('raced')) : original(...args);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(response.status).toBe(200);
    expect(r.pictureFetches).toEqual([ADDRESS]);
    expect(r.table.get(`USER#${ALICE_SUB}`, 'PICTURE_DAILY#2026-12-07')?.pictures).toBe(1);
  });

  it('answers 503, never 500, when the picture counter write keeps racing, and counts nothing', async () => {
    const delays: number[] = [];
    const r = rig({ retryDelayMs: (retry) => (delays.push(retry), 0) });
    await coffees(r);
    let calls = 0;
    r.coffeeStore.reservePicture = (() => {
      calls += 1;
      return Promise.reject(new WriteConflictError('raced'));
    });
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    expect(response.status).toBe(503);
    expect(response.result.body).toBeUndefined();
    expect(calls).toBe(3);
    expect(delays).toEqual([1, 2]);
    expect(r.pictureFetches).toEqual([]);
    expect(r.h.logs.at(-1)).toMatchObject({ operation: 'getCataloguePicture', status: 503, error: 'WriteConflictError' });
  });

  it('picture fetches never use the CoffeeDB budget or lookups', async () => {
    const r = rig();
    await coffees(r);
    const lookups = r.table.get(`USER#${ALICE_SUB}`, 'CDB_LOOKUPS#2026-12-07')?.lookups;
    const budget = r.table.keys('CDB#LIMIT').map((key) => r.table.items.get(key)?.calls);
    await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`);
    await r.h.call('GET', `/catalogue_pictures/${OTHER_IMAGE_ID}`);
    expect(r.table.get(`USER#${ALICE_SUB}`, 'CDB_LOOKUPS#2026-12-07')?.lookups).toBe(lookups);
    expect(r.table.keys('CDB#LIMIT').map((key) => r.table.items.get(key)?.calls)).toEqual(budget);
  });

  it('is behind the token: 401 without one, before anything is read or fetched', async () => {
    const r = rig();
    await coffees(r);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`, { sub: null });
    expect(response.status).toBe(401);
    expect(r.pictureFetches).toEqual([]);
  });

  it('a query or a body is 400 before anything is read', async () => {
    const r = rig();
    await coffees(r);
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`, { query: 'url=https://images.example/x.jpg' })).status).toBe(400);
    expect((await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`, { body: '{}' })).status).toBe(400);
    expect(r.pictureFetches).toEqual([]);
  });

  it('the user comes from the token: the count is under the token\'s subject, not anything sent', async () => {
    const r = rig();
    await coffees(r);
    await r.h.call('GET', `/catalogue_pictures/${IMAGE_ID}`, { sub: BOB_SUB, headers: { 'x-user-id': ALICE_SUB } });
    expect(r.table.get(`USER#${BOB_SUB}`, 'PICTURE_DAILY#2026-12-07')?.pictures).toBe(1);
    expect(r.table.get(`USER#${ALICE_SUB}`, 'PICTURE_DAILY#2026-12-07')).toBeUndefined();
  });

  it('without a picture service the route is 404', async () => {
    const h = harness({});
    expect((await h.call('GET', `/catalogue_pictures/${IMAGE_ID}`)).status).toBe(404);
  });
});
