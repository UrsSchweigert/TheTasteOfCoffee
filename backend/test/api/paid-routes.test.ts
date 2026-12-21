// The paid flag of each route and the one central check (M19-T18): the router table and
// contracts/openapi.yaml agree on which operations are paid, and the check runs before any handler.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { empty } from '../../src/api/http.ts';
import { ROUTES } from '../../src/api/router.ts';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BEAN, BOB_SUB, entitled, harness } from './helpers.ts';
import type { BeanRecord } from '../../src/repository/index.ts';

interface OpenApi {
  paths: Record<string, Record<string, { operationId?: string; 'x-cupmark-entitlement'?: string }>>;
}
const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi;
const METHODS = new Set(['get', 'put', 'post', 'patch', 'delete']);

/** operationId to the contract's entitlement marker (undefined when the operation has none). */
const marked = new Map<string, string | undefined>();
for (const item of Object.values(contract.paths)) {
  for (const [method, operation] of Object.entries(item)) {
    if (METHODS.has(method) && operation.operationId !== undefined) marked.set(operation.operationId, operation['x-cupmark-entitlement']);
  }
}

// The CoffeeDB routes (route.gate) check a stage switch first; test/coffeedb/entitlement-gate.test.ts covers them.
const CENTRAL = ROUTES.filter((route) => route.paid === true && route.paidInHandler !== true && route.gate === undefined);

describe('the route table and the contract agree on the paid tier', () => {
  it('a route is paid exactly when its operation carries x-cupmark-entitlement: paid', () => {
    expect([...marked.values()].filter((value) => value === 'paid').length).toBeGreaterThan(0);
    for (const route of ROUTES) {
      expect(marked.has(route.operation)).toBe(true);
      expect({ operation: route.operation, paid: route.paid === true }).toEqual({ operation: route.operation, paid: marked.get(route.operation) === 'paid' });
    }
  });

  it('every operation the contract marks paid is served by a flagged route (the other direction)', () => {
    const flagged = new Set(ROUTES.filter((route) => route.paid === true).map((route) => route.operation));
    // In the contract but not served yet: the editorial list detail waits for the lists backend.
    const notServedYet = new Set(['getEditorialList']);
    for (const [operation, marker] of marked) {
      if (marker === 'paid' && !notServedYet.has(operation)) expect(flagged.has(operation)).toBe(true);
    }
  });

  it('only the coach routes decide in their handler, and only the community route has a paidUnless', () => {
    expect(ROUTES.filter((route) => route.paidInHandler === true).map((route) => route.operation).sort()).toEqual(['getCoachStatus', 'postCoachBrewStep', 'postCoachExplanation', 'postCoachShopExplanation']);
    expect(ROUTES.filter((route) => route.paidUnless !== undefined).map((route) => route.operation)).toEqual(['getBeanCommunity']);
    for (const route of ROUTES) if (route.paidUnless !== undefined || route.paidInHandler === true) expect(route.paid).toBe(true);
  });
});

/** A store whose catalogue knows BEAN (the 404 for an unknown bean comes before the paid check). */
function storeWithBean(...paid: string[]): FakeStore {
  const store = entitled(new FakeStore(), ...paid);
  const record: BeanRecord = {
    bean: { bean_id: BEAN, vocabulary_version: 1, verified: true, open_food_facts_match: false, picked_attributes: {}, operator_attributes: {} },
    status: 'verified',
    createdAt: '2026-11-01T00:00:00.000Z',
  };
  store.catalogue.set(BEAN, record);
  return store;
}

const IDS = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const REQUESTS: Record<string, { method: string; path: string; json?: unknown }> = {
  getBeanTopRecipes: { method: 'GET', path: `/beans/${BEAN}/recipes/top?method=v60` },
  listRankings: { method: 'GET', path: '/rankings' },
  putCatalogueCoffeeLookResult: { method: 'PUT', path: `/catalogue_coffees/${IDS}/look_result`, json: { result: 'good' } },
};

describe('the central check', () => {
  it('every centrally checked route but the community one has a request here (the table of this test is complete)', () => {
    expect(CENTRAL.map((route) => route.operation).sort()).toEqual([...Object.keys(REQUESTS), 'getBeanCommunity'].sort());
  });

  it.each(Object.entries(REQUESTS))('%s: a free caller gets 403 with no body before any aggregate read, and a body or query changes nothing', async (_operation, request) => {
    const store = storeWithBean(ALICE_SUB);
    const reads: string[] = [];
    const getProfileRecord = store.getProfileRecord.bind(store);
    store.getProfileRecord = (user) => {
      reads.push('getProfileRecord');
      return getProfileRecord(user);
    };
    const h = harness({ store });
    const free = await h.call(request.method, request.path.split('?')[0] ?? '', { sub: BOB_SUB, query: request.path.split('?')[1] ?? '', ...(request.json === undefined ? {} : { json: request.json }) });
    expect(free.status).toBe(403);
    expect(free.result).toEqual(empty(403));
    expect(reads).toEqual(['getProfileRecord']);
    expect(h.logs.at(-1)).toMatchObject({ status: 403, error: 'entitlement_required' });
    // A malformed request of a free caller is the same refusal, byte for byte.
    const bad = await h.call(request.method, request.path.split('?')[0] ?? '', { sub: BOB_SUB, query: 'user=x&junk=1', json: { junk: true } });
    expect(bad.result).toEqual(free.result);
  });

  it('the 403 is byte-identical whatever the aggregates hold, and equals the guard’s refusal', async () => {
    const h = harness({ store: storeWithBean(ALICE_SUB) });
    const first = await h.call('GET', `/beans/${BEAN}/recipes/top`, { sub: BOB_SUB, query: 'method=v60' });
    const second = await h.call('GET', `/beans/${BEAN}/recipes/top`, { sub: BOB_SUB, query: 'method=chemex' });
    expect(JSON.stringify(first.result)).toBe(JSON.stringify(second.result));
    expect(JSON.stringify(first.result)).toBe(JSON.stringify(empty(403)));
  });

  it('the contract’s order: an unknown bean is 404 for a free caller, with no profile read and no give-to-get query', async () => {
    const store = storeWithBean(ALICE_SUB);
    const h = harness({ store });
    for (const path of [`/beans/${IDS}/community`, `/beans/${IDS}/recipes/top`]) {
      store.calls.length = 0;
      const free = await h.call('GET', path, { sub: BOB_SUB, query: path.endsWith('top') ? 'method=v60' : '' });
      expect(free.status).toBe(404);
      expect(store.calls).toEqual(['getBean']);
    }
  });

  it('a store failure on the profile read is a 500, never a free pass', async () => {
    const store = entitled(new FakeStore(), ALICE_SUB);
    store.getProfileRecord = () => Promise.reject(new Error('down'));
    const h = harness({ store });
    expect((await h.call('GET', '/rankings')).status).toBe(500);
  });
});
