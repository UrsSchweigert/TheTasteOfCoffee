// The Highlight of the day: prepared lists and flags (M7-T146; ADR 0095). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { COFFEEDB_UUID, COUNTRY_CODE, ROASTER_SLUG } from '../coffeedb/schemas.ts';
import { dayEndSeconds, getItem } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { readPick, writePick } from './coffeedb-store-daily.ts';
import { highlightDayItem, highlightFlagOf } from './coffeedb-store-schemas.ts';
import { ITEM, SOURCE, checked } from './coffeedb-store-types.ts';
import type { DailyPickEntry, HighlightFlag, HighlightFlagSource, HighlightQuality, HighlightSource } from './coffeedb-store-types.ts';
import { InvalidValuesError, WriteConflictError } from './errors.ts';
import { HIGHLIGHT_SCOPE_PATTERN, coffeeDbHighlightDayKey, coffeeDbHighlightFlagKey, coffeeDbHighlightListKey, coffeeDbHighlightPoolPk, utcOf } from './keys.ts';

/** The list the daily job prepared for `country` (or `global`) and `date`, while it lives; undefined when there is none. Ids only. */
export async function readPreparedList(ctx: StoreContext, country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
  const entries = await readPick(ctx, coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date);
  return entries === undefined || entries.length === 0 ? undefined : entries;
}

/**
 * Stores the prepared list of one country and day once, by a conditional
 * put: the first writer wins ('written'), a second run gets 'exists' and
 * changes nothing. A list holds one to three entries; TTL the end of the day.
 */
export async function writePreparedList(ctx: StoreContext, country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
  if (entries.length < 1) throw new InvalidValuesError('an empty prepared list is never stored');
  return writePick(ctx, coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date, entries, builtAt, false);
}

/** The scopes that have a prepared list of `date` (M7-T153), from the day's index item; none when there is no index. A corrupt index throws (fail closed). */
export async function readPreparedScopes(ctx: StoreContext, date: string): Promise<readonly string[] | undefined> {
  const raw = await getItem(ctx, coffeeDbHighlightDayKey(date));
  if (raw === undefined) return undefined;
  const parsed = highlightDayItem.safeParse(raw);
  if (!parsed.success || parsed.data.date !== date) throw new InvalidValuesError('the highlight day index does not decode');
  return parsed.data.scopes;
}

/** Overwrites the day's index of prepared scopes (M7-T153). Ids only: the scope codes. */
export async function setPreparedScopes(ctx: StoreContext, date: string, scopes: readonly string[]): Promise<void> {
  const unique = [...new Set(scopes)].sort();
  if (unique.some((scope) => !HIGHLIGHT_SCOPE_PATTERN.test(scope))) throw new InvalidValuesError('invalid highlight scope');
  await ctx.client.send(
    new PutCommand({
      TableName: ctx.table,
      Item: {
        ...coffeeDbHighlightDayKey(date),
        type: ITEM.highlightDay,
        source: SOURCE,
        date,
        scopes: unique,
        expires_at: dayEndSeconds(date),
      },
    }),
  );
}

/**
 * Deletes the day's prepared list of one scope (M7-T153). Only the dev replace calls it, for a scope with no good coffee left;
 * deleting a list that is not there changes nothing.
 */
export async function deletePreparedList(ctx: StoreContext, scope: string, date: string): Promise<void> {
  await ctx.client.send(new DeleteCommand({ TableName: ctx.table, Key: coffeeDbHighlightListKey(scope, date) }));
}

/**
 * Overwrites the day's prepared list of a country (M7-T151; the job's manual replace on dev only).
 * Unconditional put of the same item; the caller decides when this is allowed.
 */
