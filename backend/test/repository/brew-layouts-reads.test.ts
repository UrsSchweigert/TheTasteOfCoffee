// Every reader of a brew reads both layouts (ADR 0103, M19-T77): the lists and the pull, give-to-get, the replay of an idempotent create,
// the export, account deletion and the admin counts; and that another user's brews stay out of reach in each layout.
import type { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import type { Repository} from '../../src/repository/index.ts';
import { AdminRepository, ItemNotFoundError, encodeCursor, userPk } from '../../src/repository/index.ts';
import { listUserItems } from '../../src/repository/repository-core.ts';
import { AdminTable } from '../admin/admin-table.ts';
import { ulid } from './aggregate-fixtures.ts';
import { ALICE, BEAN, BOB, LAYOUTS, brewOf, harness, itemsOf, mixedAccount, putBrew, setBrewCount, shelfEntry } from './brew-layouts-support.ts';

const REQUEST_UUID = '7b0c6a52-3d1e-4f60-9a8b-1c2d3e4f5a6b';
const HASH = 'a'.repeat(64);

/** Every id of a list, read page by page; `between` runs after each page (a write that lands in the middle of a pull). */
async function pull(repo: Repository, limit: number, between: (page: number) => Promise<void> | void = () => undefined): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 200; page += 1) {
    const result = await repo.listBrews(ALICE, { limit, ...(cursor === undefined ? {} : { cursor }) });
    seen.push(...result.items.map((brew) => brew.brew_id));
    await between(page);
    cursor = result.nextCursor;
    if (cursor === undefined) return seen;
  }
  throw new Error('the pull did not end');
}

async function pullChanges(repo: Repository, limit: number, since?: number, between: (page: number) => Promise<void> | void = () => undefined): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 200; page += 1) {
    const result = await repo.listBrewChanges(ALICE, { limit, ...(since === undefined ? {} : { since }), ...(cursor === undefined ? {} : { cursor }) });
    seen.push(...result.items.map((brew) => brew.brew_id));
    await between(page);
    cursor = result.nextCursor;
    if (cursor === undefined) return seen;
  }
  throw new Error('the pull did not end');
}

async function account(counts = { v1: 4, twin: 4, v2: 4 }, layout: 'v1' | 'v2' = 'v1', pageSize?: number) {
  const h = harness(layout);
  const entry = await shelfEntry(h.repo);
  const ids = mixedAccount(h.table, entry, counts);
  h.table.pageSize = pageSize;
  return { ...h, entry, ids };
}

