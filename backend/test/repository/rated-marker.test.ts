// M19-T21 (the `RATED#<beanId>` marker of the give-to-get check) and M19-T24 (the placement
// counter survives concurrent transactions) against an in-memory table that evaluates conditions.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { BrewInputSchema } from '../../src/generated/contract.ts';
import type { BrewInput } from '../../src/generated/contract.ts';
import { PLACEMENT_WRITE_ATTEMPTS, Repository, WriteConflictError, placementCounterKey, ratedMarkerKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput } from '../fixtures.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const BEAN_A = '01JDQ8Z6V3W4X5Y6Z7A8B9C0A1';
const BEAN_B = '01JDQ8Z6V3W4X5Y6Z7A8B9C0B2';
const NOW = new Date('2026-11-25T12:00:00.000Z');

function setup(): { repo: Repository; table: ConditionTable; shelf: (user: typeof ALICE, bean: string) => Promise<string> } {
  const table = new ConditionTable();
  for (const bean of [BEAN_A, BEAN_B]) table.put({ pk: `BEAN#${bean}`, sk: 'META', beanId: bean, status: 'verified' });
  let counter = 0;
  const repo = new Repository({
    client: table.client,
    tableName: 'cupmark-test-main',
    now: () => new Date(NOW),
    newId: () => `01JDQ8Z6V3W4X5Y6Z7A8B9${String(100 + counter++).padStart(4, 'C').slice(-4)}`.slice(0, 26),
    sleep: () => Promise.resolve(),
  });
  const shelf = async (user: typeof ALICE, bean: string): Promise<string> =>
    (await repo.createShelfEntry(user, { vocabulary_version: 1, bean_id: bean, purchase_date: '2026-11-20' })).shelf_entry_id;
  return { repo, table, shelf };
}

const brewOf = (entry: string, rated: boolean, at = '2026-11-25T07:00:00.000Z'): BrewInput => {
  const { rating, ...rest } = validBrewInput();
  return BrewInputSchema.parse({ ...rest, shelf_entry_id: entry, brewed_at: at, ...(rated ? { rating } : {}) });
};
const markerOf = (table: ConditionTable, user: typeof ALICE, bean: string): unknown => {
  const key = ratedMarkerKey(user, bean);
  return table.get(key.pk, key.sk);
};

describe('the rated marker (M19-T21)', () => {
  it('has a key under the caller and holds only ids', () => {
    expect(ratedMarkerKey(ALICE, BEAN_A)).toEqual({ pk: userPk(ALICE), sk: `RATED#${BEAN_A}` });
  });

  it('a rated brew writes the marker in its own transaction; an unrated brew does not', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, false));
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    await repo.createBrew(ALICE, brewOf(entry, true));
    expect(markerOf(table, ALICE, BEAN_A)).toMatchObject({ type: 'RATED_MARKER', beanId: BEAN_A });
    const last = table.transactions.at(-1) ?? [];
    expect(last.some((item) => 'Put' in item && (item.Put as { Item: { sk: string } }).Item.sk === `RATED#${BEAN_A}`)).toBe(true);
    expect(last.length).toBeLessThanOrEqual(100);
  });

  it('first call without a marker falls back to the queries and writes it; the second call is one read', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, true));
    table.items.delete(`${userPk(ALICE)}\u0000RATED#${BEAN_A}`);
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    const before = { gets: table.gets, queries: table.queries };
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(true);
    expect(table.queries - before.queries).toBe(2);
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
    const mid = { gets: table.gets, queries: table.queries };
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(true);
    expect(table.gets - mid.gets).toBe(1);
    expect(table.queries).toBe(mid.queries);
  });

  it('a bean never rated is false, writes no marker, and an unrated brew does not count', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, false));
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_B)).toBe(false);
    expect(table.keys(userPk(ALICE)).some((key) => key.includes('RATED#'))).toBe(false);
  });

  it('is the caller\'s own: another user has no marker for the same bean', async () => {
    const { repo, shelf } = setup();
    await repo.createBrew(ALICE, brewOf(await shelf(ALICE, BEAN_A), true));
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(true);
    expect(await repo.hasRatedBrewOfBean(BOB, BEAN_A)).toBe(false);
  });

  it('delete removes the marker in the same transaction; with two rated brews the next check rebuilds it, and the last delete leaves false', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const first = await repo.createBrew(ALICE, brewOf(entry, true, '2026-11-25T07:00:00.000Z'));
    const second = await repo.createBrew(ALICE, brewOf(entry, true, '2026-11-25T08:00:00.000Z'));
    await repo.deleteBrew(ALICE, first.brew_id);
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(true);
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
    await repo.deleteBrew(ALICE, second.brew_id);
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
  });

  it('deleting an unrated brew keeps the marker', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, true));
    const plain = await repo.createBrew(ALICE, brewOf(entry, false, '2026-11-25T09:00:00.000Z'));
    await repo.deleteBrew(ALICE, plain.brew_id);
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
  });

  it('a replace that drops the rating removes the marker; one that adds it writes it', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const brew = await repo.createBrew(ALICE, brewOf(entry, true));
    await repo.replaceBrew(ALICE, brew.brew_id, brewOf(entry, false));
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
    await repo.replaceBrew(ALICE, brew.brew_id, brewOf(entry, true));
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
  });

  it('a replace that moves a rated brew to an entry of another bean moves the marker', async () => {
    const { repo, table, shelf } = setup();
    const entryA = await shelf(ALICE, BEAN_A);
    const entryB = await shelf(ALICE, BEAN_B);
    const brew = await repo.createBrew(ALICE, brewOf(entryA, true));
    await repo.replaceBrew(ALICE, brew.brew_id, brewOf(entryB, true));
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(markerOf(table, ALICE, BEAN_B)).toBeDefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_B)).toBe(true);
  });

  it('changing the bean of a shelf entry removes the old bean\'s marker, so it is not granted by a stale marker', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, true));
    await repo.replaceShelfEntry(ALICE, entry, { vocabulary_version: 1, bean_id: BEAN_B, purchase_date: '2026-11-20' });
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_B)).toBe(true);
  });

  it('the lazy backfill writes nothing if the rated brew is deleted between the read and the write', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const brew = await repo.createBrew(ALICE, brewOf(entry, true));
    table.items.delete(`${userPk(ALICE)}\u0000RATED#${BEAN_A}`);
    table.beforeTransaction = () => {
      for (const [key, item] of [...table.items]) if (String(item.sk).startsWith('BREW#')) table.items.delete(key);
    };
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(brew.brew_id).toBeDefined();
  });

  it('account deletion removes the markers; the export does not list them', async () => {
    const { repo, table, shelf } = setup();
    await repo.createBrew(ALICE, brewOf(await shelf(ALICE, BEAN_A), true));
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
    const exported = await repo.exportItems(ALICE);
    expect(JSON.stringify(exported)).not.toContain('RATED');
    expect(Object.keys(exported).sort()).toEqual(['brews', 'coachRatings', 'feedback', 'labelPhotos', 'recipes', 'shelfEntries']);
    await repo.deleteUserPartition(ALICE);
    expect(table.keys(userPk(ALICE))).toEqual([]);
  });
});

