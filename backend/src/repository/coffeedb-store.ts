// The table side of the CoffeeDB lookup (M7-T74, M7-T75; ADR 0067 and its
// addendum of 2026-12-06, ADR 0053 point 2). Only the lookup service
// (src/coffeedb/lookup.ts) uses it.
//
// Items (docs/05, Data model):
// - Cache items, under `CDB#`, with `source: coffeedb`, the fetch time and
//   `expires_at`: at most 24 h after the fetch for an answer, at most 1 h for
//   a source 404. They hold only the parsed fields (src/coffeedb/schemas.ts).
//   A read compares `expires_at` with the clock, because the TTL delete comes
//   later: an expired item is never served. Overwritten by the next fetch.
//   The one-coffee item alone may also hold the roaster's description
//   (M7-T116, ADR 0076): plain text, `null` for none, absent when not asked.
//   A coffee may hold its flavour category ids (M12-T23a), never the
//   roaster's tasting-note words.
// - The way back (`REF`) from our id to the source's slug or UUID: ids only,
//   with `expires_at` 24 h after the record was last listed. Writing the same
//   record twice, also in parallel, writes the same ids.
// - The kept record (`KEPT`) of a saved coffee: built here (keptCoffeeItem)
//   and written by the bean store in the transaction that makes the bean
//   (M7-T23); the lookup reads its ids (`coffee_id`, `roaster_slug`) as the
//   way back, the bean reads (M7-T13) its name, and a lookup with a new name
//   renames it. No TTL, no user id.
// - The limits: the shared budget of source calls per UTC clock hour
//   (`CDB#LIMIT` / `HOUR#...`), the pause after a 429 (`CDB#LIMIT` / `PAUSE`)
//   and the caller's lookups per UTC day (`USER#<sub>` / `CDB_LOOKUPS#<day>`,
//   in the caller's partition so account deletion removes it). One transaction
//   reserves a call against all three with conditional updates, so parallel
//   calls cannot overshoot; nothing is counted when any of them refuses.
// - The build of the countries list (`CDB#COUNTRIES` / `BUILD`): claimed with
//   a condition that no live claim exists, so only one build runs at a time;
//   released after a good build, kept as "failed" for a few minutes after a
//   failed one, so neither parallel callers nor retries start more builds.
import { CATEGORY_ORDER } from '../coffeedb/flavour.js';
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { UserId } from '../auth/user-id.ts';
import { FlavourCategorySchema, IdSchema } from '../generated/contract.ts';
import { MAX_CATEGORIES } from '../coffeedb/flavour.ts';
import { pictureId } from '../coffeedb/ids.ts';
import { DESCRIPTION_MAX_CODE_POINTS } from '../coffeedb/description.ts';
import { COFFEEDB_UUID, COFFEE_NAME_MAX_CODE_POINTS, COUNTRY_CODE, ROASTER_SLUG, parseImageUrl } from '../coffeedb/schemas.ts';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbPoolLot, CoffeeDbRoaster } from '../coffeedb/schemas.ts';
import { newUlid } from '../ids/ulid.ts';
import { AccountDeletedError, InvalidValuesError, WriteConflictError } from './errors.ts';
import {
  coffeeDbCoffeeKeptKey,
  coffeeDbCoffeeKey,
  coffeeDbCoffeeRefKey,
  coffeeDbCountriesBuildKey,
  coffeeDbCountriesKey,
  coffeeDbDailyJobKey,
  coffeeDbDailyLookKey,
  coffeeDbDailyPickKey,
  coffeeDbDailyPoolKey,
  coffeeDbHighlightFlagKey,
  HIGHLIGHT_SCOPE_PATTERN,
  coffeeDbHighlightDayKey,
  coffeeDbHighlightListKey,
  coffeeDbHighlightPoolPk,
  coffeeDbHourBudgetKey,
  coffeeDbLookupCounterKey,
  coffeeDbPauseKey,
  coffeeDbPictureKey,
  coffeeDbRoasterCoffeesKey,
  coffeeDbRoasterKey,
  coffeeDbRoasterPageKey,
  coffeeDbRoasterRefKey,
  pictureCounterKey,
  lookReportCounterKey,
  tombstoneKey,
  utcOf,
} from './keys.ts';
import type { Key } from './keys.ts';

/** An answer is cached for at most this long (CoffeeDB's terms; ADR 0067 point 2). */
export const COFFEEDB_CACHE_TTL_SECONDS = 24 * 60 * 60;
/** A source 404 is cached for at most this long. */
export const COFFEEDB_NOT_FOUND_TTL_SECONDS = 60 * 60;
/** The way back from our id is kept this long after the record was last listed. */
export const COFFEEDB_REF_TTL_SECONDS = 24 * 60 * 60;
/** The hour's budget item lives this long from the start of its hour. */
export const COFFEEDB_BUDGET_TTL_SECONDS = 2 * 60 * 60;
/** The caller's day counter lives this long from the start of its UTC day. */
export const COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;
/** Way-back items written at once (M7-T160: each one is a conditional put, so they go in parallel groups of this size). */
const REF_WRITE_CONCURRENCY = 25;

const SOURCE = 'coffeedb';
const ITEM = { cache: 'CDB_CACHE', ref: 'CDB_REF', kept: 'CDB_KEPT', build: 'CDB_BUILD', budget: 'CDB_BUDGET', pause: 'CDB_PAUSE', lookups: 'CDB_LOOKUPS', picture: 'CDB_PICTURE', pictureDaily: 'PICTURE_DAILY', lookReportDaily: 'LOOK_REPORT_DAILY', daily: 'CDB_DAILY', job: 'CDB_JOB', highlightFlag: 'CDB_HIGHLIGHT', highlightList: 'CDB_HIGHLIGHT_LIST', highlightDay: 'CDB_HIGHLIGHT_DAY', dailyLook: 'CDB_DAILY_LOOK' } as const;

export type CachedLookup<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'not_found' };

export interface CachedPage<T> {
  readonly items: readonly T[];
  readonly hasMore: boolean;
}

/** What the table knows about a coffee: the cache, and the way back to the source. */
export interface StoredCoffee {
  readonly cache: CachedLookup<CoffeeDbCoffee> | undefined;
  /** From a live `REF` or the `KEPT` record; undefined when the id is unknown or expired. */
  readonly source: { readonly coffeeId: string; readonly roasterSlug: string | undefined; readonly roasterCountryCode?: string } | undefined;
}

