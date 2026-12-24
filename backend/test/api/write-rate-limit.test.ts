// The per-user write rate limit (M19-T28): off by default, 429 with Retry-After over the limit, fail open,
// no write on read routes, the user from the token only, and the route table marks exactly the write routes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/api/router.ts';
import { DEFAULT_WRITE_RATE_LIMIT_PER_MINUTE, writeRateLimitFromEnv, writeRateRetryAfter } from '../../src/api/write-rate-limit.ts';
import type { WriteRateCounter } from '../../src/api/write-rate-limit.ts';
import { AccountDeletedError, Repository, WriteConflictError, userPk } from '../../src/repository/index.ts';
import type { UserId } from '../../src/auth/user-id.ts';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BEAN, BOB_SUB, brewBody, harness, recipeBody, shelfBody } from './helpers.ts';

const NOW = '2026-11-25T12:00:10.000Z';

/** The real repository counter over an in-memory table, so the whole path from the route to the item is tested. */
function realCounter(clock: { now: Date }): { counter: Repository; table: ConditionTable } {
  const table = new ConditionTable();
  const counter = new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now), sleep: () => Promise.resolve() });
  return { counter, table };
}

function limited(perMinute: number, counter: WriteRateCounter, clock: { now: Date }): ReturnType<typeof harness> {
  const store = new FakeStore();
  store.now = clock.now;
  return harness({ store, now: () => clock.now, writeRateLimit: { counter, perMinute } });
}

