// The bags on the reading side (ADR 0122 points 4 and 5): GET /deals, GET
// /deals/pictures/{image_id}, GET /go/awinp_<id> and what POST /placement_events
// does not count. Made-up products, a fake clock, the real bag store on a fake
// table and the real picture reader on a fake bucket.
import type { S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OffersDependencies } from '../../src/api/offers.ts';
import type { PlacementStore } from '../../src/api/placement-events.ts';
import { awinLink } from '../../src/awin/deal.ts';
import type { AwinDeal } from '../../src/awin/deal.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import { DealsSchema } from '../../src/generated/contract.ts';
import { awinPictureReader, MAX_AWIN_PICTURE_BYTES } from '../../src/images/awin-picture-reader.ts';
import { AwinBagStore } from '../../src/repository/awin-bag-store.ts';
import type { AwinBag } from '../../src/repository/awin-bag-store.ts';
import { ALICE_SUB, harness } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { ADDRESS, item, MERCHANTS, PUBLISHER_ID } from '../awin/fixtures.ts';

const NOW = new Date('2027-01-10T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DEAL = 'awin_1000001';
const OTHER_DEAL = 'awin_2000002';
const ANONYMOUS: RequestOptions = { sub: null };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);

const imageId = (n: number): string => `01HZZZZZZZZZZZZZZZZZZZZZ${String(n).padStart(2, '0')}`;

function bag(n: number, dealId = DEAL, link = awinLink(16916, PUBLISHER_ID, `${ADDRESS}?p=${String(n)}`)): AwinBag {
  return {
    placementId: `awinp_${String(n)}`,
    dealId,
    productName: `Synthetic Blend ${String(n)}`,
    brand: 'Madeup',
    imageId: imageId(n),
    imageSource: `https://pictures.example.org/${String(n)}.jpg`,
    link,
  };
}

const deals: readonly AwinDeal[] = checkPromotions([item(), item({ promotionId: 2000002 })], {
  merchants: MERCHANTS,
  publisherId: PUBLISHER_ID,
  now: new Date('2026-01-01T00:00:00.000Z'),
}).deals;

/** A table that holds the one bag item; `raw` replaces it with anything. */
function table(): { client: DynamoDBDocumentClient; item: { raw: unknown; fails: boolean; reads: number } } {
  const state = { raw: undefined as unknown, fails: false, reads: 0 };
  const send = (command: { constructor: { name: string }; input: { Item?: unknown } }): Promise<unknown> => {
    if (command.constructor.name === 'PutCommand') {
      state.raw = command.input.Item;
      return Promise.resolve({});
    }
    state.reads += 1;
    return state.fails ? Promise.reject(new Error('SYNTHETIC store message')) : Promise.resolve({ Item: state.raw });
  };
  return { client: { send } as unknown as DynamoDBDocumentClient, item: state };
}

interface Setup {
  readonly bags?: readonly AwinBag[];
  readonly age?: number;
  readonly pictures?: boolean;
}

async function setup({ bags = [bag(1), bag(2), bag(3, OTHER_DEAL)], age = HOUR, pictures = true }: Setup = {}) {
  const fake = table();
  const store = new AwinBagStore({ client: fake.client, tableName: 'cupmark-test' });
  await store.write({ scannedAt: new Date(NOW.getTime() - age), bags, retiredImageIds: [] });
  const world = { on: true, removed: new Set<string>(), counted: [] as [string, number][], events: [] as string[], keys: [] as string[], objects: new Map(bags.map((entry) => [`deals/${entry.imageId}.jpg`, JPEG])) };
  const s3 = {
    send: (command: { input: { Key: string } }): Promise<unknown> => {
      world.keys.push(command.input.Key);
      const bytes = world.objects.get(command.input.Key);
      if (bytes === undefined) return Promise.reject(Object.assign(new Error('SYNTHETIC'), { name: 'AccessDenied' }));
      return Promise.resolve({ ContentLength: bytes.byteLength, Body: { transformToByteArray: () => Promise.resolve(bytes) } });
    },
  } as unknown as Pick<S3Client, 'send'>;
  const reader = awinPictureReader('cupmark-dev-photos-000000000000', s3);
  const offers: OffersDependencies = {
    switchOn: () => Promise.resolve(world.on),
    deals: {
      readScan: () => Promise.resolve({ scannedAt: new Date(NOW.getTime() - HOUR), deals: [...deals], repaired: 0, dropped: [] }),
      readRemoved: () => Promise.resolve(world.removed),
    },
    bags: store,
    coffees: { read: () => Promise.resolve({ scannedAt: new Date(0), coffees: [] }) },
    ...(pictures && reader !== undefined ? { pictures: reader } : {}),
    merchants: MERCHANTS,
    counter: {
      countRedirect: (id, cap) => {
        world.counted.push([id, cap]);
        return Promise.resolve();
      },
    },
    dailyCap: 7,
  };
  const placements: PlacementStore = {
    registeredPlacementIds: () => Promise.resolve(new Set<string>()),
    addPlacementEvents: (_user, counts) => {
      world.events.push(...counts.keys());
      return Promise.resolve('stored');
    },
  };
  const h = harness({ offers, placements, now: () => NOW });
  const get = (path: string, options?: RequestOptions) => h.call('GET', path, options);
  const listed = async () => DealsSchema.parse((await get('/deals')).body).deals;
  return { h, get, listed, world, table: fake.item };
}