/** What the table knows about a roaster, or one page of its coffees. */
export interface StoredRoaster<T> {
  readonly cache: CachedLookup<T> | undefined;
  /** From a live `REF`; undefined when the id is unknown or expired. */
  readonly slug: string | undefined;
}

/** A way back to write, keyed by our id. */
export type CoffeeDbRef =
  | { readonly kind: 'roaster'; readonly roasterId: string; readonly slug: string }
  /** The way back from a picture id to its address (M7-T93); the id must be pictureId(imageUrl), which the lookup builds. */
  | { readonly kind: 'picture'; readonly imageId: string; readonly imageUrl: string }
  | {
      readonly kind: 'coffee';
      readonly catalogueCoffeeId: string;
      readonly coffeeId: string;
      readonly roasterSlug: string | undefined;
      /** The roaster's country (lower case) as the lot carried it; lets a Highlight report find the country without a source call (M7-T146). */
      readonly roasterCountryCode?: string | undefined;
    };

export interface CoffeeDbLimits {
  /** Source calls per UTC clock hour for the stage. */
  readonly hourlyBudget: number;
  /** Lookups per caller and UTC day. */
  readonly userDailyCap: number;
}

export type Reservation = 'reserved' | 'caller_cap' | 'budget' | 'paused';

/** `job_cap`: the "New today" job's own cap of the UTC day is used up (not a caller's). */
export type JobReservation = Exclude<Reservation, 'caller_cap'> | 'job_cap';

/** One coffee of a stored daily pick: ids only (our id, CoffeeDB's UUID, the roaster's slug); no name, no address. */
export interface DailyPickEntry {
  readonly catalogueCoffeeId: string;
  readonly coffeeId: string;
  readonly roasterSlug: string;
}

/** One look candidate kept for the day (M7-T165): our ids and a picture's id only; no name, no address. */
export interface DailyLookEntry {
  readonly catalogueCoffeeId: string;
  readonly coffeeId: string;
  readonly roasterSlug: string;
  readonly imageId: string;
}

/** The day's look candidates as they were computed (M7-T165). `limit` is the look limit they were computed for; `complete` is false when the time budget or a read stopped them short. */
export interface DailyLookCache {
  readonly entries: readonly DailyLookEntry[];
  readonly limit: number;
  readonly complete: boolean;
  readonly computedAt: Date;
}

/** The most look candidates kept for a day (the contract's look_limit maximum, LOOK_CANDIDATE_MAX in coffeedb/daily.ts). */
export const DAILY_LOOK_MAX = 300;

/** The attribute names of a daily pick item: a test pins that nothing else is written. */
export const DAILY_PICK_ATTRIBUTES = ['pk', 'sk', 'type', 'source', 'country', 'date', 'picks', 'built_at', 'expires_at'] as const;
/** An empty pick (nothing found) is kept this long, so a quiet source is not asked at every opening. */
export const DAILY_EMPTY_PICK_TTL_SECONDS = 60 * 60;
const SECONDS_PER_DAY = 24 * 60 * 60;

/** The operator's judgement of a coffee's picture for the Highlight (ADR 0095): a closed id. */
export type HighlightQuality = 'good' | 'poor';

/** Who set a flag (ADR 0095 addendum): the operator by hand, or the phones' reports. The operator's flag wins. */
export type HighlightFlagSource = 'operator' | 'phones';

/** One flag: ids and a time. No name, no picture, no user. */
export interface HighlightFlag {
  readonly catalogueCoffeeId: string;
  readonly quality: HighlightQuality;
  /** Who set it; an item written before the addendum has no mark and is the operator's. */
  readonly by: HighlightFlagSource;
  /** The time the quality was last changed, `YYYY-MM-DDTHH:MM:SS.mmmZ`. */
  readonly setAt: string;
  /** CoffeeDB's UUID of the coffee, for the prepared list. Never part of a response. */
  readonly coffeeId: string;
  /** The roaster's slug, for "one per roaster" and the display data. Never part of a response. */
  readonly roasterSlug: string;
  /** The roaster's country code (lower case) when known; the flag takes part in a country's list only with it. */
  readonly countryCode: string | undefined;
}

/** What a first flag is made from: the ids the table already knows of the coffee. */
export interface HighlightSource {
  readonly coffeeId: string;
  readonly roasterSlug: string;
  readonly countryCode?: string | undefined;
}

/** The attribute names of a flag item: a test pins that nothing else is written. */
export const HIGHLIGHT_FLAG_ATTRIBUTES = ['pk', 'sk', 'type', 'source', 'catalogue_coffee_id', 'quality', 'flag_by', 'set_at', 'coffee_id', 'roaster_slug', 'country'] as const;

/** The part of the store the admin routes and the daily job use. */
export type HighlightStore = Pick<
  CoffeeDbStore,
  | 'readHighlightFlag'
  | 'listHighlightFlags'
  | 'setHighlightQuality'
  | 'setHighlightCountry'
  | 'readCoffee'
  | 'readRoaster'
  | 'writePreparedList'
  | 'readPreparedList'
  | 'replacePreparedList'
  | 'readPreparedScopes'
  | 'setPreparedScopes'
  | 'deletePreparedList'
>;

const highlightDayItem = z.object({
  type: z.literal(ITEM.highlightDay),
  source: z.literal(SOURCE),
  date: z.string(),
  scopes: z.array(z.string().regex(HIGHLIGHT_SCOPE_PATTERN)),
});

const highlightFlagItem = z.object({
  type: z.literal(ITEM.highlightFlag),
  catalogue_coffee_id: IdSchema,
  quality: z.enum(['good', 'poor']),
  flag_by: z.enum(['operator', 'phones']).optional(),
  set_at: z.string(),
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_slug: z.string().regex(ROASTER_SLUG),
  country: z.string().regex(COUNTRY_CODE).optional(),
});

function highlightFlagOf(raw: Record<string, unknown> | undefined): HighlightFlag | undefined {
  const parsed = highlightFlagItem.safeParse(raw);
  if (!parsed.success) return undefined;
  const item = parsed.data;
  return { catalogueCoffeeId: item.catalogue_coffee_id, quality: item.quality, by: item.flag_by ?? 'operator', setAt: item.set_at, coffeeId: item.coffee_id, roasterSlug: item.roaster_slug, countryCode: item.country };
}

