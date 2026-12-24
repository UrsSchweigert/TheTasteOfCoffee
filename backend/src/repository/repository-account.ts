// The export of a caller's items and account deletion (GET /export, DELETE /account; ADR 0017). Part of the repository (M19-T36).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DeleteCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import { CorruptItemError, DeletionIncompleteError } from './errors.ts';
import { PREFIX, appleOwnerKey, parseBrewSortKey, parseRecipeSortKey, parseShelfSortKey, parseUserAppleTransactionSortKey, tombstoneKey, userPk, utcOf } from './keys.ts';
import type { Key } from './keys.ts';
import { byId, epochSeconds, getItem, isConditionFailure, queryAll, rethrowConflict, storedItem, validValues } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { isTwinOfV2 } from './repository-brew-state.ts';
import { getProfile } from './repository-profile.ts';
import { BrewItem, CoachRatingStoredItem, FeedbackItem, KeyAttributes, LabelPhotoItem, PendingLabelPhotoItem, RecipeItem, ShelfItem, TombstoneItem } from './repository-schemas.ts';
import { BATCH_WRITE_ATTEMPTS, BATCH_WRITE_CONCURRENCY, BATCH_WRITE_SIZE, ITEM_TYPE, TOMBSTONE_TTL_SECONDS } from './repository-types.ts';
import type { AccountPhotos, AccountTombstone, ExportItems } from './repository-types.ts';

/**
 * Every exported item of the caller: the profile, shelf entries, brews,
 * recipes and label photo links, read by sort key prefix with all pages and
 * strongly consistent. Counters, pending uploads and brew pointers are left
 * out (they are not the caller's data). Brews of both layouts (ADR 0103) are read; a v1 item with a v2 twin is skipped, so each brew
 * is exported once. Each kind is sorted by ascending id.
 */
export async function exportItems(ctx: RepoContext, user: UserId): Promise<ExportItems> {
  const pk = userPk(user);
  const of = async <T>(prefix: string, isSortKey: (sk: string) => boolean, map: (item: unknown) => T, skip?: (item: Record<string, unknown>) => boolean): Promise<T[]> =>
    (await queryAll(ctx, pk, prefix)).filter((item) => skip?.(item) !== true).map((item) => {
      const sk = typeof item.sk === 'string' ? item.sk : '';
      if (!isSortKey(sk)) throw new CorruptItemError('stored item does not match its sort key prefix');
      return map(item);
    });
  const nowSeconds = epochSeconds(ctx.now());
  const [profile, shelfEntries, brews, recipes, labelPhotos, feedback, coachRatings] = await Promise.all([
    getProfile(ctx, user),
    of(PREFIX.shelf, (sk) => parseShelfSortKey(sk) !== undefined, (item) => {
      const stored = storedItem(ShelfItem, item, pk, 'shelf entry');
      return { shelf_entry_id: stored.shelfEntryId, values: stored.values };
    }),
    of(PREFIX.brew, (sk) => parseBrewSortKey(sk) !== undefined, (item) => {
      const stored = storedItem(BrewItem, item, pk, 'brew');
      return { brew_id: stored.brewId, values: stored.values };
    }, isTwinOfV2),
    of(PREFIX.recipe, (sk) => parseRecipeSortKey(sk) !== undefined, (item) => {
      const stored = storedItem(RecipeItem, item, pk, 'recipe');
      return { recipe_id: stored.recipeId, values: stored.values };
    }),
    of(PREFIX.labelPhoto, (sk) => IdSchema.safeParse(sk.slice(PREFIX.labelPhoto.length)).success, (item) => {
      const stored = storedItem(LabelPhotoItem, item, pk, 'label photo');
      return { photoId: stored.photoId, beanId: stored.beanId };
    }),
    // An item past its TTL may still be in the table until DynamoDB removes it: it is retention-expired, so not read out.
    of(PREFIX.feedback, (sk) => IdSchema.safeParse(sk.slice(PREFIX.feedback.length)).success, (item) => storedItem(FeedbackItem, item, pk, 'feedback')),
    of(PREFIX.coachRating, (sk) => /^[0-9a-f]{32}$/.test(sk.slice(PREFIX.coachRating.length)), (item) => storedItem(CoachRatingStoredItem, item, pk, 'coach rating')),
  ]);
  return {
    ...(profile === undefined ? {} : { profile }),
    shelfEntries: shelfEntries.sort(byId((entry) => entry.shelf_entry_id)),
    brews: brews.sort(byId((brew) => brew.brew_id)),
    recipes: recipes.sort(byId((recipe) => recipe.recipe_id)),
    labelPhotos: labelPhotos.sort(byId((photo) => photo.photoId)),
    // Ascending creation time; the feedback id (a ULID) is the storage order for equal times.
    feedback: feedback
      .filter((stored) => stored.expires_at > nowSeconds)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.feedbackId < b.feedbackId ? -1 : a.feedbackId > b.feedbackId ? 1 : 0))
      .map((stored) => ({
        createdAt: stored.createdAt,
        topic: stored.topic,
        ...(stored.satisfaction === undefined ? {} : { satisfaction: stored.satisfaction }),
        message: stored.message,
      })),
    // By day, then storage order (the random id): no time of day is stored.
    coachRatings: coachRatings
      .filter((stored) => stored.expires_at > nowSeconds)
      .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.ratingId < b.ratingId ? -1 : a.ratingId > b.ratingId ? 1 : 0))
      .map((stored) => ({
        day: stored.day,
        vocabularyVersion: stored.vocabularyVersion,
        surface: stored.surface,
        rating: stored.rating,
        ...(stored.method === undefined ? {} : { method: stored.method }),
        ...(stored.reason === undefined ? {} : { reason: stored.reason }),
      })),
  };
}