const picture = (n: number): string => `/deals/pictures/${imageId(n)}`;

afterEach(() => vi.restoreAllMocks());

describe('GET /deals with bags', () => {
  it('adds each served deal its bags in shelf order, with the contract fields only', async () => {
    const { listed, get } = await setup();
    const [first, second] = await listed();
    expect(first?.bags).toEqual([
      { placement_id: 'awinp_1', product_name: 'Synthetic Blend 1', brand: 'Madeup', image_id: imageId(1) },
      { placement_id: 'awinp_2', product_name: 'Synthetic Blend 2', brand: 'Madeup', image_id: imageId(2) },
    ]);
    expect(second?.bags?.map((entry) => entry.placement_id)).toEqual(['awinp_3']);
    expect((await get('/deals')).result.body).not.toContain('http');
  });

  it('serves the barcode on the bags that have one only', async () => {
    const { listed } = await setup({ bags: [{ ...bag(1), barcode: '4000000000013' }, bag(2)] });
    const bags = (await listed())[0]?.bags;
    expect(bags?.[0]?.barcode).toBe('4000000000013');
    expect(bags?.[1]).not.toHaveProperty('barcode');
  });

  it('reads a bag list stored before the barcode', async () => {
    const s = await setup();
    const link = awinLink(16916, PUBLISHER_ID, ADDRESS);
    s.table.raw = {
      type: 'awin_bags',
      scanned_at: new Date(NOW.getTime() - HOUR).toISOString(),
      bags: [{ placement_id: 'awinp_1', deal_id: DEAL, product_name: 'Synthetic Blend 1', brand: 'Madeup', image_id: imageId(1), image_source: 'https://pictures.example.org/1.jpg', link }],
      retired_image_ids: [],
    };
    expect((await s.listed())[0]?.bags).toEqual([{ placement_id: 'awinp_1', product_name: 'Synthetic Blend 1', brand: 'Madeup', image_id: imageId(1) }]);
  });

  it('answers at most 12 bags of a deal', async () => {
    const { listed } = await setup({ bags: Array.from({ length: 14 }, (_, n) => bag(n)) });
    expect((await listed())[0]?.bags).toHaveLength(12);
  });

  it.each<[string, (s: Awaited<ReturnType<typeof setup>>) => void, number]>([
    ['a list 72 hours old', () => undefined, 72 * HOUR],
    ['a list older than 72 hours', () => undefined, 72 * HOUR + 1],
    ['no item', (s) => (s.table.raw = undefined), HOUR],
    ['a corrupt item', (s) => (s.table.raw = { type: 'awin_bags', scanned_at: 'x', bags: 'SYNTHETIC' }), HOUR],
  ])('%s', async (name, change, age) => {
    const s = await setup({ age });
    change(s);
    const current = name === 'a list 72 hours old';
    const list = await s.listed();
    expect(list.map((deal) => deal.placement_id)).toEqual([DEAL, OTHER_DEAL]);
    expect(list.every((deal) => (deal.bags === undefined) !== current)).toBe(true);
    expect((await s.get(picture(1))).status).toBe(current ? 200 : 404);
    expect((await s.get('/go/awinp_1', ANONYMOUS)).status).toBe(current ? 302 : 404);
    expect(s.world.counted).toHaveLength(current ? 1 : 0);
  });

  it('a list that cannot be read leaves the deals as they are and logs a fixed word', async () => {
    const s = await setup();
    s.table.fails = true;
    const response = await s.get('/deals');
    expect(response.status).toBe(200);
    expect(DealsSchema.parse(response.body).deals.map((deal) => deal.bags)).toEqual([undefined, undefined]);
    expect(s.h.logs).toEqual([{ operation: 'listDeals', status: 200, request_id: 'request-1', error: 'DealBagsUnread' }]);
    expect((await s.get('/go/awinp_1', ANONYMOUS)).status).toBe(500);
    expect((await s.get(picture(1))).status).toBe(500);
    expect(s.world.counted).toEqual([]);
    expect(JSON.stringify(s.h.logs)).not.toContain('SYNTHETIC');
  });

  it('the status and the placement events do not read the bag list', async () => {
    const s = await setup();
    await s.get('/offers/status');
    await s.h.call('POST', '/placement_events', { json: { vocabulary_version: 8, items: [{ placement_id: DEAL, event: 'shown' }] } });
    expect(s.table.reads).toBe(0);
  });
});

