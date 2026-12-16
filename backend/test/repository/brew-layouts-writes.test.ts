// The write table of ADR 0103 point 5 (M19-T77), row by row in both switch positions, and the races its conditions close.
// Against the in-memory table that evaluates conditions; DynamoDB Local (test/integration) skips when it is not running.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { IdempotencyKeyTakenError, InvalidValuesError, ItemExistsError, ItemNotFoundError, ShelfEntryNotFoundError, WriteConflictError, brewKeyV2, userPk } from '../../src/repository/index.ts';
import type { BrewKeyLayout } from '../../src/repository/index.ts';
import { ulid } from './aggregate-fixtures.ts';
import { ALICE, BEAN, LAYOUTS, brewCount, brewOf, brewOps, copyBrew, harness, itemsOf, putBrew, setBrewCount, shelfEntry, syncDeletedKeys } from './brew-layouts-support.ts';
import { ConditionTable } from './condition-table.ts';

const ID = ulid(7);
const AT_OLD = '2026-11-25T07:00:00.000Z';
const AT_NEW = '2026-11-28T09:30:00.000Z';
const REQUEST_UUID = '7b0c6a52-3d1e-4f60-9a8b-1c2d3e4f5a6b';
const HASH = 'a'.repeat(64);

// The conditions of ADR 0103's table, in text. `rating` is as read: these brews are rated.
const AS_READ = 'shelfEntryId = :oldShelf AND attribute_exists(#values.#rating)';
const V1_ONLY = `attribute_exists(pk) AND attribute_not_exists(migratedAt) AND ${AS_READ}`;
const TWIN_V2 = `migratedFrom = :v1Sk AND updatedAt = :read AND ${AS_READ}`;
const TWIN_V1 = `attribute_exists(migratedAt) AND updatedAt = :read AND ${AS_READ}`;
const TWIN_V1_MARK = 'attribute_exists(migratedAt)';
const V2_ONLY_AS_READ = `attribute_not_exists(migratedFrom) AND updatedAt = :read AND ${AS_READ}`;
const V2_ONLY = `attribute_not_exists(migratedFrom) AND ${AS_READ}`;
const POINTER = 'brewSk = :old';
const NEW_ITEM = 'attribute_not_exists(pk)';

type State = 'v1' | 'v2' | 'twin';

/** A brew in `state` on a shelf entry that counts it, written through a repository with the given switch. */
async function setup(layout: BrewKeyLayout, state: State, table = new ConditionTable()) {
  const h = harness(layout, table);
  const entry = await shelfEntry(h.repo);
  putBrew(table, ALICE, ID, entry, state, { at: AT_OLD });
  setBrewCount(table, ALICE, entry, 1);
  return { ...h, entry };
}

const lastBrewOps = (table: ConditionTable): string[] => brewOps(table.transactions.at(-1) ?? []);

