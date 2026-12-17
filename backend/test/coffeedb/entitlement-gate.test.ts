// The entitlement gate on every CoffeeDB route (ADR 0093 points 1 to 3, ADR 0046 points 4 and 6): the order is the token,
// the stage switch, the entitlement, then the cache and the lookup. Fakes that count every touch of CoffeeDB, the kept
// records, the daily pick and the picture service, a fixed clock, and the real router.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dailyGate, lookupGate, picturesGate } from '../../src/api/coffeedb-gate.ts';
import * as paidModule from '../../src/api/paid.ts';
import { ROUTES } from '../../src/api/router.ts';
import type { CoffeeDbDependencies } from '../../src/api/catalogue-coffees.ts';
import type { DailyService } from '../../src/coffeedb/daily.ts';
import { catalogueCoffeeId, countryId, pictureId, roasterId } from '../../src/coffeedb/ids.ts';
import type { CoffeeDbLookup, LookupCoffee } from '../../src/coffeedb/lookup.ts';
import type { PictureService } from '../../src/pictures/service.ts';
import { userPk } from '../../src/repository/index.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BEAN, BOB_SUB, harness } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { COFFEE_ID, ROASTER_SLUG } from './fixtures.ts';
import { verifiedUserId } from '../events.ts';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const DAY = 24 * 3600 * 1000;
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const IMAGE = pictureId('https://images.example/coffee.jpg');
const DE = countryId('de');

type Who = 'free' | 'expired' | 'none' | 'trial' | 'subscribed';
const PAID: Record<Who, boolean> = { free: false, expired: false, none: false, trial: true, subscribed: true };

/** A store where ALICE is in the named entitlement state at NOW and nobody else has a profile. */
function storeFor(who: Who, sub = ALICE_SUB): FakeStore {
  const store = new FakeStore();
  if (who === 'none') return store;
  const pk = userPk(verifiedUserId(sub));
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: true } });
  const created = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
  const subscription = (expiresInMs: number): { product_id: 'explore_annual'; expires_at: string; source: 'apple_transaction'; environment: 'production' } => ({
    product_id: 'explore_annual',
    expires_at: new Date(NOW.getTime() + expiresInMs).toISOString(),
    source: 'apple_transaction',
    environment: 'production',
  });
  const meta = {
    free: { createdAt: created(400 * DAY) },
    expired: { createdAt: created(400 * DAY), subscription: subscription(-DAY) },
    trial: { createdAt: created(5 * DAY) },
    subscribed: { createdAt: created(400 * DAY), subscription: subscription(100 * DAY) },
  }[who];
  store.profileMeta.set(pk, meta);
  return store;
}

const lookupCoffee: LookupCoffee = {
  catalogueCoffeeId: COFFEE,
  name: 'Zebra Lot',
  available: true,
  archived: false,
  originCountryCode: undefined,
  varietyId: undefined,
  processId: undefined,
  roastLevel: undefined,
  coffeedbUrl: `https://coffeedb.pro/coffees/${COFFEE_ID}`,
  imageId: undefined,
  roasterId: ROASTER,
  source: { coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG },
};

interface Switches {
  lookup: boolean;
  daily: boolean;
  pictures: boolean;
}

/** Every touch of anything behind a switch. */
interface Touches {
  lookup: string[];
  kept: string[];
  daily: string[];
  pictures: string[];
  switchReads: string[];
}