describe('write rate limit', () => {
  it('is off when nothing is wired: any number of writes pass', async () => {
    const h = harness({});
    for (let i = 0; i < 5; i += 1) expect((await h.call('POST', '/shelf', { json: shelfBody() })).status).toBe(201);
  });

  it('below the limit passes; above gives 429 with Retry-After and no body; the next minute passes again', async () => {
    const clock = { now: new Date(NOW) };
    const { counter, table } = realCounter(clock);
    const h = limited(3, counter, clock);
    for (let i = 0; i < 3; i += 1) expect((await h.call('POST', '/shelf', { json: shelfBody() })).status).toBe(201);
    const refused = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(refused.status).toBe(429);
    expect(refused.result.body).toBeUndefined();
    expect(refused.result.headers?.['retry-after']).toBe('50');
    expect(refused.result.headers?.['cache-control']).toBe('no-store');
    // The refused request did nothing: three entries, and the counter still says three.
    expect(((await h.call('GET', '/shelf')).body as { items: unknown[] }).items).toHaveLength(3);
    expect(table.get(userPk(verifiedUserId(ALICE_SUB)), 'WRITE_RATE#2026-11-25T12:00')).toMatchObject({ writes: 3 });
    expect(h.logs.find((entry) => entry.status === 429)).toMatchObject({ operation: 'createShelfEntry', status: 429, error: 'WriteRateLimited' });
    clock.now = new Date('2026-11-25T12:01:00.000Z');
    h.store.now = clock.now;
    expect((await h.call('POST', '/shelf', { json: shelfBody() })).status).toBe(201);
  });

  it('counts per user: Bob is not limited by Alice, and the user is the token subject only', async () => {
    const clock = { now: new Date(NOW) };
    const seen: UserId[] = [];
    const counter: WriteRateCounter = {
      countWrite: (user) => {
        seen.push(user);
        return Promise.resolve(true);
      },
    };
    const h = limited(1, counter, clock);
    await h.call('POST', '/shelf', { json: shelfBody(), sub: ALICE_SUB, headers: { 'x-user-id': BOB_SUB } });
    await h.call('POST', '/shelf', { json: shelfBody(), sub: BOB_SUB });
    expect(seen.map((user) => user.value)).toEqual([ALICE_SUB, BOB_SUB]);
    const real = realCounter(clock);
    const h2 = limited(1, real.counter, clock);
    expect((await h2.call('POST', '/shelf', { json: shelfBody(), sub: ALICE_SUB })).status).toBe(201);
    expect((await h2.call('POST', '/shelf', { json: shelfBody(), sub: ALICE_SUB })).status).toBe(429);
    expect((await h2.call('POST', '/shelf', { json: shelfBody(), sub: BOB_SUB })).status).toBe(201);
  });

  it('a failing counter write does not block the request (fail open) and is logged as a fixed word', async () => {
    const clock = { now: new Date(NOW) };
    const counter: WriteRateCounter = { countWrite: () => Promise.reject(new Error('secret table text')) };
    const h = limited(1, counter, clock);
    const response = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(response.status).toBe(201);
    expect(h.logs.some((entry) => entry.reason === 'write_rate_counter_failed' && entry.error === 'Error')).toBe(true);
    expect(JSON.stringify(h.logs)).not.toContain('secret table text');
  });

  it('read routes do no counter write; write routes do exactly one', async () => {
    const clock = { now: new Date(NOW) };
    let writes = 0;
    const counter: WriteRateCounter = {
      countWrite: () => {
        writes += 1;
        return Promise.resolve(true);
      },
    };
    const h = limited(100, counter, clock);
    const created = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(writes).toBe(1);
    const id = (created.body as { shelf_entry_id: string }).shelf_entry_id;
    for (const path of ['/shelf', `/shelf/${id}`, '/brews', '/recipes', '/profile', '/export', '/shelf_community', `/beans/${BEAN}`]) await h.call('GET', path);
    expect(writes).toBe(1);
    await h.call('POST', '/brews', { json: brewBody(id) });
    await h.call('POST', '/recipes', { json: recipeBody() });
    expect(writes).toBe(3);
  });

  it('a request refused before the counter (bad path parameter, no token) is not counted', async () => {
    const clock = { now: new Date(NOW) };
    let writes = 0;
    const h = limited(100, { countWrite: () => ((writes += 1), Promise.resolve(true)) }, clock);
    expect((await h.call('PUT', '/shelf/not-an-id', { json: shelfBody() })).status).toBe(400);
    expect((await h.call('POST', '/shelf', { json: shelfBody(), sub: null })).status).toBe(401);
    expect(writes).toBe(0);
  });

  it('a business write that raced and was repeated by the router counts once (one counter write per request)', async () => {
    const clock = { now: new Date(NOW) };
    let writes = 0;
    const counter: WriteRateCounter = { countWrite: () => ((writes += 1), Promise.resolve(true)) };
    const h = limited(100, counter, clock);
    const original = h.store.createShelfEntry.bind(h.store);
    let raced = 0;
    h.store.createShelfEntry = (user, input) => {
      raced += 1;
      return raced <= 2 ? Promise.reject(new WriteConflictError('raced')) : original(user, input);
    };
    const response = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(response.status).toBe(201);
    expect(raced).toBe(3);
    expect(writes).toBe(1);
  });

  it('when the counter keeps conflicting with parallel requests the route answers 429 with Retry-After and never passes uncounted', async () => {
    const clock = { now: new Date(NOW) };
    const h = limited(100, { countWrite: () => Promise.reject(new WriteConflictError('conflict')) }, clock);
    const response = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(response.status).toBe(429);
    expect(response.result.headers?.['retry-after']).toBe('50');
    expect(((await h.call('GET', '/shelf')).body as { items: unknown[] }).items).toHaveLength(0);
  });

  it('a deleted account is not limited and not logged as a counter failure; the handler refuses it', async () => {
    const clock = { now: new Date(NOW) };
    const h = limited(100, { countWrite: () => Promise.reject(new AccountDeletedError('deleted')) }, clock);
    const response = await h.call('POST', '/shelf', { json: shelfBody() });
    expect(response.status).not.toBe(429);
    expect(h.logs.some((entry) => entry.reason === 'write_rate_counter_failed')).toBe(false);
    expect(h.logs.some((entry) => entry.reason === 'write_rate_account_deleted')).toBe(true);
  });

  it('POST /feedback is never counted nor refused by the write rate limit; its 429 stays the daily limit (ADR 0101)', async () => {
    const clock = { now: new Date(NOW) };
    let writes = 0;
    const counter: WriteRateCounter = { countWrite: () => ((writes += 1), Promise.resolve(false)) };
    const h = limited(1, counter, clock);
    const feedback = { vocabulary_version: 5, topic: 'wish', satisfaction: 4, app_version: '1.2.3', message: 'one' };
    const response = await h.call('POST', '/feedback', { json: feedback });
    expect(response.status).toBe(204);
    expect(writes).toBe(0);
    // The counter refuses every write, and still a shelf write is the one that gets the 429.
    expect((await h.call('POST', '/shelf', { json: shelfBody() })).status).toBe(429);
    expect(writes).toBe(1);
    // Over the daily limit the answer is 429 with Retry-After from the feedback's own limit, not from the minute.
    const limitedDaily = harness({ store: h.store, now: () => clock.now, feedback: { dailyLimit: 1 }, writeRateLimit: { counter, perMinute: 1 } });
    const second = await limitedDaily.call('POST', '/feedback', { json: feedback });
    expect(second.status).toBe(429);
    expect(Number(second.result.headers?.['retry-after'])).toBeGreaterThan(60);
  });

  it('DELETE /account is never limited', async () => {
    const clock = { now: new Date(NOW) };
    const h = limited(1, { countWrite: () => Promise.resolve(false) }, clock);
    const response = await h.call('DELETE', '/account');
    expect(response.status).not.toBe(429);
  });
});

