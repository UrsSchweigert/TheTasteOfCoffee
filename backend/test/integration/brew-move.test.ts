// (ADR 0104): moving a brew to another bag, `PUT /brews/{brew_id}` with another `shelf_entry_id`, against DynamoDB Local with
// the real router and repository. The same cases run on the in-memory table in test/repository/brew-move.test.ts; here the
// transactions, conditions and conflicts are DynamoDB's own. Skipped when DynamoDB Local does not run (see dynamodb-local.ts).
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../../src/api/router.ts';
import { BeanSchema, BrewPageSchema, BrewSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import { Repository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, brewBody, shelfBody, testSigner } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';
import { contributorDeps } from '../api/contributor-support.ts';

const local = await connectDynamoDbLocal();

describe.skipIf(!local.reachable)('moving a brew to another bag on DynamoDB Local', () => {
  let tableName = '';
  let beanA = '';
  let beanB = '';
  let repository: Repository;
  let api: ReturnType<typeof createApi>;
  const { client, documentClient } = local;

  async function call(method: string, path: string, options: RequestOptions = {}): Promise<{ status: number; body: unknown }> {
    const result = await api(apiEvent(method, path, options));
    return { status: result.statusCode ?? 0, body: result.body === undefined ? undefined : (JSON.parse(result.body) as unknown) };
  }

  const bag = async (bean: string, sub = ALICE_SUB): Promise<string> => ShelfEntrySchema.parse((await call('POST', '/shelf', { sub, json: shelfBody({ bean_id: bean }) })).body).shelf_entry_id;
  const brewIn = (entry: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ...brewBody(entry), ...extra });
  const log = async (entry: string, extra: Record<string, unknown> = {}): Promise<string> => BrewSchema.parse((await call('POST', '/brews', { json: brewIn(entry, extra) })).body).brew_id;
  const unrated = (entry: string, extra: Record<string, unknown> = {}): Record<string, unknown> => {
    const body = brewBody(entry);
    Reflect.deleteProperty(body, 'rating');
    return { ...body, ...extra };
  };
  async function count(entry: string, sub = ALICE_SUB): Promise<number> {
    const got = await documentClient.send(new GetCommand({ TableName: tableName, Key: { pk: userPk(verifiedUserId(sub)), sk: `SHELF#${entry}` }, ConsistentRead: true }));
    return Number(got.Item?.brewCount ?? 0);
  }

  beforeAll(async () => {
    tableName = await createTestTable(client);
    repository = new Repository({ client: documentClient, tableName });
    beanA = (await repository.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} })).bean.bean_id;
    beanB = BeanSchema.parse((await repository.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} })).bean).bean_id;
    const signer = testSigner();
    api = createApi({ store: repository, coachReview: new FakeReviewRecords(), contributors: contributorDeps(), cursorSigner: () => Promise.resolve(signer), log: () => undefined });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('(a, b, d) the move answers 200, both views show the new bag, the counts move by one, and a repeat changes nothing', async () => {
    const from = await bag(beanA);
    const to = await bag(beanB);
    const id = await log(from);
    await log(from);
    for (const at of ['2026-11-25T07:30:00.250+01:00', '2026-11-29T10:00:00Z']) {
      // The second round changes brewed_at in the same request (a delete and a put in layout v1).
      const body = brewIn(to, { brewed_at: at });
      const first = await call('PUT', `/brews/${id}`, { json: body });
      expect(first.status).toBe(200);
      expect(await call('PUT', `/brews/${id}`, { json: body })).toEqual(first);
      expect([await count(from), await count(to)]).toEqual([1, 1]);
      expect(BrewSchema.parse((await call('GET', `/brews/${id}`)).body).values).toMatchObject({ shelf_entry_id: to, brewed_at: at });
      const list = BrewPageSchema.parse((await call('GET', '/brews')).body).items.filter((b) => b.brew_id === id);
      expect(list.map((b) => b.values.shelf_entry_id)).toEqual([to]);
    }
  });

  it("(c) a missing bag and another user's bag are 404 and change nothing; Bob cannot move Alice's brew", async () => {
    const from = await bag(beanA);
    const bobs = await bag(beanA, BOB_SUB);
    const id = await log(from);
    expect((await call('PUT', `/brews/${id}`, { json: brewIn('01JDQ8Z6V3W4X5Y6Z7A8B9C0ZZ') })).status).toBe(404);
    expect((await call('PUT', `/brews/${id}`, { json: brewIn(bobs) })).status).toBe(404);
    expect((await call('PUT', `/brews/${id}`, { sub: BOB_SUB, json: brewIn(bobs) })).status).toBe(404);
    expect(BrewSchema.parse((await call('GET', `/brews/${id}`)).body).values.shelf_entry_id).toBe(from);
    expect([await count(from), await count(bobs, BOB_SUB)]).toEqual([1, 0]);
  });

  it('(e) 120 brews moved one by one leave both counts exact; (f) the old bag can then be removed, and not before', async () => {
    const from = await bag(beanA);
    const to = await bag(beanB);
    const ids: string[] = [];
    for (let i = 0; i < 120; i += 1) ids.push(await log(from, { brewed_at: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T07:00:00Z` }));
    expect(await count(from)).toBe(120);
    for (const [i, id] of ids.entries()) {
      expect((await call('PUT', `/brews/${id}`, { json: brewIn(to, { brewed_at: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T07:00:00Z` }) })).status).toBe(200);
      if (i === 118) {
        // One brew is left on the old bag: removing it is refused.
        expect([await count(from), await count(to)]).toEqual([1, 119]);
        expect((await call('DELETE', `/shelf/${from}`)).status).toBe(409);
      }
    }
    expect([await count(from), await count(to)]).toEqual([0, 120]);
    expect((await call('DELETE', `/shelf/${from}`)).status).toBe(204);
    expect((await call('GET', `/shelf/${from}`)).status).toBe(404);
    expect((await call('DELETE', `/shelf/${to}`)).status).toBe(409);
  });

  it('(g) give-to-get follows the bag', async () => {
    // A user of its own: the other tests of this file also rate brews of both coffees for Alice.
    const fresh = verifiedUserId('7d6c5b4a-3210-4fed-9cba-0123456789ab');
    const freshSub = '7d6c5b4a-3210-4fed-9cba-0123456789ab';
    const freshA = await bag(beanA, freshSub);
    const freshB = await bag(beanB, freshSub);
    const rated = BrewSchema.parse((await call('POST', '/brews', { sub: freshSub, json: brewBody(freshA) })).body).brew_id;
    expect([await repository.hasRatedBrewOfBean(fresh, beanA), await repository.hasRatedBrewOfBean(fresh, beanB)]).toEqual([true, false]);
    expect((await call('PUT', `/brews/${rated}`, { sub: freshSub, json: brewIn(freshB) })).status).toBe(200);
    expect([await repository.hasRatedBrewOfBean(fresh, beanA), await repository.hasRatedBrewOfBean(fresh, beanB)]).toEqual([false, true]);
    expect((await call('PUT', `/brews/${rated}`, { sub: freshSub, json: unrated(freshA) })).status).toBe(200);
    expect(await repository.hasRatedBrewOfBean(fresh, beanB)).toBe(false);
  });

  it('(h) moves and writes that race on the same bags end with exact counts (the retries of ADR 0012)', async () => {
    const from = await bag(beanA);
    const to = await bag(beanB);
    const ids: string[] = [];
    for (let i = 0; i < 12; i += 1) ids.push(await log(from));
    // Twelve moves, and at the same time six new brews on the old bag and six on the target.
    const results = await Promise.all([
      ...ids.map((id) => call('PUT', `/brews/${id}`, { json: brewIn(to) })),
      ...Array.from({ length: 6 }, () => call('POST', '/brews', { json: brewBody(from) })),
      ...Array.from({ length: 6 }, () => call('POST', '/brews', { json: brewBody(to) })),
    ]);
    // A call that lost all its retries answers 409 or 503 and wrote nothing; the counts must match what is stored either way.
    for (const result of results) expect([200, 201, 409, 503]).toContain(result.status);
    const stored = BrewPageSchema.parse((await call('GET', '/brews', { query: 'limit=100' })).body).items;
    const where = (entry: string): number => stored.filter((b) => b.values.shelf_entry_id === entry).length;
    expect([await count(from), await count(to)]).toEqual([where(from), where(to)]);
    expect(where(from) + where(to)).toBe(12 + results.filter((r, i) => i >= 12 && r.status === 201).length);
  });
});