/** A picture's address and until when its record's 24-hour cache holds it (M7-T93). */
export interface StoredPicture {
  readonly imageUrl: string;
  /** Epoch milliseconds; a copy is never served from this moment on. */
  readonly expiresAtMs: number;
}

/** The picture service's part of the store (M7-T93): the way back and the caller's daily picture cap. */
export type PictureStore = Pick<CoffeeDbStore, 'readPicture' | 'reservePicture'>;

/** The claim of the one build of the countries list: this caller builds (with the id to release it by), or another build runs or one just failed. */
export type CountriesBuildClaim = { readonly kind: 'claimed'; readonly buildId: string } | { readonly kind: 'busy' };

/**
 * The kept record of a saved coffee (M7-T23; ADR 0067 point 3 and the
 * addendum): our ids, CoffeeDB's id of the coffee, the roaster's slug (an
 * identifier, for the way back) and the coffee's name. Not the roaster's name,
 * not CoffeeDB's roaster UUID, no user id, nothing else from CoffeeDB.
 */
export interface KeptCoffee {
  readonly catalogueCoffeeId: string;
  /** CoffeeDB's UUID of the coffee. Never part of a response. */
  readonly coffeeId: string;
  /** Our id of the roaster (derived from the slug), if CoffeeDB named one. */
  readonly roasterId: string | undefined;
  /** The roaster's slug at CoffeeDB. Never part of a response. */
  readonly roasterSlug: string | undefined;
  /** The coffee's name as CoffeeDB had it at the last lookup (cleaned; never logged). */
  readonly name: string;
}

/** The attribute names of a kept record: a test pins that nothing else is written. */
export const KEPT_COFFEE_ATTRIBUTES = ['pk', 'sk', 'type', 'source', 'catalogue_coffee_id', 'coffee_id', 'roaster_id', 'roaster_slug', 'name', 'kept_at'] as const;

function keptName(name: string): string {
  const length = Array.from(name).length;
  if (length < 1 || length > COFFEE_NAME_MAX_CODE_POINTS) throw new InvalidValuesError('invalid kept coffee name');
  return name;
}

/**
 * The kept record as an item, without `expires_at` (kept for good). The bean
 * store writes it in the transaction that creates the bean (M7-T23), so the
 * bean, the pointer and this record exist together or not at all; only this
 * module knows its key and attributes.
 */
export function keptCoffeeItem(kept: KeptCoffee, keptAt: Date): Record<string, unknown> {
  if (!IdSchema.safeParse(kept.catalogueCoffeeId).success) throw new InvalidValuesError('invalid catalogue coffee id');
  if (kept.roasterId !== undefined && !IdSchema.safeParse(kept.roasterId).success) throw new InvalidValuesError('invalid roaster id');
  return {
    ...coffeeDbCoffeeKeptKey(kept.catalogueCoffeeId),
    type: ITEM.kept,
    source: SOURCE,
    catalogue_coffee_id: kept.catalogueCoffeeId,
    coffee_id: checked(COFFEEDB_UUID, kept.coffeeId),
    ...(kept.roasterId === undefined ? {} : { roaster_id: kept.roasterId }),
    ...(kept.roasterSlug === undefined ? {} : { roaster_slug: checked(ROASTER_SLUG, kept.roasterSlug) }),
    name: keptName(kept.name),
    kept_at: utcOf(keptAt, 'kept time'),
  };
}

export interface CoffeeDbStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

// ---- stored shapes: only the parsed fields ----

const optionalText = z.string().min(1).optional();
const countryValue = z.array(z.object({ code: z.string().regex(COUNTRY_CODE), name: z.string().min(1) }).strict());
// Absent fields are left out of the stored map; the transforms give them back as `undefined`.
const roasterValue = z
  .object({
    slug: z.string().regex(ROASTER_SLUG),
    name: z.string().min(1),
    city: optionalText,
    countryCode: z.string().regex(COUNTRY_CODE).optional(),
    website: optionalText,
  })
  .strict()
  .transform((r): CoffeeDbRoaster => ({ slug: r.slug, name: r.name, city: r.city, countryCode: r.countryCode, website: r.website }));
const coffeeFields = z
  .object({
    id: z.string().regex(COFFEEDB_UUID),
    roasterSlug: z.string().regex(ROASTER_SLUG).optional(),
    name: z.string().min(1),
    available: z.boolean(),
    archived: z.boolean(),
    countryCode: z.string().regex(COUNTRY_CODE).optional(),
    varietyId: optionalText,
    processId: optionalText,
    roastLevel: optionalText,
    imageUrl: z.string().refine((value) => parseImageUrl(value) === value).optional(),
    // Since M12-T23a: the mapped flavour category ids, never the roaster's words. An item written before has none.
    flavourCategories: z.array(FlavourCategorySchema).min(1).max(MAX_CATEGORIES).optional(),
  })
  .strict();
function coffeeFrom(c: z.infer<typeof coffeeFields>): CoffeeDbCoffee {
  return {
    id: c.id,
    roasterSlug: c.roasterSlug,
    name: c.name,
    available: c.available,
    archived: c.archived,
    countryCode: c.countryCode,
    varietyId: c.varietyId,
    processId: c.processId,
    roastLevel: c.roastLevel,
    imageUrl: c.imageUrl,
    ...(c.flavourCategories === undefined ? {} : { flavourCategories: CATEGORY_ORDER.filter((id) => c.flavourCategories?.includes(id)) }),
  };
}
/** A coffee in a list or a pool page: no description can be in it. */
const coffeeValue = coffeeFields.transform(coffeeFrom);
/** The one-coffee item (M7-T116): it may also hold the description. */
const coffeeRecordValue = coffeeFields
  .extend({
    description: z
      .string()
      .min(1)
      .refine((value) => Array.from(value).length <= DESCRIPTION_MAX_CODE_POINTS)
      .nullable()
      .optional(),
  })
  .transform(({ description, ...c }): CoffeeDbCoffee => ({ ...coffeeFrom(c), ...(description === undefined ? {} : { description }) }));
