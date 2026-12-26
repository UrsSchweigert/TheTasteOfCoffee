// The observable behaviour of the app router's route matching and input guards, written down before
// the shared route table (M19-T34) and kept as the proof that moving to it changed nothing:
// which path and method is a route (404 and its log line otherwise), what is 401, what is 400,
// and in which order. Every expectation here passed on the router as it was before the refactor.
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, ROUTES, createApi } from '../../src/api/router.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BEAN, apiEvent, entitled, harness, testSigner } from './helpers.ts';
import { contributorDeps } from './contributor-support.ts';

const ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';

async function logged(method: string, path: string, options: Parameters<typeof apiEvent>[2] = {}): Promise<{ status: number; entry: LogEntry | undefined; body: string | undefined }> {
  const h = harness();
  const { status, result } = await h.call(method, path, options);
  return { status, entry: h.logs.at(-1), body: result.body };
}

describe('a request that matches no route is 404 with no body, before any token is read', () => {
  it.each<[string, string]>([
    ['GET', '/shelf/'],
    ['GET', '//shelf'],
    ['GET', 'shelf'],
    ['GET', ''],
    ['GET', '/'],
    ['GET', '/shelf//'],
    ['GET', `/shelf/${ID}/`],
    ['GET', `/shelf/${ID}/extra`],
    ['GET', '/Shelf'],
    ['GET', '/health'],
    ['GET', '/admin/placements'],
    ['GET', `/beans/${ID}/community/`],
    ['GET', `/beans//community`],
    ['GET', '/beans/recipes/top'],
    ['GET', `/barcodes/${ID}/open_food_facts/x`],
    ['PATCH', '/shelf'],
    ['DELETE', '/shelf'],
    ['POST', `/shelf/${ID}`],
    ['PUT', '/shelf'],
    ['HEAD', '/shelf'],
    ['HEAD', `/shelf/${ID}`],
    ['OPTIONS', '/shelf'],
    ['OPTIONS', '/apple/notifications'],
    ['get', '/shelf'],
    ['GET', '/apple/notifications'],
    ['POST', '/apple/notifications/'],
    ['POST', '/apple//notifications'],
    ['POST', '/subscription/transactions/'],
    ['GET', '/coach/explanations'],
    ['POST', '/coach/status'],
    ['DELETE', '/profile/'],
  ])('%s %j', async (method, path) => {
    for (const sub of [ALICE_SUB, null]) {
      const { status, entry, body } = await logged(method, path, { sub });
      expect(status).toBe(404);
      expect(body).toBeUndefined();
      expect(entry).toEqual({ operation: 'unknown', status: 404, request_id: 'request-1' });
    }
  });

  it('a malformed event (no path, no method, no request context) is 404, never a throw', async () => {
    const api = createApi({ store: new FakeStore(), cursorSigner: () => Promise.resolve(testSigner()), log: () => undefined, coachReview: new FakeReviewRecords(), contributors: contributorDeps() });
    const base = apiEvent('GET', '/shelf');
    for (const event of [
      { ...base, rawPath: undefined },
      { ...base, rawPath: 7 },
      { ...base, requestContext: { ...base.requestContext, http: undefined } },
      { ...base, requestContext: undefined },
    ]) {
      expect((await api(event as unknown as typeof base)).statusCode).toBe(404);
    }
  });

  it('the method is compared as sent: only upper-case verbs match', async () => {
    expect((await logged('GET', '/shelf')).status).toBe(200);
    expect((await logged('Get', '/shelf')).status).toBe(404);
  });
});

describe('a matched route without a token is 401 with the operation in the log', () => {
  it.each<[string, string, string]>([
    ['GET', '/shelf', 'listShelfEntries'],
    ['POST', '/shelf', 'createShelfEntry'],
    ['GET', `/shelf/${ID}`, 'getShelfEntry'],
    ['GET', `/shelf/not-an-id`, 'getShelfEntry'],
    ['GET', `/beans/${ID}/community`, 'getBeanCommunity'],
    ['GET', '/barcodes/x', 'lookupBarcode'],
    ['GET', '/profile', 'getProfile'],
    ['DELETE', '/account', 'deleteAccount'],
    ['POST', '/coach/explanations', 'postCoachExplanation'],
  ])('%s %s', async (method, path, operation) => {
    const { status, entry, body } = await logged(method, path, { sub: null });
    expect(status).toBe(401);
    expect(body).toBeUndefined();
    expect(entry).toEqual({ operation, status: 401, request_id: 'request-1' });
  });

  it('POST /apple/notifications needs no token: it is answered 400 for a bad body, never 401', async () => {
    const { status, entry } = await logged('POST', '/apple/notifications', { sub: null });
    expect(status).toBe(400);
    expect(entry).toEqual({ operation: 'postAppleNotification', status: 400, request_id: 'request-1', error: 'NotificationBodyRejected', reason: 'bad_content_type' });
  });
});

