// The offered coffees on the reading side (ADR 0127 points 4 and 6): GET
// /offers/coffees and GET /go/awino_<id>. Made-up entries, a fake clock and the
// real store on an in-memory table.
import { describe, expect, it, vi } from 'vitest';
import { COFFEE_COUNTER_ID } from '../../src/api/offers.ts';
import type { OffersDependencies } from '../../src/api/offers.ts';
import type { OfferedCoffee } from '../../src/awin/coffees.ts';
import { awinLink } from '../../src/awin/deal.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import { OfferCoffeesSchema, PlacementIdSchema } from '../../src/generated/contract.ts';
import { AwinOfferStore } from '../../src/repository/awin-offer-store.ts';
import { ALICE_SUB, harness } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { DealTable } from '../awin/deal-table.ts';
import { ADDRESS, item, MERCHANT_ID, MERCHANTS, PUBLISHER_ID } from '../awin/fixtures.ts';

const NOW = new Date('2027-01-10T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DEAL = 'awin_1000001';
const ANONYMOUS: RequestOptions = { sub: null };

const deals = checkPromotions([item()], { merchants: MERCHANTS, publisherId: PUBLISHER_ID, now: new Date('2026-01-01T00:00:00.000Z') }).deals;

const coffee = (n: number, extra: Partial<OfferedCoffee> = {}): OfferedCoffee => ({
  barcode: `400000000000${String(n)}`,
  productId: String(n),
  shop: 'roastmarket',
  link: awinLink(MERCHANT_ID, PUBLISHER_ID, `${ADDRESS}?p=${String(n)}`),
  ...extra,
});

async function setup(coffees: readonly OfferedCoffee[] = [coffee(1, { dealId: DEAL }), coffee(2), coffee(3, { dealId: 'awin_77' })], age = HOUR) {
  const table = new DealTable();
  const store = new AwinOfferStore({ client: table.client, tableName: 'table' });
  await store.write({ scannedAt: new Date(NOW.getTime() - age), coffees });
  const world = { on: true, removed: new Set<string>(), counted: [] as [string, number][], reads: 0, dealReads: 0 };
  const offers: OffersDependencies = {
    switchOn: () => Promise.resolve(world.on),
    deals: {
      readScan: () => {
        world.dealReads += 1;
        return Promise.resolve({ scannedAt: new Date(NOW.getTime() - HOUR), deals: [...deals], repaired: 0, dropped: [] });
      },
      readRemoved: () => Promise.resolve(world.removed),
    },
    bags: { read: () => Promise.reject(new Error('the bags are not read')) },
    coffees: {
      read: () => {
        world.reads += 1;
        return store.read();
      },
    },
    merchants: MERCHANTS,
    counter: {
      countRedirect: (id, cap) => {
        world.counted.push([id, cap]);
        return Promise.resolve();
      },
    },
    dailyCap: 7,
  };
  const h = harness({ offers, now: () => NOW });
  const listed = async () => OfferCoffeesSchema.parse((await h.call('GET', '/offers/coffees')).body).coffees;
  return { h, world, listed };
}

describe('GET /offers/coffees', () => {
  it('answers barcode, placement, shop and the deal served now, never the link', async () => {
    const { listed, h } = await setup();
    expect(await listed()).toEqual([
      { barcode: '4000000000001', placement_id: 'awino_1', shop: 'roastmarket', deal_id: DEAL },
      { barcode: '4000000000002', placement_id: 'awino_2', shop: 'roastmarket' },
      { barcode: '4000000000003', placement_id: 'awino_3', shop: 'roastmarket' },
    ]);
    expect((await h.call('GET', '/offers/coffees')).result.body).not.toContain('http');
  });

  it('leaves a removed deal off its coffees', async () => {
    const { listed, world } = await setup();
    world.removed.add(DEAL);
    expect((await listed()).map((entry) => entry.deal_id)).toEqual([undefined, undefined, undefined]);
  });

  it('is empty with the switch off, and nothing is read', async () => {
    const { listed, world } = await setup();
    world.on = false;
    expect(await listed()).toEqual([]);
    expect([world.reads, world.dealReads]).toEqual([0, 0]);
  });

  it.each([
    [72 * HOUR, 1],
    [72 * HOUR + 1, 0],
  ])('from a list %i ms old answers %i', async (age, count) => {
    const s = await setup([coffee(1)], age);
    expect(await s.listed()).toHaveLength(count);
    expect((await s.h.call('GET', '/go/awino_1', ANONYMOUS)).status).toBe(count === 1 ? 302 : 404);
    expect(s.world.counted).toHaveLength(count);
  });

  it('needs a token, takes no query, and neither reads nor logs the caller', async () => {
    const { h } = await setup();
    expect((await h.call('GET', '/offers/coffees', ANONYMOUS)).status).toBe(401);
    expect((await h.call('GET', '/offers/coffees', { query: 'barcode=4000000000001' })).status).toBe(400);
    const reads = vi.spyOn(h.store, 'getProfileRecord');
    h.logs.length = 0;
    await h.call('GET', '/offers/coffees');
    expect(reads).not.toHaveBeenCalled();
    expect(h.logs).toEqual([{ operation: 'listOfferCoffees', status: 200, request_id: 'request-1' }]);
    expect(JSON.stringify(h.logs)).not.toContain(ALICE_SUB);
  });
});

describe('GET /go/awino_<id>', () => {
  it('redirects and counts on the one counter, reading no deal', async () => {
    const { h, world } = await setup();
    const response = await h.call('GET', '/go/awino_3', ANONYMOUS);
    expect(response.status).toBe(302);
    expect(response.result.headers).toEqual({ 'cache-control': 'no-store', location: coffee(3).link });
    expect(world.counted).toEqual([[COFFEE_COUNTER_ID, 7]]);
    expect(world.dealReads).toBe(0);
    expect(PlacementIdSchema.safeParse(COFFEE_COUNTER_ID).success).toBe(true);
  });

  it.each<[string, OfferedCoffee, string]>([
    ['an unknown coffee', coffee(1), '/go/awino_99'],
    ['a malformed id', coffee(1), '/go/awino_1x'],
    ['another host', coffee(1, { link: awinLink(MERCHANT_ID, PUBLISHER_ID, 'https://example.invalid/x') }), '/go/awino_1'],
    ['an unlisted merchant', coffee(1, { link: awinLink(2, PUBLISHER_ID, ADDRESS) }), '/go/awino_1'],
  ])('%s is 404 with no write', async (_name, entry, path) => {
    const { h, world } = await setup([entry]);
    expect((await h.call('GET', path, ANONYMOUS)).status).toBe(404);
    expect(world.counted).toEqual([]);
  });

  it('is 404 with the switch off', async () => {
    const { h, world } = await setup();
    world.on = false;
    expect((await h.call('GET', '/go/awino_1', ANONYMOUS)).status).toBe(404);
    expect(world.reads).toBe(0);
  });
});