export async function replacePreparedList(ctx: StoreContext, country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<void> {
  if (entries.length < 1) throw new InvalidValuesError('an empty prepared list is never stored');
  await writePick(ctx, coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date, entries, builtAt, true);
}

/** One flag, or undefined when the coffee has none (or the item does not decode). */
export async function readHighlightFlag(ctx: StoreContext, catalogueCoffeeId: string): Promise<HighlightFlag | undefined> {
  return highlightFlagOf(await getItem(ctx, coffeeDbHighlightFlagKey(catalogueCoffeeId)));
}

/** Every flag (one partition, all pages). The pool is small; the caller filters and sorts. A failed read throws. */
export async function listHighlightFlags(ctx: StoreContext): Promise<readonly HighlightFlag[]> {
  const flags: HighlightFlag[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await ctx.client.send(
      new QueryCommand({
        TableName: ctx.table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': coffeeDbHighlightPoolPk() },
        ExclusiveStartKey: start,
      }),
    );
    for (const item of page.Items ?? []) {
      const flag = highlightFlagOf(item);
      if (flag !== undefined) flags.push(flag);
    }
    start = page.LastEvaluatedKey;
  } while (start !== undefined);
  return flags;
}

/**
 * Deletes every flag a phone set as `good` (M7-T153, the dev wipe of the job). Never an operator flag, never a `poor` one. Each
 * delete is conditional on the flag still being the phones' good one. Returns how many were deleted; nothing else is written.
 */
export async function deletePhoneGoodFlags(ctx: StoreContext): Promise<number> {
  let deleted = 0;
  for (const flag of await listHighlightFlags(ctx)) {
    if (flag.quality !== 'good' || flag.by !== 'phones') continue;
    try {
      await ctx.client.send(
        new DeleteCommand({
          TableName: ctx.table,
          Key: coffeeDbHighlightFlagKey(flag.catalogueCoffeeId),
          ConditionExpression: 'attribute_exists(pk) AND flag_by = :phones AND quality = :good',
          ExpressionAttributeValues: { ':phones': 'phones', ':good': 'good' },
        }),
      );
      deleted += 1;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) continue;
      throw error;
    }
  }
  return deleted;
}

/**
 * Sets the flag of a coffee. Idempotent: the same quality again changes
 * nothing (the time stays). A first flag needs `source` (the ids the job
 * needs); without it and without an existing flag the coffee is unknown
 * (undefined). A known country is filled in when the flag has none.
 */
export async function setHighlightQuality(
  ctx: StoreContext,
  catalogueCoffeeId: string,
  quality: HighlightQuality,
  source: HighlightSource | undefined,
  at: Date,
  by: HighlightFlagSource = 'operator',
): Promise<HighlightFlag | undefined> {
  const key = coffeeDbHighlightFlagKey(catalogueCoffeeId);
  const setAt = utcOf(at, 'flag time');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = highlightFlagOf(await getItem(ctx, key));
    if (existing === undefined) {
      if (source === undefined) return undefined;
      const item = {
        ...key,
        type: ITEM.highlightFlag,
        source: SOURCE,
        catalogue_coffee_id: catalogueCoffeeId,
        quality,
        flag_by: by,
        set_at: setAt,
        coffee_id: checked(COFFEEDB_UUID, source.coffeeId),
        roaster_slug: checked(ROASTER_SLUG, source.roasterSlug),
        ...(source.countryCode === undefined ? {} : { country: checked(COUNTRY_CODE, source.countryCode) }),
      };
      try {
        await ctx.client.send(new PutCommand({ TableName: ctx.table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
        return highlightFlagOf(item);
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) continue;
        throw error;
      }
    }
    // The operator's flag is never changed by a phone's report (ADR 0095 addendum).
    if (by === 'phones' && existing.by === 'operator') return existing;
    const country = existing.countryCode === undefined ? source?.countryCode : undefined;
    const changed = existing.quality !== quality || existing.by !== by;
    if (!changed && country === undefined) return existing;
    const changes = changed ? ['quality = :q', 'set_at = :t', 'flag_by = :b'] : [];
    if (country !== undefined) changes.push('country = :c');
    try {
      await ctx.client.send(
        new UpdateCommand({
          TableName: ctx.table,
          Key: key,
          UpdateExpression: `SET ${changes.join(', ')}`,
          // A report only replaces a phones' flag; the operator may have set one since the read.
          ConditionExpression: by === 'phones' ? 'attribute_exists(pk) AND flag_by = :phones' : 'attribute_exists(pk)',
          ExpressionAttributeValues: {
            ...(changed ? { ':q': quality, ':t': setAt, ':b': by } : {}),
            ...(by === 'phones' ? { ':phones': 'phones' } : {}),
            ...(country === undefined ? {} : { ':c': checked(COUNTRY_CODE, country) }),
          },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) continue;
      throw error;
    }
    return { ...existing, quality, by: changed ? by : existing.by, setAt: changed ? setAt : existing.setAt, countryCode: existing.countryCode ?? country };
  }
  throw new WriteConflictError('the highlight flag kept changing');
}

/** Fills in a flag's country when it has none (the job found it in the cache). Never replaces one. */
export async function setHighlightCountry(ctx: StoreContext, catalogueCoffeeId: string, countryCode: string): Promise<void> {
  try {
    await ctx.client.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: coffeeDbHighlightFlagKey(catalogueCoffeeId),
        UpdateExpression: 'SET country = :c',
        ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(country)',
        ExpressionAttributeValues: { ':c': checked(COUNTRY_CODE, countryCode) },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}
