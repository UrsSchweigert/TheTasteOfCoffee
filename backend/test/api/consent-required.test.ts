// The refusal for missing sharing answers (ADR 0120): the eleven operations of the contract, the switch
// off and unread, the read of the token's user only, and every other route never answering consent_required.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, ROUTES } from '../../src/api/router.ts';
import type { ApiDependencies } from '../../src/api/router.ts';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { userPk } from '../../src/repository/index.ts';
import type { BeanRecord } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BEAN, BOB_SUB, beanBody, brewBody, harness, shelfBody } from './helpers.ts';
import type { Harness, RequestOptions } from './helpers.ts';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const REQUEST_UUID = '7b0d9a4e-2c1f-4b6a-9e3d-5f8a1c2b3d4e';
const ALL = { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true };
const ANSWERS = Object.keys(ALL) as (keyof typeof ALL)[];
const REFUSAL = { code: 'consent_required' };

interface OpenApi {
  paths: Record<string, Record<string, unknown>>;
}
const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi;

/** The operations whose contract declares the refusal. */
const DECLARED = Object.values(contract.paths)
  .flatMap((item) => Object.values(item))
  .filter((operation) => /responses\/(?:ConsentRequired|ConsentOrEntitlementRequired)"|schemas\/ConsentError"/.test(JSON.stringify(operation)))
  .map((operation) => (operation as { operationId: string }).operationId)
  .sort();

interface Request {
  readonly method: string;
  readonly path: string;
  readonly options?: RequestOptions;
}

/** A store with Alice's paid subscription and the given consent (undefined: no profile), a bag and a brew of hers. */
async function world(consent: Partial<typeof ALL> | undefined, deps: Partial<Omit<ApiDependencies, 'store'>> = {}): Promise<{ h: Harness; requests: Record<string, Request> }> {
  const store = new FakeStore();
  const record: BeanRecord = {
    bean: { bean_id: BEAN, vocabulary_version: 1, verified: true, open_food_facts_match: false, picked_attributes: {}, operator_attributes: {} },
    status: 'verified',
    createdAt: '2026-11-01T00:00:00.000Z',
  };
  store.catalogue.set(BEAN, record);
  const h = harness({ store, ...deps });
  const user = verifiedUserId(ALICE_SUB);
  const bag = await store.createShelfEntry(user, shelfBody() as never);
  const brew = await store.createBrew(user, brewBody(bag.shelf_entry_id) as never);
  if (consent !== undefined) {
    store.profiles.set(userPk(user), { locale: 'en', consent: { contribute_to_aggregates: false, ...consent } });
    store.profileMeta.set(userPk(user), {
      createdAt: '2020-01-01T00:00:00.000Z',
      subscription: { product_id: 'explore_annual', expires_at: '2099-01-01T00:00:00.000Z', source: 'apple_transaction', environment: 'production' },
    });
  }
  store.calls.length = 0;
  const keyed = (json: unknown): RequestOptions => ({ json, headers: { 'idempotency-key': REQUEST_UUID } });
  return {
    h,
    requests: {
      createBean: { method: 'POST', path: '/beans', options: keyed(beanBody()) },
      createLabelPhotoUpload: { method: 'POST', path: `/beans/${BEAN}/label_photos` },
      completeLabelPhoto: { method: 'POST', path: `/label_photos/${ID}/complete` },
      createShelfEntry: { method: 'POST', path: '/shelf', options: keyed(shelfBody()) },
      replaceShelfEntry: { method: 'PUT', path: `/shelf/${bag.shelf_entry_id}`, options: { json: shelfBody() } },
      createBrew: { method: 'POST', path: '/brews', options: keyed(brewBody(bag.shelf_entry_id)) },
      replaceBrew: { method: 'PUT', path: `/brews/${brew.brew_id}`, options: { json: brewBody(bag.shelf_entry_id) } },
      getBeanCommunity: { method: 'GET', path: `/beans/${BEAN}/community` },
      getBeanTopRecipes: { method: 'GET', path: `/beans/${BEAN}/recipes/top`, options: { query: 'method=v60' } },
      listRankings: { method: 'GET', path: '/rankings' },
      getShelfCommunity: { method: 'GET', path: '/shelf_community' },
    },
  };
}

const on = (): Promise<'on'> => Promise.resolve('on');
const send = (h: Harness, request: Request | undefined) => {
  if (request === undefined) throw new Error('no request for the operation');
  return h.call(request.method, request.path, request.options);
};