describe('the write table of ADR 0103 point 5', () => {
  describe.each(LAYOUTS)('switch %s: create', (layout) => {
    it('puts the brew in its layout under attribute_not_exists(pk): v1 with its pointer, v2 alone', async () => {
      const { repo, table } = harness(layout);
      const entry = await shelfEntry(repo);
      const made = await repo.createBrew(ALICE, brewOf(entry, { at: AT_OLD }));
      expect(lastBrewOps(table)).toEqual(layout === 'v1' ? [`Put v1: ${NEW_ITEM}`, `Put pointer: ${NEW_ITEM}`] : [`Put v2: ${NEW_ITEM}`]);
      expect(itemsOf(table, ALICE, made.brew_id).state).toBe(layout);
      expect(await repo.getBrew(ALICE, made.brew_id)).toEqual(made);
      expect(brewCount(table, ALICE, entry)).toBe(1);
      expect(table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeDefined();
      // The key of a v2 brew is its id alone and never carries the time.
      if (layout === 'v2') expect(table.keys(userPk(ALICE)).some((key) => key.includes(`BREW#${made.brew_id}`))).toBe(true);
    });

    it('finds the failed items by key: a taken id is "exists", a stored idempotency key is "key taken", a vanished shelf entry is 404', async () => {
      const { repo, table, ids } = harness(layout);
      const entry = await shelfEntry(repo);
      const first = await repo.createBrew(ALICE, brewOf(entry), { route: 'brews', key: REQUEST_UUID, bodyHash: HASH });
      await expect(repo.createBrew(ALICE, brewOf(entry), { route: 'brews', key: REQUEST_UUID, bodyHash: HASH })).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
      expect(await repo.getIdempotencyEntry(ALICE, 'brews', REQUEST_UUID)).toEqual({ bodyHash: HASH, resultId: first.brew_id });
      // The next id is already a brew: the brew item (v2) or the brew item and its pointer (v1) fail their condition.
      putBrew(table, ALICE, ulid(ids.next), entry, layout, { at: AT_OLD });
      await expect(repo.createBrew(ALICE, brewOf(entry))).rejects.toBeInstanceOf(ItemExistsError);
      // The shelf entry is deleted between the read and the commit.
      table.beforeTransaction = () => table.items.delete(`${userPk(ALICE)}\u0000SHELF#${entry}`);
      await expect(repo.createBrew(ALICE, brewOf(entry))).rejects.toBeInstanceOf(ShelfEntryNotFoundError);
    });
  });

  // Replace to a new brewed_at, in each state read and switch position.
  const REPLACE_NEW: Record<`${State}/${BrewKeyLayout}`, string[]> = {
    'v1/v1': [`Delete v1: ${V1_ONLY}`, `Put v1: ${NEW_ITEM}`, `Update pointer: ${POINTER}`],
    'v1/v2': [`Delete v1: ${V1_ONLY}`, `Delete pointer: ${POINTER}`, `Put v2: ${NEW_ITEM}`],
    'twin/v1': [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1}`, `Put v1: ${NEW_ITEM}`, `Update pointer: ${POINTER}`],
    'twin/v2': [`Update v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1_MARK}`, `Delete pointer: ${POINTER}`],
    'v2/v1': [`Delete v2: ${V2_ONLY_AS_READ}`, `Put v1: ${NEW_ITEM}`, `Put pointer: ${NEW_ITEM}`],
    'v2/v2': [`Update v2: ${V2_ONLY}`],
  };
  // Replace with the same brewed_at: the v1 item is updated in place.
  const REPLACE_SAME: Record<`${State}/${BrewKeyLayout}`, string[]> = {
    ...REPLACE_NEW,
    'v1/v1': [`ConditionCheck pointer: ${POINTER}`, `Update v1: ${V1_ONLY}`],
    'twin/v1': [`Delete v2: ${TWIN_V2}`, `ConditionCheck pointer: ${POINTER}`, `Update v1: ${TWIN_V1}`],
  };
  const DELETE: Record<`${State}/${BrewKeyLayout}`, string[]> = {
    'v1/v1': [`Delete v1: ${V1_ONLY}`, `Delete pointer: ${POINTER}`],
    'v1/v2': [`Delete v1: ${V1_ONLY}`, `Delete pointer: ${POINTER}`],
    'twin/v1': [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1}`, `Delete pointer: ${POINTER}`],
    'twin/v2': [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1_MARK}`, `Delete pointer: ${POINTER}`],
    'v2/v1': [`Delete v2: ${V2_ONLY_AS_READ}`],
    'v2/v2': [`Delete v2: ${V2_ONLY}`],
  };

  describe.each(LAYOUTS)('switch %s', (layout) => {
    describe.each(['v1', 'twin', 'v2'] as const)('a brew read as %s', (state) => {
      const row = `${state}/${layout}` as const;

      it('replace to a new brewed_at: the exact conditions, and one truth afterwards', async () => {
        const { repo, table, entry, clock } = await setup(layout, state);
        clock.ms += 60_000;
        const values = brewOf(entry, { at: AT_NEW });
        expect(await repo.replaceBrew(ALICE, ID, values)).toEqual({ brew_id: ID, values });
        expect(lastBrewOps(table)).toEqual(REPLACE_NEW[row]);
        const after = itemsOf(table, ALICE, ID);
        expect(after.state).toBe(layout);
        const item = layout === 'v1' ? after.v1 : after.v2;
        expect(item).toMatchObject({ brewId: ID, values, createdAt: '2026-11-26T00:00:00.000Z', updatedAt: new Date(clock.ms).toISOString() });
        expect(item).not.toHaveProperty('migratedAt');
        expect(item).not.toHaveProperty('migratedFrom');
        if (layout === 'v1') expect(after.v1?.sk).toBe(`BREW#${AT_NEW}#${ID}`);
        expect(await repo.getBrew(ALICE, ID)).toEqual({ brew_id: ID, values });
        // Nothing but the brew moved: one count on the entry, the marker, no deletion record.
        expect(brewCount(table, ALICE, entry)).toBe(1);
        expect(syncDeletedKeys(table, ALICE)).toEqual([]);
      });

      it('replace with the same brewed_at', async () => {
        const { repo, table, entry } = await setup(layout, state);
        const values = brewOf(entry, { at: AT_OLD });
        await repo.replaceBrew(ALICE, ID, { ...values, parameters: { ...values.parameters, water_g: 260 } });
        expect(lastBrewOps(table)).toEqual(REPLACE_SAME[row]);
        expect(itemsOf(table, ALICE, ID).state).toBe(layout);
      });

      it('replace to another shelf entry moves the count and the rated marker', async () => {
        const { repo, table, entry } = await setup(layout, state);
        const other = await shelfEntry(repo, ulid(2));
        await repo.replaceBrew(ALICE, ID, brewOf(other, { at: AT_NEW }));
        expect(brewCount(table, ALICE, entry)).toBe(0);
        expect(brewCount(table, ALICE, other)).toBe(1);
        expect(table.get(userPk(ALICE), `RATED#${ulid(2)}`)).toBeDefined();
        expect(table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeUndefined();
        expect(itemsOf(table, ALICE, ID).state).toBe(layout);
      });

      it('replace that drops the rating removes the marker; the conditions follow the rating as read', async () => {
        const { repo, table, entry } = await setup(layout, state);
        table.put({ pk: userPk(ALICE), sk: `RATED#${BEAN}`, type: 'RATED_MARKER', beanId: BEAN });
        await repo.replaceBrew(ALICE, ID, brewOf(entry, { at: AT_NEW, rated: false }));
        expect(table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeUndefined();
        await repo.replaceBrew(ALICE, ID, brewOf(entry, { at: AT_NEW, rated: true }));
        // The second replace read an unrated brew: its conditions say attribute_not_exists(rating).
        expect(lastBrewOps(table).join('|')).toContain('attribute_not_exists(#values.#rating)');
        expect(table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeDefined();
      });

      it('delete: the exact conditions; nothing of the brew is left, the count and marker go, one deletion record', async () => {
        const { repo, table, entry } = await setup(layout, state);
        table.put({ pk: userPk(ALICE), sk: `RATED#${BEAN}`, type: 'RATED_MARKER', beanId: BEAN });
        await repo.deleteBrew(ALICE, ID);
        expect(lastBrewOps(table)).toEqual(DELETE[row]);
        expect(itemsOf(table, ALICE, ID).state).toBe('none');
        expect(table.keys(userPk(ALICE)).filter((key) => key.includes('BREW'))).toEqual([]);
        expect(brewCount(table, ALICE, entry)).toBe(0);
        expect(table.get(userPk(ALICE), `RATED#${BEAN}`)).toBeUndefined();
        expect(syncDeletedKeys(table, ALICE)).toHaveLength(1);
        expect(await repo.getBrew(ALICE, ID)).toBeUndefined();
        await expect(repo.deleteBrew(ALICE, ID)).rejects.toBeInstanceOf(ItemNotFoundError);
        await expect(repo.replaceBrew(ALICE, ID, brewOf(entry))).rejects.toBeInstanceOf(ItemNotFoundError);
      });
    });
  });

  it('moving brewed_at in v2 is one write to one item: an Update of the same key, no Put, no Delete of a brew, no SYNC_DELETED#', async () => {
    const { repo, table, entry } = await setup('v2', 'v2');
    const key = brewKeyV2(ALICE, ID);
    await repo.replaceBrew(ALICE, ID, brewOf(entry, { at: AT_NEW }));
    const transaction = table.transactions.at(-1) ?? [];
    expect(brewOps(transaction)).toEqual([`Update v2: ${V2_ONLY}`]);
    expect(transaction.filter((item) => 'Put' in item || 'Delete' in item).map((item) => JSON.stringify(item))).toEqual([expect.stringContaining('RATED#')]);
    expect(table.get(key.pk, key.sk)?.values).toMatchObject({ brewed_at: AT_NEW });
    expect(syncDeletedKeys(table, ALICE)).toEqual([]);
    // The change marker is touched, so the next incremental pull finds the brew by `updatedAt` at the same key.
    expect(table.get(userPk(ALICE), 'SYNC#brews')).toBeDefined();
  });

  it('a v1 write on a twin leaves no v2 item and no mark, a v2 write on a twin or a v1 brew leaves no v1 item and no pointer', async () => {
    for (const [layout, state] of [['v1', 'twin'], ['v2', 'twin'], ['v2', 'v1']] as const) {
      const { repo, table, entry } = await setup(layout, state);
      await repo.replaceBrew(ALICE, ID, brewOf(entry, { at: AT_NEW }));
      const after = itemsOf(table, ALICE, ID);
      expect(after.state).toBe(layout);
      expect(layout === 'v1' ? after.v2 : after.v1).toBeUndefined();
      expect(layout === 'v1' ? undefined : after.ref).toBeUndefined();
    }
  });

  it('refuses a brewed_at before the year 1000 on create and replace (400), and writes nothing; year 1000 itself is accepted', async () => {
    for (const layout of LAYOUTS) {
      const { repo, table, entry } = await setup(layout, 'v1');
      const before = table.transactions.length;
      for (const at of ['0999-12-31T23:59:59.999Z', '0001-01-01T00:00:00Z', '1000-01-01T00:30:00+01:00']) {
        await expect(repo.createBrew(ALICE, brewOf(entry, { at }))).rejects.toBeInstanceOf(InvalidValuesError);
        await expect(repo.replaceBrew(ALICE, ID, brewOf(entry, { at }))).rejects.toBeInstanceOf(InvalidValuesError);
      }
      expect(table.transactions.length).toBe(before);
      await repo.replaceBrew(ALICE, ID, brewOf(entry, { at: '1000-01-01T00:00:00.000Z' }));
      expect((await repo.getBrew(ALICE, ID))?.values.brewed_at).toBe('1000-01-01T00:00:00.000Z');
    }
  });
});

