// the change cursor and the Idempotency-Key through the router with the real repository over an in-memory table
// that evaluates conditions, so the whole path from the header or the query to the stored item is tested.
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/api/router.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { ShelfEntryPageSchema } from '../../src/generated/contract.ts';
import { IDEMPOTENCY_TTL_SECONDS, Repository, SYNC_RESYNC_WINDOW_MS, idempotencyKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { ALICE_SUB, BEAN, BOB_SUB, apiEvent, beanBody, brewBody, recipeBody, shelfBody, testSigner } from './helpers.ts';
import type { RequestOptions } from './helpers.ts';
import { contributorDeps } from './contributor-support.ts';

const START = Date.parse('2026-12-01T12:00:00.000Z');
const MINUTE = 60_000;
const REQUEST_UUID = '7b0c6a52-3d1e-4f60-9a8b-1c2d3e4f5a6b';
const REQUEST_UUID_2 = '9f8e7d6c-5b4a-4392-8170-a1b2c3d4e5f6';

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, unknown>;
}

function setup(): {
  table: ConditionTable;
  clock: { ms: number };
  logs: LogEntry[];
  call: (method: string, path: string, options?: RequestOptions) => Promise<Reply>;
  repo: Repository;
} {
  const table = new ConditionTable();
  table.put({ pk: `BEAN#${BEAN}`, sk: 'META', beanId: BEAN, status: 'verified' });
  const clock = { ms: START };
  const repo = new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.ms), sleep: () => Promise.resolve() });
  const signer = testSigner();
  const logs: LogEntry[] = [];
  const api = createApi({
    store: repo,
    cursorSigner: () => Promise.resolve(signer),
    log: (entry) => logs.push(entry),
    coachReview: new FakeReviewRecords(), contributors: contributorDeps(),
    now: () => new Date(clock.ms),
    retryDelayMs: () => 0,
  });
  return {
    table,
    clock,
    logs,
    repo,
    async call(method, path, options) {
      const result = await api(apiEvent(method, path, options));
      const contentType = String(result.headers?.['content-type'] ?? '');
      return {
        status: result.statusCode ?? 0,
        body: result.body !== undefined && contentType.startsWith('application/json') ? (JSON.parse(result.body) as unknown) : result.body,
        headers: result.headers ?? {},
      };
    },
  };
}

interface Page {
  items: { shelf_entry_id?: string; brew_id?: string; recipe_id?: string }[];
  next_cursor?: string;
  sync_cursor?: string;
  deleted_ids?: string[];
  full_resync?: boolean;
}
const idsOf = (page: Page): string[] => page.items.map((item) => item.shelf_entry_id ?? item.brew_id ?? item.recipe_id ?? '');
const keyHeader = (key: string): Record<string, string> => ({ 'idempotency-key': key });

