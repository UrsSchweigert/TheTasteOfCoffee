// Brews (two items each, ADR 0010), the brew count on the shelf entry and the RATED# marker of give-to-get (M4-T11, M19-T21). Part of the repository (M19-T36).
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { BrewInputSchema, IdSchema } from '../generated/contract.ts';
import type { Brew, BrewInput } from '../generated/contract.ts';
import { AccountDeletedError, CorruptItemError, IdempotencyKeyTakenError, ItemExistsError, ItemNotFoundError, ShelfEntryNotFoundError, WriteConflictError } from './errors.ts';
import { PREFIX, brewKey, brewRefKey, brewSortKey, parseBrewSortKey, ratedMarkerKey, shelfEntryKey, userPk, utcOf } from './keys.ts';
import { failedConditions, getItem, listUserItems, queryPages, storedItem, transactAs, transactOnExisting, validValues } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import type { ShelfItem} from './repository-schemas.ts';
import { BrewItem, BrewRefItem, RatedMarkerItem, ShelfReference } from './repository-schemas.ts';
import { shelfItem, shelfUnchanged } from './repository-shelf.ts';
import { idempotencyPut, listChanges, syncDeleteItems, touchSync } from './repository-sync.ts';
import type { ChangePage, ChangeQuery, IdempotencyWrite } from './repository-sync.ts';
import { ITEM_TYPE } from './repository-types.ts';
import type { ListOptions, Page } from './repository-types.ts';

/**
 * Logs a brew. Its shelf entry must be in the caller's partition; the same
 * transaction counts the brew on that entry, on the condition that the entry
 * still exists and still names the bean that was read.
 */
