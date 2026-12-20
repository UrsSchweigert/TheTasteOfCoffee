// Shared plumbing of the CoffeeDB store families (M19-T37): the context they run on, small checks and the cache read and write every family uses.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import { pictureId } from '../coffeedb/ids.ts';
import { parseImageUrl } from '../coffeedb/schemas.ts';
import { cacheItem, roasterRefItem } from './coffeedb-store-schemas.ts';
import { COFFEEDB_CACHE_TTL_SECONDS, COFFEEDB_NOT_FOUND_TTL_SECONDS, ITEM, SECONDS_PER_DAY, SOURCE } from './coffeedb-store-types.ts';
import type { CachedLookup } from './coffeedb-store-types.ts';
import { InvalidValuesError, WriteConflictError } from './errors.ts';
import { utcOf } from './keys.ts';
import type { Key } from './keys.ts';

/** What every function of a family needs from the store: the client, the table and the injectable clock. */
export interface StoreContext {
  readonly client: DynamoDBDocumentClient;
  readonly table: string;
  readonly now: () => Date;
}

/** The record as stored: JSON has no `undefined`, so absent fields are left out. */
export function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

export function toEpochSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** The cancelled items of a transaction by index; undefined if it was not a cancellation. */
export function cancelledAt(error: unknown): Set<number> | undefined {
  if (!(error instanceof TransactionCanceledException)) return undefined;
  const reasons = error.CancellationReasons ?? [];
  const failed = new Set(reasons.flatMap((reason, index) => (reason.Code === 'ConditionalCheckFailed' ? [index] : [])));
  if (failed.size === 0 && reasons.some((reason) => reason.Code === 'TransactionConflict')) {
    throw new WriteConflictError('a concurrent transaction wrote the same item', { cause: error });
  }
  return failed;
}



/** A picture address that passes parseImageUrl and hashes to `imageId`; the value is never echoed. */
export function checkedPicture(imageId: string, imageUrl: string): string {
  if (parseImageUrl(imageUrl) !== imageUrl || pictureId(imageUrl) !== imageId) throw new InvalidValuesError('invalid picture address');
  return imageUrl;
}

/** The first second after the UTC day `date` (a calendar date), as epoch seconds. */
export function dayEndSeconds(date: string): number {
  return toEpochSeconds(new Date(`${date}T00:00:00.000Z`)) + SECONDS_PER_DAY;
}

export function checkHold(ms: number): void {
  if (!Number.isSafeInteger(ms) || ms < 1) throw new InvalidValuesError('invalid build hold');
}

export function checkLimit(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new InvalidValuesError(`invalid ${what}`);
}

export async function getItem(ctx: StoreContext, key: Key): Promise<Record<string, unknown> | undefined> {
  const result = await ctx.client.send(new GetCommand({ TableName: ctx.table, Key: key }));
  return result.Item;
}

export function isFresh(ctx: StoreContext, expiresAt: number): boolean {
  return expiresAt > toEpochSeconds(ctx.now());
}

/** A cache item that is live and decodes; anything else (none, expired, corrupt) is a miss. */
export function cacheOf<T>(ctx: StoreContext, item: Record<string, unknown> | undefined, value: z.ZodType<T>): CachedLookup<T> | undefined {
  const parsed = cacheItem.safeParse(item);
  if (!parsed.success || !isFresh(ctx, parsed.data.expires_at)) return undefined;
  if (parsed.data.result === 'not_found') return { kind: 'not_found' };
  const decoded = value.safeParse(parsed.data.value);
  return decoded.success ? { kind: 'ok', value: decoded.data } : undefined;
}

export function roasterSlugOf(ctx: StoreContext, item: Record<string, unknown> | undefined): string | undefined {
  const parsed = roasterRefItem.safeParse(item);
  return parsed.success && isFresh(ctx, parsed.data.expires_at) ? parsed.data.slug : undefined;
}

export async function putCache(ctx: StoreContext, key: Key, result: CachedLookup<unknown>, fetchedAt: Date, neverShorten = false): Promise<void> {
  const ttl = result.kind === 'ok' ? COFFEEDB_CACHE_TTL_SECONDS : COFFEEDB_NOT_FOUND_TTL_SECONDS;
  const item = {
    ...key,
    type: ITEM.cache,
    source: SOURCE,
    fetched_at: utcOf(fetchedAt, 'fetch time'),
    expires_at: toEpochSeconds(fetchedAt) + ttl,
    result: result.kind,
    ...(result.kind === 'ok' ? { value: plain(result.value) } : {}),
  };
  if (!neverShorten) {
    await ctx.client.send(new PutCommand({ TableName: ctx.table, Item: item }));
    return;
  }
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: item,
        ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :expires',
        ExpressionAttributeValues: { ':expires': item.expires_at },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}