const poolLotValue = z
  .object({ coffee: coffeeValue, releasedAtMs: z.number().int().optional(), roasterCountryCode: z.string().regex(COUNTRY_CODE).optional() })
  .strict()
  .transform((l): CoffeeDbPoolLot => ({ coffee: l.coffee, releasedAtMs: l.releasedAtMs, roasterCountryCode: l.roasterCountryCode }));
const poolPageValue = z.object({ items: z.array(poolLotValue), hasMore: z.boolean() }).strict();
const roasterPageValue = z.object({ items: z.array(roasterValue), hasMore: z.boolean() }).strict();
const coffeePageValue = z.object({ items: z.array(coffeeValue), hasMore: z.boolean() }).strict();

const epochSeconds = z.number().int().nonnegative();
const dailyLookItem = z.object({
  type: z.literal(ITEM.dailyLook),
  source: z.literal(SOURCE),
  date: z.string(),
  limit: z.number().int().min(1).max(DAILY_LOOK_MAX),
  complete: z.boolean(),
  computed_at: epochSeconds,
  expires_at: epochSeconds,
  entries: z
    .array(z.object({ catalogue_coffee_id: IdSchema, coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG), image_id: IdSchema }).strict())
    .max(DAILY_LOOK_MAX),
});

const dailyPickItem = z.object({
  type: z.enum([ITEM.daily, ITEM.highlightList]),
  source: z.literal(SOURCE),
  /** A country code, or `global` for the list of all countries (M7-T153). */
  country: z.string().regex(HIGHLIGHT_SCOPE_PATTERN),
  date: z.string(),
  expires_at: epochSeconds,
  picks: z
    .array(z.object({ catalogue_coffee_id: IdSchema, coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG) }).strict())
    .max(3),
});
const cacheItem = z.object({
  type: z.literal(ITEM.cache),
  source: z.literal(SOURCE),
  expires_at: epochSeconds,
  result: z.enum(['ok', 'not_found']),
  value: z.unknown().optional(),
});
const roasterRefItem = z.object({ type: z.literal(ITEM.ref), expires_at: epochSeconds, slug: z.string().regex(ROASTER_SLUG) });
const coffeeRefItem = z.object({
  type: z.literal(ITEM.ref),
  expires_at: epochSeconds,
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_slug: z.string().regex(ROASTER_SLUG).optional(),
  roaster_country: z.string().regex(COUNTRY_CODE).optional(),
});
const pictureRefItem = z.object({ type: z.literal(ITEM.picture), expires_at: epochSeconds, image_url: z.string().refine((value) => parseImageUrl(value) === value) });
/** The ids of a kept record (M7-T23); its other attributes are that task's. No `expires_at`: kept for good. */
const keptItem = z.object({ coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG).optional() });
/** The whole kept record, as keptCoffeeItem writes it. */
const keptRecordItem = z.object({
  type: z.literal(ITEM.kept),
  source: z.literal(SOURCE),
  catalogue_coffee_id: IdSchema,
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_id: IdSchema.optional(),
  roaster_slug: z.string().regex(ROASTER_SLUG).optional(),
  name: z.string().min(1),
});

/** The record as stored: JSON has no `undefined`, so absent fields are left out. */
function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function toEpochSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** The cancelled items of a transaction by index; undefined if it was not a cancellation. */
function cancelledAt(error: unknown): Set<number> | undefined {
  if (!(error instanceof TransactionCanceledException)) return undefined;
  const reasons = error.CancellationReasons ?? [];
  const failed = new Set(reasons.flatMap((reason, index) => (reason.Code === 'ConditionalCheckFailed' ? [index] : [])));
  if (failed.size === 0 && reasons.some((reason) => reason.Code === 'TransactionConflict')) {
    throw new WriteConflictError('a concurrent transaction wrote the same item', { cause: error });
  }
  return failed;
}

/** A source identifier of the right form; the value is never echoed. */
function checked(pattern: RegExp, value: string): string {
  if (!pattern.test(value)) throw new InvalidValuesError('invalid CoffeeDB source id');
  return value;
}

/** A picture address that passes parseImageUrl and hashes to `imageId`; the value is never echoed. */
function checkedPicture(imageId: string, imageUrl: string): string {
  if (parseImageUrl(imageUrl) !== imageUrl || pictureId(imageUrl) !== imageId) throw new InvalidValuesError('invalid picture address');
  return imageUrl;
}

/** The first second after the UTC day `date` (a calendar date), as epoch seconds. */
function dayEndSeconds(date: string): number {
  return toEpochSeconds(new Date(`${date}T00:00:00.000Z`)) + SECONDS_PER_DAY;
}

function checkHold(ms: number): void {
  if (!Number.isSafeInteger(ms) || ms < 1) throw new InvalidValuesError('invalid build hold');
}

function checkLimit(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new InvalidValuesError(`invalid ${what}`);
}