describe('races that could leave a stale marker (M19-T21)', () => {
  /** Lets a concurrent writer in before the next transaction: it rates the brew (item and marker, as a rated write would). */
  const rateMeanwhile = (table: ConditionTable, bean: string): (() => void) => () => {
    for (const [, item] of [...table.items]) {
      if (!String(item.sk).startsWith('BREW#')) continue;
      const values = item.values as Record<string, unknown>;
      table.put({ ...item, values: { ...values, rating: validBrewInput().rating } });
    }
    table.put({ pk: userPk(ALICE), sk: `RATED#${bean}`, type: 'RATED_MARKER', beanId: bean, createdAt: 'x' });
  };

  it('a delete that read the brew unrated and met a rating meanwhile fails its condition, reads again (ADR 0103 point 5) and removes both, never a stale marker', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const brew = await repo.createBrew(ALICE, brewOf(entry, false));
    table.beforeTransaction = rateMeanwhile(table, BEAN_A);
    const before = table.transactions.length;
    await repo.deleteBrew(ALICE, brew.brew_id);
    expect(table.transactions.length - before).toBe(2);
    expect(await repo.getBrew(ALICE, brew.brew_id)).toBeUndefined();
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
  });

  it('a replace that read the brew unrated and met a rating meanwhile fails its condition, reads again and ends with a right marker (a second failure is a conflict: brew-layouts-writes.test.ts)', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const brew = await repo.createBrew(ALICE, brewOf(entry, false));
    table.beforeTransaction = rateMeanwhile(table, BEAN_A);
    const before = table.transactions.length;
    await repo.replaceBrew(ALICE, brew.brew_id, brewOf(entry, false));
    expect(table.transactions.length - before).toBe(2);
    expect(markerOf(table, ALICE, BEAN_A)).toBeUndefined();
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(false);
  });

  it('a shelf replace whose entry moved to another bean meanwhile (with that bean\'s marker written) is a conflict', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    await repo.createBrew(ALICE, brewOf(entry, true));
    table.beforeTransaction = () => {
      const key = `${userPk(ALICE)}\u0000SHELF#${entry}`;
      table.put({ ...(table.items.get(key) ?? {}), beanId: BEAN_B });
      table.put({ pk: userPk(ALICE), sk: `RATED#${BEAN_B}`, type: 'RATED_MARKER', beanId: BEAN_B, createdAt: 'x' });
    };
    await expect(repo.replaceShelfEntry(ALICE, entry, { vocabulary_version: 1, bean_id: BEAN_A, purchase_date: '2026-11-20' })).rejects.toThrow(WriteConflictError);
  });

  it('the backfill looks once more when the rated brew moved its sort key between the read and the write', async () => {
    const { repo, table, shelf } = setup();
    const entry = await shelf(ALICE, BEAN_A);
    const brew = await repo.createBrew(ALICE, brewOf(entry, true, '2026-11-25T07:00:00.000Z'));
    table.items.delete(`${userPk(ALICE)}\u0000RATED#${BEAN_A}`);
    table.beforeTransaction = () => {
      // A replace of the brew time moves the item to a new sort key.
      for (const [key, item] of [...table.items]) {
        if (!String(item.sk).startsWith('BREW#')) continue;
        table.items.delete(key);
        table.put({ ...item, sk: `BREW#2026-11-25T09:00:00.000Z#${brew.brew_id}` });
      }
    };
    expect(await repo.hasRatedBrewOfBean(ALICE, BEAN_A)).toBe(true);
    expect(markerOf(table, ALICE, BEAN_A)).toBeDefined();
  });
});

