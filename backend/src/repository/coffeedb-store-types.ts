// Public types and constants of the CoffeeDB store, and the item names it writes (split out of coffeedb-store.ts, M19-T37). coffeedb-store.ts re-exports the public ones.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { COFFEEDB_UUID, COFFEE_NAME_MAX_CODE_POINTS, ROASTER_SLUG } from '../coffeedb/schemas.ts';
import type { CoffeeDbCoffee } from '../coffeedb/schemas.ts';
import { IdSchema } from '../generated/contract.ts';
import { InvalidValuesError } from './errors.ts';
import { coffeeDbCoffeeKeptKey, utcOf } from './keys.ts';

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
export const REF_WRITE_CONCURRENCY = 25;

export const SOURCE = 'coffeedb';
export const ITEM = { cache: 'CDB_CACHE', ref: 'CDB_REF', kept: 'CDB_KEPT', build: 'CDB_BUILD', budget: 'CDB_BUDGET', pause: 'CDB_PAUSE', lookups: 'CDB_LOOKUPS', picture: 'CDB_PICTURE', pictureDaily: 'PICTURE_DAILY', lookReportDaily: 'LOOK_REPORT_DAILY', daily: 'CDB_DAILY', job: 'CDB_JOB', highlightFlag: 'CDB_HIGHLIGHT', highlightList: 'CDB_HIGHLIGHT_LIST', highlightDay: 'CDB_HIGHLIGHT_DAY', dailyLook: 'CDB_DAILY_LOOK' } as const;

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
export const SECONDS_PER_DAY = 24 * 60 * 60;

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

/** A picture's address and until when its record's 24-hour cache holds it (M7-T93). */
export interface StoredPicture {
  readonly imageUrl: string;
  /** Epoch milliseconds; a copy is never served from this moment on. */
  readonly expiresAtMs: number;
}

/** The picture service's part of the store (M7-T93): the way back and the caller's daily picture cap. */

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

export function keptName(name: string): string {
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

/** A source identifier of the right form; the value is never echoed. */
export function checked(pattern: RegExp, value: string): string {
  if (!pattern.test(value)) throw new InvalidValuesError('invalid CoffeeDB source id');
  return value;
}
