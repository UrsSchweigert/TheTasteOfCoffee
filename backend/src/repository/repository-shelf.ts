// Shelf entries, with the bean checks a shelf write makes in its transaction (ADR 0012, ADR 0064). Part of the repository (M19-T36).
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { ShelfEntryInputSchema } from '../generated/contract.ts';
import type { ShelfEntry, ShelfEntryInput } from '../generated/contract.ts';
import { BeanNotFoundError, CorruptItemError, IdempotencyKeyTakenError, ItemExistsError, ItemNotFoundError, ShelfEntryInUseError, WriteConflictError } from './errors.ts';
import { PREFIX, beanMetaKey, moderatedBeanKey, parseShelfSortKey, ratedMarkerKey, shelfEntryKey, userPk, utcOf } from './keys.ts';
import type { Key } from './keys.ts';
import { failedConditions, getItem, listUserItems, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { ShelfItem } from './repository-schemas.ts';
import { idempotencyPut, listChanges, syncDeleteItems, touchSync } from './repository-sync.ts';
import type { ChangePage, ChangeQuery, IdempotencyWrite } from './repository-sync.ts';
import { ITEM_TYPE } from './repository-types.ts';
import type { ListOptions, Page } from './repository-types.ts';

export async function createShelfEntry(ctx: RepoContext, user: UserId, input: ShelfEntryInput, idempotency?: IdempotencyWrite): Promise<ShelfEntry> {
  const values = validValues(ShelfEntryInputSchema, input, 'shelf entry');
  const now = ctx.now();
  const shelfEntryId = ctx.newId(now);
  const key = shelfEntryKey(user, shelfEntryId);
  const at = utcOf(now);
  const item = {
    ...key,
    type: ITEM_TYPE.shelfEntry,
    shelfEntryId,
    beanId: values.bean_id,
    purchaseDate: values.purchase_date,
    values,
    brewCount: 0,
    createdAt: at,
    updatedAt: at,
  };
  try {
    await transactAs(ctx, user, [
      { ConditionCheck: beanUsable(ctx, values.bean_id) },
      // A bean the operator blocked takes no new shelf entry (M4-T37): the same answer as an unknown bean.
      { ConditionCheck: beanNotBlocked(ctx, values.bean_id) },
      { Put: { TableName: ctx.table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } },
      touchSync(ctx, user, 'shelf'),
      // Last, so the indices above hold; its failure is a repeat that another request stored first (M19-T63).
      ...(idempotency === undefined ? [] : [idempotencyPut(ctx, user, idempotency, shelfEntryId)]),
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    if (idempotency !== undefined && failed?.includes(4)) throw new IdempotencyKeyTakenError('the idempotency key was used');
    if (failed?.includes(0) || failed?.includes(1)) throw new BeanNotFoundError('no such bean');
    if (failed?.length) throw new ItemExistsError('shelf entry exists');
    throw error;
  }
  return { shelf_entry_id: shelfEntryId, values };
}

export async function getShelfEntry(ctx: RepoContext, user: UserId, shelfEntryId: string): Promise<ShelfEntry | undefined> {
  const key = shelfEntryKey(user, shelfEntryId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const stored = storedItem(ShelfItem, item, key.pk, 'shelf entry');
  return { shelf_entry_id: stored.shelfEntryId, values: stored.values };
}

/**
 * Replaces a shelf entry, whether or not brews reference it, `bean_id`
 * included (ADR 0064): the entry is read once, then one transaction on the entry
 * and, when the bean changes, the old bean's RATED# marker (M19-T21; a stale
 * marker would grant the paid exception). No brew item is read or written,
 * because a brew's bean is its entry's; `brewCount` stays.
 * A brew write racing a bean change is conditional on the bean it read
 * (#countBrew, #shelfUnchanged), so one of the two transactions fails and is
 * retried (WriteConflictError). A missing entry is ItemNotFoundError (before
 * an unknown bean).
 *
 * The bean must exist and not be rejected (M1-T11), checked in the same
 * transaction. A ConditionCheck cannot see the entry, so an entry that keeps
 * a bean rejected after it was shelved fails that check alone; then the entry
 * is read once and, if it names that bean, the replace is written again with
 * the bean only required to exist and the entry required to still name it
 * (#replaceKeepingBean). A user can always edit a bag they already have.
 */
export async function replaceShelfEntry(ctx: RepoContext, user: UserId, shelfEntryId: string, input: ShelfEntryInput): Promise<ShelfEntry> {
  const key = shelfEntryKey(user, shelfEntryId);
  const values = validValues(ShelfEntryInputSchema, input, 'shelf entry');
  // M19-T21: its rated brews belong to the new bean once the entry moves (ADR 0064), so the old bean's marker goes in the same transaction,
  // on the condition that the entry still names the bean that was read. The next check of the old bean rebuilds it if a rated brew remains.
  const current = await shelfItem(ctx, user, shelfEntryId);
  const leaving = current !== undefined && current.beanId !== values.bean_id ? current.beanId : undefined;
  try {
    // Whenever the entry was read, the write requires it to still name that bean: a bean move in between must not slip past a marker decision.
    const update = shelfReplaceUpdate(ctx, key, values, current === undefined ? 'attribute_exists(pk)' : 'attribute_exists(pk) AND beanId = :current');
    if (current !== undefined) update.ExpressionAttributeValues[':current'] = current.beanId;
    await transactAs(ctx, user, [
      { ConditionCheck: beanUsable(ctx, values.bean_id) },
      // A blocked bean is not taken on by a replace either (M4-T37); an entry that already names it keeps it, below.
      { ConditionCheck: beanNotBlocked(ctx, values.bean_id) },
      { Update: update },
      ...(leaving === undefined ? [] : [{ Delete: { TableName: ctx.table, Key: ratedMarkerKey(user, leaving) } }]),
      touchSync(ctx, user, 'shelf'),
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    // The conditions on the entry: it exists (and, if it was read, still names the bean read).
    if (failed?.includes(2)) {
      if (current !== undefined && (await getItem(ctx, key)) !== undefined) throw new WriteConflictError('the shelf entry changed its bean during the write');
      throw new ItemNotFoundError('no such shelf entry');
    }
    if (failed?.includes(0) || failed?.includes(1)) {
      // Only a bean check failed: the bean is unknown, rejected or blocked. If the entry already names it, keep it.
      const shelf = await shelfItem(ctx, user, shelfEntryId);
      if (shelf?.beanId !== values.bean_id) throw new BeanNotFoundError('no such bean');
      await replaceKeepingBean(ctx, user, key, values);
      return { shelf_entry_id: shelf.shelfEntryId, values };
    }
    throw error;
  }
  return { shelf_entry_id: parseShelfSortKey(key.sk) ?? shelfEntryId, values };
}

/**
 * The second attempt of a replace that keeps a bean rejected after it was
 * shelved: the bean need only exist, and the entry must still name it, so a
 * concurrent bean change cannot slip a rejected bean in. That race is
 * WriteConflictError, and the router retries the whole replace.
 */
async function replaceKeepingBean(ctx: RepoContext, user: UserId, key: Key, values: ShelfEntryInput): Promise<void> {
  try {
    await transactAs(ctx, user, [
      { ConditionCheck: beanExists(ctx, values.bean_id) },
      { Update: shelfReplaceUpdate(ctx, key, values, 'attribute_exists(pk) AND beanId = :bean') },
      touchSync(ctx, user, 'shelf'),
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    if (failed?.includes(1)) {
      if ((await getItem(ctx, key)) === undefined) throw new ItemNotFoundError('no such shelf entry');
      throw new WriteConflictError('the shelf entry changed its bean during the write');
    }
    if (failed?.includes(0)) throw new BeanNotFoundError('no such bean');
    throw error;
  }
}

/** The Update of a shelf replace, under `condition`. */
function shelfReplaceUpdate(
  ctx: RepoContext,
  key: Key,
  values: ShelfEntryInput,
  condition: string,
): {
  TableName: string;
  Key: Key;
  UpdateExpression: string;
  ConditionExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  return {
    TableName: ctx.table,
    Key: key,
    UpdateExpression: 'SET beanId = :bean, purchaseDate = :date, #values = :values, updatedAt = :now',
    ConditionExpression: condition,
    ExpressionAttributeNames: { '#values': 'values' },
    ExpressionAttributeValues: {
      ':bean': values.bean_id,
      ':date': values.purchase_date,
      ':values': values,
      ':now': utcOf(ctx.now()),
    },
  };
}

/** Deletes a shelf entry that no brew references; ShelfEntryInUseError otherwise (ADR 0012). */
export async function deleteShelfEntry(ctx: RepoContext, user: UserId, shelfEntryId: string): Promise<void> {
  const key = shelfEntryKey(user, shelfEntryId);
  try {
    await transactAs(ctx, user, [
      {
        Delete: {
          TableName: ctx.table,
          Key: key,
          ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(brewCount) OR brewCount = :zero)',
          ExpressionAttributeValues: { ':zero': 0 },
        },
      },
      ...syncDeleteItems(ctx, user, 'shelf', shelfEntryId),
    ]);
  } catch (error) {
    if (!failedConditions(error)?.length) throw error;
    if ((await getItem(ctx, key)) === undefined) throw new ItemNotFoundError('no such shelf entry');
    throw new ShelfEntryInUseError('brews reference the shelf entry');
  }
}

/** The caller's shelf entries, newest first. */
export async function listShelfEntries(ctx: RepoContext, user: UserId, options: ListOptions = {}): Promise<Page<ShelfEntry>> {
  const pk = userPk(user);
  return listUserItems(ctx, pk, PREFIX.shelf, options, (sk) => parseShelfSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(ShelfItem, item, pk, 'shelf entry');
    return { shelf_entry_id: stored.shelfEntryId, values: stored.values };
  });
}

/** The caller's shelf entries changed since a cursor, with the ids deleted since (M19-T60), or the whole list when `since` is absent. */
export async function listShelfChanges(ctx: RepoContext, user: UserId, query: ChangeQuery): Promise<ChangePage<ShelfEntry>> {
  const pk = userPk(user);
  return listChanges(ctx, user, 'shelf', PREFIX.shelf, (sk) => parseShelfSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(ShelfItem, item, pk, 'shelf entry');
    return { shelf_entry_id: stored.shelfEntryId, values: stored.values };
  }, query);
}

/** ConditionCheck: the bean is in the catalogue, whatever its status. */
function beanExists(ctx: RepoContext, beanId: string): { TableName: string; Key: Key; ConditionExpression: string } {
  return { TableName: ctx.table, Key: beanMetaKey(beanId), ConditionExpression: 'attribute_exists(pk)' };
}

/** ConditionCheck: the operator has not blocked the bean (M4-T37); a hidden bean passes. */
function beanNotBlocked(ctx: RepoContext, beanId: string): {
  TableName: string;
  Key: Key;
  ConditionExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  return {
    TableName: ctx.table,
    Key: moderatedBeanKey(beanId),
    ConditionExpression: 'attribute_not_exists(pk) OR #state <> :blocked',
    ExpressionAttributeNames: { '#state': 'state' },
    ExpressionAttributeValues: { ':blocked': 'blocked' },
  };
}

/** ConditionCheck: the bean is in the catalogue and not rejected, so a shelf entry may newly name it (M1-T11). */
function beanUsable(ctx: RepoContext, beanId: string): {
  TableName: string;
  Key: Key;
  ConditionExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  return {
    TableName: ctx.table,
    Key: beanMetaKey(beanId),
    ConditionExpression: 'attribute_exists(pk) AND #status <> :rejected AND #status <> :draft',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: { ':rejected': 'rejected', ':draft': 'draft' },
  };
}

export async function shelfItem(ctx: RepoContext, user: UserId, shelfEntryId: string): Promise<z.infer<typeof ShelfItem> | undefined> {
  const key = shelfEntryKey(user, shelfEntryId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const stored = storedItem(ShelfItem, item, key.pk, 'shelf entry');
  if (stored.sk !== key.sk || stored.shelfEntryId !== parseShelfSortKey(key.sk)) {
    throw new CorruptItemError('stored shelf entry does not match its key');
  }
  return stored;
}

/** Condition: the shelf entry exists and still names the bean that was read. */
export function shelfUnchanged(ctx: RepoContext, shelf: z.infer<typeof ShelfItem>): {
  TableName: string;
  Key: Key;
  ConditionExpression: string;
  ExpressionAttributeValues: Record<string, unknown>;
} {
  return {
    TableName: ctx.table,
    Key: { pk: shelf.pk, sk: shelf.sk },
    ConditionExpression: 'attribute_exists(pk) AND beanId = :bean',
    ExpressionAttributeValues: { ':bean': shelf.beanId },
  };
}
