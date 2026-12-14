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
// The class is the public type; each method delegates to the function of its family (coffeedb-store-<family>.ts, M19-T37).
import type { UserId } from '../auth/user-id.ts';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbPoolLot, CoffeeDbRoaster } from '../coffeedb/schemas.ts';
import { claimCountriesBuild, failCountriesBuild, hasLiveCoffeeRef, readCoffee, readCountries, readRoaster, readRoasterCoffees, readRoasterPage, releaseCountriesBuild, writeCoffee, writeCountries, writeRoaster, writeRoasterCoffees, writeRoasterPage } from './coffeedb-store-cache.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { readDailyLook, readDailyPick, readDailyPool, writeDailyLook, writeDailyPick, writeDailyPool } from './coffeedb-store-daily.ts';
import { deletePhoneGoodFlags, deletePreparedList, listHighlightFlags, readHighlightFlag, readPreparedList, readPreparedScopes, replacePreparedList, setHighlightCountry, setHighlightQuality, setPreparedScopes, writePreparedList } from './coffeedb-store-highlight.ts';
import { pauseUntil, reserve, reserveJob, reserveJobPicture } from './coffeedb-store-limits.ts';
import { readPicture, releaseLookReport, reserveLookReport, reservePicture } from './coffeedb-store-pictures.ts';
import { readKeptCoffee, renameKeptCoffee, writeRefs } from './coffeedb-store-refs.ts';
import type { CachedLookup, CachedPage, CoffeeDbLimits, CoffeeDbRef, CoffeeDbStoreOptions, CountriesBuildClaim, DailyLookCache, DailyPickEntry, HighlightFlag, HighlightFlagSource, HighlightQuality, HighlightSource, JobReservation, KeptCoffee, Reservation, StoredCoffee, StoredPicture, StoredRoaster } from './coffeedb-store-types.ts';
import { InvalidValuesError } from './errors.ts';

// The public surface of this module, as before the split (M19-T37).
export type { CachedLookup, CachedPage, CoffeeDbLimits, CoffeeDbRef, CoffeeDbStoreOptions, CountriesBuildClaim, DailyLookCache, DailyLookEntry, DailyPickEntry, HighlightFlag, HighlightFlagSource, HighlightQuality, HighlightSource, JobReservation, KeptCoffee, Reservation, StoredCoffee, StoredPicture, StoredRoaster } from './coffeedb-store-types.ts';
export { COFFEEDB_BUDGET_TTL_SECONDS, COFFEEDB_CACHE_TTL_SECONDS, COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS, COFFEEDB_NOT_FOUND_TTL_SECONDS, COFFEEDB_REF_TTL_SECONDS, DAILY_EMPTY_PICK_TTL_SECONDS, DAILY_LOOK_MAX, DAILY_PICK_ATTRIBUTES, HIGHLIGHT_FLAG_ATTRIBUTES, KEPT_COFFEE_ATTRIBUTES, keptCoffeeItem } from './coffeedb-store-types.ts';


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

/** The picture service's part of the store (M7-T93): the way back and the caller's daily picture cap. */
export type PictureStore = Pick<CoffeeDbStore, 'readPicture' | 'reservePicture'>;

export class CoffeeDbStore {
  readonly #ctx: StoreContext;

  public constructor(options: CoffeeDbStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#ctx = { client: options.client, table: options.tableName, now: options.now ?? (() => new Date()) };
  }

  // ---- cache (coffeedb-store-cache.ts) ----

