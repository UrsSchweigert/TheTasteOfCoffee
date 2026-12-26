// The app's two reads: published lists only, one free list, the paid check, coffees that drop out, and nothing of the caller.
import { describe, expect, it } from 'vitest';
import { EditorialListAdminPageSchema } from '../../src/generated/admin.ts';
import { EditorialListCoffeesSchema, EditorialListPageSchema } from '../../src/generated/contract.ts';
import { EDITORIAL_LISTS_TTL_MS } from '../../src/repository/editorial-list-read.ts';
import { harness } from '../api/helpers.ts';
import { ALICE_SUB, BOB_SUB, beanId, beanItem, world } from './world.ts';
import type { World } from './world.ts';

/** Alice is subscribed, Bob is free. */
async function index(w: World, sub = BOB_SUB, query = '') {
  const answer = await w.app.call('GET', '/lists', { sub, query });
  expect(answer.status).toBe(200);
  return EditorialListPageSchema.parse(answer.body);
}

async function coffees(w: World, id: string, sub = ALICE_SUB) {
  const answer = await w.app.call('GET', `/lists/${id}`, { sub });
  expect(answer.status).toBe(200);
  return EditorialListCoffeesSchema.parse(answer.body).bean_ids;
}

async function twoPublished() {
  const w = world();
  const beans = [w.bean(1, 'curated'), w.bean(2), w.bean(3, 'catalogue', 'unverified')];
  const older = await w.create(beans, 'Older');
  const newer = await w.create([beans[1] ?? '', beans[0] ?? ''], 'Newer');
  await w.publish(older);
  await w.publish(newer);
  w.advance();
  return { w, beans, older, newer };
}

describe('GET /lists', () => {
  it('lists published lists only, newest publish first, the newest free and the others not; the same for everyone', async () => {
    const { w, older, newer } = await twoPublished();
    await w.create([beanId(1)], 'A draft');
    w.advance();
    const page = await index(w);
    expect(page.items).toEqual([
      { list_id: newer, title: 'Newer', blurb: 'Coffees we like.', coffee_total: 2, free: true, editorial: true },
      { list_id: older, title: 'Older', blurb: 'Coffees we like.', coffee_total: 3, free: false, editorial: true },
    ]);
    expect(page.next_cursor).toBeUndefined();
    expect(await index(w, ALICE_SUB)).toEqual(page);
  });

  it('a publish again makes a list the newest and the free one; an unpublished list is gone', async () => {
    const { w, older, newer } = await twoPublished();
    await w.publish(older, false);
    w.advance();
    expect((await index(w)).items.map((item) => item.list_id)).toEqual([newer]);
    expect((await w.app.call('GET', `/lists/${older}`, { sub: ALICE_SUB })).status).toBe(404);
    await w.publish(older);
    w.advance();
    expect((await index(w)).items.map((item) => [item.list_id, item.free])).toEqual([[older, true], [newer, false]]);
  });

  it('is an empty page when nothing is published', async () => {
    const w = world();
    await w.create([w.bean(1)]);
    expect(await index(w)).toEqual({ items: [] });
  });

  it('pages with a signed cursor that only its caller can use', async () => {
    const { w, older, newer } = await twoPublished();
    const first = await index(w, BOB_SUB, 'limit=1');
    expect(first.items.map((item) => item.list_id)).toEqual([newer]);
    const cursor = first.next_cursor ?? '';
    const second = await index(w, BOB_SUB, `limit=1&cursor=${cursor}`);
    expect(second.items.map((item) => item.list_id)).toEqual([older]);
    expect(second.next_cursor).toBeUndefined();
    for (const query of [`cursor=${cursor}x`, 'cursor=abc', 'limit=0', 'limit=101', 'sort=title']) expect((await w.app.call('GET', '/lists', { sub: BOB_SUB, query })).status, query).toBe(400);
    expect((await w.app.call('GET', '/lists', { sub: ALICE_SUB, query: `cursor=${cursor}` })).status).toBe(400);
  });

  it('needs a token', async () => {
    const { w, newer } = await twoPublished();
    for (const path of ['/lists', `/lists/${newer}`]) expect((await w.app.call('GET', path, { sub: null })).status, path).toBe(401);
  });
});

describe('GET /lists/{list_id}', () => {
  it('answers the ids in the operator order; a free person opens the free list only (403 with no body)', async () => {
    const { w, beans, older, newer } = await twoPublished();
    expect(await coffees(w, older)).toEqual(beans);
    expect(await coffees(w, newer, BOB_SUB)).toEqual([beans[1], beans[0]]);
    const refused = await w.app.call('GET', `/lists/${older}`, { sub: BOB_SUB });
    expect(refused.status).toBe(403);
    expect(refused.body).toBeUndefined();
  });

  it('answers 404 before the entitlement for an unknown or draft list, and 400 for a bad id or a query', async () => {
    const { w, newer } = await twoPublished();
    const draft = await w.create([beanId(1)]);
    w.advance();
    for (const id of [beanId(77), draft]) expect((await w.app.call('GET', `/lists/${id}`, { sub: BOB_SUB })).status).toBe(404);
    expect((await w.app.call('GET', '/lists/winter', { sub: BOB_SUB })).status).toBe(400);
    expect((await w.app.call('GET', `/lists/${newer}`, { sub: ALICE_SUB, query: 'limit=1' })).status).toBe(400);
  });
});