/**
 * True if the caller's tombstone is in force (strongly consistent read).
 * For a route that must refuse a deleted caller before it does work outside
 * the table; the write itself still carries the tombstone check.
 */
export async function isAccountDeleted(ctx: RepoContext, user: UserId): Promise<boolean> {
  return (await getAccountTombstone(ctx, user)) !== undefined;
}

/** The caller's tombstone if it is in force (strongly consistent read), else undefined. */
export async function getAccountTombstone(ctx: RepoContext, user: UserId): Promise<AccountTombstone | undefined> {
  const stored = await tombstoneItem(ctx, user);
  if (stored === undefined || stored.expires_at <= epochSeconds(ctx.now())) return undefined;
  return { deletedAt: stored.deletedAt, photoIds: [...(stored.photoIds ?? [])].sort(), logged: stored.loggedAt !== undefined };
}

/**
 * Step 1 of account deletion: puts the tombstone `DELETED#<sub>` / `META`
 * with `expires_at` TOMBSTONE_TTL_SECONDS ahead. Idempotent: a tombstone in
 * force is kept, with its `deletedAt`, photo ids and log mark; only its
 * `expires_at` moves forward to now plus TOMBSTONE_TTL_SECONDS, so it still
 * outlives every token when a retry comes long after the first call. An
 * expired one is replaced by a fresh tombstone. Returns what is stored.
 */
export async function markAccountDeleted(ctx: RepoContext, user: UserId): Promise<AccountTombstone> {
  const key = tombstoneKey(user);
  const now = ctx.now();
  const nowSeconds = epochSeconds(now);
  const expiresAt = nowSeconds + TOMBSTONE_TTL_SECONDS;
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: { ...key, type: ITEM_TYPE.tombstone, deletedAt: utcOf(now), expires_at: expiresAt },
        ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
        ExpressionAttributeValues: { ':now': nowSeconds },
      }),
    );
  } catch (error) {
    rethrowConflict(error);
    if (!isConditionFailure(error)) throw error;
    try {
      await ctx.client.send(
        new UpdateCommand({
          TableName: ctx.table,
          Key: key,
          UpdateExpression: 'SET expires_at = :expires',
          ConditionExpression: 'attribute_exists(pk) AND expires_at < :expires',
          ExpressionAttributeValues: { ':expires': expiresAt },
        }),
      );
    } catch (later) {
      rethrowConflict(later);
      // Already at or past the new expiry (two calls in one second): keep it.
      if (!isConditionFailure(later)) throw later;
    }
  }
  const stored = await tombstoneItem(ctx, user);
  if (stored === undefined) throw new CorruptItemError('the account tombstone is missing after its write');
  return { deletedAt: stored.deletedAt, photoIds: [...(stored.photoIds ?? [])].sort(), logged: stored.loggedAt !== undefined };
}

/**
 * Adds photo ids to the tombstone (a string set, ADD), before any part of
 * those photos is deleted: a retry after the user-side items are gone still
 * knows them for the deletion log. Needs the tombstone.
 */
export async function recordDeletedPhotos(ctx: RepoContext, user: UserId, photoIds: readonly string[]): Promise<void> {
  if (photoIds.length === 0) return;
  const ids = new Set(photoIds.map((photoId) => validValues(IdSchema, photoId, 'photo id')));
  await ctx.client.send(
    new UpdateCommand({
      TableName: ctx.table,
      Key: tombstoneKey(user),
      UpdateExpression: 'ADD photoIds :ids',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeValues: { ':ids': ids },
    }),
  );
}

/** Marks the tombstone once the deletion log entry is written, so a retry does not write a second one. */
export async function markDeletionLogged(ctx: RepoContext, user: UserId): Promise<void> {
  await ctx.client.send(
    new UpdateCommand({
      TableName: ctx.table,
      Key: tombstoneKey(user),
      UpdateExpression: 'SET loggedAt = :now',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeValues: { ':now': utcOf(ctx.now()) },
    }),
  );
}

