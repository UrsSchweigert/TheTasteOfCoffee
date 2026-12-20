// The kept record of a saved coffee and the way back from our id to the source's id (M7-T23, M7-T13; ADR 0067). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { COFFEEDB_UUID, COUNTRY_CODE, ROASTER_SLUG } from '../coffeedb/schemas.ts';
import { checkedPicture, getItem, toEpochSeconds } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { keptRecordItem } from './coffeedb-store-schemas.ts';
import { COFFEEDB_REF_TTL_SECONDS, ITEM, REF_WRITE_CONCURRENCY, SOURCE, checked, keptName } from './coffeedb-store-types.ts';
import type { CoffeeDbRef, KeptCoffee } from './coffeedb-store-types.ts';
import { coffeeDbCoffeeKeptKey, coffeeDbCoffeeRefKey, coffeeDbPictureKey, coffeeDbRoasterRefKey, utcOf } from './keys.ts';

/** The kept record, or undefined when the coffee was never saved (or the item does not decode). */
export async function readKeptCoffee(ctx: StoreContext, catalogueCoffeeId: string): Promise<KeptCoffee | undefined> {
  const parsed = keptRecordItem.safeParse(await getItem(ctx, coffeeDbCoffeeKeptKey(catalogueCoffeeId)));
  if (!parsed.success || parsed.data.catalogue_coffee_id !== catalogueCoffeeId) return undefined;
  const item = parsed.data;
  return { catalogueCoffeeId, coffeeId: item.coffee_id, roasterId: item.roaster_id, roasterSlug: item.roaster_slug, name: item.name };
}

/**
 * Sets the kept name to the one a lookup just returned (M7-T13: the kept name
 * follows CoffeeDB). Only an existing record of the same coffee is changed;
 * a record that is gone or names another coffee is left alone.
 */
export async function renameKeptCoffee(ctx: StoreContext, kept: KeptCoffee, name: string): Promise<void> {
  try {
    await ctx.client.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: coffeeDbCoffeeKeptKey(kept.catalogueCoffeeId),
        UpdateExpression: 'SET #name = :name',
        ConditionExpression: 'attribute_exists(pk) AND coffee_id = :coffee',
        ExpressionAttributeNames: { '#name': 'name' },
        ExpressionAttributeValues: { ':name': keptName(name), ':coffee': checked(COFFEEDB_UUID, kept.coffeeId) },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}

/**
 * Writes the way back of every listed record, `expires_at` 24 h after
 * `listedAt`. Ids only. Each item is a conditional put (M7-T160): it is
 * written when there is no item or the item's `expires_at` is not later
 * than this one, so a write with an older listing time never shortens a
 * live item. A write the condition refuses is skipped (the live item stays).
 * The same record gives the same item, so writing it twice, also in parallel,
 * is safe. Items go in groups of REF_WRITE_CONCURRENCY; a failed write throws,
 * so the lookup caches nothing for the page.
 */
export async function writeRefs(ctx: StoreContext, refs: readonly CoffeeDbRef[], listedAt: Date): Promise<void> {
  const expiresAt = toEpochSeconds(listedAt) + COFFEEDB_REF_TTL_SECONDS;
  const base = { type: ITEM.ref, source: SOURCE, listed_at: utcOf(listedAt, 'listing time'), expires_at: expiresAt };
  const unique = new Map<string, Record<string, unknown>>();
  for (const ref of refs) {
    const item =
      ref.kind === 'roaster'
        ? { ...coffeeDbRoasterRefKey(ref.roasterId), ...base, slug: checked(ROASTER_SLUG, ref.slug) }
        : ref.kind === 'picture'
          ? { ...coffeeDbPictureKey(ref.imageId), ...base, type: ITEM.picture, image_url: checkedPicture(ref.imageId, ref.imageUrl) }
          : {
              ...coffeeDbCoffeeRefKey(ref.catalogueCoffeeId),
              ...base,
              coffee_id: checked(COFFEEDB_UUID, ref.coffeeId),
              ...(ref.roasterSlug === undefined ? {} : { roaster_slug: checked(ROASTER_SLUG, ref.roasterSlug) }),
              ...(ref.roasterCountryCode === undefined ? {} : { roaster_country: checked(COUNTRY_CODE, ref.roasterCountryCode) }),
            };
    unique.set(`${item.pk}\u0000${item.sk}`, item);
  }
  const items = [...unique.values()];
  for (let start = 0; start < items.length; start += REF_WRITE_CONCURRENCY) {
    await Promise.all(items.slice(start, start + REF_WRITE_CONCURRENCY).map((item) => putNotShortened(ctx, item, expiresAt)));
  }
}

async function putNotShortened(ctx: StoreContext, item: Record<string, unknown>, expiresAt: number): Promise<void> {
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: item,
        ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :expires',
        ExpressionAttributeValues: { ':expires': expiresAt },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}