describe('lists skip the v1 item of a twin and read on until the page is full', () => {
  it('a mixed account lists each brew once, v1 range first and then v2 by id descending, whatever the page size', async () => {
    const { repo, ids, table } = await account();
    const v1Only = ids.filter((id) => itemsOf(table, ALICE, id).state === 'v1');
    const rest = ids.filter((id) => itemsOf(table, ALICE, id).state !== 'v1');
    for (const limit of [1, 2, 3, 5, 12, 100]) {
      const listed = await pull(repo, limit);
      expect(listed).toHaveLength(ids.length);
      expect(new Set(listed)).toEqual(new Set(ids));
      // The v1 items come first (their key starts with the year), then the v2 items by id, newest created first.
      expect(listed.slice(v1Only.length)).toEqual([...rest].sort().reverse());
    }
  });

  it('a full page holds `limit` brews even when twins sit between them, and reads with a 1-item server page too', async () => {
    for (const pageSize of [undefined, 1, 2]) {
      const { repo } = await account({ v1: 2, twin: 6, v2: 2 }, 'v1', pageSize);
      const first = await repo.listBrews(ALICE, { limit: 3 });
      expect(first.items).toHaveLength(3);
      expect(first.nextCursor).toBeDefined();
    }
  });

  it('a page that reads only twins is not the end: the list goes on, and its cursor is the last key read', async () => {
    // Twins first in the Query order (v1 range), then two v2-only brews.
    const h = harness('v1');
    const entry = await shelfEntry(h.repo);
    const twins = [1, 2, 3].map((n) => ulid(2000 + n));
    twins.forEach((id, n) => {
      putBrew(h.table, ALICE, id, entry, 'twin', { at: `2026-11-0${String(n + 1)}T00:00:00.000Z` });
    });
    const plain = [ulid(3001), ulid(3002)];
    for (const id of plain) putBrew(h.table, ALICE, id, entry, 'v2', { at: '2026-11-10T00:00:00.000Z' });
    // The twins' v2 items are v2 items too: five brews in all, three of them twins.
    const all = await pull(h.repo, 1);
    expect(new Set(all)).toEqual(new Set([...twins, ...plain]));
    expect(all).toHaveLength(5);
  });

  it('takes the cursor from the last key read, kept or skipped (scripted pages)', async () => {
    const pk = userPk(ALICE);
    const skAt = (n: number): string => `BREW#2026-11-0${String(n)}T00:00:00.000Z#${ulid(n)}`;
    const item = (n: number, twin: boolean): Record<string, unknown> => ({ pk, sk: skAt(n), migratedAt: twin ? 'x' : undefined });
    const run = async (pages: { Items: Record<string, unknown>[]; LastEvaluatedKey?: { pk: string; sk: string } }[], limit: number) => {
      const asked: unknown[] = [];
      const client = {
        send: (command: QueryCommand) => {
          asked.push({ limit: command.input.Limit, start: command.input.ExclusiveStartKey });
          return Promise.resolve(pages.shift() ?? { Items: [] });
        },
      } as unknown as DynamoDBDocumentClient;
      const result = await listUserItems(
        { client, table: 't', now: () => new Date(), newId: () => '', sleep: () => Promise.resolve(), newReviewKey: () => '', brewKeyLayout: 'v1' },
        pk,
        'BREW#',
        { limit },
        () => true,
        (stored) => (stored as { sk: string }).sk,
        (stored) => stored.migratedAt !== undefined,
      );
      return { result, asked };
    };
    // Limit 2: the first request reads a twin and a brew (1 kept), so the next asks for 1 more, from the key read last; it reads a twin
    // only and the range ends: the page has one brew and no cursor.
    const a = await run([{ Items: [item(5, true), item(4, false)], LastEvaluatedKey: { pk, sk: skAt(4) } }, { Items: [item(3, true)] }], 2);
    expect(a.result).toEqual({ items: [skAt(4)] });
    expect(a.asked).toEqual([{ limit: 2, start: undefined }, { limit: 1, start: { pk, sk: skAt(4) } }]);
    // Limit 1: a page of only twins (nothing kept) goes on from its last key; the next request fills the page, and the cursor is the last key read.
    const b = await run([{ Items: [item(5, true)], LastEvaluatedKey: { pk, sk: skAt(5) } }, { Items: [item(4, true)], LastEvaluatedKey: { pk, sk: skAt(4) } }, { Items: [item(3, false)], LastEvaluatedKey: { pk, sk: skAt(3) } }], 1);
    expect(b.result).toEqual({ items: [skAt(3)], nextCursor: encodeCursor(skAt(3)) });
  });
});

