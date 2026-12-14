// "New today": the daily pool, look cache and picks (M7-T100; ADR 0073). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { COFFEEDB_UUID, ROASTER_SLUG } from '../coffeedb/schemas.ts';
import type { CoffeeDbPoolLot } from '../coffeedb/schemas.ts';
import { IdSchema } from '../generated/contract.ts';
import { cacheOf, dayEndSeconds, getItem, isFresh, putCache, toEpochSeconds } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { dailyLookItem, dailyPickItem, poolPageValue } from './coffeedb-store-schemas.ts';
import { COFFEEDB_CACHE_TTL_SECONDS, DAILY_EMPTY_PICK_TTL_SECONDS, DAILY_LOOK_MAX, ITEM, SOURCE, checked } from './coffeedb-store-types.ts';
import type { CachedLookup, CachedPage, DailyLookCache, DailyPickEntry } from './coffeedb-store-types.ts';
import { InvalidValuesError } from './errors.ts';
import { coffeeDbDailyLookKey, coffeeDbDailyPickKey, coffeeDbDailyPoolKey, utcOf } from './keys.ts';
import type { Key } from './keys.ts';

/** One cached source page of 200 of the newest offered lots, for the pick of `date` (`offset` 0, 200 or 400). */
export async function readDailyPool(ctx: StoreContext, date: string, offset: number): Promise<(CachedLookup<CachedPage<CoffeeDbPoolLot>> & { readonly fetchedAt: Date }) | undefined> {
  const raw = await getItem(ctx, coffeeDbDailyPoolKey(date, offset));
  const cached = cacheOf(ctx, raw, poolPageValue);
  const expires = raw?.expires_at;
  if (cached === undefined || typeof expires !== 'number') return undefined;
  // The page's own fetch time (its TTL is 24 h from it): what was read from it is cached no longer than 24 h from then.
  return { ...cached, fetchedAt: new Date((expires - COFFEEDB_CACHE_TTL_SECONDS) * 1000) };
}

export async function writeDailyPool(ctx: StoreContext, date: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbPoolLot>>, fetchedAt: Date): Promise<void> {
  await putCache(ctx, coffeeDbDailyPoolKey(date, offset), result, fetchedAt);
}

/** The day's look candidates as they were computed, while the item lives (its TTL is the end of the day); undefined when there is none, it is for another day, or it does not decode. */
export async function readDailyLook(ctx: StoreContext, date: string): Promise<DailyLookCache | undefined> {
  const parsed = dailyLookItem.safeParse(await getItem(ctx, coffeeDbDailyLookKey(date)));
  if (!parsed.success || parsed.data.date !== date || !isFresh(ctx, parsed.data.expires_at) || parsed.data.expires_at > dayEndSeconds(date)) return undefined;
  const item = parsed.data;
  return {
    entries: item.entries.map((e) => ({ catalogueCoffeeId: e.catalogue_coffee_id, coffeeId: e.coffee_id, roasterSlug: e.roaster_slug, imageId: e.image_id })),
    limit: item.limit,
    complete: item.complete,
    computedAt: new Date(item.computed_at * 1000),
  };
}

/** Overwrites the day's look candidates (an unconditional put: the last computation of the day wins). Ids only; TTL the end of the day. */
export async function writeDailyLook(ctx: StoreContext, date: string, value: DailyLookCache): Promise<void> {
  if (value.entries.length > DAILY_LOOK_MAX || !Number.isInteger(value.limit) || value.limit < 1 || value.limit > DAILY_LOOK_MAX) {
    throw new InvalidValuesError('invalid look candidates');
  }
  if (utcOf(value.computedAt, 'compute time').slice(0, 10) !== date) throw new InvalidValuesError('invalid look candidates');
  const entries = value.entries.map((e) => {
    if (!IdSchema.safeParse(e.catalogueCoffeeId).success || !IdSchema.safeParse(e.imageId).success) throw new InvalidValuesError('invalid look candidates');
    return { catalogue_coffee_id: e.catalogueCoffeeId, coffee_id: checked(COFFEEDB_UUID, e.coffeeId), roaster_slug: checked(ROASTER_SLUG, e.roasterSlug), image_id: e.imageId };
  });
  await ctx.client.send(
    new PutCommand({
      TableName: ctx.table,
      Item: {
        ...coffeeDbDailyLookKey(date),
        type: ITEM.dailyLook,
        source: SOURCE,
        date,
        limit: value.limit,
        complete: value.complete,
        computed_at: toEpochSeconds(value.computedAt),
        expires_at: dayEndSeconds(date),
        entries,
      },
    }),
  );
}

/** The stored pick of `date`, while it lives (compared with the clock: the TTL delete comes later); undefined when there is none, it is for another day, or it does not decode. */
export async function readDailyPick(ctx: StoreContext, country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
  return readPick(ctx, coffeeDbDailyPickKey(country, date), ITEM.daily, country, date);
}

export async function readPick(ctx: StoreContext, key: Key, type: string, country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
  const parsed = dailyPickItem.safeParse(await getItem(ctx, key));
  if (!parsed.success || parsed.data.type !== type || parsed.data.date !== date || parsed.data.country !== country) return undefined;
  if (!isFresh(ctx, parsed.data.expires_at) || parsed.data.expires_at > dayEndSeconds(date)) return undefined;
  return parsed.data.picks.map((p) => ({ catalogueCoffeeId: p.catalogue_coffee_id, coffeeId: p.coffee_id, roasterSlug: p.roaster_slug }));
}

/**
 * Stores the pick of `date` once, by a conditional put: the first writer
 * wins ('written'), every other gets 'exists' and reads the winner's item
 * (an item whose TTL has passed but is not yet deleted does not count). Ids
 * only. The TTL is the end of the UTC day, so the item never outlives the
 * day it was built on; an empty pick lives one hour (at most to the day's
 * end). `builtAt` must lie on `date`.
 */
export async function writeDailyPick(ctx: StoreContext, country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
  return writePick(ctx, coffeeDbDailyPickKey(country, date), ITEM.daily, country, date, entries, builtAt, false);
}

export async function writePick(ctx: StoreContext, key: Key, type: string, country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date, overwrite: boolean): Promise<'written' | 'exists'> {
  if (entries.length > 3 || utcOf(builtAt, 'build time').slice(0, 10) !== date) throw new InvalidValuesError('invalid daily pick');
  const builtSeconds = toEpochSeconds(builtAt);
  const end = dayEndSeconds(date);
  const expiresAt = entries.length === 0 ? Math.min(builtSeconds + DAILY_EMPTY_PICK_TTL_SECONDS, end) : end;
  const item = {
    ...key,
    type,
    source: SOURCE,
    country,
    date,
    picks: entries.map((e) => ({ catalogue_coffee_id: e.catalogueCoffeeId, coffee_id: checked(COFFEEDB_UUID, e.coffeeId), roaster_slug: checked(ROASTER_SLUG, e.roasterSlug) })),
    built_at: utcOf(builtAt, 'build time'),
    expires_at: expiresAt,
  };
  try {
    await ctx.client.send(
      overwrite
        ? new PutCommand({ TableName: ctx.table, Item: item })
        : new PutCommand({
            TableName: ctx.table,
            Item: item,
            ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
            ExpressionAttributeValues: { ':now': builtSeconds },
          }),
    );
    return 'written';
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return 'exists';
    throw error;
  }
}
