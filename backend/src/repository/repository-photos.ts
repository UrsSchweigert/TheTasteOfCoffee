// Label photo uploads (M1-T4d; ADR 0016). Part of the repository (M19-T36).
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import { BeanNotUnverifiedError, CorruptItemError, InvalidValuesError, ItemExistsError, ItemNotFoundError, LabelPhotoCapReachedError, LabelPhotoCompletedError } from './errors.ts';
import { beanLabelPhotoIndexKey, beanLabelPhotoKey, beanMetaKey, labelPhotoCountKey, labelPhotoKey, labelPhotoUploadCounterKey, pendingLabelPhotoKey, utcOf } from './keys.ts';
import { epochSeconds, failedConditions, getItem, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { countDaily } from './repository-lookups.ts';
import { LabelPhotoCountItem, LabelPhotoItem, PendingLabelPhotoItem } from './repository-schemas.ts';
import { ITEM_TYPE, LABEL_PHOTOS_PER_BEAN, PENDING_LABEL_PHOTO_TTL_SECONDS } from './repository-types.ts';
import type { PendingLabelPhoto } from './repository-types.ts';

/**
 * Counts one new label photo upload against the caller's cap for the current
 * UTC day (`USER#<sub>` / `PHOTO_UPLOADS#<day>`, attribute `uploads`), like
 * countLookup. True if counted, false if the cap is used up.
 */
export async function countLabelPhotoUpload(ctx: RepoContext, user: UserId, cap: number): Promise<boolean> {
  if (!Number.isSafeInteger(cap) || cap < 0) throw new InvalidValuesError('invalid upload cap');
  const day = utcOf(ctx.now()).slice(0, 10);
  return countDaily(ctx, user, labelPhotoUploadCounterKey(user, day), day, 'uploads', ITEM_TYPE.labelPhotoUploads, cap);
}

/** How many label photos the caller has completed for the bean (`BEANPHOTOS#<beanId>`), 0 if none. */
export async function labelPhotoCount(ctx: RepoContext, user: UserId, beanId: string): Promise<number> {
  const key = labelPhotoCountKey(user, beanId);
  const item = await getItem(ctx, key);
  if (item === undefined) return 0;
  const stored = storedItem(LabelPhotoCountItem, item, key.pk, 'label photo count');
  if (stored.sk !== key.sk || stored.beanId !== beanId) throw new CorruptItemError('stored label photo count does not match its key');
  return stored.photos;
}

/**
 * Starts a label photo upload: a new photo id and the caller's pending item
 * `USER#<sub>` / `PHOTO_PENDING#<photoId>` holding the bean id, with
 * `expires_at` PENDING_LABEL_PHOTO_TTL_SECONDS ahead. Returns the photo id.
 * Checks nothing about the bean; the API does that first.
 */
export async function createPendingLabelPhoto(ctx: RepoContext, user: UserId, beanId: string): Promise<string> {
  const bean = validValues(IdSchema, beanId, 'bean id');
  const now = ctx.now();
  const photoId = ctx.newId(now);
  const key = pendingLabelPhotoKey(user, photoId);
  const item = {
    type: ITEM_TYPE.labelPhotoPending,
    photoId,
    beanId: bean,
    createdAt: utcOf(now),
    expires_at: epochSeconds(now) + PENDING_LABEL_PHOTO_TTL_SECONDS,
    ...key,
  };
  try {
    await transactAs(ctx, user, [{ Put: { TableName: ctx.table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }]);
  } catch (error) {
    if (failedConditions(error)?.length) throw new ItemExistsError('item exists');
    throw error;
  }
  return photoId;
}

/**
 * The caller's pending upload with this id, or undefined: none in the
 * caller's partition (so another user's photo id looks unknown), or past its
 * `expires_at` (TTL deletes it later).
 */
export async function getPendingLabelPhoto(ctx: RepoContext, user: UserId, photoId: string): Promise<PendingLabelPhoto | undefined> {
  const key = pendingLabelPhotoKey(user, photoId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const stored = storedItem(PendingLabelPhotoItem, item, key.pk, 'pending label photo');
  if (stored.sk !== key.sk || stored.photoId !== photoId) throw new CorruptItemError('stored pending label photo does not match its key');
  if (stored.expires_at <= epochSeconds(ctx.now())) return undefined;
  return { photoId: stored.photoId, beanId: stored.beanId };
}

/** Deletes the caller's pending upload, if there is one (a rejected photo). */
export async function discardPendingLabelPhoto(ctx: RepoContext, user: UserId, photoId: string): Promise<void> {
  await ctx.client.send(new DeleteCommand({ TableName: ctx.table, Key: pendingLabelPhotoKey(user, photoId) }));
}

/** True if the caller has a completed label photo with this id. */
export async function hasLabelPhoto(ctx: RepoContext, user: UserId, photoId: string): Promise<boolean> {
  const key = labelPhotoKey(user, photoId);
  const item = await getItem(ctx, key);
  if (item === undefined) return false;
  storedItem(LabelPhotoItem, item, key.pk, 'label photo');
  return true;
}

/**
 * Records a stripped label photo, in one transaction:
 * 0. delete the caller's pending item, on the condition that it exists,
 *    names this bean and has not expired;
 * 1. put `USER#<sub>` / `PHOTO#<photoId>` {photoId, beanId, createdAt};
 * 2. put `BEAN#<beanId>` / `PHOTO#<photoId>` {photoId, createdAt}, no user id;
 * 3. `ADD photos 1` on `USER#<sub>` / `BEANPHOTOS#<beanId>`, on the condition
 *    that it is below LABEL_PHOTOS_PER_BEAN, so parallel completions cannot
 *    pass the cap;
 * 4. a ConditionCheck that the bean is still unverified.
 * Failures: pending gone and the photo recorded, or 1 or 2 already there, is
 * LabelPhotoCompletedError; pending gone otherwise ItemNotFoundError; the
 * bean not unverified BeanNotUnverifiedError; the cap
 * LabelPhotoCapReachedError; a concurrent transaction WriteConflictError.
 */
export async function completeLabelPhoto(ctx: RepoContext, user: UserId, photoId: string, beanId: string): Promise<void> {
  const pending = pendingLabelPhotoKey(user, photoId);
  const userPhoto = labelPhotoKey(user, photoId);
  const beanPhoto = beanLabelPhotoKey(beanId, photoId);
  const count = labelPhotoCountKey(user, beanId);
  const now = ctx.now();
  const createdAt = utcOf(now);
  try {
    await transactAs(ctx, user, [
      {
        Delete: {
          TableName: ctx.table,
          Key: pending,
          ConditionExpression: 'attribute_exists(pk) AND beanId = :bean AND expires_at > :now',
          ExpressionAttributeValues: { ':bean': beanId, ':now': epochSeconds(now) },
        },
      },
      {
        Put: {
          TableName: ctx.table,
          Item: { ...userPhoto, type: ITEM_TYPE.labelPhoto, photoId, beanId, createdAt },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      {
        Put: {
          TableName: ctx.table,
          // The index keys let the operator find the bean by the photo id alone (M8-T10); they go with the item.
          Item: { ...beanPhoto, ...beanLabelPhotoIndexKey(photoId, createdAt), type: ITEM_TYPE.beanLabelPhoto, photoId, createdAt },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      {
        Update: {
          TableName: ctx.table,
          Key: count,
          UpdateExpression: 'SET #type = :type, beanId = :bean ADD photos :one',
          ConditionExpression: 'attribute_not_exists(photos) OR photos < :cap',
          ExpressionAttributeNames: { '#type': 'type' },
          ExpressionAttributeValues: { ':type': ITEM_TYPE.labelPhotoCount, ':bean': beanId, ':one': 1, ':cap': LABEL_PHOTOS_PER_BEAN },
        },
      },
      {
        ConditionCheck: {
          TableName: ctx.table,
          Key: beanMetaKey(beanId),
          ConditionExpression: 'attribute_exists(pk) AND #status = :unverified',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':unverified': 'unverified' },
        },
      },
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    if (!failed?.length) throw error;
    if (failed.includes(0)) {
      if (await hasLabelPhoto(ctx, user, photoId)) throw new LabelPhotoCompletedError('label photo already completed');
      throw new ItemNotFoundError('no such pending label photo');
    }
    if (failed.includes(1) || failed.includes(2)) throw new LabelPhotoCompletedError('label photo already completed');
    if (failed.includes(4)) throw new BeanNotUnverifiedError('bean is not unverified');
    throw new LabelPhotoCapReachedError('label photo cap reached');
  }
}

/** Deletes the bean's record of a label photo (`BEAN#<beanId>` / `PHOTO#<photoId>`); nothing if it is gone already. */
export async function deleteBeanLabelPhoto(ctx: RepoContext, beanId: string, photoId: string): Promise<void> {
  await ctx.client.send(new DeleteCommand({ TableName: ctx.table, Key: beanLabelPhotoKey(beanId, photoId) }));
}