export class CoffeeDbStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: CoffeeDbStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? (() => new Date());
  }

  // ---- cache ----

  public async readCountries(): Promise<CachedLookup<readonly CoffeeDbCountry[]> | undefined> {
    return this.#cacheOf(await this.#get(coffeeDbCountriesKey()), countryValue);
  }

  public async writeCountries(countries: readonly CoffeeDbCountry[], fetchedAt: Date): Promise<void> {
    await this.#putCache(coffeeDbCountriesKey(), { kind: 'ok', value: countries }, fetchedAt);
  }

  // ---- the one build of the countries list ----

  /**
   * Claims the build for `holdMs`, on the condition that no claim and no
   * failed build is in force (compared with the clock, as the TTL delete comes
   * later). Busy when one is: the caller then makes no call.
   */
  public async claimCountriesBuild(holdMs: number): Promise<CountriesBuildClaim> {
    checkHold(holdMs);
    const nowMs = this.#now().getTime();
    const buildId = newUlid(nowMs);
    try {
      await this.#client.send(
        new PutCommand({
          TableName: this.#table,
          Item: this.#buildItem(buildId, 'building', nowMs + holdMs),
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
  public async releaseCountriesBuild(buildId: string): Promise<void> {
    try {
      await this.#client.send(
        new DeleteCommand({
          TableName: this.#table,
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
  public async failCountriesBuild(buildId: string, holdMs: number): Promise<void> {
    checkHold(holdMs);
    try {
      await this.#client.send(
        new PutCommand({
          TableName: this.#table,
          Item: this.#buildItem(buildId, 'failed', this.#now().getTime() + holdMs),
          ConditionExpression: 'attribute_not_exists(pk) OR build_id = :id',
          ExpressionAttributeValues: { ':id': buildId },
        }),
      );
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  #buildItem(buildId: string, state: 'building' | 'failed', untilMs: number): Record<string, unknown> {
    return { ...coffeeDbCountriesBuildKey(), type: ITEM.build, source: SOURCE, state, build_id: buildId, until_ms: untilMs, expires_at: Math.ceil(untilMs / 1000) + 60 };
  }

  /** One cached source page of 200 roasters; `offset` is 0, 200, 400, 600 or 800. */
  public async readRoasterPage(countryCode: string, offset: number): Promise<CachedLookup<CachedPage<CoffeeDbRoaster>> | undefined> {
    return this.#cacheOf(await this.#get(coffeeDbRoasterPageKey(countryCode, offset)), roasterPageValue);
  }

  public async writeRoasterPage(countryCode: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbRoaster>>, fetchedAt: Date): Promise<void> {
    await this.#putCache(coffeeDbRoasterPageKey(countryCode, offset), result, fetchedAt);
  }

  /** The cached roaster and the way back to its slug, in two reads made together. */
  public async readRoaster(roasterId: string): Promise<StoredRoaster<CoffeeDbRoaster>> {
    const [cache, ref] = await Promise.all([this.#get(coffeeDbRoasterKey(roasterId)), this.#get(coffeeDbRoasterRefKey(roasterId))]);
    return { cache: this.#cacheOf(cache, roasterValue), slug: this.#roasterSlugOf(ref) };
  }

  public async writeRoaster(roasterId: string, result: CachedLookup<CoffeeDbRoaster>, fetchedAt: Date): Promise<void> {
    await this.#putCache(coffeeDbRoasterKey(roasterId), result, fetchedAt);
  }

  /** One cached source page of 200 of the roaster's offered coffees (`offset` 0, 200, 400, 600 or 800) and the way back to its slug, in two reads made together. */
  public async readRoasterCoffees(roasterId: string, offset: number): Promise<StoredRoaster<CachedPage<CoffeeDbCoffee>>> {
    const [cache, ref] = await Promise.all([
      this.#get(coffeeDbRoasterCoffeesKey(roasterId, offset)),
      this.#get(coffeeDbRoasterRefKey(roasterId)),
    ]);
    return { cache: this.#cacheOf(cache, coffeePageValue), slug: this.#roasterSlugOf(ref) };
  }

  public async writeRoasterCoffees(roasterId: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbCoffee>>, fetchedAt: Date): Promise<void> {
    await this.#putCache(coffeeDbRoasterCoffeesKey(roasterId, offset), result, fetchedAt);
  }

  /** The cached coffee and the way back to the source (a live `REF`, else the `KEPT` record), in three reads made together. */
  public async readCoffee(catalogueCoffeeId: string): Promise<StoredCoffee> {
    const [cache, ref, kept] = await Promise.all([
      this.#get(coffeeDbCoffeeKey(catalogueCoffeeId)),
      this.#get(coffeeDbCoffeeRefKey(catalogueCoffeeId)),
      this.#get(coffeeDbCoffeeKeptKey(catalogueCoffeeId)),
    ]);
    const live = coffeeRefItem.safeParse(ref);
    if (live.success && this.#fresh(live.data.expires_at)) {
      return { cache: this.#cacheOf(cache, coffeeRecordValue), source: { coffeeId: live.data.coffee_id, roasterSlug: live.data.roaster_slug, ...(live.data.roaster_country === undefined ? {} : { roasterCountryCode: live.data.roaster_country }) } };
    }
    const keptRecord = keptItem.safeParse(kept);
    return {
      cache: this.#cacheOf(cache, coffeeRecordValue),
      source: keptRecord.success ? { coffeeId: keptRecord.data.coffee_id, roasterSlug: keptRecord.data.roaster_slug } : undefined,
    };
  }

  /** True when the coffee's own way back (its live `REF` to the source) is there and not expired (M7-T164: the seed's skip). */
  public async hasLiveCoffeeRef(catalogueCoffeeId: string): Promise<boolean> {
    const live = coffeeRefItem.safeParse(await this.#get(coffeeDbCoffeeRefKey(catalogueCoffeeId)));
    return live.success && this.#fresh(live.data.expires_at);
  }

  /**
   * Writes the cached coffee. With `neverShorten` (M7-T160: the job's seed of picked lots) the item is written only when it does not
   * outlive this one: a write with an older fetch time never shortens a live item.
   */
  public async writeCoffee(catalogueCoffeeId: string, result: CachedLookup<CoffeeDbCoffee>, fetchedAt: Date, options?: { readonly neverShorten?: boolean }): Promise<void> {
    await this.#putCache(coffeeDbCoffeeKey(catalogueCoffeeId), result, fetchedAt, options?.neverShorten === true);
  }

  // ---- the kept record of a saved coffee (M7-T23, M7-T13) ----

  /** The kept record, or undefined when the coffee was never saved (or the item does not decode). */
  public async readKeptCoffee(catalogueCoffeeId: string): Promise<KeptCoffee | undefined> {
    const parsed = keptRecordItem.safeParse(await this.#get(coffeeDbCoffeeKeptKey(catalogueCoffeeId)));
    if (!parsed.success || parsed.data.catalogue_coffee_id !== catalogueCoffeeId) return undefined;
    const item = parsed.data;
    return { catalogueCoffeeId, coffeeId: item.coffee_id, roasterId: item.roaster_id, roasterSlug: item.roaster_slug, name: item.name };
  }

  /**
   * Sets the kept name to the one a lookup just returned (M7-T13: the kept name
   * follows CoffeeDB). Only an existing record of the same coffee is changed;
   * a record that is gone or names another coffee is left alone.
   */
  public async renameKeptCoffee(kept: KeptCoffee, name: string): Promise<void> {
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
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

  // ---- the way back ----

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
  public async writeRefs(refs: readonly CoffeeDbRef[], listedAt: Date): Promise<void> {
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
      await Promise.all(items.slice(start, start + REF_WRITE_CONCURRENCY).map((item) => this.#putNotShortened(item, expiresAt)));
    }
  }

  async #putNotShortened(item: Record<string, unknown>, expiresAt: number): Promise<void> {
    try {
      await this.#client.send(
        new PutCommand({
          TableName: this.#table,
          Item: item,
          ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :expires',
          ExpressionAttributeValues: { ':expires': expiresAt },
        }),
      );
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  // ---- pictures (M7-T93) ----

  /**
   * The address a picture id stands for, while the record that named it is
   * live (`expires_at` 24 h after that record was fetched); undefined for an
   * id that is unknown, expired or does not decode. The item is never trusted
   * past its own check: the id must hash from the address.
   */
  public async readPicture(imageId: string): Promise<StoredPicture | undefined> {
    const parsed = pictureRefItem.safeParse(await this.#get(coffeeDbPictureKey(imageId)));
    if (!parsed.success || !this.#fresh(parsed.data.expires_at) || pictureId(parsed.data.image_url) !== imageId) return undefined;
    return { imageUrl: parsed.data.image_url, expiresAtMs: parsed.data.expires_at * 1000 };
  }

  /**
   * Counts one picture copy against the caller's cap for the current UTC day
   * (`USER#<sub>` / `PICTURE_DAILY#<day>`), apart from the CoffeeDB lookups,
   * in one transaction with the account tombstone: `ADD pictures 1` on the
   * condition that the count is below `cap`. A deleted account throws
   * AccountDeletedError. Nothing is counted when the cap is used up.
   */
  public async reservePicture(user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
    checkLimit(cap, 'picture cap');
    if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
    if (cap === 0) return 'caller_cap';
    const now = this.#now();
    const day = utcOf(now).slice(0, 10);
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.#table,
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
                TableName: this.#table,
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
  public async reserveLookReport(user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
    checkLimit(cap, 'look report cap');
    if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
    if (cap === 0) return 'caller_cap';
    const now = this.#now();
    const day = utcOf(now).slice(0, 10);
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.#table,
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
                TableName: this.#table,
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
  public async releaseLookReport(user: UserId): Promise<void> {
    if (!UserId.is(user)) throw new InvalidValuesError('a UserId is required');
    const day = utcOf(this.#now()).slice(0, 10);
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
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

  // ---- "New today" (M7-T100; ADR 0073) ----

  /** One cached source page of 200 of the newest offered lots, for the pick of `date` (`offset` 0, 200 or 400). */
  public async readDailyPool(date: string, offset: number): Promise<(CachedLookup<CachedPage<CoffeeDbPoolLot>> & { readonly fetchedAt: Date }) | undefined> {
    const raw = await this.#get(coffeeDbDailyPoolKey(date, offset));
    const cached = this.#cacheOf(raw, poolPageValue);
    const expires = raw?.expires_at;
    if (cached === undefined || typeof expires !== 'number') return undefined;
    // The page's own fetch time (its TTL is 24 h from it): what was read from it is cached no longer than 24 h from then.
    return { ...cached, fetchedAt: new Date((expires - COFFEEDB_CACHE_TTL_SECONDS) * 1000) };
  }

  public async writeDailyPool(date: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbPoolLot>>, fetchedAt: Date): Promise<void> {
    await this.#putCache(coffeeDbDailyPoolKey(date, offset), result, fetchedAt);
  }

  /** The day's look candidates as they were computed, while the item lives (its TTL is the end of the day); undefined when there is none, it is for another day, or it does not decode. */
  public async readDailyLook(date: string): Promise<DailyLookCache | undefined> {
    const parsed = dailyLookItem.safeParse(await this.#get(coffeeDbDailyLookKey(date)));
    if (!parsed.success || parsed.data.date !== date || !this.#fresh(parsed.data.expires_at) || parsed.data.expires_at > dayEndSeconds(date)) return undefined;
    const item = parsed.data;
    return {
      entries: item.entries.map((e) => ({ catalogueCoffeeId: e.catalogue_coffee_id, coffeeId: e.coffee_id, roasterSlug: e.roaster_slug, imageId: e.image_id })),
      limit: item.limit,
      complete: item.complete,
      computedAt: new Date(item.computed_at * 1000),
    };
  }

  /** Overwrites the day's look candidates (an unconditional put: the last computation of the day wins). Ids only; TTL the end of the day. */
  public async writeDailyLook(date: string, value: DailyLookCache): Promise<void> {
    if (value.entries.length > DAILY_LOOK_MAX || !Number.isInteger(value.limit) || value.limit < 1 || value.limit > DAILY_LOOK_MAX) {
      throw new InvalidValuesError('invalid look candidates');
    }
    if (utcOf(value.computedAt, 'compute time').slice(0, 10) !== date) throw new InvalidValuesError('invalid look candidates');
    const entries = value.entries.map((e) => {
      if (!IdSchema.safeParse(e.catalogueCoffeeId).success || !IdSchema.safeParse(e.imageId).success) throw new InvalidValuesError('invalid look candidates');
      return { catalogue_coffee_id: e.catalogueCoffeeId, coffee_id: checked(COFFEEDB_UUID, e.coffeeId), roaster_slug: checked(ROASTER_SLUG, e.roasterSlug), image_id: e.imageId };
    });
    await this.#client.send(
      new PutCommand({
        TableName: this.#table,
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
  public async readDailyPick(country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
    return this.#readPick(coffeeDbDailyPickKey(country, date), ITEM.daily, country, date);
  }

  async #readPick(key: Key, type: string, country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
    const parsed = dailyPickItem.safeParse(await this.#get(key));
    if (!parsed.success || parsed.data.type !== type || parsed.data.date !== date || parsed.data.country !== country) return undefined;
    if (!this.#fresh(parsed.data.expires_at) || parsed.data.expires_at > dayEndSeconds(date)) return undefined;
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
  public async writeDailyPick(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
    return this.#writePick(coffeeDbDailyPickKey(country, date), ITEM.daily, country, date, entries, builtAt, false);
  }

  async #writePick(key: Key, type: string, country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date, overwrite: boolean): Promise<'written' | 'exists'> {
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
      await this.#client.send(
        overwrite
          ? new PutCommand({ TableName: this.#table, Item: item })
          : new PutCommand({
              TableName: this.#table,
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

  // ---- the Highlight of the day (M7-T146; ADR 0095) ----

  /** The list the daily job prepared for `country` (or `global`) and `date`, while it lives; undefined when there is none. Ids only. */
  public async readPreparedList(country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
    const entries = await this.#readPick(coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date);
    return entries === undefined || entries.length === 0 ? undefined : entries;
  }

  /**
   * Stores the prepared list of one country and day once, by a conditional
   * put: the first writer wins ('written'), a second run gets 'exists' and
   * changes nothing. A list holds one to three entries; TTL the end of the day.
   */
  public async writePreparedList(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
    if (entries.length < 1) throw new InvalidValuesError('an empty prepared list is never stored');
    return this.#writePick(coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date, entries, builtAt, false);
  }

  /** The scopes that have a prepared list of `date` (M7-T153), from the day's index item; none when there is no index. A corrupt index throws (fail closed). */
  public async readPreparedScopes(date: string): Promise<readonly string[] | undefined> {
    const raw = await this.#get(coffeeDbHighlightDayKey(date));
    if (raw === undefined) return undefined;
    const parsed = highlightDayItem.safeParse(raw);
    if (!parsed.success || parsed.data.date !== date) throw new InvalidValuesError('the highlight day index does not decode');
    return parsed.data.scopes;
  }

  /** Overwrites the day's index of prepared scopes (M7-T153). Ids only: the scope codes. */
  public async setPreparedScopes(date: string, scopes: readonly string[]): Promise<void> {
    const unique = [...new Set(scopes)].sort();
    if (unique.some((scope) => !HIGHLIGHT_SCOPE_PATTERN.test(scope))) throw new InvalidValuesError('invalid highlight scope');
    await this.#client.send(
      new PutCommand({
        TableName: this.#table,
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
  public async deletePreparedList(scope: string, date: string): Promise<void> {
    await this.#client.send(new DeleteCommand({ TableName: this.#table, Key: coffeeDbHighlightListKey(scope, date) }));
  }

  /**
   * Overwrites the day's prepared list of a country (M7-T151; the job's manual replace on dev only).
   * Unconditional put of the same item; the caller decides when this is allowed.
   */
  public async replacePreparedList(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<void> {
    if (entries.length < 1) throw new InvalidValuesError('an empty prepared list is never stored');
    await this.#writePick(coffeeDbHighlightListKey(country, date), ITEM.highlightList, country, date, entries, builtAt, true);
  }

  /** One flag, or undefined when the coffee has none (or the item does not decode). */
  public async readHighlightFlag(catalogueCoffeeId: string): Promise<HighlightFlag | undefined> {
    return highlightFlagOf(await this.#get(coffeeDbHighlightFlagKey(catalogueCoffeeId)));
  }

  /** Every flag (one partition, all pages). The pool is small; the caller filters and sorts. A failed read throws. */
  public async listHighlightFlags(): Promise<readonly HighlightFlag[]> {
    const flags: HighlightFlag[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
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
  public async deletePhoneGoodFlags(): Promise<number> {
    let deleted = 0;
    for (const flag of await this.listHighlightFlags()) {
      if (flag.quality !== 'good' || flag.by !== 'phones') continue;
      try {
        await this.#client.send(
          new DeleteCommand({
            TableName: this.#table,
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
  public async setHighlightQuality(
    catalogueCoffeeId: string,
    quality: HighlightQuality,
    source: HighlightSource | undefined,
    at: Date,
    by: HighlightFlagSource = 'operator',
  ): Promise<HighlightFlag | undefined> {
    const key = coffeeDbHighlightFlagKey(catalogueCoffeeId);
    const setAt = utcOf(at, 'flag time');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = highlightFlagOf(await this.#get(key));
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
          await this.#client.send(new PutCommand({ TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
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
        await this.#client.send(
          new UpdateCommand({
            TableName: this.#table,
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
  public async setHighlightCountry(catalogueCoffeeId: string, countryCode: string): Promise<void> {
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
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

  /**
   * Reserves `calls` source calls for the "New today" job, in one transaction:
   * the shared budget of the current UTC hour, the pause (none in force), and
   * the job's own counter of the UTC day (`CDB#LIMIT` / `DAILYJOB#<day>`)
   * below `jobCap`. No caller is counted. Nothing is counted unless all hold.
   * Order of the answers when several refuse: the job's cap, the pause, the budget.
   */
  public async reserveJob(calls: number, limits: CoffeeDbLimits, jobCap: number): Promise<JobReservation> {
    checkLimit(limits.hourlyBudget, 'hourly budget');
    checkLimit(jobCap, 'job cap');
    if (!Number.isSafeInteger(calls) || calls < 1) throw new InvalidValuesError('invalid number of calls');
    if (calls > jobCap) return 'job_cap';
    if (calls > limits.hourlyBudget) return 'budget';
    const now = this.#now();
    const hourStart = new Date(`${utcOf(now).slice(0, 13)}:00:00.000Z`);
    const day = utcOf(now).slice(0, 10);
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.#table,
                Key: coffeeDbHourBudgetKey(now),
                UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
                ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
                ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
                ExpressionAttributeValues: {
                  ':type': ITEM.budget,
                  ':expires': toEpochSeconds(hourStart) + COFFEEDB_BUDGET_TTL_SECONDS,
                  ':n': calls,
                  ':room': limits.hourlyBudget - calls,
                },
              },
            },
            {
              ConditionCheck: {
                TableName: this.#table,
                Key: coffeeDbPauseKey(),
                ConditionExpression: 'attribute_not_exists(pk) OR until_ms <= :now',
                ExpressionAttributeValues: { ':now': now.getTime() },
              },
            },
            {
              Update: {
                TableName: this.#table,
                Key: coffeeDbDailyJobKey(day),
                UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
                ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
                ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
                ExpressionAttributeValues: { ':type': ITEM.job, ':expires': dayEndSeconds(day) + SECONDS_PER_DAY, ':n': calls, ':room': jobCap - calls },
              },
            },
          ],
        }),
      );
      return 'reserved';
    } catch (error) {
      const failed = cancelledAt(error);
      if (failed === undefined) throw error;
      if (failed.has(2)) return 'job_cap';
      if (failed.has(1)) return 'paused';
      if (failed.has(0)) return 'budget';
      throw error;
    }
  }

  /** Counts one picture copy of the "New today" build against the job's own cap of the UTC day (not a caller's). */
  public async reserveJobPicture(cap: number): Promise<'reserved' | 'job_cap'> {
    checkLimit(cap, 'picture cap');
    if (cap === 0) return 'job_cap';
    const day = utcOf(this.#now()).slice(0, 10);
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
          Key: coffeeDbDailyJobKey(day),
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #pictures :one',
          ConditionExpression: 'attribute_not_exists(#pictures) OR #pictures < :cap',
          ExpressionAttributeNames: { '#type': 'type', '#pictures': 'pictures' },
          ExpressionAttributeValues: { ':type': ITEM.job, ':expires': dayEndSeconds(day) + SECONDS_PER_DAY, ':one': 1, ':cap': cap },
        }),
      );
      return 'reserved';
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return 'job_cap';
      throw error;
    }
  }

  // ---- limits ----

  /**
   * Reserves `calls` source calls, in one transaction: the shared budget of
   * the current UTC hour (`ADD calls n` if it stays within the budget), the
   * pause (none in force), and, when a caller is given, the caller's lookups
   * of the UTC day (`ADD lookups 1` below the cap) and the account tombstone.
   * Nothing is counted unless all hold. A deleted account throws
   * AccountDeletedError. The order of the answers when several refuse:
   * the caller's cap, then the pause, then the budget.
   */
  public async reserve(user: UserId | undefined, calls: number, limits: CoffeeDbLimits): Promise<Reservation> {
    checkLimit(limits.hourlyBudget, 'hourly budget');
    checkLimit(limits.userDailyCap, 'daily cap');
    if (!Number.isSafeInteger(calls) || calls < 1) throw new InvalidValuesError('invalid number of calls');
    if (user !== undefined && !UserId.is(user)) throw new InvalidValuesError('a UserId is required');
    if (user !== undefined && limits.userDailyCap === 0) return 'caller_cap';
    if (calls > limits.hourlyBudget) return 'budget';
    const now = this.#now();
    const nowSeconds = toEpochSeconds(now);
    const hourStart = new Date(`${utcOf(now).slice(0, 13)}:00:00.000Z`);
    const day = utcOf(now).slice(0, 10);
    type Items = NonNullable<TransactWriteCommandInput['TransactItems']>;
    const items: Items = [
      {
        Update: {
          TableName: this.#table,
          Key: coffeeDbHourBudgetKey(now),
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
          ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
          ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
          ExpressionAttributeValues: {
            ':type': ITEM.budget,
            ':expires': toEpochSeconds(hourStart) + COFFEEDB_BUDGET_TTL_SECONDS,
            ':n': calls,
            ':room': limits.hourlyBudget - calls,
          },
        },
      },
      {
        ConditionCheck: {
          TableName: this.#table,
          Key: coffeeDbPauseKey(),
          ConditionExpression: 'attribute_not_exists(pk) OR until_ms <= :now',
          ExpressionAttributeValues: { ':now': now.getTime() },
        },
      },
    ];
    if (user !== undefined) {
      items.push(
        {
          Update: {
            TableName: this.#table,
            Key: coffeeDbLookupCounterKey(user, day),
            UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
            ConditionExpression: 'attribute_not_exists(#count) OR #count < :cap',
            ExpressionAttributeNames: { '#type': 'type', '#count': 'lookups' },
            ExpressionAttributeValues: {
              ':type': ITEM.lookups,
              ':expires': toEpochSeconds(new Date(`${day}T00:00:00.000Z`)) + COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS,
              ':one': 1,
              ':cap': limits.userDailyCap,
            },
          },
        },
        {
          ConditionCheck: {
            TableName: this.#table,
            Key: tombstoneKey(user),
            ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
            ExpressionAttributeValues: { ':now': nowSeconds },
          },
        },
      );
    }
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: items }));
      return 'reserved';
    } catch (error) {
      const failed = cancelledAt(error);
      if (failed === undefined) throw error;
      if (failed.has(3)) throw new AccountDeletedError('the account is deleted', { cause: error });
      if (failed.has(2)) return 'caller_cap';
      if (failed.has(1)) return 'paused';
      if (failed.has(0)) return 'budget';
      throw error;
    }
  }

  /** Starts or extends the pause after a 429, until `untilMs`; a pause that already lasts longer is kept. */
  public async pauseUntil(untilMs: number): Promise<void> {
    if (!Number.isSafeInteger(untilMs) || untilMs < 0) throw new InvalidValuesError('invalid pause');
    try {
      await this.#client.send(
        new PutCommand({
          TableName: this.#table,
          Item: { ...coffeeDbPauseKey(), type: ITEM.pause, until_ms: untilMs, expires_at: Math.ceil(untilMs / 1000) + 60 },
          ConditionExpression: 'attribute_not_exists(pk) OR until_ms < :until',
          ExpressionAttributeValues: { ':until': untilMs },
        }),
      );
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  // ---- plumbing ----

  async #get(key: Key): Promise<Record<string, unknown> | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key }));
    return result.Item;
  }

  #fresh(expiresAt: number): boolean {
    return expiresAt > toEpochSeconds(this.#now());
  }

  /** A cache item that is live and decodes; anything else (none, expired, corrupt) is a miss. */
  #cacheOf<T>(item: Record<string, unknown> | undefined, value: z.ZodType<T>): CachedLookup<T> | undefined {
    const parsed = cacheItem.safeParse(item);
    if (!parsed.success || !this.#fresh(parsed.data.expires_at)) return undefined;
    if (parsed.data.result === 'not_found') return { kind: 'not_found' };
    const decoded = value.safeParse(parsed.data.value);
    return decoded.success ? { kind: 'ok', value: decoded.data } : undefined;
  }

  #roasterSlugOf(item: Record<string, unknown> | undefined): string | undefined {
    const parsed = roasterRefItem.safeParse(item);
    return parsed.success && this.#fresh(parsed.data.expires_at) ? parsed.data.slug : undefined;
  }

  async #putCache(key: Key, result: CachedLookup<unknown>, fetchedAt: Date, neverShorten = false): Promise<void> {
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
      await this.#client.send(new PutCommand({ TableName: this.#table, Item: item }));
      return;
    }
    try {
      await this.#client.send(
        new PutCommand({
          TableName: this.#table,
          Item: item,
          ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :expires',
          ExpressionAttributeValues: { ':expires': item.expires_at },
        }),
      );
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }
}
