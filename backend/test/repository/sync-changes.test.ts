// The change cursor of the repository (M19-T60, ADR 0101) against an in-memory table that evaluates conditions:
// the marker, the deletion records and their TTL, `since` as a filtered read, the stale cursor, paging of both parts,
// the one-read answer for an unchanged account, and what the records must never touch (other users, the export,
// the nightly scan, account deletion).
import { describe, expect, it } from 'vitest';
import { BrewInputSchema, RecipeInputSchema } from '../../src/generated/contract.ts';
import type { BrewInput, RecipeInput } from '../../src/generated/contract.ts';
import {
  InvalidCursorError,
  InvalidKeyError,
  Repository,
  SYNC_DELETED_PAGE,
  SYNC_DELETED_TTL_SECONDS,
  SYNC_OVERLAP_MS,
  SYNC_RESYNC_WINDOW_MS,
  parseSyncDeletedSortKey,
  syncDeletedKey,
  syncMarkerKey,
  userPk,
} from '../../src/repository/index.ts';
import { scanForRebuild } from '../../src/repository/scan.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput, validRecipeInput } from '../fixtures.ts';
import { ConditionTable } from './condition-table.ts';
import { FakeTable } from './fake-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0A1';
const START = Date.parse('2026-12-01T12:00:00.000Z');
const MINUTE = 60_000;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A ULID that grows with `n`, so newest first is the order of creation. */
function idN(n: number): string {
  let rest = n;
  let tail = '';
  for (let i = 0; i < 8; i += 1) {
    tail = `${CROCKFORD.charAt(rest % 32)}${tail}`;
    rest = Math.floor(rest / 32);
  }
  return `01JDQ8Z6V3W4X5Y6Z7${tail}`;
}

function setup(): { repo: Repository; table: ConditionTable; clock: { ms: number }; at: (minutes: number) => void } {
  const table = new ConditionTable();
  table.put({ pk: `BEAN#${BEAN}`, sk: 'META', beanId: BEAN, status: 'verified' });
  const clock = { ms: START };
  let counter = 0;
  const repo = new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.ms), newId: () => idN((counter += 1)), sleep: () => Promise.resolve() });
  return { repo, table, clock, at: (minutes) => void (clock.ms = START + minutes * MINUTE) };
}

const recipe = (): RecipeInput => RecipeInputSchema.parse(validRecipeInput());
const brewOf = (entry: string): BrewInput => BrewInputSchema.parse({ ...validBrewInput(), shelf_entry_id: entry });
const shelfValues = { vocabulary_version: 1, bean_id: BEAN, purchase_date: '2026-11-20' };

describe('keys of the change cursor', () => {
  it('are in the caller partition and refuse other lists and ids', () => {
    expect(syncMarkerKey(ALICE, 'shelf')).toEqual({ pk: userPk(ALICE), sk: 'SYNC#shelf' });
    const key = syncDeletedKey(ALICE, 'brews', new Date(START), idN(1));
    expect(key).toEqual({ pk: userPk(ALICE), sk: `SYNC_DELETED#brews#2026-12-01T12:00:00.000Z#${idN(1)}` });
    expect(parseSyncDeletedSortKey(key.sk)).toEqual({ list: 'brews', id: idN(1) });
    expect(() => syncMarkerKey(ALICE, 'beans' as 'shelf')).toThrow(InvalidKeyError);
    expect(() => syncDeletedKey(ALICE, 'shelf', new Date(START), 'x#y')).toThrow(InvalidKeyError);
    expect(parseSyncDeletedSortKey('SYNC_DELETED#shelf#2026-12-01#x')).toBeUndefined();
  });
});