/** The caller's completed label photos (`PHOTO#`) and pending uploads (`PHOTO_PENDING#`, expired ones too). */
export async function accountPhotos(ctx: RepoContext, user: UserId): Promise<AccountPhotos> {
  const pk = userPk(user);
  const [completed, pending] = await Promise.all([queryAll(ctx, pk, PREFIX.labelPhoto), queryAll(ctx, pk, PREFIX.labelPhotoPending)]);
  const photos = completed.map((item) => {
    const stored = storedItem(LabelPhotoItem, item, pk, 'label photo');
    if (stored.sk !== `${PREFIX.labelPhoto}${stored.photoId}`) throw new CorruptItemError('stored label photo does not match its key');
    return { photoId: stored.photoId, beanId: stored.beanId };
  });
  const pendingPhotoIds = pending.map((item) => {
    const stored = storedItem(PendingLabelPhotoItem, item, pk, 'pending label photo');
    if (stored.sk !== `${PREFIX.labelPhotoPending}${stored.photoId}`) throw new CorruptItemError('stored pending label photo does not match its key');
    return stored.photoId;
  });
  return { photos, pendingPhotoIds };
}

/**
 * Deletes every item of `USER#<sub>`: all keys are read first (all pages,
 * strongly consistent), then deleted with BatchWriteItem in pages of
 * BATCH_WRITE_SIZE. Unprocessed items are sent again after an exponential
 * wait with jitter, up to BATCH_WRITE_ATTEMPTS times per page; any left
 * then is DeletionIncompleteError, and a repeat of the call finishes the
 * job. The tombstone must be in force first, so no write of the caller can
 * land after the read. Returns how many items were deleted.
 */
export async function deleteUserPartition(ctx: RepoContext, user: UserId): Promise<number> {
  const pk = userPk(user);
  const keys = (await queryAll(ctx, pk, undefined, 'pk, sk')).map((item) => {
    const parsed = KeyAttributes.safeParse(item);
    // Defence in depth: never send a delete for a key outside the caller's partition.
    if (!parsed.success || parsed.data.pk !== pk) throw new CorruptItemError('stored item is outside the expected partition');
    return { pk: parsed.data.pk, sk: parsed.data.sk };
  });
  // The Apple owner items live outside the partition (M4-T10): they go first, while the
  // caller's side (`APPLE_TX#`) still names them, so a retry finds them. Each delete is
  // conditional on the item naming this user.
  for (const { sk } of keys) {
    const originalId = parseUserAppleTransactionSortKey(sk);
    if (originalId === undefined) continue;
    try {
      await ctx.client.send(
        new DeleteCommand({
          TableName: ctx.table,
          Key: appleOwnerKey(originalId),
          ConditionExpression: '#owner = :owner',
          ExpressionAttributeNames: { '#owner': 'sub' },
          ExpressionAttributeValues: { ':owner': user.value },
        }),
      );
    } catch (error) {
      // Not there, or owned by another account: nothing of this user's to remove.
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }
  const pages: Key[][] = [];
  for (let index = 0; index < keys.length; index += BATCH_WRITE_SIZE) pages.push(keys.slice(index, index + BATCH_WRITE_SIZE));
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < pages.length) {
      const page = pages[next] ?? [];
      next += 1;
      try {
        await deleteBatch(ctx, pk, page);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BATCH_WRITE_CONCURRENCY, pages.length) }, worker));
  return keys.length;
}

/** One page of at most BATCH_WRITE_SIZE deletes, with its retries of unprocessed items. */
async function deleteBatch(ctx: RepoContext, pk: string, page: readonly Key[]): Promise<void> {
  let requests = page.map((key) => ({ DeleteRequest: { Key: key } }));
  for (let attempt = 1; requests.length > 0; attempt += 1) {
    if (attempt > BATCH_WRITE_ATTEMPTS) throw new DeletionIncompleteError('items of the partition are left after retries');
    if (attempt > 1) await ctx.sleep(Math.min(1000, 25 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
    const result = await ctx.client.send(new BatchWriteCommand({ RequestItems: { [ctx.table]: requests } }));
    requests = (result.UnprocessedItems?.[ctx.table] ?? []).map((request) => {
      const key = KeyAttributes.safeParse(request.DeleteRequest?.Key);
      if (!key.success || key.data.pk !== pk) throw new CorruptItemError('an unprocessed delete is outside the expected partition');
      return { DeleteRequest: { Key: { pk: key.data.pk, sk: key.data.sk } } };
    });
  }
}

async function tombstoneItem(ctx: RepoContext, user: UserId): Promise<z.infer<typeof TombstoneItem> | undefined> {
  const key = tombstoneKey(user);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const stored = storedItem(TombstoneItem, item, key.pk, 'account tombstone');
  if (stored.sk !== key.sk) throw new CorruptItemError('stored account tombstone does not match its key');
  return stored;
}
