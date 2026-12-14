// Picture records and the caller's daily picture and look-report caps (M7-T93). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { UserId } from '../auth/user-id.ts';
import { pictureId } from '../coffeedb/ids.ts';
import { cancelledAt, checkLimit, getItem, isFresh, toEpochSeconds } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { pictureRefItem } from './coffeedb-store-schemas.ts';
import { COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS, ITEM } from './coffeedb-store-types.ts';
import type { StoredPicture } from './coffeedb-store-types.ts';
import { AccountDeletedError, InvalidValuesError } from './errors.ts';
import { coffeeDbPictureKey, lookReportCounterKey, pictureCounterKey, tombstoneKey, utcOf } from './keys.ts';

/**
 * The address a picture id stands for, while the record that named it is
 * live (`expires_at` 24 h after that record was fetched); undefined for an
 * id that is unknown, expired or does not decode. The item is never trusted
 * past its own check: the id must hash from the address.
 */
export async function readPicture(ctx: StoreContext, imageId: string): Promise<StoredPicture | undefined> {
  const parsed = pictureRefItem.safeParse(await getItem(ctx, coffeeDbPictureKey(imageId)));
  if (!parsed.success || !isFresh(ctx, parsed.data.expires_at) || pictureId(parsed.data.image_url) !== imageId) return undefined;
  return { imageUrl: parsed.data.image_url, expiresAtMs: parsed.data.expires_at * 1000 };
}

/**
 * Counts one picture copy against the caller's cap for the current UTC day
 * (`USER#<sub>` / `PICTURE_DAILY#<day>`), apart from the CoffeeDB lookups,
 * in one transaction with the account tombstone: `ADD pictures 1` on the
 * condition that the count is below `cap`. A deleted account throws
 * AccountDeletedError. Nothing is counted when the cap is used up.
 */
export async function reservePicture(ctx: StoreContext, user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
  checkLimit(cap, 'picture cap');
  if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
  if (cap === 0) return 'caller_cap';
  const now = ctx.now();
  const day = utcOf(now).slice(0, 10);
  try {
    await ctx.client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: ctx.table,
              Key: pictureCounterKey(user, day),
              UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
              ConditionExpression: 'attribute_not_exists(#count) OR #count < :cap',
              ExpressionAttributeNames: { '#type': 'type', '#count': 'pictures' },
              ExpressionAttributeValues: {
                ':type': ITEM.pictureDaily,
                ':expires': toEpochSeconds(new Date(`${day}T00:00:00.000Z`)) + COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS,
                ':one': 1,
                ':cap': cap,
              },
            },
          },
          {
            ConditionCheck: {
              TableName: ctx.table,
              Key: tombstoneKey(user),
              ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
              ExpressionAttributeValues: { ':now': toEpochSeconds(now) },
            },
          },
        ],
      }),
    );
    return 'reserved';
  } catch (error) {
    const failed = cancelledAt(error);
    if (failed === undefined) throw error;
    if (failed.has(1)) throw new AccountDeletedError('the account is deleted', { cause: error });
    if (failed.has(0)) return 'caller_cap';
    throw error;
  }
}

/**
 * Counts one Highlight look report of `user` for the current UTC day, in one
 * transaction with the account-deleted check, on the condition that the
 * count is below `cap` (M7-T146). A count only, in the caller's partition.
 * A deleted account throws AccountDeletedError. Nothing is counted at the cap.
 */
export async function reserveLookReport(ctx: StoreContext, user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
  checkLimit(cap, 'look report cap');
  if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
  if (cap === 0) return 'caller_cap';
  const now = ctx.now();
  const day = utcOf(now).slice(0, 10);
  try {
    await ctx.client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: ctx.table,
              Key: lookReportCounterKey(user, day),
              UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
              ConditionExpression: 'attribute_not_exists(#count) OR #count < :cap',
              ExpressionAttributeNames: { '#type': 'type', '#count': 'reports' },
              ExpressionAttributeValues: {
                ':type': ITEM.lookReportDaily,
                ':expires': toEpochSeconds(new Date(`${day}T00:00:00.000Z`)) + COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS,
                ':one': 1,
                ':cap': cap,
              },
            },
          },
          {
            ConditionCheck: {
              TableName: ctx.table,
              Key: tombstoneKey(user),
              ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
              ExpressionAttributeValues: { ':now': toEpochSeconds(now) },
            },
          },
        ],
      }),
    );
    return 'reserved';
  } catch (error) {
    const failed = cancelledAt(error);
    if (failed === undefined) throw error;
    if (failed.has(1)) throw new AccountDeletedError('the account is deleted', { cause: error });
    if (failed.has(0)) return 'caller_cap';
    throw error;
  }
}

/**
 * Gives back one look report of the UTC day that was counted but did not take effect (the flag write failed after the
 * count, M7-T159). A plain conditional update: the count never goes below zero, and a missing counter is left as it is.
 */
export async function releaseLookReport(ctx: StoreContext, user: UserId): Promise<void> {
  if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
  const day = utcOf(ctx.now()).slice(0, 10);
  try {
    await ctx.client.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: lookReportCounterKey(user, day),
        UpdateExpression: 'ADD #count :minus_one',
        ConditionExpression: '#count > :zero',
        ExpressionAttributeNames: { '#count': 'reports' },
        ExpressionAttributeValues: { ':minus_one': -1, ':zero': 0 },
      }),
    );
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return;
    throw error;
  }
}