describe('GET /deals/pictures/{image_id}', () => {
  it('answers the stored bytes of a listed bag', async () => {
    const { get, world } = await setup();
    const response = await get(picture(1));
    expect(response.status).toBe(200);
    expect(response.result.isBase64Encoded).toBe(true);
    expect(Buffer.from(response.result.body ?? '', 'base64')).toEqual(Buffer.from(JPEG));
    expect(response.result.headers).toEqual({ 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
    expect(world.keys).toEqual([`deals/${imageId(1)}.jpg`]);
  });

  it('is 404 with no read of the bucket for an id on no bag /deals would answer', async () => {
    const s = await setup();
    s.world.objects.set(`deals/${imageId(9)}.jpg`, JPEG);
    expect((await s.get(picture(9))).status).toBe(404);
    s.world.removed.add(DEAL);
    expect((await s.get(picture(1))).status).toBe(404);
    s.world.removed.clear();
    s.world.on = false;
    expect((await s.get(picture(1))).status).toBe(404);
    expect(s.world.keys).toEqual([]);
  });

  it('does not read the list while the switch is off', async () => {
    const s = await setup();
    s.world.on = false;
    await s.get(picture(1));
    await s.get('/go/awinp_1', ANONYMOUS);
    expect(s.table.reads).toBe(0);
  });

  it('is 404 without a bucket or an object, 500 for anything that is not one of our pictures', async () => {
    expect((await (await setup({ pictures: false })).get(picture(1))).status).toBe(404);
    const s = await setup();
    s.world.objects.delete(`deals/${imageId(1)}.jpg`);
    expect((await s.get(picture(1))).status).toBe(404);
    s.world.objects.set(`deals/${imageId(1)}.jpg`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect((await s.get(picture(1))).status).toBe(500);
    s.world.objects.set(`deals/${imageId(1)}.jpg`, new Uint8Array(MAX_AWIN_PICTURE_BYTES + 1));
    expect((await s.get(picture(1))).status).toBe(500);
    expect(awinPictureReader('another-bucket', { send: vi.fn() })).toBeUndefined();
  });

  it('asks for the token, takes a picture id only, and no query or body', async () => {
    const s = await setup();
    expect((await s.get(picture(1), ANONYMOUS)).status).toBe(401);
    expect((await s.get(picture(1), { query: 'x=1' })).status).toBe(400);
    expect((await s.get('/deals/pictures/awinp_1')).status).toBe(400);
    expect(s.world.keys).toEqual([]);
  });

  it('neither reads nor logs the caller', async () => {
    const s = await setup();
    const reads = vi.spyOn(s.h.store, 'getProfileRecord');
    await s.get(picture(1));
    expect(reads).not.toHaveBeenCalled();
    expect(s.h.logs).toEqual([{ operation: 'getDealPicture', status: 200, request_id: 'request-1' }]);
    expect(JSON.stringify(s.h.logs)).not.toContain(ALICE_SUB);
  });
});

describe('GET /go/awinp_<id>', () => {
  it('redirects to the bag and counts on its deal under the daily cap', async () => {
    const { get, world } = await setup();
    const response = await get('/go/awinp_3', ANONYMOUS);
    expect(response.status).toBe(302);
    expect(response.result.headers).toEqual({ 'cache-control': 'no-store', location: bag(3).link });
    expect(world.counted).toEqual([[OTHER_DEAL, 7]]);
  });

  it("a removed deal's bags are 404 at the next request", async () => {
    const { get, world, listed } = await setup();
    expect((await get('/go/awinp_1', ANONYMOUS)).status).toBe(302);
    world.removed.add(DEAL);
    expect((await get('/go/awinp_1', ANONYMOUS)).status).toBe(404);
    expect((await get(picture(1))).status).toBe(404);
    expect((await listed()).map((deal) => deal.placement_id)).toEqual([OTHER_DEAL]);
    expect((await get('/go/awinp_3', ANONYMOUS)).status).toBe(302);
    expect(world.counted).toEqual([
      [DEAL, 7],
      [OTHER_DEAL, 7],
    ]);
  });

  it.each<[string, AwinBag, string]>([
    ['an unknown bag', bag(1), '/go/awinp_99'],
    ['a malformed id', bag(1), '/go/awinp_1x'],
    ['a bag of a deal that is not served', bag(1, 'awin_77'), '/go/awinp_1'],
    ['a destination on another host', bag(1, DEAL, awinLink(16916, PUBLISHER_ID, 'https://example.invalid/x')), '/go/awinp_1'],
    ['an unlisted merchant', bag(1, DEAL, awinLink(2, PUBLISHER_ID, ADDRESS)), '/go/awinp_1'],
    ['a clickref', bag(1, DEAL, awinLink(16916, PUBLISHER_ID, `${ADDRESS}?clickref=1`)), '/go/awinp_1'],
  ])('%s is 404 with no write', async (_name, stored, path) => {
    const { get, world } = await setup({ bags: [stored] });
    const response = await get(path, ANONYMOUS);
    expect(response.status).toBe(404);
    expect(response.result.headers?.location).toBeUndefined();
    expect(world.counted).toEqual([]);
  });
});

describe('POST /placement_events', () => {
  it('counts no bag id, also of a served bag', async () => {
    const { h, world } = await setup();
    const items = ['awinp_1', DEAL].map((placement_id) => ({ placement_id, event: 'shown' }));
    expect((await h.call('POST', '/placement_events', { json: { vocabulary_version: 8, items } })).status).toBe(204);
    expect(world.events).toEqual([DEAL]);
  });
});