describe('listRecipeChanges', () => {
  it('a full pull is the whole list, newest first, with the cursor of this pull (now less the overlap) and no deleted ids', async () => {
    const { repo, at } = setup();
    const a = await repo.createRecipe(ALICE, recipe());
    at(1);
    const b = await repo.createRecipe(ALICE, recipe());
    const page = await repo.listRecipeChanges(ALICE, {});
    expect(page.items.map((item) => item.recipe_id)).toEqual([b.recipe_id, a.recipe_id]);
    expect(page.deletedIds).toEqual([]);
    expect(page.stamp).toBe(START + MINUTE - SYNC_OVERLAP_MS);
    expect(page.nextCursor).toBeUndefined();
  });

  it('an incremental pull returns only what changed since the cursor, replaced items included', async () => {
    const { repo, at } = setup();
    const a = await repo.createRecipe(ALICE, recipe());
    at(10);
    const first = await repo.listRecipeChanges(ALICE, {});
    const since = first.stamp ?? 0;
    at(30);
    const b = await repo.createRecipe(ALICE, recipe());
    at(31);
    // Nothing is older than the cursor except `a`, which is changed again now.
    const quiet = await repo.listRecipeChanges(ALICE, { since });
    expect(quiet.items.map((item) => item.recipe_id)).toEqual([b.recipe_id]);
    at(35);
    const mid = await repo.listRecipeChanges(ALICE, { since: quiet.stamp ?? 0 });
    at(40);
    await repo.replaceRecipe(ALICE, a.recipe_id, { ...recipe(), parameters: { method: 'aeropress', dose_dg: 150, water_g: 200 } });
    at(45);
    const later = await repo.listRecipeChanges(ALICE, { since: mid.stamp ?? 0 });
    expect(later.items.map((item) => item.recipe_id)).toEqual([a.recipe_id]);
    expect(later.deletedIds).toEqual([]);
  });

  it('an unchanged account is one strongly consistent read, an empty page and the same cursor', async () => {
    const { repo, table, at } = setup();
    await repo.createRecipe(ALICE, recipe());
    at(10);
    const since = (await repo.listRecipeChanges(ALICE, {})).stamp ?? 0;
    at(20);
    const gets = table.gets;
    const queries = table.queries;
    const page = await repo.listRecipeChanges(ALICE, { since });
    expect(page).toEqual({ items: [], deletedIds: [], stamp: since });
    expect(table.gets - gets).toBe(1);
    expect(table.queries - queries).toBe(0);
  });

  it('a change just before the cursor is still sent once more (the overlap), then not', async () => {
    const { repo, at } = setup();
    at(10);
    const first = await repo.listRecipeChanges(ALICE, {});
    at(10.5);
    const made = await repo.createRecipe(ALICE, recipe());
    at(11);
    const second = await repo.listRecipeChanges(ALICE, { since: first.stamp ?? 0 });
    expect(second.items.map((item) => item.recipe_id)).toEqual([made.recipe_id]);
    // The next pull after a change may send it once more (the cursor is two minutes before the pull), the one after that does not.
    at(60);
    const third = await repo.listRecipeChanges(ALICE, { since: second.stamp ?? 0 });
    expect(third.items.map((item) => item.recipe_id)).toEqual([made.recipe_id]);
    at(90);
    const fourth = await repo.listRecipeChanges(ALICE, { since: third.stamp ?? 0 });
    expect(fourth).toEqual({ items: [], deletedIds: [], stamp: third.stamp });
  });

  it('deletions come as ids, with no content, and a deleted item is not in the items', async () => {
    const { repo, table, at } = setup();
    const a = await repo.createRecipe(ALICE, recipe());
    const b = await repo.createRecipe(ALICE, recipe());
    at(10);
    const since = (await repo.listRecipeChanges(ALICE, {})).stamp ?? 0;
    at(30);
    await repo.deleteRecipe(ALICE, a.recipe_id);
    at(31);
    const page = await repo.listRecipeChanges(ALICE, { since });
    expect(page.deletedIds).toEqual([a.recipe_id]);
    expect(page.items.map((item) => item.recipe_id)).not.toContain(a.recipe_id);
    const record = table.get(userPk(ALICE), `SYNC_DELETED#recipes#${new Date(START + 30 * MINUTE).toISOString()}#${a.recipe_id}`);
    expect(record).toEqual({
      pk: userPk(ALICE),
      sk: expect.stringContaining('SYNC_DELETED#recipes#') as string,
      type: 'SYNC_DELETED',
      list: 'recipes',
      itemId: a.recipe_id,
      deletedAt: new Date(START + 30 * MINUTE).toISOString(),
      expires_at: Math.floor((START + 30 * MINUTE) / 1000) + SYNC_DELETED_TTL_SECONDS,
    });
    expect(b.recipe_id).toBeDefined();
  });

  it('a cursor older than the deletion records reach is full_resync: nothing is read', async () => {
    const { repo, table, clock } = setup();
    await repo.createRecipe(ALICE, recipe());
    const since = START - 60_000;
    clock.ms = since + SYNC_RESYNC_WINDOW_MS + 1;
    const reads = table.gets + table.queries;
    expect(await repo.listRecipeChanges(ALICE, { since })).toEqual({ items: [], deletedIds: [], fullResync: true });
    expect(table.gets + table.queries).toBe(reads);
    // At the edge of the window it still answers.
    clock.ms = since + SYNC_RESYNC_WINDOW_MS;
    expect((await repo.listRecipeChanges(ALICE, { since })).fullResync).toBeUndefined();
  });

  it('pages 100 deleted ids a page, then the items; every id once', async () => {
    const { repo, at } = setup();
    const ids: string[] = [];
    for (let i = 0; i < SYNC_DELETED_PAGE + 20; i += 1) ids.push((await repo.createRecipe(ALICE, recipe())).recipe_id);
    at(10);
    const since = (await repo.listRecipeChanges(ALICE, { limit: 100 })).stamp ?? 0;
    at(20);
    for (const id of ids) await repo.deleteRecipe(ALICE, id);
    const kept = await repo.createRecipe(ALICE, recipe());
    at(21);
    const one = await repo.listRecipeChanges(ALICE, { since, limit: 5 });
    expect(one.deletedIds).toHaveLength(SYNC_DELETED_PAGE);
    expect(one.items).toEqual([]);
    expect(one.nextCursor?.startsWith('D')).toBe(true);
    const two = await repo.listRecipeChanges(ALICE, { since, stamp: one.stamp ?? 0, limit: 5, cursor: one.nextCursor ?? '' });
    expect(two.deletedIds).toHaveLength(20);
    expect(two.items.map((item) => item.recipe_id)).toEqual([kept.recipe_id]);
    expect(two.nextCursor).toBeUndefined();
    expect(new Set([...one.deletedIds, ...two.deletedIds])).toEqual(new Set(ids));
    // The same stamp on every page of one pull.
    expect(two.stamp).toBe(one.stamp);
  });

  it('pages the changed items with the filter across a small read page, newest first, none twice, none lost', async () => {
    const { repo, table, at } = setup();
    for (let i = 0; i < 4; i += 1) await repo.createRecipe(ALICE, recipe());
    at(30);
    const since = (await repo.listRecipeChanges(ALICE, {})).stamp ?? 0;
    at(40);
    const fresh: string[] = [];
    for (let i = 0; i < 7; i += 1) fresh.push((await repo.createRecipe(ALICE, recipe())).recipe_id);
    at(41);
    table.pageSize = 3;
    const seen: string[] = [];
    let cursor: string | undefined;
    let stamp: number | undefined;
    let pages = 0;
    do {
      const page = await repo.listRecipeChanges(ALICE, { since, limit: 2, ...(stamp === undefined ? {} : { stamp }), ...(cursor === undefined ? {} : { cursor }) });
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((item) => item.recipe_id));
      cursor = page.nextCursor;
      stamp = page.stamp;
      pages += 1;
    } while (cursor !== undefined && pages < 20);
    expect(seen).toEqual([...fresh].reverse());
  });

  it('refuses a position that is not one of ours', async () => {
    const { repo } = setup();
    await expect(repo.listRecipeChanges(ALICE, { cursor: 'Xabc' })).rejects.toBeInstanceOf(InvalidCursorError);
    await expect(repo.listRecipeChanges(ALICE, { cursor: 'D' })).rejects.toBeInstanceOf(InvalidCursorError);
    await expect(repo.listRecipeChanges(ALICE, { cursor: `I${Buffer.from('RECIPE#nope').toString('base64url')}` })).rejects.toBeInstanceOf(InvalidCursorError);
    await expect(repo.listRecipeChanges(ALICE, { since: START, cursor: `Dnot-a-key` })).rejects.toBeInstanceOf(InvalidCursorError);
  });

  it('never shows another user changes, deletions or markers', async () => {
    const { repo, at } = setup();
    const mine = await repo.createRecipe(ALICE, recipe());
    const theirs = await repo.createRecipe(BOB, recipe());
    const gone = await repo.createRecipe(BOB, recipe());
    at(5);
    await repo.deleteRecipe(BOB, gone.recipe_id);
    at(6);
    const page = await repo.listRecipeChanges(ALICE, { since: START - MINUTE });
    expect(page.items.map((item) => item.recipe_id)).toEqual([mine.recipe_id]);
    expect(page.deletedIds).toEqual([]);
    const bobs = await repo.listRecipeChanges(BOB, { since: START - MINUTE });
    expect(bobs.items.map((item) => item.recipe_id)).toEqual([theirs.recipe_id]);
    expect(bobs.deletedIds).toEqual([gone.recipe_id]);
  });
});

