// The CoffeeDB cache: countries, roasters and coffees, and the one build of the countries list (ADR 0067). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbRoaster } from '../coffeedb/schemas.ts';
import { newUlid } from '../ids/ulid.ts';
import { cacheOf, checkHold, getItem, isFresh, putCache, roasterSlugOf } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { coffeePageValue, coffeeRecordValue, coffeeRefItem, countryValue, keptItem, roasterPageValue, roasterValue } from './coffeedb-store-schemas.ts';
import { ITEM, SOURCE } from './coffeedb-store-types.ts';
import type { CachedLookup, CachedPage, CountriesBuildClaim, StoredCoffee, StoredRoaster } from './coffeedb-store-types.ts';
import { coffeeDbCoffeeKeptKey, coffeeDbCoffeeKey, coffeeDbCoffeeRefKey, coffeeDbCountriesBuildKey, coffeeDbCountriesKey, coffeeDbRoasterCoffeesKey, coffeeDbRoasterKey, coffeeDbRoasterPageKey, coffeeDbRoasterRefKey } from './keys.ts';

export async function readCountries(ctx: StoreContext): Promise<CachedLookup<readonly CoffeeDbCountry[]> | undefined> {
  return cacheOf(ctx, await getItem(ctx, coffeeDbCountriesKey()), countryValue);
}

export async function writeCountries(ctx: StoreContext, countries: readonly CoffeeDbCountry[], fetchedAt: Date): Promise<void> {
  await putCache(ctx, coffeeDbCountriesKey(), { kind: 'ok', value: countries }, fetchedAt);
}

/**
 * Claims the build for `holdMs`, on the condition that no claim and no
 * failed build is in force (compared with the clock, as the TTL delete comes
 * later). Busy when one is: the caller then makes no call.
 */
export async function claimCountriesBuild(ctx: StoreContext, holdMs: number): Promise<CountriesBuildClaim> {
  checkHold(holdMs);
  const nowMs = ctx.now().getTime();
  const buildId = newUlid(nowMs);
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: buildItem(ctx, buildId, 'building', nowMs + holdMs),
        ConditionExpression: 'attribute_not_exists(pk) OR until_ms <= :now',
        ExpressionAttributeValues: { ':now': nowMs },
      }),
    );
    return { kind: 'claimed', buildId };
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return { kind: 'busy' };
    throw error;
  }
}

