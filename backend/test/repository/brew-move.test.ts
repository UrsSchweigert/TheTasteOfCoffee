// (ADR 0104; ADR 0012; ADR 0064 points 3 and 12): a brew moves to another bag with `PUT /brews/{brew_id}` and another
// `shelf_entry_id`. No new endpoint: these tests pin what `replaceBrew` already does, through the API router on the real repository
// over the in-memory condition table, in both switch positions of the brew key layout (ADR 0103). The same flows against
// DynamoDB Local are in test/integration/brew-move.test.ts (skipped when it does not run).
import { describe, expect, it } from 'vitest';
import { CursorSigner } from '../../src/api/cursor.ts';
import { createApi } from '../../src/api/router.ts';
import { BrewPageSchema, BrewSchema } from '../../src/generated/contract.ts';
import { ShelfEntryInUseError, ShelfEntryNotFoundError, userPk } from '../../src/repository/index.ts';
import type { Repository } from '../../src/repository/index.ts';
import { apiEvent } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { ALICE, BOB, BEAN, LAYOUTS, OTHER_BEAN, brewCount, brewOf, harness, itemsOf, putBrew, setBrewCount, shelfEntry } from './brew-layouts-support.ts';
import { contributorDeps } from '../api/contributor-support.ts';

const AT_OLD = '2026-11-25T07:00:00.000Z';
const AT_NEW = '2026-11-28T09:30:00.000Z';

function setup(layout: (typeof LAYOUTS)[number]) {
  const h = harness(layout);
  const api = createApi({ store: h.repo, coachReview: new FakeReviewRecords(), contributors: contributorDeps(), cursorSigner: () => Promise.resolve(new CursorSigner(Buffer.alloc(32, 7))), log: () => undefined });
  const call = async (method: string, path: string, options: RequestOptions = {}): Promise<{ status: number; body: unknown }> => {
    const result = await api(apiEvent(method, path, options));
    return { status: result.statusCode ?? 0, body: result.body === undefined ? undefined : (JSON.parse(result.body) as unknown) };
  };
  return { ...h, call };
}

/** A brew of Alice's on `entry`, made through the repository (so the count is kept). */
async function logBrew(repo: Repository, entry: string, options: { rated?: boolean; at?: string } = {}): Promise<string> {
  return (await repo.createBrew(ALICE, brewOf(entry, options))).brew_id;
}