describe('shelf and brews', () => {
  it('every write marks its list, and a delete leaves a record; the lists do not mark each other', async () => {
    const { repo, table, at } = setup();
    const entry = await repo.createShelfEntry(ALICE, shelfValues);
    expect(table.get(userPk(ALICE), 'SYNC#shelf')).toMatchObject({ type: 'SYNC_MARKER', lastChangeAt: new Date(START).toISOString() });
    expect(table.get(userPk(ALICE), 'SYNC#brews')).toBeUndefined();
    at(1);
    const brew = await repo.createBrew(ALICE, brewOf(entry.shelf_entry_id));
    expect(table.get(userPk(ALICE), 'SYNC#brews')).toMatchObject({ lastChangeAt: new Date(START + MINUTE).toISOString() });
    at(2);
    await repo.replaceBrew(ALICE, brew.brew_id, { ...brewOf(entry.shelf_entry_id), brewed_at: '2026-11-26T07:30:00.250+01:00' });
    expect(table.get(userPk(ALICE), 'SYNC#brews')).toMatchObject({ lastChangeAt: new Date(START + 2 * MINUTE).toISOString() });
    at(3);
    await repo.replaceShelfEntry(ALICE, entry.shelf_entry_id, { ...shelfValues, purchase_date: '2026-11-21' });
    at(4);
    await repo.deleteBrew(ALICE, brew.brew_id);
    // A replace that moved the brew (a new sort key) is not a deletion of its id.
    expect(table.keys(userPk(ALICE)).filter((key) => key.includes('SYNC_DELETED#'))).toEqual([expect.stringContaining(`SYNC_DELETED#brews#`)]);
    at(5);
    await repo.deleteShelfEntry(ALICE, entry.shelf_entry_id);
    const since = START - MINUTE;
    const shelf = await repo.listShelfChanges(ALICE, { since });
    expect(shelf.items).toEqual([]);
    expect(shelf.deletedIds).toEqual([entry.shelf_entry_id]);
    const brews = await repo.listBrewChanges(ALICE, { since });
    expect(brews.deletedIds).toEqual([brew.brew_id]);
    expect(brews.items).toEqual([]);
  });

  it('a shelf entry that a brew still references is not deleted, and nothing is recorded', async () => {
    const { repo, table } = setup();
    const entry = await repo.createShelfEntry(ALICE, shelfValues);
    await repo.createBrew(ALICE, brewOf(entry.shelf_entry_id));
    await expect(repo.deleteShelfEntry(ALICE, entry.shelf_entry_id)).rejects.toThrow();
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('SYNC_DELETED#'))).toBe(false);
  });

  it('with a cursor and no marker (an account from before the markers, or a deleted one that came back) the answer is full_resync, and the marker is made so the next cursor converges', async () => {
    const { repo, table, at } = setup();
    const entry = await repo.createShelfEntry(ALICE, shelfValues);
    table.items.delete(`${userPk(ALICE)}\u0000SYNC#shelf`);
    at(60);
    const page = await repo.listShelfChanges(ALICE, { since: START - MINUTE });
    expect(page).toEqual({ items: [], deletedIds: [], fullResync: true });
    expect(table.get(userPk(ALICE), 'SYNC#shelf')).toMatchObject({ type: 'SYNC_MARKER', lastChangeAt: new Date(START + 60 * MINUTE).toISOString() });
    // The full pull that follows, then the incremental pull after it: the list is read once more, then one read.
    const full = await repo.listShelfChanges(ALICE, {});
    expect(full.items.map((item) => item.shelf_entry_id)).toEqual([entry.shelf_entry_id]);
    at(70);
    const next = await repo.listShelfChanges(ALICE, { since: full.stamp ?? 0 });
    expect(next.fullResync).toBeUndefined();
    at(100);
    const reads = table.queries;
    expect(await repo.listShelfChanges(ALICE, { since: next.stamp ?? 0 })).toMatchObject({ items: [], deletedIds: [] });
    expect(table.queries).toBe(reads);
  });

  it('a deleted account gets no marker written back by a read', async () => {
    const { repo, table } = setup();
    await repo.markAccountDeleted(ALICE);
    expect((await repo.listShelfChanges(ALICE, { since: START - MINUTE })).fullResync).toBe(true);
    expect(table.get(userPk(ALICE), 'SYNC#shelf')).toBeUndefined();
  });
});