describe('the race of point 5: the copy commits while a write is on the v1 path', () => {
  type Op = 'replace' | 'delete';
  const run = (repo: ReturnType<typeof harness>['repo'], op: Op, entry: string): Promise<unknown> => (op === 'replace' ? repo.replaceBrew(ALICE, ID, brewOf(entry, { at: AT_NEW })) : repo.deleteBrew(ALICE, ID));

  describe.each(LAYOUTS)('switch %s', (layout) => {
    it.each(['replace', 'delete'] as const)('%s: the v2 read misses, the copy commits before the transaction; the v1 condition fails, nothing is written, the retry writes the twin', async (op) => {
      const { repo, table, entry } = await setup(layout, 'v1');
      table.beforeTransaction = () => {
        copyBrew(table, ALICE, ID);
      };
      const before = table.transactions.length;
      await run(repo, op, entry);
      // Two transactions: the first fails on the v1 item (attribute_not_exists(migratedAt)), the second is the twin row.
      expect(table.transactions.length - before).toBe(2);
      expect(brewOps(table.transactions.at(-2) ?? [])[0]).toContain('attribute_not_exists(migratedAt)');
      expect(brewOps(table.transactions.at(-1) ?? [])).toEqual((op === 'replace' ? REPLACE_NEW_TWIN : DELETE_TWIN)[layout]);
      if (op === 'delete') expect(itemsOf(table, ALICE, ID).state).toBe('none');
      else {
        // One truth, the new values, in the layout of the switch: no stale v2 twin next to a rewritten v1 item.
        expect(itemsOf(table, ALICE, ID).state).toBe(layout);
        expect((await repo.getBrew(ALICE, ID))?.values.brewed_at).toBe(AT_NEW);
      }
    });

    it.each(['replace', 'delete'] as const)('%s: the copy lands between the pointer read and the v1 read; the v1 item read carries migratedAt, the twin row is written at once', async (op) => {
      const table = new ConditionTable();
      let copied = false;
      const { repo, entry } = await (async () => {
        const h = harness(layout, table, (client) => {
          const send = (command: unknown): Promise<unknown> => {
            // The first read of a v1 item (a sort key with the time in it) comes after the pointer read.
            const key = command instanceof GetCommand ? (command.input.Key as { sk: string }) : undefined;
            if (!copied && key !== undefined && /^BREW#\d{4}-/.test(key.sk)) {
              copied = true;
              copyBrew(table, ALICE, ID);
            }
            return (client as unknown as { send: (c: unknown) => Promise<unknown> }).send(command);
          };
          return { send } as unknown as DynamoDBDocumentClient;
        });
        const entry = await shelfEntry(h.repo);
        putBrew(table, ALICE, ID, entry, 'v1', { at: AT_OLD });
        setBrewCount(table, ALICE, entry, 1);
        return { repo: h.repo, entry };
      })();
      const before = table.transactions.length;
      await run(repo, op, entry);
      expect(copied).toBe(true);
      expect(table.transactions.length - before).toBe(1);
      expect(brewOps(table.transactions.at(-1) ?? [])).toEqual((op === 'replace' ? REPLACE_NEW_TWIN : DELETE_TWIN)[layout]);
      expect(itemsOf(table, ALICE, ID).state).toBe(op === 'delete' ? 'none' : layout);
    });

    it.each(['replace', 'delete'] as const)('%s: a second failed condition is a WriteConflictError and writes nothing', async (op) => {
      const { repo, table, entry } = await setup(layout, 'v1');
      // First the copy, then another write to the twin: both transactions find the brew changed.
      table.beforeTransaction = () => {
        copyBrew(table, ALICE, ID);
        table.beforeTransaction = () => {
          for (const key of [`${userPk(ALICE)}\u0000BREW#${AT_OLD}#${ID}`, `${userPk(ALICE)}\u0000BREW#${ID}`]) {
            const item = table.items.get(key);
            if (item !== undefined) table.put({ ...item, updatedAt: '2026-12-16T11:59:59.000Z' });
          }
        };
      };
      await expect(run(repo, op, entry)).rejects.toBeInstanceOf(WriteConflictError);
      expect(itemsOf(table, ALICE, ID).state).toBe('twin');
      expect(brewCount(table, ALICE, entry)).toBe(1);
    });

    it.each(['replace', 'delete'] as const)('%s: a brew deleted between the read and the commit is 404 after the re-read', async (op) => {
      const { repo, table, entry } = await setup(layout, 'v1');
      table.beforeTransaction = () => {
        table.items.delete(`${userPk(ALICE)}\u0000BREW#${AT_OLD}#${ID}`);
        table.items.delete(`${userPk(ALICE)}\u0000BREWID#${ID}`);
      };
      await expect(run(repo, op, entry)).rejects.toBeInstanceOf(ItemNotFoundError);
    });

    it.each(['replace', 'delete'] as const)('%s on a twin whose content changed between the read and the commit: the retry reads the new content and succeeds', async (op) => {
      const { repo, table, entry } = await setup(layout, 'twin');
      table.beforeTransaction = () => {
        // Another writer replaced the twin (as the switch v1 does): the v1 item is the truth again, with a newer updatedAt.
        const v1 = table.items.get(`${userPk(ALICE)}\u0000BREW#${AT_OLD}#${ID}`);
        if (v1 === undefined) throw new Error('no v1 item');
        const rest: Record<string, unknown> = { ...v1 };
        delete rest.migratedAt;
        table.put({ ...rest, pk: userPk(ALICE), sk: `BREW#${AT_OLD}#${ID}`, updatedAt: '2026-12-16T11:00:00.000Z' });
        table.items.delete(`${userPk(ALICE)}\u0000BREW#${ID}`);
      };
      await run(repo, op, entry);
      expect(itemsOf(table, ALICE, ID).state).toBe(op === 'delete' ? 'none' : layout);
    });
  });

  // The twin rows of the table that the retry writes after a v1-only brew was copied (the brew is then a twin, updated by this write).
  const REPLACE_NEW_TWIN: Record<BrewKeyLayout, string[]> = { v1: REPLACE_NEW_ROWS('twin/v1'), v2: REPLACE_NEW_ROWS('twin/v2') };
  const DELETE_TWIN: Record<BrewKeyLayout, string[]> = {
    v1: [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1}`, `Delete pointer: ${POINTER}`],
    v2: [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1_MARK}`, `Delete pointer: ${POINTER}`],
  };
  function REPLACE_NEW_ROWS(row: 'twin/v1' | 'twin/v2'): string[] {
    return row === 'twin/v1'
      ? [`Delete v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1}`, `Put v1: ${NEW_ITEM}`, `Update pointer: ${POINTER}`]
      : [`Update v2: ${TWIN_V2}`, `Delete v1: ${TWIN_V1_MARK}`, `Delete pointer: ${POINTER}`];
  }
});