describe('GET with updated_since (M19-T60)', () => {
  it('a full pull answers sync_cursor and no deleted_ids; the page is as before without it', async () => {
    const { call } = setup();
    const created = await call('POST', '/shelf', { json: shelfBody() });
    const reply = await call('GET', '/shelf');
    expect(reply.status).toBe(200);
    const page = ShelfEntryPageSchema.parse(reply.body);
    expect(page.items).toHaveLength(1);
    expect(page.sync_cursor).toMatch(/^[A-Za-z0-9_-]{1,512}$/);
    expect(page.deleted_ids).toBeUndefined();
    expect(page.full_resync).toBeUndefined();
    expect((created.body as { shelf_entry_id: string }).shelf_entry_id).toBe(page.items[0]?.shelf_entry_id);
  });

  it('an incremental pull returns what changed and the ids deleted since, on all three lists', async () => {
    const { call, clock } = setup();
    const entryA = ((await call('POST', '/shelf', { json: shelfBody() })).body as { shelf_entry_id: string }).shelf_entry_id;
    const recipeA = ((await call('POST', '/recipes', { json: recipeBody() })).body as { recipe_id: string }).recipe_id;
    const brewA = ((await call('POST', '/brews', { json: brewBody(entryA) })).body as { brew_id: string }).brew_id;
    clock.ms += 30 * MINUTE;
    const cursors: Record<string, string> = {};
    for (const list of ['shelf', 'brews', 'recipes']) cursors[list] = ((await call('GET', `/${list}`)).body as Page).sync_cursor ?? '';
    clock.ms += 30 * MINUTE;
    const entryB = ((await call('POST', '/shelf', { json: shelfBody() })).body as { shelf_entry_id: string }).shelf_entry_id;
    expect((await call('DELETE', `/recipes/${recipeA}`)).status).toBe(204);
    expect((await call('DELETE', `/brews/${brewA}`)).status).toBe(204);
    clock.ms += MINUTE;
    const shelf = (await call('GET', '/shelf', { query: `updated_since=${cursors.shelf ?? ''}` })).body as Page;
    expect(idsOf(shelf)).toEqual([entryB]);
    expect(shelf.deleted_ids).toEqual([]);
    const brews = (await call('GET', '/brews', { query: `updated_since=${cursors.brews ?? ''}` })).body as Page;
    expect(brews.items).toEqual([]);
    expect(brews.deleted_ids).toEqual([brewA]);
    const recipes = (await call('GET', '/recipes', { query: `updated_since=${cursors.recipes ?? ''}` })).body as Page;
    expect(recipes.deleted_ids).toEqual([recipeA]);
    expect(recipes.sync_cursor).not.toBe(cursors.recipes);
  });

  it('an unchanged account: empty page, the same cursor, and one read of the table', async () => {
    const { call, clock, table } = setup();
    await call('POST', '/shelf', { json: shelfBody() });
    clock.ms += 10 * MINUTE;
    const first = (await call('GET', '/shelf')).body as Page;
    clock.ms += 10 * MINUTE;
    const gets = table.gets;
    const queries = table.queries;
    const again = await call('GET', '/shelf', { query: `updated_since=${first.sync_cursor ?? ''}` });
    expect(again.body).toEqual({ items: [], sync_cursor: first.sync_cursor, deleted_ids: [] });
    expect(table.gets - gets).toBe(1);
    expect(table.queries - queries).toBe(0);
  });

  it('pages carry one sync_cursor and the page cursor works with updated_since', async () => {
    const { call, clock } = setup();
    clock.ms += MINUTE;
    const since = ((await call('GET', '/recipes')).body as Page).sync_cursor ?? '';
    clock.ms += 10 * MINUTE;
    const made: string[] = [];
    for (let i = 0; i < 5; i += 1) made.push(((await call('POST', '/recipes', { json: recipeBody() })).body as { recipe_id: string }).recipe_id);
    clock.ms += MINUTE;
    const seen: string[] = [];
    const syncCursors = new Set<string>();
    let cursor: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const query = `updated_since=${since}&limit=2${cursor === undefined ? '' : `&cursor=${cursor}`}`;
      const reply = await call('GET', '/recipes', { query });
      expect(reply.status).toBe(200);
      const page = reply.body as Page;
      seen.push(...idsOf(page));
      syncCursors.add(page.sync_cursor ?? '');
      cursor = page.next_cursor;
      if (cursor === undefined) break;
      clock.ms += 5 * MINUTE;
    }
    expect(seen).toEqual([...made].sort().reverse());
    expect(syncCursors.size).toBe(1);
  });

  it('a cursor older than the deletion records reach is full_resync: an empty page, no cursors', async () => {
    const { call, clock } = setup();
    await call('POST', '/shelf', { json: shelfBody() });
    const since = ((await call('GET', '/shelf')).body as Page).sync_cursor ?? '';
    clock.ms += SYNC_RESYNC_WINDOW_MS + 5 * MINUTE;
    const reply = await call('GET', '/shelf', { query: `updated_since=${since}` });
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({ items: [], full_resync: true });
  });

  it('is signed for its route: another list, a page cursor, another user and garbage are 400; nothing is read', async () => {
    const { call, table } = setup();
    await call('POST', '/shelf', { json: shelfBody() });
    for (let i = 0; i < 3; i += 1) await call('POST', '/recipes', { json: recipeBody() });
    const shelf = ((await call('GET', '/shelf')).body as Page).sync_cursor ?? '';
    const recipes = (await call('GET', '/recipes', { query: 'limit=1' })).body as Page;
    const bobs = ((await call('GET', '/shelf', { sub: BOB_SUB })).body as Page).sync_cursor ?? '';
    const reads = table.gets + table.queries;
    for (const [path, value] of [
      ['/brews', shelf],
      ['/recipes', shelf],
      ['/shelf', bobs],
      ['/recipes', recipes.next_cursor ?? 'missing'],
      ['/shelf', 'not-issued'],
      ['/shelf', `${shelf}x`],
      ['/shelf', 'a'.repeat(513)],
    ] as const) {
      expect((await call('GET', path, { query: `updated_since=${value}` })).status).toBe(400);
    }
    // And the other way: a sync cursor is not a page cursor.
    expect((await call('GET', '/shelf', { query: `cursor=${shelf}` })).status).toBe(400);
    expect(table.gets + table.queries).toBe(reads);
    // The user of the cursor is the token's: Bob's own cursor works for Bob.
    expect((await call('GET', '/shelf', { query: `updated_since=${bobs}`, sub: BOB_SUB })).status).toBe(200);
  });

  it('never shows another user changes or deletions, and the user comes from the token only', async () => {
    const { call, clock } = setup();
    const alice = ((await call('POST', '/recipes', { json: recipeBody() })).body as { recipe_id: string }).recipe_id;
    const bob = ((await call('POST', '/recipes', { json: recipeBody(), sub: BOB_SUB })).body as { recipe_id: string }).recipe_id;
    const gone = ((await call('POST', '/recipes', { json: recipeBody(), sub: BOB_SUB })).body as { recipe_id: string }).recipe_id;
    clock.ms += MINUTE;
    await call('DELETE', `/recipes/${gone}`, { sub: BOB_SUB });
    clock.ms += 10 * MINUTE;
    const since = ((await call('GET', '/recipes', { sub: BOB_SUB })).body as Page).sync_cursor ?? '';
    const forged = await call('GET', '/recipes', { sub: ALICE_SUB, query: `updated_since=${since}` });
    expect(forged.status).toBe(400);
    clock.ms += 5 * MINUTE;
    const mine = (await call('GET', '/recipes', { query: `limit=100`, headers: { 'x-user-id': BOB_SUB } })).body as Page;
    expect(idsOf(mine)).toEqual([alice]);
    const bobsPage = (await call('GET', '/recipes', { sub: BOB_SUB, query: `updated_since=${since}` })).body as Page;
    expect(idsOf(bobsPage)).toEqual([]);
    expect(bobsPage.deleted_ids).toEqual([]);
    expect(bob).toBeDefined();
  });

  it('a page cursor of one mode with the other mode is 400: a full pull with updated_since, an incremental one without, or with another time', async () => {
    const { call, clock } = setup();
    for (let i = 0; i < 3; i += 1) await call('POST', '/recipes', { json: recipeBody() });
    clock.ms += 10 * MINUTE;
    const full = (await call('GET', '/recipes', { query: 'limit=1' })).body as Page;
    const since = full.sync_cursor ?? '';
    clock.ms += 10 * MINUTE;
    await call('POST', '/recipes', { json: recipeBody() });
    await call('POST', '/recipes', { json: recipeBody() });
    clock.ms += MINUTE;
    const incremental = (await call('GET', '/recipes', { query: `updated_since=${since}&limit=1` })).body as Page;
    expect(incremental.next_cursor).toBeDefined();
    expect(full.next_cursor).toBeDefined();
    expect((await call('GET', '/recipes', { query: `cursor=${full.next_cursor ?? ''}&updated_since=${since}` })).status).toBe(400);
    expect((await call('GET', '/recipes', { query: `cursor=${incremental.next_cursor ?? ''}` })).status).toBe(400);
    const other = ((await call('GET', '/recipes')).body as Page).sync_cursor ?? '';
    expect((await call('GET', '/recipes', { query: `cursor=${incremental.next_cursor ?? ''}&updated_since=${other}` })).status).toBe(400);
    // Each in its own mode still works.
    expect((await call('GET', '/recipes', { query: `cursor=${full.next_cursor ?? ''}` })).status).toBe(200);
    expect((await call('GET', '/recipes', { query: `cursor=${incremental.next_cursor ?? ''}&updated_since=${since}` })).status).toBe(200);
  });

  it('malformed updated_since queries and unknown query names are 400', async () => {
    const { call } = setup();
    expect((await call('GET', '/shelf', { query: 'updated_since=' })).status).toBe(400);
    expect((await call('GET', '/shelf', { query: 'updated_since=a&updated_since=b' })).status).toBe(400);
    expect((await call('GET', '/shelf', { query: 'since=a' })).status).toBe(400);
  });
});