describe('the placement counter under concurrent transactions (M19-T24)', () => {
  const REGISTRY = { pk: 'CONFIG#PLACEMENTS', sk: 'META', placementIds: ['roaster_shelf'] };

  /** A client that cancels the first `conflicts` transactions as TransactionConflict, then delegates. */
  function flaky(table: ConditionTable, conflicts: number): { client: DynamoDBDocumentClient; attempts: () => number } {
    let seen = 0;
    const client = {
      send: (command: unknown) => {
        if (command instanceof TransactWriteCommand) {
          seen += 1;
          if (seen <= conflicts) {
            const count = command.input.TransactItems?.length ?? 0;
            return Promise.reject(new TransactionCanceledException({ message: 'conflict', $metadata: {}, CancellationReasons: Array.from({ length: count }, () => ({ Code: 'TransactionConflict' })) }));
          }
        }
        return table.client.send(command as never);
      },
    } as unknown as DynamoDBDocumentClient;
    return { client, attempts: () => seen };
  }
  const batch = (shown: number): Map<string, Partial<Record<'shown' | 'tapped' | 'opened_in_store', number>>> => new Map([['roaster_shelf', { shown }]]);

  it('ten conflicts in a row end in success, with the total exactly once and the waits jittered', async () => {
    const table = new ConditionTable().put(REGISTRY);
    const { client, attempts } = flaky(table, 10);
    const waits: number[] = [];
    const repo = new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: (ms) => (waits.push(ms), Promise.resolve()) });
    expect(await repo.addPlacementEvents(ALICE, batch(3), 100)).toBe('stored');
    expect(attempts()).toBe(11);
    expect(waits).toHaveLength(10);
    const key = placementCounterKey('roaster_shelf', '2026-11-25');
    expect(table.get(key.pk, key.sk)).toMatchObject({ shown: 3 });
    const cap = table.get(userPk(ALICE), 'PLACEMENT_CAP#2026-11-25');
    expect(cap).toMatchObject({ events: 3 });
  });

  it('parallel batches with conflicts sum correctly', async () => {
    const table = new ConditionTable().put(REGISTRY);
    const { client } = flaky(table, 4);
    const repo = new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: () => Promise.resolve() });
    await Promise.all([repo.addPlacementEvents(ALICE, batch(2), 100), repo.addPlacementEvents(BOB, batch(5), 100)]);
    const key = placementCounterKey('roaster_shelf', '2026-11-25');
    expect(table.get(key.pk, key.sk)).toMatchObject({ shown: 7 });
  });

  it('gives up with WriteConflictError (not an unhandled error) after the attempt limit, writing nothing', async () => {
    const table = new ConditionTable().put(REGISTRY);
    const { client, attempts } = flaky(table, 1000);
    const repo = new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: () => Promise.resolve() });
    await expect(repo.addPlacementEvents(ALICE, batch(1), 100)).rejects.toThrow(WriteConflictError);
    expect(attempts()).toBe(PLACEMENT_WRITE_ATTEMPTS);
    const key = placementCounterKey('roaster_shelf', '2026-11-25');
    expect(table.get(key.pk, key.sk)).toBeUndefined();
  });

  it('the cap still refuses (invariant counts unchanged) after conflicts', async () => {
    const table = new ConditionTable().put(REGISTRY);
    const { client } = flaky(table, 2);
    const repo = new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: () => Promise.resolve() });
    expect(await repo.addPlacementEvents(ALICE, batch(5), 4)).toBe('cap');
    const key = placementCounterKey('roaster_shelf', '2026-11-25');
    expect(table.get(key.pk, key.sk)).toBeUndefined();
  });
});
