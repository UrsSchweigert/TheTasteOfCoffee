// The Open Food Facts cache and the daily lookup count (M1-T4b; docs/05, Barcode lookup). Part of the repository (M19-T36).
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { OpenFoodFactsProductSchema } from '../generated/contract.ts';
import { CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { lookupCounterKey, openFoodFactsCacheKey, utcOf } from './keys.ts';
import type { Key } from './keys.ts';
import { epochSeconds, failedConditions, getItem, isConditionFailure, rethrowConflict, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext, TableContext } from './repository-core.ts';
import { OpenFoodFactsCacheItem } from './repository-schemas.ts';
import { ITEM_TYPE, LOOKUP_COUNTER_TTL_SECONDS, OPEN_FOOD_FACTS_MISS_TTL_SECONDS } from './repository-types.ts';
import type { OpenFoodFactsCacheEntry } from './repository-types.ts';

/**
 * The cached Open Food Facts result for a barcode (either form), or undefined
 * if there is none. A miss whose `expires_at` has passed is undefined too:
 * TTL deletes it some time later, so the read compares with the clock.
 */
export async function getOpenFoodFactsCache(ctx: RepoContext, barcode: string): Promise<OpenFoodFactsCacheEntry | undefined> {
  const key = openFoodFactsCacheKey(barcode);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  return cacheEntryOf(ctx, storedItem(OpenFoodFactsCacheItem, item, key.pk, 'Open Food Facts cache entry'));
}

/**
 * Caches what a fetch found: a hit (cleaned name and brand, and the id of
 * the stored image copy, M1-T4c; at least one of the three) or a miss with
 * `expires_at` now plus OPEN_FOOD_FACTS_MISS_TTL_SECONDS. A hit is never
 * overwritten (it does not expire, and its image is copied once, before
 * this write): the put is conditional on no item or a miss, and if a hit is
 * already there, that hit is returned. So the answer is always what is
 * stored, even when two fetches of one barcode race; the losing fetch's
 * image object is then left unreferenced in the bucket.
 */
export async function cacheOpenFoodFactsResult(ctx: RepoContext, barcode: string, result: OpenFoodFactsCacheEntry): Promise<OpenFoodFactsCacheEntry> {
  const key = openFoodFactsCacheKey(barcode);
  const now = ctx.now();
  const fetchedAt = utcOf(now);
  let item: Record<string, unknown>;
  if (result.kind === 'hit') {
    const product = validValues(OpenFoodFactsProductSchema, result.product, 'Open Food Facts product');
    if (product.name === undefined && product.brand === undefined && product.image_id === undefined) {
      throw new InvalidValuesError('an Open Food Facts hit needs a name, a brand or an image');
    }
    item = { ...key, type: ITEM_TYPE.openFoodFactsCache, result: 'hit', product, fetchedAt };
  } else {
    item = { ...key, type: ITEM_TYPE.openFoodFactsCache, result: 'miss', fetchedAt, expires_at: epochSeconds(now) + OPEN_FOOD_FACTS_MISS_TTL_SECONDS };
  }
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: item,
        ConditionExpression: 'attribute_not_exists(pk) OR #result = :miss',
        ExpressionAttributeNames: { '#result': 'result' },
        ExpressionAttributeValues: { ':miss': 'miss' },
      }),
    );
  } catch (error) {
    rethrowConflict(error);
    if (!isConditionFailure(error)) throw error;
    const stored = await getOpenFoodFactsCache(ctx, barcode);
    if (stored?.kind !== 'hit') throw new WriteConflictError('the Open Food Facts cache entry changed during the write');
    return stored;
  }
  const written = cacheEntryOf(ctx, storedItem(OpenFoodFactsCacheItem, item, key.pk, 'Open Food Facts cache entry'));
  if (written === undefined) throw new CorruptItemError('a fresh miss is already expired');
  return written;
}

function cacheEntryOf(ctx: RepoContext, item: z.infer<typeof OpenFoodFactsCacheItem>): OpenFoodFactsCacheEntry | undefined {
  if (item.result === 'hit') return { kind: 'hit', product: item.product };
  return item.expires_at > epochSeconds(ctx.now()) ? { kind: 'miss' } : undefined;
}

/**
 * Counts one Open Food Facts fetch against the caller's cap for the current
 * UTC day: one atomic update of `USER#<sub>` / `LOOKUPS#<day>`, `ADD lookups 1`
 * on the condition that the count is below `cap`. True if counted, false if
 * the cap is used up (nothing is written then). The item carries
 * `expires_at`, the start of its day plus LOOKUP_COUNTER_TTL_SECONDS.
 */
export async function countLookup(ctx: RepoContext, user: UserId, cap: number): Promise<boolean> {
  if (!Number.isSafeInteger(cap) || cap < 0) throw new InvalidValuesError('invalid lookup cap');
  const day = utcOf(ctx.now()).slice(0, 10);
  return countDaily(ctx, user, lookupCounterKey(user, day), day, 'lookups', ITEM_TYPE.lookupCounter, cap);
}

/**
 * One atomic `ADD <attribute> 1` on a per-user, per-UTC-day counter, on the
 * condition that it is below `cap`. True if counted, false if the cap is used
 * up (nothing is written then). `expires_at` is the start of the day plus
 * LOOKUP_COUNTER_TTL_SECONDS.
 */
export async function countDaily(ctx: TableContext, user: UserId, key: Key, day: string, attribute: string, type: string, cap: number): Promise<boolean> {
  if (cap === 0) return false;
  const expiresAt = epochSeconds(new Date(`${day}T00:00:00.000Z`)) + LOOKUP_COUNTER_TTL_SECONDS;
  try {
    await transactAs(ctx, user, [
      {
        Update: {
          TableName: ctx.table,
          Key: key,
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :cap',
          ExpressionAttributeNames: { '#type': 'type', '#count': attribute },
          ExpressionAttributeValues: { ':type': type, ':expires': expiresAt, ':one': 1, ':cap': cap },
        },
      },
    ]);
    return true;
  } catch (error) {
    if (failedConditions(error)?.includes(0)) return false;
    throw error;
  }
}