describe('path parameters are matched on the raw path and checked against the contract after the token', () => {
  it.each<[string, string, number]>([
    ['/shelf/not-an-id', 'getShelfEntry', 400],
    ['/shelf/%30', 'getShelfEntry', 400],
    [`/shelf/${ID}%2F`, 'getShelfEntry', 400],
    [`/shelf/%2F`, 'getShelfEntry', 400],
    ['/shelf/' + 'A'.repeat(200), 'getShelfEntry', 400],
    ['/shelf/' + 'A'.repeat(5000), 'getShelfEntry', 400],
    ['/shelf/a b', 'getShelfEntry', 400],
    ['/shelf/%C3%A9', 'getShelfEntry', 400],
    ['/shelf/é', 'getShelfEntry', 400],
    ['/shelf/a\nb', 'getShelfEntry', 400],
    ['/shelf/01jdq8z6v3w4x5y6z7a8b9c0df', 'getShelfEntry', 400],
    ['/barcodes/12345', 'lookupBarcode', 400],
    ['/barcodes/%34006381333931', 'lookupBarcode', 400],
    ['/barcodes/4006381333932', 'lookupBarcode', 400],
    ['/barcodes/4006381333931x/open_food_facts', 'lookupOpenFoodFacts', 400],
    ['/roasters/bad/coffees', 'listRoasterCoffees', 400],
    ['/label_photos/bad/complete', 'completeLabelPhoto', 400],
    ['/beans/bad/label_photos', 'createLabelPhotoUpload', 400],
    [`/catalogue_images/%41`, 'getCatalogueImage', 400],
  ])('%s is %i and logs %s', async (path, operation, status) => {
    const method = operation === 'createLabelPhotoUpload' || operation === 'completeLabelPhoto' ? 'POST' : 'GET';
    const result = await logged(method, path);
    expect(result.status).toBe(status);
    expect(result.body).toBeUndefined();
    expect(result.entry).toEqual({ operation, status, request_id: 'request-1' });
  });

  it('a valid id with the right shape reaches the handler (404 for an unknown item, not 400)', async () => {
    const { status, entry } = await logged('GET', `/shelf/${ID}`);
    expect(status).toBe(404);
    expect(entry).toEqual({ operation: 'getShelfEntry', status: 404, request_id: 'request-1' });
  });

  it('the first matching route of the method wins: /beans/{id} and /beans/{id}/... are different shapes', async () => {
    expect((await logged('GET', `/beans/${BEAN}`)).entry?.operation).toBe('getBean');
    expect((await logged('GET', `/roasters`)).entry?.operation).toBe('listRoasters');
    expect((await logged('GET', `/roasters/${ID}/coffees`)).entry?.operation).toBe('listRoasterCoffees');
    expect((await logged('GET', `/catalogue_coffees/${ID}`)).entry?.operation).toBe('getCatalogueCoffee');
    expect((await logged('PUT', `/catalogue_coffees/${ID}/look_result`, { json: { result: 'good' } })).entry?.operation).toBe('putCatalogueCoffeeLookResult');
  });
});