describe('Idempotency-Key (M19-T63)', () => {
  it('a repeat with the same body answers 200 with the first result and creates nothing', async () => {
    const { call, table } = setup();
    const first = await call('POST', '/shelf', { json: shelfBody(), headers: keyHeader(REQUEST_UUID) });
    expect(first.status).toBe(201);
    const again = await call('POST', '/shelf', { json: shelfBody(), headers: keyHeader(REQUEST_UUID) });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(idsOf((await call('GET', '/shelf')).body as Page)).toHaveLength(1);
    const item = table.get(userPk(verifiedUserId(ALICE_SUB)), `IDEM#shelf#${REQUEST_UUID}`);
    expect(item).toMatchObject({ type: 'IDEMPOTENCY', resultId: (first.body as { shelf_entry_id: string }).shelf_entry_id, expires_at: Math.floor(START / 1000) + IDEMPOTENCY_TTL_SECONDS });
    // The item holds a hash of the parsed body, not the body.
    expect(JSON.stringify(item)).not.toContain('purchase_date');
    expect(item?.bodyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('compares the parsed body, not its bytes: spacing and key order do not matter', async () => {
    const { call } = setup();
    const body = shelfBody();
    const first = await call('POST', '/shelf', { json: body, headers: keyHeader(REQUEST_UUID) });
    const reordered = Object.fromEntries(Object.entries(body).reverse());
    const again = await call('POST', '/shelf', { body: JSON.stringify(reordered, null, 3), headers: { 'content-type': 'application/json', ...keyHeader(REQUEST_UUID) } });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
  });

  it('the same key with another body is 409 with no body, and nothing is created', async () => {
    const { call } = setup();
    await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    const other = await call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID) });
    expect(other.status).toBe(409);
    expect(other.body).toBeUndefined();
    expect(idsOf((await call('GET', '/recipes')).body as Page)).toHaveLength(1);
  });

  it('works on all four creates, each route with its own keys', async () => {
    const { call } = setup();
    const entry = ((await call('POST', '/shelf', { json: shelfBody() })).body as { shelf_entry_id: string }).shelf_entry_id;
    for (const [path, body] of [
      ['/beans', beanBody()],
      ['/shelf', shelfBody()],
      ['/brews', brewBody(entry)],
      ['/recipes', recipeBody()],
    ] as const) {
      const first = await call('POST', path, { json: body, headers: keyHeader(REQUEST_UUID) });
      expect(first.status, path).toBe(201);
      const again = await call('POST', path, { json: body, headers: keyHeader(REQUEST_UUID) });
      expect(again.status, path).toBe(200);
      expect(again.body, path).toEqual(first.body);
    }
    // One key on one route does not touch another route: the shelf entry above and the one made with REQUEST_UUID are two.
    expect(idsOf((await call('GET', '/shelf')).body as Page)).toHaveLength(2);
  });

  it('a bean repeat with another body is 409', async () => {
    const { call } = setup();
    expect((await call('POST', '/beans', { json: beanBody(), headers: keyHeader(REQUEST_UUID) })).status).toBe(201);
    expect((await call('POST', '/beans', { json: beanBody({}, { process: 'natural', roast_level: 'dark' }), headers: keyHeader(REQUEST_UUID) })).status).toBe(409);
  });

  it('keys are per user: the same key and body for Bob creates his own record, and never returns Alice his', async () => {
    const { call } = setup();
    const alice = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    const bob = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID), sub: BOB_SUB });
    expect(bob.status).toBe(201);
    expect((bob.body as { recipe_id: string }).recipe_id).not.toBe((alice.body as { recipe_id: string }).recipe_id);
    expect((await call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID), sub: BOB_SUB })).status).toBe(409);
    expect(idsOf((await call('GET', '/recipes', { sub: BOB_SUB })).body as Page)).toEqual([(bob.body as { recipe_id: string }).recipe_id]);
  });

  it('takes no user from the header, and a body field cannot name one', async () => {
    const { call, table } = setup();
    const reply = await call('POST', '/recipes', { json: recipeBody(), headers: { ...keyHeader(REQUEST_UUID), 'x-user-id': BOB_SUB } });
    expect(reply.status).toBe(201);
    expect(table.get(userPk(verifiedUserId(BOB_SUB)), `IDEM#recipes#${REQUEST_UUID}`)).toBeUndefined();
    expect(table.get(userPk(verifiedUserId(ALICE_SUB)), `IDEM#recipes#${REQUEST_UUID}`)).toBeDefined();
  });

  it('a header that is not a UUID is 400 and nothing is created; upper case is the same key', async () => {
    const { call } = setup();
    for (const bad of ['', 'abc', `${REQUEST_UUID}0`, `${REQUEST_UUID},${REQUEST_UUID_2}`, ' ' + REQUEST_UUID, REQUEST_UUID.replaceAll('-', '')]) {
      const reply = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(bad) });
      expect(reply.status, bad).toBe(400);
    }
    expect(idsOf((await call('GET', '/recipes')).body as Page)).toHaveLength(0);
    const first = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    const again = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID.toUpperCase()) });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
  });

  it('without the header each create is its own, as before', async () => {
    const { call, table } = setup();
    expect((await call('POST', '/recipes', { json: recipeBody() })).status).toBe(201);
    expect((await call('POST', '/recipes', { json: recipeBody() })).status).toBe(201);
    expect(table.keys(userPk(verifiedUserId(ALICE_SUB))).some((key) => key.includes('IDEM#'))).toBe(false);
  });

  it('a concurrent repeat creates one record: one 201 and one 200', async () => {
    const { call } = setup();
    const replies = await Promise.all([
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(replies.map((reply) => (reply.body as { recipe_id: string }).recipe_id)).size).toBe(1);
    expect(idsOf((await call('GET', '/recipes')).body as Page)).toHaveLength(1);
  });

  it('a parallel repeat whose transaction is cancelled by a conflict is repeated by the router, finds the key taken, and answers 200', async () => {
    const { call, table } = setup();
    table.conflictNext = 1;
    const replies = await Promise.all([
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 201]);
    expect(new Set(replies.map((reply) => (reply.body as { recipe_id: string }).recipe_id)).size).toBe(1);
    expect(idsOf((await call('GET', '/recipes')).body as Page)).toHaveLength(1);
  });

  it('a stored key that names a live record on another create path is a replay on shelf and brew too (key taken, not exists)', async () => {
    const { call, table } = setup();
    const entry = ((await call('POST', '/shelf', { json: shelfBody(), headers: keyHeader(REQUEST_UUID) })).body as { shelf_entry_id: string }).shelf_entry_id;
    table.conflictNext = 1;
    const brews = await Promise.all([
      call('POST', '/brews', { json: brewBody(entry), headers: keyHeader(REQUEST_UUID_2) }),
      call('POST', '/brews', { json: brewBody(entry), headers: keyHeader(REQUEST_UUID_2) }),
    ]);
    expect(brews.map((reply) => reply.status).sort()).toEqual([200, 201]);
    expect(idsOf((await call('GET', '/brews')).body as Page)).toHaveLength(1);
  });

  it('a concurrent create with the same key and another body: one wins, the other is 409', async () => {
    const { call } = setup();
    const replies = await Promise.all([
      call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) }),
      call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID) }),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect(idsOf((await call('GET', '/recipes')).body as Page)).toHaveLength(1);
  });

  it('the key lives 24 hours: after that the same key creates again', async () => {
    const { call, clock } = setup();
    const first = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    clock.ms += (IDEMPOTENCY_TTL_SECONDS - 1) * 1000;
    expect((await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) })).status).toBe(200);
    clock.ms += 2000;
    const later = await call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID) });
    // An item the TTL has not removed yet is no key: another body is no conflict either.
    expect(later.status).toBe(201);
    expect((later.body as { recipe_id: string }).recipe_id).not.toBe((first.body as { recipe_id: string }).recipe_id);
    expect((await call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID) })).status).toBe(200);
  });

  it('a first result that was deleted in the meantime: the repeat creates it again and takes the key over', async () => {
    const { call } = setup();
    const first = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    await call('DELETE', `/recipes/${(first.body as { recipe_id: string }).recipe_id}`);
    const again = await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    expect(again.status).toBe(201);
    expect((again.body as { recipe_id: string }).recipe_id).not.toBe((first.body as { recipe_id: string }).recipe_id);
    expect((await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) })).body).toEqual(again.body);
  });

  it('a refused create stores no key, so the same key can be tried again', async () => {
    const { call, table } = setup();
    const refused = await call('POST', '/shelf', { json: shelfBody({ bean_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0ZZ' }), headers: keyHeader(REQUEST_UUID) });
    expect(refused.status).toBe(404);
    expect(table.keys(userPk(verifiedUserId(ALICE_SUB))).some((key) => key.includes('IDEM#'))).toBe(false);
    expect((await call('POST', '/shelf', { json: shelfBody(), headers: keyHeader(REQUEST_UUID) })).status).toBe(201);
  });

  it('removes the key items with the account, and never logs a key or a body', async () => {
    const { call, repo, table, logs } = setup();
    await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    await call('POST', '/recipes', { json: recipeBody({ dose_dg: 160 }), headers: keyHeader(REQUEST_UUID) });
    expect(JSON.stringify(logs)).not.toContain(REQUEST_UUID);
    expect(JSON.stringify(logs)).not.toContain('dose_dg');
    expect(table.get(idempotencyKey(verifiedUserId(ALICE_SUB), 'recipes', REQUEST_UUID).pk, idempotencyKey(verifiedUserId(ALICE_SUB), 'recipes', REQUEST_UUID).sk)).toBeDefined();
    await repo.deleteUserPartition(verifiedUserId(ALICE_SUB));
    expect(table.keys(userPk(verifiedUserId(ALICE_SUB)))).toEqual([]);
  });

  it('a deleted account cannot take a key (401), and the export does not list the key', async () => {
    const { call, repo } = setup();
    await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID) });
    expect(JSON.stringify(await repo.exportItems(verifiedUserId(ALICE_SUB)))).not.toContain(REQUEST_UUID);
    await repo.markAccountDeleted(verifiedUserId(ALICE_SUB));
    expect((await call('POST', '/recipes', { json: recipeBody(), headers: keyHeader(REQUEST_UUID_2) })).status).toBe(401);
  });
});