describe.each(LAYOUTS)('moving a brew to another bag (switch %s)', (layout) => {
  it('(a) answers 200; GET /brews/{id} and GET /brews show the new bag', async () => {
    const { repo, call } = setup(layout);
    const from = await shelfEntry(repo);
    const to = await shelfEntry(repo, OTHER_BEAN);
    const id = await logBrew(repo, from);
    const moved = await call('PUT', `/brews/${id}`, { json: brewOf(to) });
    expect(moved.status).toBe(200);
    expect(BrewSchema.parse(moved.body)).toMatchObject({ brew_id: id, values: { shelf_entry_id: to } });
    const one = BrewSchema.parse((await call('GET', `/brews/${id}`)).body);
    expect(one.values.shelf_entry_id).toBe(to);
    const list = BrewPageSchema.parse((await call('GET', '/brews')).body);
    expect(list.items.map((b) => [b.brew_id, b.values.shelf_entry_id])).toEqual([[id, to]]);
  });

  it.each([
    ['brewed_at unchanged', AT_OLD],
    ['brewed_at changed in the same request (the delete-and-put branch of layout v1)', AT_NEW],
  ])('(b) the old count goes down by 1 and the new one up by 1 in one transaction; %s', async (_name, at) => {
    const { repo, table, call } = setup(layout);
    const from = await shelfEntry(repo);
    const to = await shelfEntry(repo, OTHER_BEAN);
    const id = await logBrew(repo, from, { at: AT_OLD });
    await logBrew(repo, from, { at: AT_OLD });
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual([2, 0]);
    const before = table.transactions.length;
    expect((await call('PUT', `/brews/${id}`, { json: brewOf(to, { at }) })).status).toBe(200);
    expect(table.transactions.length - before).toBe(1);
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual([1, 1]);
    // One transaction holds both counters and the brew write.
    const last = JSON.stringify(table.transactions.at(-1));
    expect(last).toContain(`SHELF#${from}`);
    expect(last).toContain(`SHELF#${to}`);
    expect(itemsOf(table, ALICE, id).state).toBe(layout);
    expect((await call('GET', `/brews/${id}`)).body).toMatchObject({ values: { shelf_entry_id: to, brewed_at: at } });
  });

  it('(c) a target that does not exist answers 404 and changes nothing', async () => {
    const { repo, table, call } = setup(layout);
    const from = await shelfEntry(repo);
    const id = await logBrew(repo, from);
    const snapshot = structuredClone([...table.items.entries()]);
    const missing = await call('PUT', `/brews/${id}`, { json: brewOf('01JDQ8Z6V3W4X5Y6Z7A8B9C0ZZ') });
    expect(missing.status).toBe(404);
    expect([...table.items.entries()]).toEqual(snapshot);
  });

  it("(c) another user's bag answers 404 and changes nothing; Bob cannot move Alice's brew either", async () => {
    const { repo, table, call } = setup(layout);
    const from = await shelfEntry(repo);
    const bobs = await shelfEntry(repo, BEAN, BOB);
    const id = await logBrew(repo, from);
    const snapshot = structuredClone([...table.items.entries()]);
    expect((await call('PUT', `/brews/${id}`, { json: brewOf(bobs) })).status).toBe(404);
    // Bob is the caller: Alice's brew is not in his partition.
    expect((await call('PUT', `/brews/${id}`, { json: brewOf(bobs), sub: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' })).status).toBe(404);
    expect((await call('PUT', `/brews/${id}`, { json: brewOf(from), sub: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' })).status).toBe(404);
    expect([...table.items.entries()]).toEqual(snapshot);
    expect(brewCount(table, BOB, bobs)).toBe(0);
  });

  it('(d) repeating the same request gives the same state and the same counts', async () => {
    const { repo, table, call } = setup(layout);
    const from = await shelfEntry(repo);
    const to = await shelfEntry(repo, OTHER_BEAN);
    const id = await logBrew(repo, from);
    const body = brewOf(to, { at: AT_NEW });
    const first = await call('PUT', `/brews/${id}`, { json: body });
    const after = { counts: [brewCount(table, ALICE, from), brewCount(table, ALICE, to)], brew: (await call('GET', `/brews/${id}`)).body };
    for (let i = 0; i < 3; i += 1) expect(await call('PUT', `/brews/${id}`, { json: body })).toEqual(first);
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual(after.counts);
    expect(after.counts).toEqual([0, 1]);
    expect((await call('GET', `/brews/${id}`)).body).toEqual(after.brew);
    expect((BrewPageSchema.parse((await call('GET', '/brews')).body)).items).toHaveLength(1);
  });

  it('(e) moving 120 brews one by one leaves both counts exact', async () => {
    const { repo, table } = setup(layout);
    const from = await shelfEntry(repo);
    const to = await shelfEntry(repo, OTHER_BEAN);
    const ids: string[] = [];
    for (let i = 0; i < 120; i += 1) ids.push(await logBrew(repo, from, { rated: i % 2 === 0, at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T07:00:00.000Z` }));
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual([120, 0]);
    for (const [i, id] of ids.entries()) {
      await repo.replaceBrew(ALICE, id, brewOf(to, { rated: i % 2 === 0, at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T07:00:00.000Z` }));
      expect(brewCount(table, ALICE, from) + brewCount(table, ALICE, to)).toBe(120);
    }
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual([0, 120]);
    const listed = [];
    for (let page = await repo.listBrews(ALICE, { limit: 100 }); ; page = await repo.listBrews(ALICE, { limit: 100, cursor: page.nextCursor })) {
      listed.push(...page.items);
      if (page.nextCursor === undefined) break;
    }
    expect(listed).toHaveLength(120);
    expect(new Set(listed.map((b) => b.values.shelf_entry_id))).toEqual(new Set([to]));
  });

  it('(f) DELETE /shelf/{old} is 409 while a brew is left and succeeds when the count is 0', async () => {
    const { repo, table, call } = setup(layout);
    const from = await shelfEntry(repo);
    const to = await shelfEntry(repo, OTHER_BEAN);
    const a = await logBrew(repo, from);
    const b = await logBrew(repo, from);
    expect((await call('DELETE', `/shelf/${from}`)).status).toBe(409);
    expect((await call('PUT', `/brews/${a}`, { json: brewOf(to) })).status).toBe(200);
    expect((await call('DELETE', `/shelf/${from}`)).status).toBe(409);
    expect(brewCount(table, ALICE, from)).toBe(1);
    expect((await call('PUT', `/brews/${b}`, { json: brewOf(to) })).status).toBe(200);
    expect((await call('DELETE', `/shelf/${from}`)).status).toBe(204);
    expect((await call('GET', `/shelf/${from}`)).status).toBe(404);
    // The target bag is untouched and still holds both brews.
    expect(brewCount(table, ALICE, to)).toBe(2);
    await expect(repo.deleteShelfEntry(ALICE, to)).rejects.toBeInstanceOf(ShelfEntryInUseError);
  });

  it('(g) give-to-get follows the bag: a rated brew moved to a bag of coffee B unlocks B and no longer A', async () => {
    const { repo } = setup(layout);
    const bagA = await shelfEntry(repo, BEAN);
    const bagB = await shelfEntry(repo, OTHER_BEAN);
    const id = await logBrew(repo, bagA, { rated: true });
    expect([await repo.hasRatedBrewOfBean(ALICE, BEAN), await repo.hasRatedBrewOfBean(ALICE, OTHER_BEAN)]).toEqual([true, false]);
    await repo.replaceBrew(ALICE, id, brewOf(bagB, { rated: true }));
    expect([await repo.hasRatedBrewOfBean(ALICE, BEAN), await repo.hasRatedBrewOfBean(ALICE, OTHER_BEAN)]).toEqual([false, true]);
  });

  it('(g) A stays unlocked when another bag of A still has a rated brew', async () => {
    const { repo } = setup(layout);
    const bagA = await shelfEntry(repo, BEAN);
    const secondA = await shelfEntry(repo, BEAN);
    const bagB = await shelfEntry(repo, OTHER_BEAN);
    const moving = await logBrew(repo, bagA, { rated: true });
    await logBrew(repo, secondA, { rated: true });
    await repo.replaceBrew(ALICE, moving, brewOf(bagB, { rated: true }));
    expect([await repo.hasRatedBrewOfBean(ALICE, BEAN), await repo.hasRatedBrewOfBean(ALICE, OTHER_BEAN)]).toEqual([true, true]);
  });

  it('(g) an unrated brew moved to B does not unlock B', async () => {
    const { repo } = setup(layout);
    const bagA = await shelfEntry(repo, BEAN);
    const bagB = await shelfEntry(repo, OTHER_BEAN);
    const id = await logBrew(repo, bagA, { rated: false });
    await repo.replaceBrew(ALICE, id, brewOf(bagB, { rated: false }));
    expect(await repo.hasRatedBrewOfBean(ALICE, OTHER_BEAN)).toBe(false);
  });

  it('a target that is gone is ShelfEntryNotFoundError from the repository', async () => {
    const { repo } = setup(layout);
    const from = await shelfEntry(repo);
    const id = await logBrew(repo, from);
    await expect(repo.replaceBrew(ALICE, id, brewOf('01JDQ8Z6V3W4X5Y6Z7A8B9C0ZZ'))).rejects.toBeInstanceOf(ShelfEntryNotFoundError);
  });
});

describe.each(LAYOUTS)('(h) a brew write racing the move (switch %s)', (layout) => {
  const ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0B1';

  async function racing() {
    const h = harness(layout);
    const from = await shelfEntry(h.repo);
    const to = await shelfEntry(h.repo, OTHER_BEAN);
    putBrew(h.table, ALICE, ID, from, layout, { at: AT_OLD });
    setBrewCount(h.table, ALICE, from, 1);
    return { ...h, from, to };
  }

  it("another move of the same brew to a third bag commits between the move's read and its commit: the first try fails, the retry reads it, the counts are exact", async () => {
    const { repo, table, from, to } = await racing();
    const third = await shelfEntry(repo, BEAN);
    table.beforeTransaction = () => {
      table.beforeTransaction = undefined;
      // The other writer's committed result: the brew item names the third bag and the counts moved with it.
      for (const item of [...table.items.values()]) if (item.type === 'BREW' && item.brewId === ID) table.put({ ...item, shelfEntryId: third, values: { ...(item.values as object), shelf_entry_id: third }, updatedAt: '2026-12-16T11:59:59.000Z' });
      setBrewCount(table, ALICE, from, 0);
      setBrewCount(table, ALICE, third, 1);
    };
    const before = table.transactions.length;
    await repo.replaceBrew(ALICE, ID, brewOf(to, { at: AT_OLD }));
    expect(table.transactions.length - before).toBe(2);
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, third), brewCount(table, ALICE, to)]).toEqual([0, 0, 1]);
    expect((await repo.getBrew(ALICE, ID))?.values.shelf_entry_id).toBe(to);
  });

  it('a new brew logged on the old bag while the move commits: both counts stay exact', async () => {
    const { repo, table, from, to } = await racing();
    table.beforeTransaction = () => {
      table.beforeTransaction = undefined;
      // Another device's create, committed first: one more brew on the old bag.
      putBrew(table, ALICE, '01JDQ8Z6V3W4X5Y6Z7A8B9C0B2', from, layout, { at: AT_NEW });
      setBrewCount(table, ALICE, from, 2);
    };
    await repo.replaceBrew(ALICE, ID, brewOf(to, { at: AT_OLD }));
    expect([brewCount(table, ALICE, from), brewCount(table, ALICE, to)]).toEqual([1, 1]);
  });

  it('the target bag removed between the read and the commit: 404 after the retry, nothing written, the old count is unchanged', async () => {
    const { repo, table, from, to } = await racing();
    table.beforeTransaction = () => {
      table.beforeTransaction = undefined;
      table.items.delete(`${userPk(ALICE)}\u0000SHELF#${to}`);
    };
    await expect(repo.replaceBrew(ALICE, ID, brewOf(to, { at: AT_OLD }))).rejects.toBeInstanceOf(ShelfEntryNotFoundError);
    expect(brewCount(table, ALICE, from)).toBe(1);
    expect((await repo.getBrew(ALICE, ID))?.values.shelf_entry_id).toBe(from);
  });
});
