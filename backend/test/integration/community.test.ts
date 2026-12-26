// GET /beans/{bean_id}/community against DynamoDB Local (M4-T11): the router,
// the real Repository (profile, catalogue, the give-to-get Query of the
// caller's own brews) and the real AggregateRepository on a fresh table. The
// in-memory suite (test/api/community.test.ts) has the full matrix; this one
// checks the DynamoDB expressions. Run with `npm run test:integration`.
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIN_RATERS } from '../../src/aggregation/config.ts';
import { createApi } from '../../src/api/router.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { aggregateAllKey, AggregateRepository, Repository } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { RUN_DAY, aggItem, storedAggregate } from '../repository/aggregate-fixtures.ts';
import type { Item } from '../repository/fake-table.ts';
import { apiEvent, brewBody, shelfBody, testSigner, withField } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { contributorDeps } from '../api/contributor-support.ts';

const local = await connectDynamoDbLocal();

const NOW = new Date(`${RUN_DAY}T12:00:00.000Z`);
const DAY = 86_400_000;
const CAROL_SUB = '7c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const DAVE_SUB = '8d2e3f4a-5b6c-4d7e-9f80-1b2c3d4e5f60';
const PROFILE = { locale: 'en', consent: { contribute_to_aggregates: false } };

describe.skipIf(!local.reachable)('GET /beans/{bean_id}/community on DynamoDB Local', () => {
  let tableName = '';
  let beanId = '';
  let otherBeanId = '';
  let clock = new Date(NOW.getTime() - 60 * DAY);
  let api: ReturnType<typeof createApi>;
  const logs: LogEntry[] = [];
  const { client, documentClient } = local;
  const now = (): Date => new Date(clock);

  async function call(method: string, path: string, options: RequestOptions = {}): Promise<{ status: number; body: unknown }> {
    const result = await api(apiEvent(method, path, options));
    return { status: result.statusCode ?? 0, body: result.body === undefined ? undefined : (JSON.parse(result.body) as unknown) };
  }

  async function put(item: Item): Promise<void> {
    await documentClient.send(new PutCommand({ TableName: tableName, Item: item }));
  }

  beforeAll(async () => {
    tableName = await createTestTable(client);
    const repository = new Repository({ client: documentClient, tableName, now });
    beanId = (await repository.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} })).bean.bean_id;
    otherBeanId = (await repository.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} })).bean.bean_id;
    const signer = testSigner();
    api = createApi({
      store: repository,
      coachReview: new FakeReviewRecords(), contributors: contributorDeps(),
      aggregates: new AggregateRepository({ client: documentClient, tableName, now }),
      cursorSigner: () => Promise.resolve(signer),
      log: (entry) => logs.push(entry),
      now,
    });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('the threshold, the entitlement and give-to-get from the caller’s own brews', async () => {
    const path = `/beans/${beanId}/community`;
    // Carol's trial ended long ago (free); Dave starts his trial today.
    expect((await call('PUT', '/profile', { sub: CAROL_SUB, json: PROFILE })).status).toBe(200);
    clock = new Date(NOW);
    expect((await call('PUT', '/profile', { sub: DAVE_SUB, json: PROFILE })).status).toBe(200);

    await put(storedAggregate(aggItem({ bean: beanId, raters: MIN_RATERS - 1 })));
    expect(await call('GET', path, { sub: DAVE_SUB })).toEqual({ status: 200, body: { status: 'not_enough_ratings' } });
    expect(await call('GET', path, { sub: CAROL_SUB })).toEqual({ status: 403, body: undefined });

    // A shelf entry, an unrated brew, and a rated brew of another bean do not unlock.
    const shelf = (await call('POST', '/shelf', { sub: CAROL_SUB, json: shelfBody({ bean_id: beanId }) })).body as { shelf_entry_id: string };
    expect((await call('GET', path, { sub: CAROL_SUB })).status).toBe(403);
    expect((await call('POST', '/brews', { sub: CAROL_SUB, json: withField(brewBody(shelf.shelf_entry_id), 'rating', undefined) })).status).toBe(201);
    const other = (await call('POST', '/shelf', { sub: CAROL_SUB, json: shelfBody({ bean_id: otherBeanId }) })).body as { shelf_entry_id: string };
    expect((await call('POST', '/brews', { sub: CAROL_SUB, json: brewBody(other.shelf_entry_id) })).status).toBe(201);
    expect((await call('GET', path, { sub: CAROL_SUB })).status).toBe(403);

    // A rated brew of the bean unlocks the overall only, and nothing below MIN_RATERS raters.
    const rated = (await call('POST', '/brews', { sub: CAROL_SUB, json: brewBody(shelf.shelf_entry_id) })).body as { brew_id: string };
    expect(await call('GET', path, { sub: CAROL_SUB })).toEqual({ status: 200, body: { status: 'not_enough_ratings' } });
    expect(await new Repository({ client: documentClient, tableName }).hasRatedBrewOfBean(verifiedUserId(DAVE_SUB), beanId)).toBe(false);

    await put(storedAggregate(aggItem({ bean: beanId, raters: MIN_RATERS })));
    await put(storedAggregate(aggItem({ bean: beanId, method: 'v60', raters: MIN_RATERS })));
    await put(storedAggregate(aggItem({ bean: beanId, method: 'espresso', raters: MIN_RATERS - 1 })));
    expect(await call('GET', path, { sub: CAROL_SUB })).toEqual({ status: 200, body: { status: 'overall_only', verified: false, overall: 4, raters: MIN_RATERS } });
    const full = await call('GET', path, { sub: DAVE_SUB });
    expect(full.status).toBe(200);
    expect(full.body).toMatchObject({ status: 'ok', verified: false, overall: 4, raters: MIN_RATERS, methods: [{ method: 'v60', overall: 4 }] });

    // Removing the rated brew locks again.
    expect((await call('DELETE', `/brews/${rated.brew_id}`, { sub: CAROL_SUB })).status).toBe(204);
    expect((await call('GET', path, { sub: CAROL_SUB })).status).toBe(403);
  });

  it('404 for an unknown bean before the entitlement; a corrupt item is a 500 with no body', async () => {
    expect(await call('GET', '/beans/01ARZ3NDEKTSV4RRFFQ69G5FAV/community', { sub: CAROL_SUB })).toEqual({ status: 404, body: undefined });
    await put({ ...aggregateAllKey(beanId), type: 'AGGREGATE', raters: 'many' });
    expect(await call('GET', `/beans/${beanId}/community`, { sub: DAVE_SUB })).toEqual({ status: 500, body: undefined });
    expect(logs.at(-1)).toEqual({ operation: 'getBeanCommunity', status: 500, request_id: 'request-1', error: 'CorruptItemError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) });
    const text = JSON.stringify(logs);
    for (const leaked of [CAROL_SUB, DAVE_SUB, beanId]) expect(text).not.toContain(leaked);
  });
});