  public readCountries(): Promise<CachedLookup<readonly CoffeeDbCountry[]> | undefined> {
    return readCountries(this.#ctx);
  }

  public writeCountries(countries: readonly CoffeeDbCountry[], fetchedAt: Date): Promise<void> {
    return writeCountries(this.#ctx, countries, fetchedAt);
  }

  public claimCountriesBuild(holdMs: number): Promise<CountriesBuildClaim> {
    return claimCountriesBuild(this.#ctx, holdMs);
  }

  public releaseCountriesBuild(buildId: string): Promise<void> {
    return releaseCountriesBuild(this.#ctx, buildId);
  }

  public failCountriesBuild(buildId: string, holdMs: number): Promise<void> {
    return failCountriesBuild(this.#ctx, buildId, holdMs);
  }

  public readRoasterPage(countryCode: string, offset: number): Promise<CachedLookup<CachedPage<CoffeeDbRoaster>> | undefined> {
    return readRoasterPage(this.#ctx, countryCode, offset);
  }

  public writeRoasterPage(countryCode: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbRoaster>>, fetchedAt: Date): Promise<void> {
    return writeRoasterPage(this.#ctx, countryCode, offset, result, fetchedAt);
  }

  public readRoaster(roasterId: string): Promise<StoredRoaster<CoffeeDbRoaster>> {
    return readRoaster(this.#ctx, roasterId);
  }

  public writeRoaster(roasterId: string, result: CachedLookup<CoffeeDbRoaster>, fetchedAt: Date): Promise<void> {
    return writeRoaster(this.#ctx, roasterId, result, fetchedAt);
  }

  public readRoasterCoffees(roasterId: string, offset: number): Promise<StoredRoaster<CachedPage<CoffeeDbCoffee>>> {
    return readRoasterCoffees(this.#ctx, roasterId, offset);
  }

  public writeRoasterCoffees(roasterId: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbCoffee>>, fetchedAt: Date): Promise<void> {
    return writeRoasterCoffees(this.#ctx, roasterId, offset, result, fetchedAt);
  }

  public readCoffee(catalogueCoffeeId: string): Promise<StoredCoffee> {
    return readCoffee(this.#ctx, catalogueCoffeeId);
  }

  public hasLiveCoffeeRef(catalogueCoffeeId: string): Promise<boolean> {
    return hasLiveCoffeeRef(this.#ctx, catalogueCoffeeId);
  }

  public writeCoffee(catalogueCoffeeId: string, result: CachedLookup<CoffeeDbCoffee>, fetchedAt: Date, options?: { readonly neverShorten?: boolean }): Promise<void> {
    return writeCoffee(this.#ctx, catalogueCoffeeId, result, fetchedAt, options);
  }


  // ---- refs (coffeedb-store-refs.ts) ----

  public readKeptCoffee(catalogueCoffeeId: string): Promise<KeptCoffee | undefined> {
    return readKeptCoffee(this.#ctx, catalogueCoffeeId);
  }

  public renameKeptCoffee(kept: KeptCoffee, name: string): Promise<void> {
    return renameKeptCoffee(this.#ctx, kept, name);
  }

  public writeRefs(refs: readonly CoffeeDbRef[], listedAt: Date): Promise<void> {
    return writeRefs(this.#ctx, refs, listedAt);
  }


  // ---- pictures (coffeedb-store-pictures.ts) ----

  public readPicture(imageId: string): Promise<StoredPicture | undefined> {
    return readPicture(this.#ctx, imageId);
  }

  public reservePicture(user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
    return reservePicture(this.#ctx, user, cap);
  }

  public reserveLookReport(user: UserId, cap: number): Promise<'reserved' | 'caller_cap'> {
    return reserveLookReport(this.#ctx, user, cap);
  }

  public releaseLookReport(user: UserId): Promise<void> {
    return releaseLookReport(this.#ctx, user);
  }


  // ---- daily (coffeedb-store-daily.ts) ----

  public readDailyPool(date: string, offset: number): Promise<(CachedLookup<CachedPage<CoffeeDbPoolLot>> & { readonly fetchedAt: Date }) | undefined> {
    return readDailyPool(this.#ctx, date, offset);
  }

  public writeDailyPool(date: string, offset: number, result: CachedLookup<CachedPage<CoffeeDbPoolLot>>, fetchedAt: Date): Promise<void> {
    return writeDailyPool(this.#ctx, date, offset, result, fetchedAt);
  }

  public readDailyLook(date: string): Promise<DailyLookCache | undefined> {
    return readDailyLook(this.#ctx, date);
  }

  public writeDailyLook(date: string, value: DailyLookCache): Promise<void> {
    return writeDailyLook(this.#ctx, date, value);
  }

  public readDailyPick(country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
    return readDailyPick(this.#ctx, country, date);
  }

  public writeDailyPick(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
    return writeDailyPick(this.#ctx, country, date, entries, builtAt);
  }


  // ---- highlight (coffeedb-store-highlight.ts) ----

  public readPreparedList(country: string, date: string): Promise<readonly DailyPickEntry[] | undefined> {
    return readPreparedList(this.#ctx, country, date);
  }

  public writePreparedList(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<'written' | 'exists'> {
    return writePreparedList(this.#ctx, country, date, entries, builtAt);
  }

  public readPreparedScopes(date: string): Promise<readonly string[] | undefined> {
    return readPreparedScopes(this.#ctx, date);
  }

  public setPreparedScopes(date: string, scopes: readonly string[]): Promise<void> {
    return setPreparedScopes(this.#ctx, date, scopes);
  }

  public deletePreparedList(scope: string, date: string): Promise<void> {
    return deletePreparedList(this.#ctx, scope, date);
  }

  public replacePreparedList(country: string, date: string, entries: readonly DailyPickEntry[], builtAt: Date): Promise<void> {
    return replacePreparedList(this.#ctx, country, date, entries, builtAt);
  }

  public readHighlightFlag(catalogueCoffeeId: string): Promise<HighlightFlag | undefined> {
    return readHighlightFlag(this.#ctx, catalogueCoffeeId);
  }

  public listHighlightFlags(): Promise<readonly HighlightFlag[]> {
    return listHighlightFlags(this.#ctx);
  }

  public deletePhoneGoodFlags(): Promise<number> {
    return deletePhoneGoodFlags(this.#ctx);
  }

  public setHighlightQuality(
    catalogueCoffeeId: string,
    quality: HighlightQuality,
    source: HighlightSource | undefined,
    at: Date,
    by: HighlightFlagSource = 'operator',
  ): Promise<HighlightFlag | undefined> {
    return setHighlightQuality(this.#ctx, catalogueCoffeeId, quality, source, at, by);
  }

  public setHighlightCountry(catalogueCoffeeId: string, countryCode: string): Promise<void> {
    return setHighlightCountry(this.#ctx, catalogueCoffeeId, countryCode);
  }


  // ---- limits (coffeedb-store-limits.ts) ----

  public reserveJob(calls: number, limits: CoffeeDbLimits, jobCap: number): Promise<JobReservation> {
    return reserveJob(this.#ctx, calls, limits, jobCap);
  }

  public reserveJobPicture(cap: number): Promise<'reserved' | 'job_cap'> {
    return reserveJobPicture(this.#ctx, cap);
  }

  public reserve(user: UserId | undefined, calls: number, limits: CoffeeDbLimits): Promise<Reservation> {
    return reserve(this.#ctx, user, calls, limits);
  }

  public pauseUntil(untilMs: number): Promise<void> {
    return pauseUntil(this.#ctx, untilMs);
  }
}