describe('a paged pull across both layouts never misses a brew', () => {
  it.each([1, 2, 3, 5])('with page size %i, while brews move from v1 to v2 between the pages (switch v2)', async (limit) => {
    const { repo, ids, table, entry, other } = await account();
    const writer = other('v2');
    const unread = ids.filter((id) => itemsOf(table, ALICE, id).state === 'v1');
    // After each page one more v1-only brew is replaced: it leaves the v1 range, read first, and enters the v2 range, read later.
    let moved = 0;
    const seen = await pull(repo, limit, async (page) => {
      const id = unread[page];
      if (id !== undefined && itemsOf(table, ALICE, id).state === 'v1') {
        await writer.replaceBrew(ALICE, id, brewOf(entry, { at: '2026-12-01T00:00:00.000Z' }));
        moved += 1;
      }
    });
    expect(moved).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(ids));
    // A brew read twice is the same brew (the app upserts by id); none is missing.
    expect(seen.length).toBeGreaterThanOrEqual(ids.length);
  });

  it.each([1, 2, 4])('the full pull of the change cursor, with page size %i, also while brews move', async (limit) => {
    const { repo, ids, table, entry, other } = await account();
    const writer = other('v2');
    let moved = 0;
    const seen = await pullChanges(repo, limit, undefined, async (page) => {
      const id = ids.find((candidate) => itemsOf(table, ALICE, candidate).state === 'v1');
      if (id !== undefined && page < 2) {
        await writer.replaceBrew(ALICE, id, brewOf(entry, { at: '2026-12-02T00:00:00.000Z' }));
        moved += 1;
      }
    });
    expect(moved).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  it('the incremental pull lists the brews changed since the cursor in either layout and never a twin twice', async () => {
    const h = harness('v1');
    const entry = await shelfEntry(h.repo);
    const old = '2026-12-01T00:00:00.000Z';
    const fresh = '2026-12-15T00:00:00.000Z';
    const oldIds = mixedAccount(h.table, entry, { v1: 2, twin: 2, v2: 2 }, { updatedAt: old });
    const freshIds = [ulid(5001), ulid(5002), ulid(5003)];
    putBrew(h.table, ALICE, freshIds[0] ?? '', entry, 'v1', { updatedAt: fresh });
    putBrew(h.table, ALICE, freshIds[1] ?? '', entry, 'twin', { updatedAt: fresh });
    putBrew(h.table, ALICE, freshIds[2] ?? '', entry, 'v2', { updatedAt: fresh });
    h.table.put({ pk: userPk(ALICE), sk: 'SYNC#brews', type: 'SYNC_MARKER', lastChangeAt: fresh });
    const since = Date.parse('2026-12-10T00:00:00.000Z');
    for (const limit of [1, 2, 10]) {
      const seen = await pullChanges(h.repo, limit, since);
      expect(seen.sort()).toEqual([...freshIds].sort());
    }
    expect(oldIds).toHaveLength(6);
    // Without a cursor the whole list, each brew once.
    expect((await pullChanges(h.repo, 4)).sort()).toEqual([...oldIds, ...freshIds].sort());
  });
});

describe('give-to-get in each layout', () => {
  const states = ['v1', 'v2', 'twin'] as const;

  it.each(states)('a rated %s brew with no marker: the fallback finds it, writes the marker, and the next check is one read', async (state) => {
    for (const layout of LAYOUTS) {
      const h = harness(layout);
      const entry = await shelfEntry(h.repo);
      const id = ulid(7);
      putBrew(h.table, ALICE, id, entry, state);
      setBrewCount(h.table, ALICE, entry, 1);
      expect(await h.repo.hasRatedBrewOfBean(ALICE, BEAN)).toBe(true);
      expect(h.table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeDefined();
      const check = h.table.transactions.at(-1)?.find((item) => 'ConditionCheck' in item && (item.ConditionCheck as { Key: { sk: string } }).Key.sk.startsWith('BREW#')) as { ConditionCheck: { Key: { sk: string } } };
      // A twin is found as its v2 item: the check names the item that holds the brew.
      expect(check.ConditionCheck.Key.sk).toBe(state === 'v1' ? `BREW#2026-11-25T07:00:00.000Z#${id}` : `BREW#${id}`);
      const reads = h.table.gets;
      expect(await h.repo.hasRatedBrewOfBean(ALICE, BEAN)).toBe(true);
      expect(h.table.gets - reads).toBe(1);
    }
  });

  it.each(states)('an unrated %s brew does not count', async (state) => {
    const h = harness('v1');
    const entry = await shelfEntry(h.repo);
    putBrew(h.table, ALICE, ulid(7), entry, state, { rated: false });
    expect(await h.repo.hasRatedBrewOfBean(ALICE, BEAN)).toBe(false);
    expect(h.table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeUndefined();
  });

  it('a v1 brew that moves to v2 between the Query and the marker write: the check fails, the one retry finds the v2 item and answers true', async () => {
    const h = harness('v1');
    const entry = await shelfEntry(h.repo);
    const id = ulid(7);
    putBrew(h.table, ALICE, id, entry, 'v1');
    const before = h.table.transactions.length;
    h.table.beforeTransaction = () => {
      // What a write with the switch on v2 does: the brew leaves v1 (item and pointer) and appears as a v2 item.
      const { v1 } = itemsOf(h.table, ALICE, id);
      if (v1 === undefined) throw new Error('no v1 item');
      h.table.items.delete(`${userPk(ALICE)}\u0000${String(v1.sk)}`);
      h.table.items.delete(`${userPk(ALICE)}\u0000BREWID#${id}`);
      h.table.put({ ...v1, pk: userPk(ALICE), sk: `BREW#${id}` });
    };
    expect(await h.repo.hasRatedBrewOfBean(ALICE, BEAN)).toBe(true);
    expect(h.table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeDefined();
    expect(h.table.transactions.length - before).toBe(2);
  });

  it('a brew deleted between the Query and the marker write answers false and leaves no marker', async () => {
    const h = harness('v2');
    const entry = await shelfEntry(h.repo);
    putBrew(h.table, ALICE, ulid(7), entry, 'v2');
    h.table.beforeTransaction = () => h.table.items.delete(`${userPk(ALICE)}\u0000BREW#${ulid(7)}`);
    expect(await h.repo.hasRatedBrewOfBean(ALICE, BEAN)).toBe(false);
    expect(h.table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeUndefined();
  });
});

describe('the idempotent replay of POST /brews in each layout', () => {
  it.each(LAYOUTS)('switch %s: the stored key leads to the first brew by the dual read, in every state it may be in later, and writes nothing', async (layout) => {
    const h = harness(layout);
    const entry = await shelfEntry(h.repo);
    const first = await h.repo.createBrew(ALICE, brewOf(entry), { route: 'brews', key: REQUEST_UUID, bodyHash: HASH });
    const replay = async (): Promise<unknown> => {
      const key = await h.repo.getIdempotencyEntry(ALICE, 'brews', REQUEST_UUID);
      return key === undefined ? undefined : h.repo.getBrew(ALICE, key.resultId);
    };
    const writes = h.table.transactions.length;
    expect(await replay()).toEqual(first);
    // The brew changes layout under the key (the copy, then the other switch position): the replay still finds it.
    if (layout === 'v1') {
      const { copyBrew } = await import('./brew-layouts-support.ts');
      copyBrew(h.table, ALICE, first.brew_id);
      expect(itemsOf(h.table, ALICE, first.brew_id).state).toBe('twin');
      expect(await replay()).toEqual(first);
    }
    expect(h.table.transactions.length).toBe(writes);
    // Deleted within the 24 hours: the key names nothing, which is decided after both layouts were read.
    await h.repo.deleteBrew(ALICE, first.brew_id);
    expect(await replay()).toBeUndefined();
  });
});

describe('the export and account deletion read both layouts', () => {
  it('exports each brew once, sorted by id, whatever its state', async () => {
    const { repo, ids } = await account();
    const exported = await repo.exportItems(ALICE);
    expect(exported.brews.map((brew) => brew.brew_id)).toEqual([...ids].sort());
  });

  it('deleting the account removes every item of the partition in both layouts, pointers and twins included, and nothing of another user', async () => {
    const { repo, table, entry } = await account();
    const bobEntry = await shelfEntry(repo, BEAN, BOB);
    putBrew(table, BOB, ulid(9), bobEntry, 'twin', { at: '2026-11-25T07:00:00.000Z' });
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('BREWID#'))).toBe(true);
    await repo.deleteUserPartition(ALICE);
    expect(table.keys(userPk(ALICE))).toEqual([]);
    expect(table.keys(userPk(BOB)).filter((key) => key.includes('BREW'))).toHaveLength(3);
    expect(entry).toBeDefined();
  });
});

describe('another user cannot reach a brew in any layout', () => {
  it.each(['v1', 'v2', 'twin'] as const)('%s: get, replace and delete by BOB are 404, the list of BOB is empty, the brew is unchanged', async (state) => {
    const h = harness('v1');
    const entry = await shelfEntry(h.repo);
    const bobEntry = await shelfEntry(h.repo, BEAN, BOB);
    const id = ulid(7);
    putBrew(h.table, ALICE, id, entry, state);
    expect(await h.repo.getBrew(BOB, id)).toBeUndefined();
    await expect(h.repo.replaceBrew(BOB, id, brewOf(bobEntry))).rejects.toBeInstanceOf(ItemNotFoundError);
    await expect(h.other('v2').deleteBrew(BOB, id)).rejects.toBeInstanceOf(ItemNotFoundError);
    expect((await h.repo.listBrews(BOB)).items).toEqual([]);
    expect((await h.repo.exportItems(BOB)).brews).toEqual([]);
    expect(await h.repo.hasRatedBrewOfBean(BOB, BEAN)).toBe(false);
    expect(itemsOf(h.table, ALICE, id).state).toBe(state);
    // A cursor made from ALICE's list does not reach her partition when BOB sends it.
    const page = await h.repo.listBrews(ALICE, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect((await h.repo.listBrews(BOB, { limit: 1, ...(page.nextCursor === undefined ? { cursor: encodeCursor(`BREW#${id}`) } : { cursor: page.nextCursor }) })).items).toEqual([]);
  });
});

describe('the admin counts read both layouts and count a twin once', () => {
  it('counts a v1 brew, a v2 brew and a twin as one brew each (the filter attribute_not_exists(migratedAt))', async () => {
    const table = new AdminTable();
    const pk = 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
    table.put({ pk, sk: 'PROFILE', values: {} });
    const id = (n: number): string => ulid(n);
    table.put({ pk, sk: `BREW#2026-11-25T07:00:00.000Z#${id(1)}`, brewId: id(1) });
    table.put({ pk, sk: `BREWID#${id(1)}`, brewId: id(1) });
    table.put({ pk, sk: `BREW#2026-11-25T08:00:00.000Z#${id(2)}`, brewId: id(2), migratedAt: 'x' });
    table.put({ pk, sk: `BREW#${id(2)}`, brewId: id(2), migratedFrom: 'y' });
    table.put({ pk, sk: `BREW#${id(3)}`, brewId: id(3) });
    const counts = await new AdminRepository({ client: table.client, tableName: 't' }).itemCounts('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
    expect(counts).toMatchObject({ brews: 3 });
  });
});