function rig(who: Who, switches: Partial<Switches> = {}, sub = ALICE_SUB) {
  const on: Switches = { lookup: true, daily: true, pictures: true, ...switches };
  const touches: Touches = { lookup: [], kept: [], daily: [], pictures: [], switchReads: [] };
  const lookup: CoffeeDbLookup = {
    roasterCountries: () => {
      touches.lookup.push('roasterCountries');
      return Promise.resolve({ kind: 'ok', value: [{ countryId: DE, countryCode: 'de', sourceName: 'Exampleland' }] });
    },
    roastersOfCountry: () => {
      touches.lookup.push('roastersOfCountry');
      return Promise.resolve({ kind: 'ok', value: { items: [], hasMore: false } });
    },
    offeredCoffeesOfRoaster: () => {
      touches.lookup.push('offeredCoffeesOfRoaster');
      return Promise.resolve({ kind: 'ok', value: { items: [lookupCoffee], hasMore: false } });
    },
    coffee: () => {
      touches.lookup.push('coffee');
      return Promise.resolve({ kind: 'ok', value: lookupCoffee });
    },
    roaster: () => {
      touches.lookup.push('roaster');
      return Promise.resolve({ kind: 'not_found' });
    },
  };
  const daily: DailyService = {
    enabled: () => {
      touches.switchReads.push('daily');
      return Promise.resolve(on.daily);
    },
    get: () => {
      touches.daily.push('get');
      return Promise.resolve({ kind: 'ok', date: '2026-12-17', nextChangeAt: new Date('2026-12-18T00:00:00.000Z'), items: [], countryCode: undefined, isDefaultList: true, lookCandidates: [] });
    },
  };
  const pictures: PictureService = {
    enabled: () => {
      touches.switchReads.push('pictures');
      return Promise.resolve(on.pictures);
    },
    get: () => {
      touches.pictures.push('get');
      return Promise.resolve({ kind: 'ok', jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), source: 'copy' });
    },
    warm: () => {
      touches.pictures.push('warm');
      return Promise.resolve('off');
    },
  };
  const coffeeDb: CoffeeDbDependencies = {
    lookup,
    kept: {
      readKeptCoffee: () => {
        touches.kept.push('readKeptCoffee');
        return Promise.resolve({ catalogueCoffeeId: COFFEE, coffeeId: COFFEE_ID, roasterId: ROASTER, roasterSlug: ROASTER_SLUG, name: 'Kept Name' });
      },
      renameKeptCoffee: () => {
        touches.kept.push('renameKeptCoffee');
        return Promise.resolve();
      },
    },
    switchOn: () => {
      touches.switchReads.push('lookup');
      return Promise.resolve(on.lookup);
    },
    picturesOn: () => Promise.resolve(false),
  };
  const store = storeFor(who, sub);
  const profileReads: string[] = [];
  const getProfileRecord = store.getProfileRecord.bind(store);
  store.getProfileRecord = (user) => {
    profileReads.push('profile');
    return getProfileRecord(user);
  };
  const h = harness({ store, coffeeDb, daily, pictures, now: () => NOW });
  return { h, store, touches, profileReads, switches: on, coffeeDb };
}

interface Case {
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly options?: RequestOptions;
  /** The status a paid caller gets. */
  readonly ok: number;
  /** The status everyone gets while the switch is off. */
  readonly off: number;
  readonly switch: keyof Switches;
  /** What a refused caller must leave untouched. */
  readonly untouched: readonly (keyof Touches)[];
}

const CASES: readonly Case[] = [
  { name: 'GET /roaster_countries', method: 'GET', path: '/roaster_countries', ok: 200, off: 200, switch: 'lookup', untouched: ['lookup', 'kept'] },
  { name: 'GET /roasters', method: 'GET', path: '/roasters', options: { query: `country_id=${DE}` }, ok: 200, off: 200, switch: 'lookup', untouched: ['lookup', 'kept'] },
  { name: 'GET /roasters/{id}/coffees', method: 'GET', path: `/roasters/${ROASTER}/coffees`, ok: 200, off: 404, switch: 'lookup', untouched: ['lookup', 'kept'] },
  { name: 'GET /catalogue_coffees/{id}', method: 'GET', path: `/catalogue_coffees/${COFFEE}`, ok: 200, off: 404, switch: 'lookup', untouched: ['lookup', 'kept'] },
  { name: 'GET /catalogue_daily', method: 'GET', path: '/catalogue_daily', ok: 200, off: 503, switch: 'daily', untouched: ['lookup', 'kept', 'daily'] },
  { name: 'GET /catalogue_daily (the CoffeeDB switch off)', method: 'GET', path: '/catalogue_daily', ok: 200, off: 503, switch: 'lookup', untouched: ['lookup', 'kept', 'daily'] },
  { name: 'GET /catalogue_pictures/{id}', method: 'GET', path: `/catalogue_pictures/${IMAGE}`, ok: 200, off: 404, switch: 'pictures', untouched: ['lookup', 'kept', 'pictures'] },
  {
    name: 'POST /beans with catalogue_coffee_id',
    method: 'POST',
    path: '/beans',
    options: { json: { vocabulary_version: 5, catalogue_coffee_id: COFFEE, attributes: { process: 'natural', roast_level: 'medium' } } },
    ok: 201,
    off: 404,
    switch: 'lookup',
    untouched: ['lookup', 'kept'],
  },
];