describe('the route table and the contract agree on the eleven operations', () => {
  it('the contract declares the refusal on exactly the flagged routes, none of them a DELETE', () => {
    expect(DECLARED).toHaveLength(11);
    expect(ROUTES.filter((route) => route.sharingConsent === true).map((route) => route.operation).sort()).toEqual(DECLARED);
    expect(ROUTES.filter((route) => route.sharingConsent === true && route.method === 'DELETE')).toEqual([]);
  });

  it('this file has a request for each', async () => {
    const { requests } = await world(ALL);
    expect(Object.keys(requests).sort()).toEqual(DECLARED);
  });
});

describe.each(DECLARED)('%s', (operation) => {
  const missing: [string, Partial<typeof ALL> | undefined][] = [
    ['no profile', undefined],
    ...ANSWERS.map((answer): [string, Partial<typeof ALL>] => [`${answer} false`, { ...ALL, [answer]: false }]),
    ['two answers absent', { contribute_to_aggregates: true }],
  ];

  it.each(missing)('switch on, %s: 403 consent_required after one profile read, nothing written or counted', async (_name, consent) => {
    const { h, requests } = await world(consent, { sharingState: on });
    const before = h.store.snapshot(verifiedUserId(ALICE_SUB));
    const answer = await send(h, requests[operation]);
    expect(answer.status).toBe(403);
    expect(answer.body).toEqual(REFUSAL);
    // The one call: no lookup, item, upload URL, idempotency record or daily count.
    expect(h.store.calls).toEqual(['getProfileRecord']);
    expect(h.store.snapshot(verifiedUserId(ALICE_SUB))).toEqual(before);
    expect(h.store.idempotencyKeys.size).toBe(0);
    expect(h.store.uploadCounters.size).toBe(0);
    expect(h.logs.at(-1)).toMatchObject({ operation, status: 403, error: 'consent_required' });
  });

  it('switch on with all three answers: as with the switch off', async () => {
    const off = await world(ALL);
    const onWorld = await world(ALL, { sharingState: on });
    const expected = await send(off.h, off.requests[operation]);
    const answer = await send(onWorld.h, onWorld.requests[operation]);
    expect(answer.status).toBe(expected.status);
    expect(answer.status).not.toBe(403);
    expect(answer.status).not.toBe(503);
  });

  it('switch off: no consent needed and no profile read is added', async () => {
    const without = await world(undefined);
    const off = await world(undefined, { sharingState: () => Promise.resolve('off') });
    const expected = await send(without.h, without.requests[operation]);
    const answer = await send(off.h, off.requests[operation]);
    expect(answer.status).toBe(expected.status);
    expect(answer.body).not.toEqual(REFUSAL);
    expect(off.h.store.calls).toEqual(without.h.store.calls);
  });

  it.each([
    ['unread', (): Promise<'unread'> => Promise.resolve('unread')],
    ['a reader that throws', (): Promise<'on'> => Promise.reject(new Error('down'))],
  ])('switch %s: 503 with no body, nothing read or written', async (_name, sharingState) => {
    const { h, requests } = await world(ALL, { sharingState });
    const answer = await send(h, requests[operation]);
    expect(answer.status).toBe(503);
    expect(answer.body).toBeUndefined();
    expect(h.store.calls).toEqual([]);
  });
});

describe('whose answers count', () => {
  it('the token user only: another user with all three answers does not let the caller in', async () => {
    const { h, requests } = await world(ALL, { sharingState: on });
    const answer = await h.call('POST', '/shelf', { ...requests.createShelfEntry?.options, sub: BOB_SUB });
    expect(answer.status).toBe(403);
    expect(answer.body).toEqual(REFUSAL);
  });

  it('the first upload after PUT /profile is served', async () => {
    const { h, requests } = await world(undefined, { sharingState: on });
    expect((await send(h, requests.createShelfEntry)).status).toBe(403);
    expect((await h.call('PUT', '/profile', { json: { locale: 'en', consent: ALL } })).status).toBe(200);
    expect((await send(h, requests.createShelfEntry)).status).toBe(201);
  });
});

describe('every other route', () => {
  const others = [...ROUTES, ...PUBLIC_ROUTES].filter((route) => !DECLARED.includes(route.operation));

  it.each(others.map((route) => [route.operation, route] as const))('%s never answers consent_required', async (_operation, route) => {
    const { h } = await world(undefined, { sharingState: on });
    const path = route.path.replace(/\{barcode\}/, '4006381333931').replace(/\{[a-z_]+\}/g, ID);
    const json = route.method === 'PUT' || route.method === 'POST' ? {} : undefined;
    const answer = await h.call(route.method, path, json === undefined ? {} : { json });
    expect(JSON.stringify(answer.body ?? '')).not.toContain('consent_required');
    expect(h.logs.at(-1)?.error).not.toBe('consent_required');
  });
});
