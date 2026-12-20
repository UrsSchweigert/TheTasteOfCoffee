// Brews (ADR 0010, amended by ADR 0103: two key layouts while the migration lasts), the brew count on the shelf entry and the RATED#
// marker of give-to-get (M4-T11, M19-T21). Part of the repository (M19-T36).
//
// Layout v1: `BREW#<brewedAt>#<id>` plus the pointer `BREWID#<id>`. Layout v2: `BREW#<id>` alone. Every read uses both; the switch
// `brewKeyLayout` (RepositoryOptions) decides only where a write puts the brew. The rules that keep one truth per brew are the table
// of ADR 0103 point 5, in repository-brew-state.ts (`conditions`) and the builders below.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { BrewInputSchema, IdSchema } from '../generated/contract.ts';
import type { Brew, BrewInput } from '../generated/contract.ts';
import { AccountDeletedError, CorruptItemError, IdempotencyKeyTakenError, InvalidValuesError, ItemExistsError, ItemNotFoundError, ShelfEntryNotFoundError, WriteConflictError } from './errors.ts';
import { PREFIX, brewKey, brewKeyV2, brewRefKey, brewSortKey, parseBrewSortKey, ratedMarkerKey, shelfEntryKey, userPk, utcOf } from './keys.ts';
import type { Key } from './keys.ts';
import { failedConditions, getItem, listUserItems, queryPages, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import { conditionOf, conditions, failedItems, isTwinOfV2, readBrew } from './repository-brew-state.ts';
import type { BrewState } from './repository-brew-state.ts';
import type { ShelfItem } from './repository-schemas.ts';
import { BrewItem, RatedMarkerItem, ShelfReference } from './repository-schemas.ts';
import { shelfItem, shelfUnchanged } from './repository-shelf.ts';
import { idempotencyPut, listChanges, syncDeleteItems, touchSync } from './repository-sync.ts';
import type { ChangePage, ChangeQuery, IdempotencyWrite } from './repository-sync.ts';
import { ITEM_TYPE } from './repository-types.ts';
import type { ListOptions, Page } from './repository-types.ts';

/** Brew values from the contract schema, and `brewed_at` not before the year 1000 (ADR 0103: the key order argument; rejected, not clamped). */
function brewValues(input: BrewInput): BrewInput {
  const values = validValues(BrewInputSchema, input, 'brew');
  if (new Date(values.brewed_at).getUTCFullYear() < 1000) throw new InvalidValuesError('brewed_at is before the year 1000');
  return values;
}

/**
 * Logs a brew. Its shelf entry must be in the caller's partition; the same
 * transaction counts the brew on that entry, on the condition that the entry
 * still exists and still names the bean that was read. A new id has no state to
 * read: layout v1 puts the brew and its pointer, layout v2 the brew alone.
 */
export async function createBrew(ctx: RepoContext, user: UserId, input: BrewInput, idempotency?: IdempotencyWrite): Promise<Brew> {
  const values = brewValues(input);
  const shelf = await shelfItem(ctx, user, values.shelf_entry_id);
  if (shelf === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
  const now = ctx.now();
  const brewId = ctx.newId(now);
  const at = utcOf(now);
  const references = { shelfEntryId: shelf.shelfEntryId, beanId: shelf.beanId };
  const body = { type: ITEM_TYPE.brew, brewId, ...references, values, createdAt: at, updatedAt: at };
  const brewItems: TransactItems =
    ctx.brewKeyLayout === 'v2'
      ? [{ Put: { TableName: ctx.table, Item: { ...brewKeyV2(user, brewId), ...body }, ConditionExpression: 'attribute_not_exists(pk)' } }]
      : [
          { Put: { TableName: ctx.table, Item: { ...brewKey(user, values.brewed_at, brewId), ...body }, ConditionExpression: 'attribute_not_exists(pk)' } },
          { Put: { TableName: ctx.table, Item: { ...brewRefKey(user, brewId), type: ITEM_TYPE.brewRef, brewId, brewSk: brewSortKey(values.brewed_at, brewId), createdAt: at }, ConditionExpression: 'attribute_not_exists(pk)' } },
        ];
  const items: TransactItems = [
    ...brewItems,
    { Update: countBrew(ctx, shelf, 1) },
    ...(values.rating === undefined ? [] : [{ Put: ratedMarkerPut(ctx, user, shelf.beanId) }]),
    touchSync(ctx, user, 'brews'),
    // Last, so its failure is a repeat that another request stored first.
    ...(idempotency === undefined ? [] : [idempotencyPut(ctx, user, idempotency, brewId)]),
  ];
  try {
    await transactAs(ctx, user, items);
  } catch (error) {
    const failed = failedConditions(error);
    if (failed === undefined) throw error;
    // The failed items are found by their keys: the positions differ between the layouts.
    const what = failedItems(items, failed);
    if (idempotency !== undefined && what.idempotency) throw new IdempotencyKeyTakenError('the idempotency key was used');
    if (what.shelfKeys.length > 0) {
      if ((await shelfItem(ctx, user, values.shelf_entry_id)) === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
      throw new WriteConflictError('the shelf entry changed during the write');
    }
    if (failed.length > 0) throw new ItemExistsError('brew exists');
    throw error;
  }
  return { brew_id: brewId, values };
}

/**
 * Reads a brew by id in both layouts: `BREW#<id>` first (one strongly consistent read), then the pointer and the v1 item it names;
 * see `readBrew`. Also the replay of an idempotent `POST /brews` (it reads the first result with this and writes nothing).
 */
export async function getBrew(ctx: RepoContext, user: UserId, brewId: string): Promise<Brew | undefined> {
  const state = await readBrew(ctx, user, brewId);
  return state === undefined ? undefined : { brew_id: state.brew.brewId, values: state.brew.values };
}

/** How many times a write reads the brew and tries: after a failed brew condition it reads both layouts again and tries once more. */
const WRITE_ATTEMPTS = 2;

/**
 * Replaces a brew. The state read (v1, v2 or twin, ADR 0103) and the switch decide the items (`replaceItems`); a failed brew or
 * pointer condition means the brew changed between the read and the commit: it is read again and the write tried once more, a second
 * failure is a WriteConflictError and a brew gone from both layouts is 404. When the shelf entry changes, the same transaction moves
 * the count from the old entry to the new one, which must exist in the caller's partition.
 */
export async function replaceBrew(ctx: RepoContext, user: UserId, brewId: string, input: BrewInput): Promise<Brew> {
  const values = brewValues(input);
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const state = await readBrew(ctx, user, brewId);
    if (state === undefined) throw new ItemNotFoundError('no such brew');
    const { brew } = state;
    const shelf = await shelfItem(ctx, user, values.shelf_entry_id);
    if (shelf === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
    const at = utcOf(ctx.now());
    // The bean a rated brew counted for is its entry's bean (ADR 0064); an old entry is read only when a rated brew leaves it.
    const sameEntry = shelf.shelfEntryId === brew.shelfEntryId;
    const oldShelf = sameEntry || brew.values.rating === undefined ? shelf : await shelfItem(ctx, user, brew.shelfEntryId);
    const shelfItems: TransactItems = sameEntry
      ? [{ ConditionCheck: shelfUnchanged(ctx, shelf) }]
      : [{ Update: countBrew(ctx, shelf, 1) }, { Update: uncountBrew(ctx, user, brew.shelfEntryId, brew.values.rating === undefined ? undefined : oldShelf?.beanId) }];
    // M19-T21: a rated brew puts the marker of its bean; the bean it leaves loses its marker (the next check rebuilds it if another rated brew remains).
    const markerItems: TransactItems = [];
    const newRated = values.rating !== undefined;
    if (newRated) markerItems.push({ Put: ratedMarkerPut(ctx, user, shelf.beanId) });
    const oldBean = brew.values.rating === undefined ? undefined : oldShelf?.beanId;
    if (oldBean !== undefined && !(newRated && oldBean === shelf.beanId)) markerItems.push({ Delete: { TableName: ctx.table, Key: ratedMarkerKey(user, oldBean) } });
    const items: TransactItems = [...replaceItems(ctx, user, state, values, shelf, at), ...shelfItems, ...markerItems, touchSync(ctx, user, 'brews')];
    try {
      await transactAs(ctx, user, items);
      return { brew_id: brewId, values };
    } catch (error) {
      const failed = failedConditions(error);
      if (!failed?.length) throw error;
      const what = failedItems(items, failed);
      if (what.brew) continue;
      if ((await readBrew(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such brew');
      if (what.shelfKeys.includes(shelfEntryKey(user, values.shelf_entry_id).sk) && (await shelfItem(ctx, user, values.shelf_entry_id)) === undefined) {
        throw new ShelfEntryNotFoundError('no such shelf entry');
      }
      throw new WriteConflictError('the brew or its shelf entry changed during the write');
    }
  }
  if ((await readBrew(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such brew');
  throw new WriteConflictError('the brew changed during the write');
}

/** Deletes a brew in whichever layout it is (a twin: both items), its pointer and its count on the shelf entry, in one transaction. */
export async function deleteBrew(ctx: RepoContext, user: UserId, brewId: string): Promise<void> {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const state = await readBrew(ctx, user, brewId);
    if (state === undefined) throw new ItemNotFoundError('no such brew');
    const { brew } = state;
    // M19-T21: deleting a rated brew removes its bean's marker in the same transaction; a remaining rated brew rebuilds it on the next check.
    const shelf = brew.values.rating === undefined ? undefined : await shelfItem(ctx, user, brew.shelfEntryId);
    const items: TransactItems = [
      ...deleteItems(ctx, user, state),
      { Update: uncountBrew(ctx, user, brew.shelfEntryId, shelf?.beanId) },
      ...(shelf === undefined ? [] : [{ Delete: { TableName: ctx.table, Key: ratedMarkerKey(user, shelf.beanId) } }]),
      ...syncDeleteItems(ctx, user, 'brews', brewId),
    ];
    try {
      await transactAs(ctx, user, items);
      return;
    } catch (error) {
      const failed = failedConditions(error);
      if (!failed?.length) throw error;
      if (failedItems(items, failed).brew) continue;
      if ((await readBrew(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such item');
      throw new WriteConflictError('the item changed during the write');
    }
  }
  if ((await readBrew(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such brew');
  throw new WriteConflictError('the brew changed during the write');
}

type UpdateItemInput = NonNullable<NonNullable<TransactWriteCommandInput['TransactItems']>[number]['Update']>;

/** The brew item written in place: its values, its references and `updatedAt`; `remove` drops a mark (the item stops being half of a twin). */
function updateBrew(ctx: RepoContext, key: Key, condition: ReturnType<typeof conditionOf>, values: BrewInput, shelf: z.infer<typeof ShelfItem>, at: string, remove?: 'migratedAt' | 'migratedFrom'): { Update: UpdateItemInput } {
  return {
    Update: {
      TableName: ctx.table,
      Key: key,
      UpdateExpression: `SET #values = :values, shelfEntryId = :shelf, beanId = :bean, updatedAt = :now${remove === undefined ? '' : ` REMOVE ${remove}`}`,
      ConditionExpression: condition.ConditionExpression,
      ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#values': 'values' },
      ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':values': values, ':shelf': shelf.shelfEntryId, ':bean': shelf.beanId, ':now': at },
    },
  };
}

/**
 * The brew items of a replace, one case per row of the write table of ADR 0103 point 5 (state read x switch). Every case keeps the one
 * truth: a v1 write on a twin drops the v2 item and the mark, a v2 write on a twin or a v1 brew drops the v1 item and its pointer.
 */
function replaceItems(ctx: RepoContext, user: UserId, state: BrewState, values: BrewInput, shelf: z.infer<typeof ShelfItem>, at: string): TransactItems {
  const { brew } = state;
  const brewId = brew.brewId;
  const pk = userPk(user);
  const v2Key = brewKeyV2(user, brewId);
  const refKey = brewRefKey(user, brewId);
  const newSk = brewSortKey(values.brewed_at, brewId);
  const createdAt = brew.createdAt ?? (state.kind === 'v1' ? state.ref.createdAt : at);
  const body = { type: ITEM_TYPE.brew, brewId, shelfEntryId: shelf.shelfEntryId, beanId: shelf.beanId, values, createdAt, updatedAt: at };
  const put = (key: Key): TransactItems[number] => ({ Put: { TableName: ctx.table, Item: { ...key, ...body }, ConditionExpression: 'attribute_not_exists(pk)' } });
  const pointerPut: TransactItems[number] = { Put: { TableName: ctx.table, Item: { ...refKey, type: ITEM_TYPE.brewRef, brewId, brewSk: newSk, createdAt }, ConditionExpression: 'attribute_not_exists(pk)' } };
  const del = (key: Key, condition: ReturnType<typeof conditionOf>): TransactItems[number] => ({ Delete: { TableName: ctx.table, Key: key, ...condition } });
  const pointerCheck = (sk: string): TransactItems[number] => ({ ConditionCheck: { TableName: ctx.table, Key: refKey, ...conditionOf(conditions.pointer(sk)) } });
  const pointerDelete = (sk: string): TransactItems[number] => del(refKey, conditionOf(conditions.pointer(sk)));
  const pointerMove = (sk: string): TransactItems[number] => ({
    Update: { TableName: ctx.table, Key: refKey, UpdateExpression: 'SET brewSk = :new', ConditionExpression: 'brewSk = :old', ExpressionAttributeValues: { ':old': sk, ':new': newSk } },
  });
  const inV1 = ctx.brewKeyLayout === 'v1';

  if (state.kind === 'v1') {
    const old = { pk, sk: state.ref.brewSk };
    const condition = conditionOf(conditions.v1Only(brew));
    if (inV1) {
      return newSk === old.sk
        ? [pointerCheck(old.sk), updateBrew(ctx, old, condition, values, shelf, at)]
        : [del(old, condition), put({ pk, sk: newSk }), pointerMove(old.sk)];
    }
    return [del(old, condition), pointerDelete(old.sk), put(v2Key)];
  }
  if (state.kind === 'twin') {
    const v2Condition = conditionOf(conditions.v2OfTwin(brew, state.v1Sk));
    const old = { pk, sk: state.v1Sk };
    if (inV1) {
      // The v1 item becomes the truth again: it loses its mark, the v2 item goes.
      const v1Condition = conditionOf(conditions.v1OfTwin(brew, true));
      return [
        del(v2Key, v2Condition),
        ...(newSk === old.sk ? [pointerCheck(old.sk), updateBrew(ctx, old, v1Condition, values, shelf, at, 'migratedAt')] : [del(old, v1Condition), put({ pk, sk: newSk }), pointerMove(old.sk)]),
      ];
    }
    return [updateBrew(ctx, v2Key, v2Condition, values, shelf, at, 'migratedFrom'), del(old, conditionOf(conditions.v1OfTwin(brew, false))), pointerDelete(old.sk)];
  }
  // v2 only
  if (inV1) return [del(v2Key, conditionOf(conditions.v2Only(brew, true))), put({ pk, sk: newSk }), pointerPut];
  return [updateBrew(ctx, v2Key, conditionOf(conditions.v2Only(brew, false)), values, shelf, at)];
}

/** The brew items of a delete, per state (ADR 0103 point 5): v1 with its pointer, v2 alone, a twin with both and the pointer. */
function deleteItems(ctx: RepoContext, user: UserId, state: BrewState): TransactItems {
  const { brew } = state;
  const refKey = brewRefKey(user, brew.brewId);
  const del = (key: Key, condition: ReturnType<typeof conditionOf>): TransactItems[number] => ({ Delete: { TableName: ctx.table, Key: key, ...condition } });
  const pointerDelete = (sk: string): TransactItems[number] => del(refKey, conditionOf(conditions.pointer(sk)));
  const inV1 = ctx.brewKeyLayout === 'v1';
  if (state.kind === 'v1') return [del({ pk: userPk(user), sk: state.ref.brewSk }, conditionOf(conditions.v1Only(brew))), pointerDelete(state.ref.brewSk)];
  if (state.kind === 'twin') {
    return [
      del(brewKeyV2(user, brew.brewId), conditionOf(conditions.v2OfTwin(brew, state.v1Sk))),
      del({ pk: userPk(user), sk: state.v1Sk }, conditionOf(conditions.v1OfTwin(brew, inV1))),
      pointerDelete(state.v1Sk),
    ];
  }
  return [del(brewKeyV2(user, brew.brewId), conditionOf(conditions.v2Only(brew, inV1)))];
}

/** The caller's brews in brew id order, newest created first (ADR 0103); v1 items with a twin are skipped. */
export async function listBrews(ctx: RepoContext, user: UserId, options: ListOptions = {}): Promise<Page<Brew>> {
  const pk = userPk(user);
  return listUserItems(
    ctx,
    pk,
    PREFIX.brew,
    options,
    (sk) => parseBrewSortKey(sk) !== undefined,
    (item) => {
      const stored = storedItem(BrewItem, item, pk, 'brew');
      return { brew_id: stored.brewId, values: stored.values };
    },
    isTwinOfV2,
  );
}

/** The caller's brews changed since a cursor, with the ids deleted since, or the whole list when `since` is absent. Same order as `listBrews`. */
export async function listBrewChanges(ctx: RepoContext, user: UserId, query: ChangeQuery): Promise<ChangePage<Brew>> {
  const pk = userPk(user);
  return listChanges(ctx, user, 'brews', PREFIX.brew, (sk) => parseBrewSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(BrewItem, item, pk, 'brew');
    return { brew_id: stored.brewId, values: stored.values };
  }, query, isTwinOfV2);
}

/**
 * Give-to-get (M4-T11, ADR 0046 point 4): true if the caller has at least one
 * brew of `beanId` that carries a rating. Reads only the caller's own
 * partition (the UserId of the token). A brew's bean is the bean of its shelf
 * entry (ADR 0064 point 3), so this asks for the caller's shelf entries of
 * the bean first (none: false, and no brew is read), then for a rated brew on
 * one of them. The brew item's `beanId` is not read. A removed brew is
 * deleted, so it counts nowhere; an unrated brew or a shelf entry alone does
 * not count; consent is not read (M19-T21: a marker `RATED#<beanId>` answers with one GetItem; the Queries below run only when it is absent). Both Queries are strongly consistent, so a
 * rating or a bean change that just landed counts at once; the two reads are
 * not atomic, and a change between them affects only this one answer. The
 * shelf is read to the end, the brews until the first match or the end.
 */
export async function hasRatedBrewOfBean(ctx: RepoContext, user: UserId, beanId: string): Promise<boolean> {
  const pk = userPk(user);
  const bean = validValues(IdSchema, beanId, 'bean id');
  // M19-T21: one GetItem of the marker; absent: the query below, once, and a found rated brew writes the marker.
  const markerKey = ratedMarkerKey(user, bean);
  const marker = await getItem(ctx, markerKey);
  if (marker !== undefined) {
    const stored = storedItem(RatedMarkerItem, marker, pk, 'rated marker');
    if (stored.sk !== markerKey.sk || stored.beanId !== bean) throw new CorruptItemError('stored rated marker does not match its key');
    return true;
  }
  const found = await findRatedBrew(ctx, pk, bean);
  if (found === undefined) return false;
  return backfillRatedMarker(ctx, user, bean, found, true);
}

/** The old check, by Query: the sort key of a rated brew on one of the caller's shelf entries of the bean, with that entry's id. */
async function findRatedBrew(ctx: RepoContext, pk: string, bean: string): Promise<{ brewSk: string; shelfEntryId: string } | undefined> {
  const entries = new Set<string>();
  for await (const page of queryPages(ctx, {
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    FilterExpression: 'beanId = :bean',
    ProjectionExpression: 'pk, sk, shelfEntryId',
    ExpressionAttributeValues: { ':pk': pk, ':prefix': PREFIX.shelf, ':bean': bean },
  })) {
    for (const item of page) entries.add(storedItem(ShelfReference, item, pk, 'shelf entry').shelfEntryId);
  }
  if (entries.size === 0) return undefined;
  // The entries are matched here: an `IN` of a filter takes at most 100 values.
  for await (const page of queryPages(ctx, {
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    FilterExpression: 'attribute_exists(#values.#rating)',
    ProjectionExpression: 'pk, sk, shelfEntryId, migratedAt',
    ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
    ExpressionAttributeValues: { ':pk': pk, ':prefix': PREFIX.brew },
  })) {
    for (const item of page) {
      // A v1 item with a v2 twin is skipped: the twin is found as the brew, so `brewSk` names the item that holds it (ADR 0103).
      if (isTwinOfV2(item)) continue;
      const stored = storedItem(ShelfReference, item, pk, 'brew');
      if (entries.has(stored.shelfEntryId)) return { brewSk: stored.sk, shelfEntryId: stored.shelfEntryId };
    }
  }
  return undefined;
}

/**
 * Writes the marker found by the fallback, in one transaction that checks the rated brew and its shelf entry still stand as read, so a
 * delete or a bean change in between cannot leave a stale marker (a stale marker would grant the paid exception). A failed check means
 * the data changed: the answer is false. Any other failure (a concurrent transaction) leaves the marker unwritten and the answer true,
 * which the read just established; the next call tries again.
 */
async function backfillRatedMarker(ctx: RepoContext, user: UserId, bean: string, found: { brewSk: string; shelfEntryId: string }, again: boolean): Promise<boolean> {
  try {
    await transactAs(ctx, user, [
      { Put: ratedMarkerPut(ctx, user, bean) },
      {
        ConditionCheck: {
          TableName: ctx.table,
          Key: { pk: userPk(user), sk: found.brewSk },
          ConditionExpression: 'attribute_exists(#values.#rating) AND shelfEntryId = :entry',
          ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
          ExpressionAttributeValues: { ':entry': found.shelfEntryId },
        },
      },
      {
        ConditionCheck: {
          TableName: ctx.table,
          Key: shelfEntryKey(user, found.shelfEntryId),
          ConditionExpression: 'beanId = :bean',
          ExpressionAttributeValues: { ':bean': bean },
        },
      },
    ]);
  } catch (error) {
    if (error instanceof AccountDeletedError) throw error;
    if (error instanceof TransactionCanceledException && error.CancellationReasons?.some((reason) => reason.Code === 'ConditionalCheckFailed')) {
      // The brew may only have moved its sort key (a replace of its time): look once more before saying no.
      if (!again) return false;
      const later = await findRatedBrew(ctx, userPk(user), bean);
      return later === undefined ? false : backfillRatedMarker(ctx, user, bean, later, false);
    }
    if (error instanceof TransactionCanceledException || error instanceof WriteConflictError) return true;
    throw error;
  }
  return true;
}

/** Update: one more brew references the shelf entry (atomic ADD; ADR 0012). */
function countBrew(ctx: RepoContext, shelf: z.infer<typeof ShelfItem>, by: 1): NonNullable<NonNullable<TransactWriteCommandInput['TransactItems']>[number]['Update']> {
  const condition = shelfUnchanged(ctx, shelf);
  return {
    ...condition,
    UpdateExpression: 'ADD brewCount :by',
    ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':by': by },
  };
}

/** Update: one brew fewer references the shelf entry. Never creates the entry, never goes below 0. */
function uncountBrew(ctx: RepoContext, user: UserId, shelfEntryId: string, bean?: string): NonNullable<NonNullable<TransactWriteCommandInput['TransactItems']>[number]['Update']> {
  return {
    TableName: ctx.table,
    Key: shelfEntryKey(user, shelfEntryId),
    UpdateExpression: 'ADD brewCount :by',
    // With `bean` (a rated brew): the entry still names the bean whose marker the same transaction removes (M19-T21).
    ConditionExpression: bean === undefined ? 'attribute_exists(pk) AND brewCount > :zero' : 'attribute_exists(pk) AND brewCount > :zero AND beanId = :bean',
    ExpressionAttributeValues: bean === undefined ? { ':by': -1, ':zero': 0 } : { ':by': -1, ':zero': 0, ':bean': bean },
  };
}

/** Put: the `RATED#<beanId>` marker of the caller (M19-T21). Unconditional, so a repeat is harmless. */
function ratedMarkerPut(ctx: RepoContext, user: UserId, beanId: string): { TableName: string; Item: Record<string, unknown> } {
  return { TableName: ctx.table, Item: { ...ratedMarkerKey(user, beanId), type: ITEM_TYPE.ratedMarker, beanId, createdAt: utcOf(ctx.now()) } };
}