describe('the input guards: no query, no body, in their place in the order of checks', () => {
  const BARE: [string, string][] = [
    ['GET', `/shelf/${ID}`],
    ['DELETE', `/shelf/${ID}`],
    ['GET', `/brews/${ID}`],
    ['DELETE', `/recipes/${ID}`],
    ['GET', '/barcodes/4006381333931'],
    ['GET', `/barcodes/4006381333931/open_food_facts`],
    ['GET', `/beans/${BEAN}`],
    ['GET', `/catalogue_images/${ID}`],
    ['GET', '/tutorials'],
    ['GET', `/tutorial_pictures/${ID}`],
    ['GET', `/catalogue_pictures/${ID}`],
    ['GET', '/roaster_countries'],
    ['GET', `/catalogue_coffees/${ID}`],
    ['POST', `/beans/${BEAN}/label_photos`],
    ['POST', `/label_photos/${ID}/complete`],
    ['GET', '/profile'],
    ['GET', '/export'],
    ['DELETE', '/account'],
  ];

  it.each(BARE)('%s %s is 400 with a query string, and 400 with a body', async (method, path) => {
    const withQuery = await logged(method, path, { query: 'x=1' });
    expect(withQuery.status).toBe(400);
    expect(withQuery.body).toBeUndefined();
    const withBody = await logged(method, path, { body: '{}', headers: { 'content-type': 'application/json' } });
    expect(withBody.status).toBe(400);
    expect(withBody.body).toBeUndefined();
    // Only the error: a logged 400 carries no error name.
    expect(withBody.entry).toEqual({ operation: withBody.entry?.operation, status: 400, request_id: 'request-1' });
  });

  it.each<[string, string, string]>([
    ['POST', '/shelf', 'x=1'],
    ['POST', '/brews', 'x=1'],
    ['PUT', `/recipes/${ID}`, 'x=1'],
    ['POST', '/beans', 'x=1'],
    ['PUT', '/profile', 'x=1'],
    ['POST', '/feedback', 'x=1'],
    ['POST', '/placement_events', 'x=1'],
    ['POST', '/subscription/transactions', 'x=1'],
    ['POST', '/apple/notifications', 'x=1'],
  ])('%s %s with a query string is 400 whatever the body', async (method, path, query) => {
    const { status, body } = await logged(method, path, { query, json: {} });
    expect(status).toBe(400);
    expect(body).toBeUndefined();
  });

  it('a list takes only cursor and limit, and no body', async () => {
    expect((await logged('GET', '/shelf', { query: 'limit=2' })).status).toBe(200);
    expect((await logged('GET', '/shelf', { query: 'limit=2&limit=3' })).status).toBe(400);
    expect((await logged('GET', '/shelf', { query: 'other=1' })).status).toBe(400);
    expect((await logged('GET', '/shelf', { body: '{}' })).status).toBe(400);
    expect((await logged('GET', '/shelf', { query: 'limit=' })).status).toBe(400);
    expect((await logged('GET', '/shelf', { query: 'limit' })).status).toBe(400);
  });

  it('the token comes before the guard, the parameter check before it, and a bad id before a bad query', async () => {
    expect((await logged('GET', `/shelf/${ID}`, { sub: null, query: 'x=1' })).status).toBe(401);
    expect((await logged('GET', '/shelf/bad', { query: 'x=1' })).status).toBe(400);
    expect((await logged('GET', '/shelf/bad', { query: 'x=1' })).entry?.operation).toBe('getShelfEntry');
  });

  it('the paid check comes before the guard: a free caller with a bad query is 403, a paid one 400', async () => {
    const free = harness();
    const response = await free.call('GET', '/rankings', { query: 'bogus=1' });
    expect(response.status).toBe(403);
    expect(free.logs.at(-1)).toMatchObject({ operation: 'listRankings', status: 403, error: 'entitlement_required' });
    const paid = harness({ store: entitled(new FakeStore(), ALICE_SUB) });
    expect((await paid.call('GET', '/rankings', { query: 'bogus=1' })).status).toBe(400);
    expect((await paid.call('GET', '/rankings', { body: '{}' })).status).toBe(400);
  });

  it('the community route: an unknown bean is 404 before the guard, a known one with a query is 400 for a paid caller', async () => {
    const unknown = harness({ store: entitled(new FakeStore(), ALICE_SUB) });
    expect((await unknown.call('GET', `/beans/${ID}/community`, { query: 'x=1' })).status).toBe(404);
    expect((await unknown.call('GET', `/beans/${ID}/community`, { body: '{}' })).status).toBe(404);
    const store = entitled(new FakeStore(), ALICE_SUB);
    store.catalogue.set(BEAN, {
      bean: { bean_id: BEAN, vocabulary_version: 1, verified: true, open_food_facts_match: false, picked_attributes: {}, operator_attributes: {} },
      status: 'verified',
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    const known = harness({ store });
    expect((await known.call('GET', `/beans/${BEAN}/community`, { query: 'x=1' })).status).toBe(400);
    expect((await known.call('GET', `/beans/${BEAN}/community`, { body: '{}' })).status).toBe(400);
  });

  it('a bare route that is also write-limited: the guard comes after the counter (POST label photo with a query still counts)', async () => {
    const counts: number[] = [];
    const h = harness({ writeRateLimit: { perMinute: 5, counter: { countWrite: () => Promise.resolve(counts.push(1) > 0) } } });
    expect((await h.call('POST', `/beans/${BEAN}/label_photos`, { query: 'x=1' })).status).toBe(400);
    expect(counts).toHaveLength(1);
  });
});

describe('the route tables themselves', () => {
  it('has no two routes with the same method and path shape', () => {
    const shape = (path: string): string => path.replace(/\{[a-z_]+\}/g, '{}');
    const seen = new Set<string>();
    for (const route of [...ROUTES, ...PUBLIC_ROUTES]) {
      const key = `${route.method} ${shape(pathOf(route))}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });
});

function pathOf(route: { readonly path?: string; readonly segments?: readonly string[] }): string {
  return route.path ?? (route.segments ?? []).join('/');
}