describe('the route table', () => {
  const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as { paths: Record<string, Record<string, { operationId?: string; responses?: Record<string, unknown> }>> };
  const responses = new Map<string, Record<string, unknown>>();
  for (const item of Object.values(contract.paths)) for (const op of Object.values(item)) if (op.operationId !== undefined) responses.set(op.operationId, op.responses ?? {});

  it('marks every write route except DELETE /account, the feedback and the coach, and no read route', () => {
    // postFeedback and postCoachRating: their own daily limits; their 429 means only that (ADR 0101, ADR 0117).
    const exempt = new Set(['deleteAccount', 'postCoachExplanation', 'postCoachShopExplanation', 'postCoachBrewStep', 'postFeedback', 'postCoachRating']);
    for (const route of ROUTES) {
      const expected = route.method !== 'GET' && !exempt.has(route.operation);
      expect({ operation: route.operation, marked: route.rateLimited === true }).toEqual({ operation: route.operation, marked: expected });
    }
  });

  it('every marked route documents 429 in the contract', () => {
    for (const route of ROUTES) if (route.rateLimited === true) expect(Object.keys(responses.get(route.operation) ?? {})).toContain('429');
  });
});

describe('configuration', () => {
  const counter: WriteRateCounter = { countWrite: () => Promise.resolve(true) };
  it('is off unless the switch is exactly "true"', () => {
    for (const value of [undefined, '', 'false', 'TRUE', '1', 'on', ' true']) expect(writeRateLimitFromEnv(counter, value, '10')).toBeUndefined();
    expect(writeRateLimitFromEnv(counter, 'true', '10')?.perMinute).toBe(10);
  });
  it('a missing or bad limit falls back to the default', () => {
    for (const value of [undefined, '', '0', '-1', '1.5', 'x', '10001', '99999999']) expect(writeRateLimitFromEnv(counter, 'true', value)?.perMinute).toBe(DEFAULT_WRITE_RATE_LIMIT_PER_MINUTE);
  });
  it('Retry-After is the whole seconds to the next UTC minute, 1 to 60', () => {
    expect(writeRateRetryAfter(new Date('2026-11-25T12:00:00.000Z'))).toBe(60);
    expect(writeRateRetryAfter(new Date('2026-11-25T12:00:10.000Z'))).toBe(50);
    expect(writeRateRetryAfter(new Date('2026-11-25T12:00:59.999Z'))).toBe(1);
  });
});