describe('a coffee the catalogue no longer shows', () => {
  it('drops out of both reads without an error: unpublished curated entry, hidden, blocked, rejected, deleted', async () => {
    const w = world();
    const curated = w.bean(1, 'curated');
    const hidden = w.bean(2);
    const blocked = w.bean(3);
    const rejected = w.bean(4);
    const gone = w.bean(5);
    const stays = w.bean(6);
    const id = await w.create([curated, hidden, blocked, rejected, gone, stays]);
    await w.publish(id);
    w.advance();
    expect((await index(w)).items[0]?.coffee_total).toBe(6);

    // An unpublish removes the curated group from the bean and leaves it verified (curated-store.ts).
    w.table.put(beanItem(curated, 'nameless'));
    w.moderate(hidden, 'hidden');
    w.moderate(blocked, 'blocked');
    w.table.put(beanItem(rejected, 'off', 'rejected'));
    w.table.items.delete(`BEAN#${gone}\u0000META`);
    w.advance();
    expect((await index(w)).items[0]?.coffee_total).toBe(1);
    expect(await coffees(w, id)).toEqual([stays]);
  });

  it('a list with none left is not in the index, answers an empty list with no error, and the next list becomes the free one', async () => {
    const { w, older, newer, beans } = await twoPublished();
    w.moderate(beans[0] ?? '', 'blocked');
    w.moderate(beans[1] ?? '', 'blocked');
    w.advance();
    expect((await index(w)).items.map((item) => [item.list_id, item.free])).toEqual([[older, true]]);
    expect(await coffees(w, older, BOB_SUB)).toEqual([beans[2]]);
    expect((await w.app.call('GET', `/lists/${newer}`, { sub: BOB_SUB })).status).toBe(403);
    expect(await coffees(w, newer)).toEqual([]);
    const admin = EditorialListAdminPageSchema.parse(JSON.parse((await w.adminLists()).body ?? '{}'));
    expect(admin.items.filter((item) => item.free).map((item) => item.list_id)).toEqual([older]);
  });

  it('is kept for at most the cache time', async () => {
    const { w, newer, beans } = await twoPublished();
    await index(w);
    w.moderate(beans[0] ?? '', 'blocked');
    w.advance(EDITORIAL_LISTS_TTL_MS - 1);
    expect(await coffees(w, newer, BOB_SUB)).toHaveLength(2);
    w.advance(1);
    expect(await coffees(w, newer, BOB_SUB)).toHaveLength(1);
  });
});

describe('one request, one snapshot', () => {
  it('takes the 404, the free check and the answer from one read, even when the next read would differ', async () => {
    const listId = beanId(500);
    const list = { listId, title: 't', blurb: 'b', publishedAt: '2026-12-07T12:00:00.000Z', beanIds: [beanId(1)] };
    let reads = 0;
    // Free on the first read; on any later one no longer free and with other coffees.
    const lists = {
      published: () => {
        reads += 1;
        return Promise.resolve([reads === 1 ? { ...list, free: true } : { ...list, free: false, beanIds: [beanId(2)] }]);
      },
    };
    const h = harness({ lists });
    const answer = await h.call('GET', `/lists/${listId}`, { sub: BOB_SUB });
    expect(answer.status).toBe(200);
    expect(EditorialListCoffeesSchema.parse(answer.body).bean_ids).toEqual([beanId(1)]);
    expect(reads).toBe(1);
    // The next request reads again.
    expect((await h.call('GET', `/lists/${listId}`, { sub: BOB_SUB })).status).toBe(403);
    expect(reads).toBe(2);
  });
});

describe('nothing of the caller', () => {
  it('the app reads only, stores no user id and logs no id, title or bean', async () => {
    const { w, newer, older, beans } = await twoPublished();
    const before = JSON.stringify([...w.table.items]);
    w.appCommands.length = 0;
    await index(w);
    await coffees(w, newer, BOB_SUB);
    await coffees(w, older);
    expect(new Set(w.appCommands)).toEqual(new Set(['QueryCommand', 'BatchGetCommand']));
    expect(JSON.stringify([...w.table.items])).toBe(before);
    expect(before).not.toContain(ALICE_SUB);
    expect(before).not.toContain(BOB_SUB);
    const logs = JSON.stringify(w.app.logs);
    for (const secret of [ALICE_SUB, BOB_SUB, newer, older, 'Newer', ...beans]) expect(logs).not.toContain(secret);
  });
});