/** Ends a good build: removes the claim, if it is still this build's. */
export async function releaseCountriesBuild(ctx: StoreContext, buildId: string): Promise<void> {
  try {
    await ctx.client.send(
      new DeleteCommand({
        TableName: ctx.table,
        Key: coffeeDbCountriesBuildKey(),
        ConditionExpression: 'build_id = :id',
        ExpressionAttributeValues: { ':id': buildId },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}

/** Ends a failed build: remembered for `holdMs`, so no build starts in that time. A claim another build has taken meanwhile is left alone. */
export async function failCountriesBuild(ctx: StoreContext, buildId: string, holdMs: number): Promise<void> {
  checkHold(holdMs);
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: buildItem(ctx, buildId, 'failed', ctx.now().getTime() + holdMs),
        ConditionExpression: 'attribute_not_exists(pk) OR build_id = :id',
        ExpressionAttributeValues: { ':id': buildId },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}

function buildItem(ctx: StoreContext, buildId: string, state: 'building' | 'failed', untilMs: number): Record<string, unknown> {
  return { ...coffeeDbCountriesBuildKey(), type: ITEM.build, source: SOURCE, state, build_id: buildId, until_ms: untilMs, expires_at: Math.ceil(untilMs / 1000) + 60 };
}

/** One cached source page of 200 roasters; `offset` is 0, 200, 400, 600 or 800. */
export async function readRoasterPage(ctx: StoreContext, countryCode: string, offset: number): Promise<CachedLookup<CachedPage<CoffeeDbRoaster>> | undefined> {
  return cacheOf(ctx, await getItem(ctx, coffeeDbRoasterPageKey(countryCode, offset)), roasterPageValue);
}

export async function writeRoasterPage(ctx: StoreContext, countryCode: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbRoaster>>, fetchedAt: Date): Promise<void> {
  await putCache(ctx, coffeeDbRoasterPageKey(countryCode, offset), result, fetchedAt);
}

/** The cached roaster and the way back to its slug, in two reads made together. */
export async function readRoaster(ctx: StoreContext, roasterId: string): Promise<StoredRoaster<CoffeeDbRoaster>> {
  const [cache, ref] = await Promise.all([getItem(ctx, coffeeDbRoasterKey(roasterId)), getItem(ctx, coffeeDbRoasterRefKey(roasterId))]);
  return { cache: cacheOf(ctx, cache, roasterValue), slug: roasterSlugOf(ctx, ref) };
}

export async function writeRoaster(ctx: StoreContext, roasterId: string, result: CachedLookup<CoffeeDbRoaster>, fetchedAt: Date): Promise<void> {
  await putCache(ctx, coffeeDbRoasterKey(roasterId), result, fetchedAt);
}

/** One cached source page of 200 of the roaster's offered coffees (`offset` 0, 200, 400, 600 or 800) and the way back to its slug, in two reads made together. */
export async function readRoasterCoffees(ctx: StoreContext, roasterId: string, offset: number): Promise<StoredRoaster<CachedPage<CoffeeDbCoffee>>> {
  const [cache, ref] = await Promise.all([
    getItem(ctx, coffeeDbRoasterCoffeesKey(roasterId, offset)),
    getItem(ctx, coffeeDbRoasterRefKey(roasterId)),
  ]);
  return { cache: cacheOf(ctx, cache, coffeePageValue), slug: roasterSlugOf(ctx, ref) };
}

export async function writeRoasterCoffees(ctx: StoreContext, roasterId: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbCoffee>>, fetchedAt: Date): Promise<void> {
  await putCache(ctx, coffeeDbRoasterCoffeesKey(roasterId, offset), result, fetchedAt);
}

/** The cached coffee and the way back to the source (a live `REF`, else the `KEPT` record), in three reads made together. */
export async function readCoffee(ctx: StoreContext, catalogueCoffeeId: string): Promise<StoredCoffee> {
  const [cache, ref, kept] = await Promise.all([
    getItem(ctx, coffeeDbCoffeeKey(catalogueCoffeeId)),
    getItem(ctx, coffeeDbCoffeeRefKey(catalogueCoffeeId)),
    getItem(ctx, coffeeDbCoffeeKeptKey(catalogueCoffeeId)),
  ]);
  const live = coffeeRefItem.safeParse(ref);
  if (live.success && isFresh(ctx, live.data.expires_at)) {
    return { cache: cacheOf(ctx, cache, coffeeRecordValue), source: { coffeeId: live.data.coffee_id, roasterSlug: live.data.roaster_slug, ...(live.data.roaster_country === undefined ? {} : { roasterCountryCode: live.data.roaster_country }) } };
  }
  const keptRecord = keptItem.safeParse(kept);
  return {
    cache: cacheOf(ctx, cache, coffeeRecordValue),
    source: keptRecord.success ? { coffeeId: keptRecord.data.coffee_id, roasterSlug: keptRecord.data.roaster_slug } : undefined,
  };
}

/** True when the coffee's own way back (its live `REF` to the source) is there and not expired (M7-T164: the seed's skip). */
export async function hasLiveCoffeeRef(ctx: StoreContext, catalogueCoffeeId: string): Promise<boolean> {
  const live = coffeeRefItem.safeParse(await getItem(ctx, coffeeDbCoffeeRefKey(catalogueCoffeeId)));
  return live.success && isFresh(ctx, live.data.expires_at);
}

/**
 * Writes the cached coffee. With `neverShorten` (M7-T160: the job's seed of picked lots) the item is written only when it does not
 * outlive this one: a write with an older fetch time never shortens a live item.
 */
export async function writeCoffee(ctx: StoreContext, catalogueCoffeeId: string, result: CachedLookup<CoffeeDbCoffee>, fetchedAt: Date, options?: { readonly neverShorten?: boolean }): Promise<void> {
  await putCache(ctx, coffeeDbCoffeeKey(catalogueCoffeeId), result, fetchedAt, options?.neverShorten === true);
}
