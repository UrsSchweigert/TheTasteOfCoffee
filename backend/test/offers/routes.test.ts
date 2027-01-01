// GET /offers/status, GET /deals, GET /go/{placement_id} and the deal ids of
// POST /placement_events (ADR 0121): the switch, what is current on a
// fake clock, the redirect's checks and what reaches the logs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GO_DAILY_CAP, goCapFromEnv, goMerchantsFromEnv } from '../../src/api/offers.ts';
import type { OffersDependencies } from '../../src/api/offers.ts';
import type { PlacementStore } from '../../src/api/placement-events.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import type { AwinDeal } from '../../src/awin/deal.ts';
import { DealsSchema, OffersStatusSchema } from '../../src/generated/contract.ts';
import { offersSwitch } from '../../src/coffeedb/switch.ts';
import { ALICE_SUB, harness } from '../api/helpers.ts';
import type { Harness, RequestOptions } from '../api/helpers.ts';
import { ADDRESS, item, MERCHANTS, MERCHANTS_SETTING, PUBLISHER_ID } from '../awin/fixtures.ts';

const NOW = new Date('2027-01-10T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;

function deals(...items: Record<string, unknown>[]): AwinDeal[] {
  // Checked at a time before every end date used here, so that ended ones are stored too.
  return [...checkPromotions(items, { merchants: MERCHANTS, publisherId: PUBLISHER_ID, now: new Date('2026-01-01T00:00:00.000Z') }).deals];
}

interface World {
  on: boolean;
  scannedAt: Date;
  list: AwinDeal[];
  removed: Set<string>;
  reads: number;
  readonly counted: [string, number][];
  countFails: boolean;
  readonly registry: Set<string>;
  readonly events: string[];
}

function setup(change: (world: World) => void = () => undefined, overrides: Partial<OffersDependencies> = {}): { h: Harness; world: World; call: (path: string, options?: RequestOptions) => ReturnType<Harness['call']> } {
  const world: World = { on: true, scannedAt: new Date(NOW.getTime() - HOUR), list: deals(item()), removed: new Set(), reads: 0, counted: [], countFails: false, registry: new Set(['home_banner']), events: [] };
  change(world);
  const offers: OffersDependencies = {
    switchOn: () => Promise.resolve(world.on),
    deals: {
      readScan: () => {
        world.reads += 1;
        return Promise.resolve({ scannedAt: world.scannedAt, deals: world.list, repaired: 0, dropped: [] });
      },
      readRemoved: () => Promise.resolve(world.removed),
    },
    bags: { read: () => Promise.resolve({ scannedAt: NOW, bags: [], retiredImageIds: [] }) },
    coffees: { read: () => Promise.resolve({ scannedAt: NOW, coffees: [] }) },
    merchants: MERCHANTS,
    counter: {
      countRedirect: (id, cap) => {
        if (world.countFails) return Promise.reject(new Error('SYNTHETIC store message'));
        world.counted.push([id, cap]);
        return Promise.resolve();
      },
    },
    dailyCap: 7,
    ...overrides,
  };
  const placements: PlacementStore = {
    registeredPlacementIds: () => Promise.resolve(world.registry),
    addPlacementEvents: (_user, counts) => {
      world.events.push(...counts.keys());
      return Promise.resolve('stored');
    },
  };
  const h = harness({ offers, placements, now: () => NOW });
  return { h, world, call: (path, options) => h.call('GET', path, options) };
}

const GO = '/go/awin_1000001';
const ANONYMOUS: RequestOptions = { sub: null };
const iso = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();
const ids = (body: unknown): string[] => DealsSchema.parse(body).deals.map((deal) => deal.placement_id);

afterEach(() => vi.restoreAllMocks());

describe('the offers switch off', () => {
  it('answers nothing and does not read the list; /go is 404 with no write', async () => {
    const { call, h, world } = setup((w) => (w.on = false));
    expect((await call('/offers/status')).body).toEqual({ available: false, deals_available: false });
    expect((await call('/deals')).body).toEqual({ deals: [] });
    expect((await call(GO, ANONYMOUS)).status).toBe(404);
    expect((await h.call('POST', '/placement_events', { json: { vocabulary_version: 8, items: [{ placement_id: 'awin_1000001', event: 'shown' }] } })).status).toBe(204);
    expect(world).toMatchObject({ reads: 0, counted: [], events: [] });
  });

  it('is what an unset, unreadable or other value means', async () => {
    const client = (send: () => Promise<unknown>): { send: never } => ({ send: send as never });
    const name = '/cupmark/dev/offers-enabled';
    const value = (Value: string): { send: never } => client(() => Promise.resolve({ Parameter: { Value } }));
    await expect(offersSwitch({ parameterName: undefined, client: value('on') })()).resolves.toBe(false);
    await expect(offersSwitch({ parameterName: name, client: value('On') })()).resolves.toBe(false);
    await expect(offersSwitch({ parameterName: name, client: client(() => Promise.reject(new Error('x'))) })()).resolves.toBe(false);
    await expect(offersSwitch({ parameterName: name, client: value('on') })()).resolves.toBe(true);
  });

  it('is also the answer without the dependency', async () => {
    const h = harness();
    expect((await h.call('GET', '/offers/status')).body).toEqual({ available: false, deals_available: false });
    expect((await h.call('GET', '/deals')).body).toEqual({ deals: [] });
    expect((await h.call('GET', GO, ANONYMOUS)).status).toBe(404);
  });
});

describe('what is current', () => {
  it.each<[string, (w: World) => void, boolean]>([
    ['a current deal', () => undefined, true],
    ['starting now', (w) => (w.list = deals(item({ startDate: iso(0) }))), true],
    ['starting in a second', (w) => (w.list = deals(item({ startDate: iso(1000) }))), false],
    ['ending in a second', (w) => (w.list = deals(item({ endDate: iso(1000) }))), true],
    ['ending now', (w) => (w.list = deals(item({ endDate: iso(0) }))), false],
    ['removed', (w) => w.removed.add('awin_1000001'), false],
    ['another deal removed', (w) => w.removed.add('awin_2'), true],
    ['a list 72 hours old', (w) => (w.scannedAt = new Date(NOW.getTime() - 72 * HOUR)), true],
    ['a list older than 72 hours', (w) => (w.scannedAt = new Date(NOW.getTime() - 72 * HOUR - 1)), false],
    ['an empty list', (w) => (w.list = []), false],
  ])('%s', async (_name, change, current) => {
    const { call, world } = setup(change);
    const status = OffersStatusSchema.parse((await call('/offers/status')).body);
    expect(status).toEqual({ available: false, deals_available: current });
    expect(ids((await call('/deals')).body)).toEqual(current ? ['awin_1000001'] : []);
    expect((await call(GO, ANONYMOUS)).status).toBe(current ? 302 : 404);
    expect(world.counted).toHaveLength(current ? 1 : 0);
  });

  it('lists oldest promotion id first, with the contract fields only', async () => {
    const { call } = setup((w) => (w.list = [...deals(item({ promotionId: 30 }), item({ promotionId: 4, type: 'voucher', voucher: { code: 'BEANS10' } }))].reverse()));
    const response = await call('/deals');
    expect(ids(response.body)).toEqual(['awin_4', 'awin_30']);
    expect(DealsSchema.parse(response.body).deals[0]).toEqual({
      placement_id: 'awin_4',
      offer_kind: 'coupon_code',
      code: 'BEANS10',
      valid_until: '2027-01-31',
      shop_name: 'Synthetic Roasters',
      title: 'Ten percent on synthetic beans',
      short_text: 'A made-up offer for tests.',
    });
    expect(response.result.body).not.toContain('http');
  });

  it('asks for the token, and takes no query or body', async () => {
    const { call, world } = setup();
    for (const path of ['/offers/status', '/deals']) {
      expect((await call(path, ANONYMOUS)).status).toBe(401);
      expect((await call(path, { query: 'x=1' })).status).toBe(400);
    }
    expect(world.reads).toBe(0);
  });

  it('logs neither the user nor any offer text', async () => {
    const { call, h } = setup();
    await call('/offers/status');
    await call('/deals');
    const logged = JSON.stringify(h.logs);
    for (const secret of [ALICE_SUB, 'Synthetic', 'synthetic', 'made-up']) expect(logged).not.toContain(secret);
  });
});

describe('GET /go/{placement_id}', () => {
  it('redirects to the stored link with no-store and no cookie, and counts once with the stage cap', async () => {
    const { call, world } = setup();
    const response = await call(GO, ANONYMOUS);
    expect(response.status).toBe(302);
    expect(response.result.headers).toEqual({ 'cache-control': 'no-store', location: world.list[0]?.link });
    expect(response.result.cookies).toBeUndefined();
    expect(response.result.body).toBeUndefined();
    expect(world.counted).toEqual([['awin_1000001', 7]]);
  });

  it('reads nothing of the request: a token, query, header, cookie and body change nothing', async () => {
    const { call, world } = setup();
    const response = await call(GO, { sub: ALICE_SUB, query: 'url=https://example.invalid&x=1', headers: { cookie: 'a=b', authorization: 'Bearer SYNTHETIC' }, body: 'https://example.invalid' });
    expect(response.status).toBe(302);
    expect(response.result.headers?.location).toBe(world.list[0]?.link);
  });

  it('logs no IP address, user agent, user id or address', async () => {
    const console_ = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { call, h, world } = setup();
    await call(GO, { headers: { 'user-agent': 'SYNTHETIC-AGENT', 'x-forwarded-for': '192.0.2.1' } });
    world.countFails = true;
    await call(GO, ANONYMOUS);
    const logged = JSON.stringify([h.logs, console_.mock.calls]);
    for (const value of ['192.0.2.1', 'SYNTHETIC', '"test"', ALICE_SUB, 'awin1.com', 'roastmarket']) expect(logged).not.toContain(value);
    expect(h.logs).toEqual([
      { operation: 'goToPlacement', status: 302, request_id: 'request-1' },
      { operation: 'goToPlacement', status: 302, request_id: 'request-1', error: 'RedirectCountFailed' },
    ]);
  });

  const link = (destination: string, merchant = 16916): string => `https://www.awin1.com/cread.php?awinmid=${String(merchant)}&awinaffid=1&ued=${encodeURIComponent(destination)}`;

  it.each<[string, string]>([
    ['another host', link('https://example.invalid/x')],
    ['a look-alike host', link('https://shop.example.org.example.invalid/x')],
    ['an unlisted merchant', link(ADDRESS, 2)],
    ['plain http', link('http://shop.example.org/x')],
    ['user information', link('https://a@shop.example.org/x')],
    ['a clickref', link(`${ADDRESS}?clickref=1`)],
    ['a broken encoding', `${link(ADDRESS)}%`],
    ['a second parameter', `${link(ADDRESS)}&clickref=1`],
    ['a link that is not Awin', 'https://example.invalid/cread.php?awinmid=16916&awinaffid=1&ued=x'],
  ])('a stored link with %s is 404 with no write', async (_name, stored) => {
    const { call, world } = setup((w) => (w.list = w.list.map((deal) => ({ ...deal, link: stored }))));
    const response = await call(GO, ANONYMOUS);
    expect(response.status).toBe(404);
    expect(response.result.headers?.location).toBeUndefined();
    expect(world.counted).toEqual([]);
  });

  it('refuses everything without a usable merchant list', async () => {
    for (const setting of [undefined, '', '[{', '[]']) {
      const { call } = setup(undefined, { merchants: goMerchantsFromEnv(setting) });
      expect((await call(GO, ANONYMOUS)).status).toBe(404);
    }
    const { call } = setup(undefined, { merchants: goMerchantsFromEnv(MERCHANTS_SETTING) });
    expect((await call(GO, ANONYMOUS)).status).toBe(302);
  });

  it.each(['home_banner', 'awin_2', 'awin_', 'awin_1x', 'AWIN_1000001', 'x', 'awin_1000001%20', `awin_${'1'.repeat(40)}`])('%s is 404 with no write', async (id) => {
    const { call, world } = setup();
    const response = await call(`/go/${id}`, ANONYMOUS);
    expect(response.status).toBe(404);
    expect(response.result.body).toBeUndefined();
    expect(world.counted).toEqual([]);
  });

  it('GO_DAILY_CAP: unset is the default, a bad value counts nothing', () => {
    expect(goCapFromEnv(undefined)).toBe(DEFAULT_GO_DAILY_CAP);
    expect(goCapFromEnv(' ')).toBe(DEFAULT_GO_DAILY_CAP);
    expect(goCapFromEnv('0')).toBe(0);
    expect(goCapFromEnv('100000')).toBe(100_000);
    for (const bad of ['100001', '-1', '1.5', 'x', '01']) expect(goCapFromEnv(bad)).toBe(0);
  });
});

describe('POST /placement_events with deal ids', () => {
  const send = (h: Harness, ...placementIds: string[]): ReturnType<Harness['call']> =>
    h.call('POST', '/placement_events', { json: { vocabulary_version: 8, items: placementIds.map((placement_id) => ({ placement_id, event: 'shown' })) } });

  it('counts a current deal and drops an unknown or removed awin id', async () => {
    const { h, world } = setup((w) => {
      w.list = deals(item(), item({ promotionId: 5 }));
      w.removed.add('awin_5');
    });
    expect((await send(h, 'awin_1000001', 'awin_2', 'awin_5', 'home_banner')).status).toBe(204);
    expect(world.events).toEqual(['awin_1000001', 'home_banner']);
  });

  it('reads the list only for a batch that names a deal', async () => {
    const { h, world } = setup();
    await send(h, 'home_banner', 'not_registered');
    expect(world.reads).toBe(0);
  });
});