describe('what the records must never touch', () => {
  it('account deletion removes them with the partition; the export never lists them; the nightly scan skips them', async () => {
    const { repo, table, at } = setup();
    const a = await repo.createRecipe(ALICE, recipe());
    await repo.createRecipe(BOB, recipe());
    at(1);
    await repo.deleteRecipe(ALICE, a.recipe_id);
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('SYNC#recipes'))).toBe(true);
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('SYNC_DELETED#recipes'))).toBe(true);
    const exported = await repo.exportItems(ALICE);
    expect(JSON.stringify(exported)).not.toContain('SYNC');
    expect(exported.recipes).toEqual([]);
    // The nightly scan: the same records as the scan's table fake serves them change nothing.
    const fake = new FakeTable();
    const before = await scanForRebuild(fake.client, 'cupmark-test-main');
    for (const [id, item] of table.items) if (id.includes('SYNC')) fake.put(item);
    const after = await scanForRebuild(fake.client, 'cupmark-test-main');
    expect({ ...after, itemsScanned: 0 }).toEqual({ ...before, itemsScanned: 0 });
    expect(await repo.deleteUserPartition(ALICE)).toBeGreaterThanOrEqual(2);
    expect(table.keys(userPk(ALICE))).toEqual([]);
    expect(table.keys(userPk(BOB)).some((key) => key.includes('SYNC#recipes'))).toBe(true);
  });

  it('a deleted account writes no marker and no record (the tombstone check is in the same transaction)', async () => {
    const { repo, table } = setup();
    const a = await repo.createRecipe(ALICE, recipe());
    await repo.markAccountDeleted(ALICE);
    table.items.delete(`${userPk(ALICE)}\u0000SYNC#recipes`);
    await expect(repo.deleteRecipe(ALICE, a.recipe_id)).rejects.toThrow();
    expect(table.get(userPk(ALICE), 'SYNC#recipes')).toBeUndefined();
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('SYNC_DELETED#'))).toBe(false);
  });
});