describe('the entitlement gate on the CoffeeDB routes', () => {
  describe.each(CASES)('$name', (route) => {
    it.each(Object.entries(PAID))('%s caller', async (who, paid) => {
      const r = rig(who as Who);
      const response = await r.h.call(route.method, route.path, route.options);
      if (paid) {
        expect(response.status).toBe(route.ok);
      } else {
        expect(response.status).toBe(403);
        expect(response.result.body).toBeUndefined();
        expect(r.h.logs.at(-1)).toMatchObject({ status: 403, error: 'entitlement_required' });
        // Nothing behind the gate was touched: no CoffeeDB call, no cache or kept read, no daily pick, no picture.
        for (const kind of route.untouched) expect(r.touches[kind]).toEqual([]);
        expect(r.store.calls.filter((call) => call.startsWith('create'))).toEqual([]);
      }
    });

    it.each(Object.keys(PAID))('switch off: %s caller gets the off answer, and the entitlement is not read', async (who) => {
      const r = rig(who as Who, { [route.switch]: false });
      const response = await r.h.call(route.method, route.path, route.options);
      expect(response.status).toBe(route.off);
      expect(r.profileReads).toEqual([]);
      expect(r.touches.lookup).toEqual([]);
      expect(r.touches.daily).toEqual([]);
      expect(r.touches.pictures).toEqual([]);
      expect(r.touches.kept).toEqual([]);
    });
  });

  it('the off answers are today\'s: not_available on the countries, an empty page on the roasters, the same for a free caller', async () => {
    for (const who of ['free', 'subscribed'] as const) {
      const r = rig(who, { lookup: false });
      expect((await r.h.call('GET', '/roaster_countries')).body).toEqual({ status: 'not_available', items: [] });
      expect((await r.h.call('GET', '/roasters', { query: `country_id=${DE}` })).body).toEqual({ items: [] });
    }
  });

  it('a switch that cannot be read counts as off', async () => {
    const r = rig('free');
    const broken = harness({ store: r.store, coffeeDb: { ...r.coffeeDb, switchOn: () => Promise.reject(new Error('ssm')) }, now: () => NOW });
    const response = await broken.call('GET', '/roaster_countries');
    expect(response.body).toEqual({ status: 'not_available', items: [] });
    expect(r.touches.lookup).toEqual([]);
  });

  describe('the user comes from the token only', () => {
    /** Alice is subscribed; Bob has no profile. The same store answers both, by token. */
    function two() {
      const r = rig('subscribed', {}, ALICE_SUB);
      return r;
    }
    const naming = (other: string): Record<string, string> => ({ 'x-user-id': other, 'x-amzn-oidc-subject': other, authorization: `Bearer ${other}` });

    it('Bob names Alice in a header and a query: still 403; Alice names Bob in a header: still paid', async () => {
      const r = two();
      const bob = await r.h.call('GET', '/roaster_countries', { sub: BOB_SUB, headers: naming(ALICE_SUB), query: `user=${ALICE_SUB}&sub=${ALICE_SUB}` });
      expect(bob.status).toBe(403);
      expect((await r.h.call('GET', '/roaster_countries', { sub: BOB_SUB, headers: naming(ALICE_SUB) })).status).toBe(403);
      expect((await r.h.call('GET', '/roaster_countries', { sub: ALICE_SUB, headers: naming(BOB_SUB) })).status).toBe(200);
      expect(r.touches.lookup).toEqual(['roasterCountries']);
    });

    it('POST /beans: a user id in the body is refused (400); a header naming Alice does not help Bob; Alice naming Bob is paid', async () => {
      const r = two();
      const body = { vocabulary_version: 5, catalogue_coffee_id: COFFEE, attributes: { process: 'natural', roast_level: 'medium' } };
      expect((await r.h.call('POST', '/beans', { sub: BOB_SUB, json: { ...body, user_id: ALICE_SUB } })).status).toBe(400);
      expect((await r.h.call('POST', '/beans', { sub: BOB_SUB, json: { ...body, sub: ALICE_SUB } })).status).toBe(400);
      expect((await r.h.call('POST', '/beans', { sub: BOB_SUB, json: body, headers: naming(ALICE_SUB) })).status).toBe(403);
      expect(r.touches.lookup).toEqual([]);
      expect((await r.h.call('POST', '/beans', { sub: ALICE_SUB, json: body, headers: naming(BOB_SUB) })).status).toBe(201);
    });
  });

  describe('POST /beans', () => {
    const fromCoffee = { vocabulary_version: 5, catalogue_coffee_id: COFFEE, attributes: { process: 'natural', roast_level: 'medium' } };
    const plain = { vocabulary_version: 5, attributes: { process: 'natural', roast_level: 'medium' } };

    it('without catalogue_coffee_id is free for everyone and reads no switch, no profile and no CoffeeDB', async () => {
      for (const who of Object.keys(PAID) as Who[]) {
        const r = rig(who);
        const response = await r.h.call('POST', '/beans', { json: plain });
        expect(response.status).toBe(201);
        expect(r.touches.switchReads).toEqual([]);
        expect(r.profileReads).toEqual([]);
        expect(r.touches.lookup).toEqual([]);
      }
    });

    it('the order is the body (400), the switch (off answer), the entitlement (403), then the lookup', async () => {
      const bad = rig('free');
      expect((await bad.h.call('POST', '/beans', { json: { ...fromCoffee, barcode: '4006381333931' } })).status).toBe(400);
      expect(bad.profileReads).toEqual([]);
      const off = rig('free', { lookup: false });
      expect((await off.h.call('POST', '/beans', { json: fromCoffee })).status).toBe(404);
      expect(off.profileReads).toEqual([]);
      const refused = rig('expired');
      expect((await refused.h.call('POST', '/beans', { json: fromCoffee })).status).toBe(403);
      expect(refused.touches.lookup).toEqual([]);
      const allowed = rig('trial');
      expect((await allowed.h.call('POST', '/beans', { json: fromCoffee })).status).toBe(201);
      expect(allowed.touches.lookup[0]).toBe('coffee');
    });
  });

  describe('refusals and failures', () => {
    it('a malformed request from a free caller on a gated GET is the byte-identical 403', async () => {
      const r = rig('free');
      const plain = await r.h.call('GET', '/roaster_countries');
      const bad = await r.h.call('GET', '/roaster_countries', { query: 'x=1', json: { a: 1 } });
      const badRoasters = await r.h.call('GET', '/roasters', { query: 'nonsense=1' });
      for (const response of [plain, bad, badRoasters]) {
        expect(response.status).toBe(403);
        expect(response.result).toEqual(plain.result);
      }
      expect(r.touches.lookup).toEqual([]);
    });

    it.each(CASES.filter((c) => c.method === 'GET'))('a profile read that fails on $name is 500, never a pass', async (route) => {
      const r = rig('subscribed');
      r.store.getProfileRecord = () => Promise.reject(new Error('table down'));
      const response = await r.h.call(route.method, route.path, route.options);
      expect(response.status).toBe(500);
      expect(r.touches.lookup).toEqual([]);
      expect(r.touches.daily).toEqual([]);
      expect(r.touches.pictures).toEqual([]);
    });
  });

  describe('bean reads are not gated', () => {
    async function savedBean(r: ReturnType<typeof rig>): Promise<string> {
      // Saved while the caller still had paid access (the store has no gate of its own).
      const record = await r.store.createBean(
        {
          vocabularyVersion: 5,
          openFoodFactsMatch: false,
          pickedAttributes: { process: 'natural' },
          catalogueCoffee: { catalogueCoffeeId: COFFEE, roasterId: ROASTER, keptRecord: { pk: `CDB#COFFEE#${COFFEE}`, sk: 'KEPT' } },
        },
        verifiedUserId(ALICE_SUB),
      );
      return record.bean.bean_id;
    }

    it.each(Object.entries(PAID))('%s caller: GET /beans/{id} is 200; the lookup and the roaster only with paid access', async (who, paid) => {
      const r = rig(who as Who);
      const id = await savedBean(r);
      r.touches.kept.length = 0;
      const response = await r.h.call('GET', `/beans/${id}`);
      expect(response.status).toBe(200);
      const bean = response.body as { catalogue_coffee?: { name: string }; roaster?: unknown };
      if (paid) {
        expect(r.touches.lookup).toContain('coffee');
        expect(bean.catalogue_coffee?.name).toBe('Zebra Lot');
      } else {
        expect(r.touches.lookup).toEqual([]);
        expect(bean.catalogue_coffee?.name).toBe('Kept Name');
        expect(bean).not.toHaveProperty('roaster');
        expect(JSON.stringify(bean)).not.toMatch(/website|image_id/);
      }
    });

    it.each(Object.entries(PAID))('%s caller: GET /barcodes/{barcode} of a catalogue bean: kept name only without paid access', async (who, paid) => {
      const r = rig(who as Who);
      const id = await savedBean(r);
      r.store.barcodes.set('4006381333931', id);
      r.touches.kept.length = 0;
      const response = await r.h.call('GET', '/barcodes/4006381333931');
      expect(response.status).toBe(200);
      const bean = response.body as { catalogue_coffee?: { name: string }; roaster?: unknown };
      if (paid) {
        expect(r.touches.lookup).toContain('coffee');
      } else {
        expect(r.touches.lookup).toEqual([]);
        expect(bean.catalogue_coffee?.name).toBe('Kept Name');
        expect(bean).not.toHaveProperty('roaster');
      }
    });

    it('a bean without a catalogue coffee reads no profile', async () => {
      const r = rig('free');
      r.store.beans.add(BEAN);
      await r.h.call('GET', `/beans/${BEAN}`);
      expect(r.profileReads).toEqual([]);
    });
  });

  describe('the structure', () => {
    const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
      .map((name) => join(SRC, name));
    const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
    const code = (file: string): string =>
      readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');

    it('the CoffeeDB read routes are paid and carry a stage switch, and no other route has one', () => {
      const gated = ROUTES.filter((route) => route.gate !== undefined)
        .map((route) => route.operation)
        .sort();
      expect(gated).toEqual(['getCatalogueCoffee', 'getCatalogueDaily', 'getCataloguePicture', 'listRoasterCoffees', 'listRoasterCountries', 'listRoasters']);
      for (const route of ROUTES.filter((r) => r.gate !== undefined)) expect(route.paid).toBe(true);
      expect(ROUTES.find((r) => r.operation === 'getCatalogueDaily')?.gate).toBe(dailyGate);
      expect(ROUTES.find((r) => r.operation === 'getCataloguePicture')?.gate).toBe(picturesGate);
      expect(ROUTES.find((r) => r.operation === 'listRoasters')?.gate).toBe(lookupGate);
    });

    it('every route whose handler reaches CoffeeDB, the daily service or the picture service is gated and paid, bar the three named', () => {
      const NAMED = new Set(['createBean', 'getBean', 'lookupBarcode']);
      const reaching = ROUTES.filter((route) => /deps\.(coffeeDb|daily|pictures)\b/.test(route.handle.toString()));
      expect(reaching.length).toBeGreaterThanOrEqual(6);
      for (const route of reaching) {
        if (NAMED.has(route.operation)) continue;
        expect({ operation: route.operation, gated: route.gate !== undefined && route.paid === true }).toEqual({ operation: route.operation, gated: true });
      }
      // The three exceptions check in their handler (asserted below) or read through beanFor.
      expect(ROUTES.filter((route) => NAMED.has(route.operation)).every((route) => route.gate === undefined)).toBe(true);
      const beans = code(join(SRC, 'api/routes/beans.ts'));
      const create = beans.slice(beans.indexOf("operation: 'createBean'"), beans.indexOf("operation: 'getBean'"));
      expect(create.indexOf('lookupGate.on')).toBeGreaterThan(-1);
      expect(create.indexOf('requirePaid')).toBeGreaterThan(create.indexOf('lookupGate.on'));
      expect(create.indexOf('requirePaid')).toBeLessThan(create.indexOf('idempotently'));
      expect(beans).toContain('hasPaidAccess');
      const reads = beans.slice(beans.indexOf("operation: 'lookupBarcode'"), beans.indexOf("operation: 'lookupOpenFoodFacts'"));
      expect(reads).toContain('beanFor');
      expect(reads).not.toContain('withCatalogueCoffee');
    });

    it('only the lookup, the daily job and the picture fetcher reach the network, and only behind the gates', () => {
      const importers = (pattern: RegExp): string[] =>
        files
          .filter((file) => pattern.test(readFileSync(file, 'utf8')))
          .map(rel)
          .sort();
      // The CoffeeDB client is created by the lookup only.
      expect(importers(/from '\.\/client\.ts'/).filter((name) => name.startsWith('coffeedb/'))).toEqual(['coffeedb/lookup.ts']);
      // The picture fetcher is made by the two Lambda entry points and used by the picture service.
      expect(importers(/pictures\/fetcher\.ts'/)).toEqual(['handlers/api.ts', 'handlers/pictures.ts']);
    });

    it('the picture function and the API function check with the one module paid.ts', () => {
      const users = files.filter((file) => /\brequirePaid\b|\bhasPaidAccess\b/.test(code(file))).map(rel).sort();
      expect(users).toContain('api/router.ts');
      expect(users).toContain('api/routes/beans.ts');
      // No second copy of the check: nothing else computes the entitlement for a route.
      const computing = files.filter((file) => code(file).includes('computeEntitlement(')).map(rel);
      expect(computing).not.toContain('pictures/service.ts');
      expect(computing).not.toContain('api/catalogue-pictures.ts');
      expect(typeof paidModule.requirePaid).toBe('function');
      const picturesLambda = readFileSync(join(SRC, 'handlers/pictures.ts'), 'utf8');
      expect(picturesLambda).toContain("from './api.ts'");
    });
  });
});