export async function createBrew(ctx: RepoContext, user: UserId, input: BrewInput, idempotency?: IdempotencyWrite): Promise<Brew> {
  const values = validValues(BrewInputSchema, input, 'brew');
  const shelf = await shelfItem(ctx, user, values.shelf_entry_id);
  if (shelf === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
  const now = ctx.now();
  const brewId = ctx.newId(now);
  const key = brewKey(user, values.brewed_at, brewId);
  const ref = brewRefKey(user, brewId);
  const at = utcOf(now);
  const references = { shelfEntryId: shelf.shelfEntryId, beanId: shelf.beanId };
  try {
    await transactAs(ctx, user, [
      {
        Put: {
          TableName: ctx.table,
          Item: { ...key, type: ITEM_TYPE.brew, brewId, ...references, values, createdAt: at, updatedAt: at },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      {
        Put: {
          TableName: ctx.table,
          Item: { ...ref, type: ITEM_TYPE.brewRef, brewId, brewSk: key.sk, createdAt: at },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      { Update: countBrew(ctx, shelf, 1) },
      ...(values.rating === undefined ? [] : [{ Put: ratedMarkerPut(ctx, user, shelf.beanId) }]),
      touchSync(ctx, user, 'brews'),
      // Last, so the indices above hold; its failure is a repeat that another request stored first (M19-T63).
      ...(idempotency === undefined ? [] : [idempotencyPut(ctx, user, idempotency, brewId)]),
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    if (idempotency !== undefined && failed?.includes(values.rating === undefined ? 4 : 5)) throw new IdempotencyKeyTakenError('the idempotency key was used');
    if (failed?.includes(2)) {
      if ((await shelfItem(ctx, user, values.shelf_entry_id)) === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
      throw new WriteConflictError('the shelf entry changed during the write');
    }
    if (failed?.length) throw new ItemExistsError('brew exists');
    throw error;
  }
  return { brew_id: brewId, values };
}

/**
 * Reads a brew by id: the pointer, then the brew it names. A replace that moves
 * the brew can land between the two reads; then the pointer is read again and
 * followed once more, so a concurrent move never shows as not found.
 */
export async function getBrew(ctx: RepoContext, user: UserId, brewId: string): Promise<Brew | undefined> {
  let followed: string | undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ref = await brewRef(ctx, user, brewId);
    // No pointer, or it still names the key just found empty: the brew is gone.
    if (ref === undefined || ref.brewSk === followed) return undefined;
    followed = ref.brewSk;
    const item = await getItem(ctx, { pk: ref.pk, sk: ref.brewSk });
    if (item === undefined) continue;
    const stored = storedItem(BrewItem, item, ref.pk, 'brew');
    if (stored.brewId !== ref.brewId) throw new CorruptItemError('stored brew does not match its pointer');
    return { brew_id: stored.brewId, values: stored.values };
  }
  throw new WriteConflictError('the brew kept moving during the read');
}

/**
 * Replaces a brew. When `brewed_at` moves, the brew item moves to its new sort
 * key in one transaction (delete old, put new, repoint), so a reader never sees
 * the brew at both keys or at neither (the nightly rebuild, ADR 0035, reads
 * the table from nothing, so it needs no difference). When the shelf
 * entry changes, the same transaction moves the count from the old entry to
 * the new one, which must exist in the caller's partition.
 */
export async function replaceBrew(ctx: RepoContext, user: UserId, brewId: string, input: BrewInput): Promise<Brew> {
  const values = validValues(BrewInputSchema, input, 'brew');
  const current = await brewWithRef(ctx, user, brewId);
  const shelf = await shelfItem(ctx, user, values.shelf_entry_id);
  if (shelf === undefined) throw new ShelfEntryNotFoundError('no such shelf entry');
  const { ref, brew } = current;
  const refKey = brewRefKey(user, brewId);
  const newSk = brewSortKey(values.brewed_at, brewId);
  const at = utcOf(ctx.now());
  const references = { shelfEntryId: shelf.shelfEntryId, beanId: shelf.beanId };
  const pointerUnchanged = {
    TableName: ctx.table,
    Key: refKey,
    ConditionExpression: 'brewSk = :old',
    ExpressionAttributeValues: { ':old': ref.brewSk },
  };
  // The brew item must still reference the shelf entry read above, or the counts would drift.
  // M19-T21: and it must still be as rated or unrated as read, because the marker action below follows that state.
  const brewUnchanged = {
    ConditionExpression: `attribute_exists(pk) AND shelfEntryId = :oldShelf AND ${brew.values.rating === undefined ? 'attribute_not_exists' : 'attribute_exists'}(#values.#rating)`,
    ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
    ExpressionAttributeValues: { ':oldShelf': brew.shelfEntryId },
  };
  const brewItems: TransactItems =
    newSk === ref.brewSk
      ? [
          { ConditionCheck: pointerUnchanged },
          {
            Update: {
              TableName: ctx.table,
              Key: { pk: ref.pk, sk: ref.brewSk },
              UpdateExpression: 'SET #values = :values, shelfEntryId = :shelf, beanId = :bean, updatedAt = :now',
              ConditionExpression: brewUnchanged.ConditionExpression,
              ExpressionAttributeNames: brewUnchanged.ExpressionAttributeNames,
              ExpressionAttributeValues: {
                ...brewUnchanged.ExpressionAttributeValues,
                ':values': values,
                ':shelf': references.shelfEntryId,
                ':bean': references.beanId,
                ':now': at,
              },
            },
          },
        ]
      : [
          { Delete: { TableName: ctx.table, Key: { pk: ref.pk, sk: ref.brewSk }, ...brewUnchanged } },
          {
            Put: {
              TableName: ctx.table,
              Item: {
                pk: ref.pk,
                sk: newSk,
                type: ITEM_TYPE.brew,
                brewId,
                ...references,
                values,
                createdAt: ref.createdAt,
                updatedAt: at,
              },
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
          {
            Update: {
              ...pointerUnchanged,
              UpdateExpression: 'SET brewSk = :new',
              ExpressionAttributeValues: { ':old': ref.brewSk, ':new': newSk },
            },
          },
        ];
  const newShelfIndex = brewItems.length;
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
  try {
    await transactAs(ctx, user, [...brewItems, ...shelfItems, ...markerItems, touchSync(ctx, user, 'brews')]);
  } catch (error) {
    const failed = failedConditions(error);
    if (!failed?.length) throw error;
    if ((await brewRef(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such brew');
    if (failed.includes(newShelfIndex) && (await shelfItem(ctx, user, values.shelf_entry_id)) === undefined) {
      throw new ShelfEntryNotFoundError('no such shelf entry');
    }
    throw new WriteConflictError('the brew or its shelf entry changed during the write');
  }
  return { brew_id: brewId, values };
}

/** Deletes a brew, its pointer and its count on the shelf entry, in one transaction. */
export async function deleteBrew(ctx: RepoContext, user: UserId, brewId: string): Promise<void> {
  const { ref, brew } = await brewWithRef(ctx, user, brewId);
  // M19-T21: deleting a rated brew removes its bean's marker in the same transaction; a remaining rated brew rebuilds it on the next check.
  const shelf = brew.values.rating === undefined ? undefined : await shelfItem(ctx, user, brew.shelfEntryId);
  await transactOnExisting(
    ctx,
    user,
    [
      {
        Delete: {
          TableName: ctx.table,
          Key: { pk: ref.pk, sk: ref.brewSk },
          // The rating state read decides the marker action, so it is part of the condition (M19-T21).
          ConditionExpression: `attribute_exists(pk) AND shelfEntryId = :shelf AND ${brew.values.rating === undefined ? 'attribute_not_exists' : 'attribute_exists'}(#values.#rating)`,
          ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
          ExpressionAttributeValues: { ':shelf': brew.shelfEntryId },
        },
      },
      {
        Delete: {
          TableName: ctx.table,
          Key: brewRefKey(user, brewId),
          ConditionExpression: 'brewSk = :sk',
          ExpressionAttributeValues: { ':sk': ref.brewSk },
        },
      },
      { Update: uncountBrew(ctx, user, brew.shelfEntryId, shelf?.beanId) },
      ...(shelf === undefined ? [] : [{ Delete: { TableName: ctx.table, Key: ratedMarkerKey(user, shelf.beanId) } }]),
      ...syncDeleteItems(ctx, user, 'brews', brewId),
    ],
    () => brewRef(ctx, user, brewId),
  );
}

/** The caller's brews, newest `brewed_at` first. */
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
  );
}

/** The caller's brews changed since a cursor, with the ids deleted since (M19-T60), or the whole list when `since` is absent. */
export async function listBrewChanges(ctx: RepoContext, user: UserId, query: ChangeQuery): Promise<ChangePage<Brew>> {
  const pk = userPk(user);
  return listChanges(ctx, user, 'brews', PREFIX.brew, (sk) => parseBrewSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(BrewItem, item, pk, 'brew');
    return { brew_id: stored.brewId, values: stored.values };
  }, query);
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
    ProjectionExpression: 'pk, sk, shelfEntryId',
    ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
    ExpressionAttributeValues: { ':pk': pk, ':prefix': PREFIX.brew },
  })) {
    for (const item of page) {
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

/** The pointer and the brew it names; ItemNotFoundError if either is gone. */
async function brewWithRef(
  ctx: RepoContext,
  user: UserId,
  brewId: string,
): Promise<{ ref: z.infer<typeof BrewRefItem>; brew: z.infer<typeof BrewItem> }> {
  const ref = await brewRef(ctx, user, brewId);
  if (ref === undefined) throw new ItemNotFoundError('no such brew');
  const item = await getItem(ctx, { pk: ref.pk, sk: ref.brewSk });
  if (item === undefined) {
    // Deleted or moved between the two reads.
    if ((await brewRef(ctx, user, brewId)) === undefined) throw new ItemNotFoundError('no such brew');
    throw new WriteConflictError('the brew moved during the read');
  }
  const brew = storedItem(BrewItem, item, ref.pk, 'brew');
  if (brew.brewId !== brewId) throw new CorruptItemError('stored brew does not match its pointer');
  return { ref, brew };
}

async function brewRef(ctx: RepoContext, user: UserId, brewId: string): Promise<z.infer<typeof BrewRefItem> | undefined> {
  const key = brewRefKey(user, brewId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const ref = storedItem(BrewRefItem, item, key.pk, 'brew pointer');
  const target = parseBrewSortKey(ref.brewSk);
  if (target?.brewId !== brewId || ref.brewId !== brewId) throw new CorruptItemError('brew pointer does not match its id');
  return ref;
}
