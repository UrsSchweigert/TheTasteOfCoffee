// The CoffeeDB lookup service (ADR 0067 points 2, 4 and 6 and its
// addendum of 2026-12-06; ADR 0053 point 4; ADR 0013). The only caller of the
// client (client.ts); the pick-flow routes, the bean create
// and the bean reads use this and nothing below it.
//
// Every lookup answers one of five results, never throws for CoffeeDB:
// - ok: the record or page, from the 24-hour cache or a live call;
// - not_found: our id is unknown or no longer known (no call made), or the
//   source answered 404 (cached for at most 1 h);
// - not_available: lookups are off (the switch is not exactly `on`, cannot be
//   read, or there is no usable key). No source call; with the switch off the
//   key is not even read;
// - not_reachable: the source is down, slow, over its limit (429, which
//   starts the pause), refused the key, or our shared hourly budget is spent
//   or the pause is in force;
// - caller_cap: the caller's lookups of the UTC day are used up.
// Table failures and a deleted account (AccountDeletedError) are thrown as
// everywhere else in the API; a reservation that raced another on the same
// counter (nothing counted, no call made) is not_reachable.
//
// Order of a lookup: the switch (and the key), the cache, the way back from
// our id, the limits, then one source call. Only what was asked is fetched:
// no next page, no other record. A failed call caches nothing. No retry, no
// sleep. One log line per source call, with fixed keys and counts only (no
// user id, no name, no text, no URL, no key).
//
// The countries that have roasters are built from the countries call and one
// probe per country (the addendum): the probes are made in parallel groups,
// each group reserved against the shared budget before it is sent; the
// caller's day counts the request once. A country whose probe fails is left
// out until the list is built again; when a 429 stops the build, or more than
// a quarter of the probes fail or are not made in time, nothing is cached and
// the answer is not_reachable. Only one build runs at a time (a claim in the
// table, held at most COUNTRIES_BUILD_HOLD_MS): a caller that finds a build
// running answers not_reachable with no call. A failed build is remembered
// for COUNTRIES_BUILD_RETRY_MS, in which no build starts and callers answer
// not_reachable, so neither parallel callers nor retries can spend more than
// one build's calls (ADR bound: a quarter of one hour's budget).
//
// The roaster's description (ADR 0076) is asked for and handed out
// only by `coffee(user, id, { description: true })` and by the daily source's
// `coffee(entry, { description: true })` (which only looks whether there is one),
// while the descriptions switch is on; it is kept in that coffee's cache item and nowhere else. A live
// item written without it (written while the switch was off, or by
// another reader of the coffee) is read once more from the source, counted like
// any lookup; if that cannot be done, the cached coffee is answered without it.
//
// The way back of a listing is written before the page is cached, so a page
// is never served from the cache with ids that cannot be followed.
import type { SSMClient } from '@aws-sdk/client-ssm';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import type { FlavourCategory } from '../generated/contract.ts';
import type { CachedLookup, CachedPage, CoffeeDbLimits, CoffeeDbRef, CoffeeDbStore, JobReservation, Reservation } from '../repository/coffeedb-store.ts';
import { WriteConflictError } from '../repository/errors.ts';
import { LIST_RESULT_LIMIT, PAGE_LIMIT, createCoffeeDbClient } from './client.ts';
import type { CoffeeDbClient, CoffeeDbResult, Fetch } from './client.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbConfigurationError, CoffeeDbRequestError } from './errors.ts';
import { catalogueCoffeeId, coffeeCoffeeDbUrl, countryCodeOfId, countryId, pictureId, roasterCoffeeDbUrl, roasterId } from './ids.ts';
import { COFFEEDB_KEY_PARAMETER_ENV, coffeeDbKeyFromParameterStore } from './key.ts';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbPoolLot, CoffeeDbRoaster } from './schemas.ts';
import { COFFEEDB_SWITCH_PARAMETER_ENV, DESCRIPTIONS_SWITCH_PARAMETER_ENV, coffeeDbSwitch, descriptionsSwitch } from './switch.ts';

/**
 * Lists are read from the source in fixed pages of SOURCE_PAGE at offsets 0,
 * SOURCE_PAGE, ... up to MAX_LIST_POSITION - SOURCE_PAGE (800), and cached per
 * page (ADR 0070 points 1.4 and 3.4). The API cuts its own pages from them.
 */
export const SOURCE_PAGE = PAGE_LIMIT;
export const MAX_LIST_POSITION = LIST_RESULT_LIMIT;
/** The limits of the addendum: 800 source calls per UTC clock hour per stage, 100 lookups per caller and UTC day. */
export const DEFAULT_LIMITS: CoffeeDbLimits = { hourlyBudget: 800, userDailyCap: 100 };
/** The env name of the shared hourly budget (ADR 0093 point 14): a stage setting, set by the infrastructure. */
export const COFFEEDB_HOURLY_BUDGET_ENV = 'COFFEEDB_HOURLY_BUDGET';
/** The bounds of the setting: 1 to 9,000 source calls per UTC hour. */
export const MIN_HOURLY_BUDGET = 1;
export const MAX_HOURLY_BUDGET = 9000;

/**
 * COFFEEDB_HOURLY_BUDGET: a plain decimal integer MIN_HOURLY_BUDGET..MAX_HOURLY_BUDGET. Unset, or anything else (empty, a
 * sign, a fraction, an exponent, spaces inside, out of range), is DEFAULT_LIMITS.hourlyBudget (800): a bad value never
 * widens the budget and never stops the lookups.
 */
export function hourlyBudgetFromEnv(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LIMITS.hourlyBudget;
  const trimmed = value.trim();
  if (!/^[1-9][0-9]{0,3}$/.test(trimmed)) return DEFAULT_LIMITS.hourlyBudget;
  const budget = Number(trimmed);
  return budget >= MIN_HOURLY_BUDGET && budget <= MAX_HOURLY_BUDGET ? budget : DEFAULT_LIMITS.hourlyBudget;
}

/** A failed key read is remembered this long before the key is read again (as ADR 0013). */
export const KEY_RETRY_MS = 60_000;
/** The pause after a 429 without a usable `Retry-After`, and its bounds. */
export const DEFAULT_PAUSE_MS = 60_000;
export const MAX_PAUSE_MS = 24 * 60 * 60 * 1000;
/** Probes sent together, each group reserved at once. */
export const PROBE_GROUP_SIZE = 20;
/** No probe group is started later than this after the request began (the API function has 10 s, a probe at most 3 s). */
export const COUNTRIES_BUILD_MS = 5_000;
/** How long a claim of the countries build holds at most (it is released when the build ends; this covers a function that died mid-build). */
export const COUNTRIES_BUILD_HOLD_MS = 60_000;
/** How long a failed countries build is remembered: no new build, and not_reachable, until then. */
export const COUNTRIES_BUILD_RETRY_MS = 5 * 60_000;

export type LookupResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_available' }
  | { readonly kind: 'not_reachable' }
  | { readonly kind: 'caller_cap' };

export interface LookupPage<T> {
  readonly items: readonly T[];
  /** Whether the source has more after this page. */
  readonly hasMore: boolean;
}

/** A country that has roasters. */
export interface LookupCountry {
  readonly countryId: string;
  /** Lower case; for the contract's `country_code` and the server's own English name. */
  readonly countryCode: string;
  /** The source's name of the country (untrusted text, cleaned; never logged). */
  readonly sourceName: string;
}

/** A roaster as a list shows it. Text is untrusted, cleaned and never logged. */
export interface LookupRoasterSummary {
  readonly roasterId: string;
  readonly name: string;
  readonly city: string | undefined;
  readonly coffeedbUrl: string;
  /** The stored record's website, untrusted text (never logged); the API keeps it only if it is https. */
  readonly website?: string | undefined;
}

/** One roaster, with what the one-roaster read adds. */
export interface LookupRoaster extends LookupRoasterSummary {
  readonly website: string | undefined;
  /** Both or neither. */
  readonly countryCode: string | undefined;
  readonly countryId: string | undefined;
}

/** A coffee. Text is untrusted, cleaned and never logged. */
export interface LookupCoffee {
  readonly catalogueCoffeeId: string;
  readonly name: string;
  readonly available: boolean;
  readonly archived: boolean;
  /** The source's values for the mappings of contracts/mappings/coffeedb, unmapped. */
  readonly originCountryCode: string | undefined;
  readonly varietyId: string | undefined;
  readonly processId: string | undefined;
  readonly roastLevel: string | undefined;
  /** The roaster's declared flavour categories: ids only, absent when none maps. */
  readonly flavourCategories?: readonly FlavourCategory[];
  readonly coffeedbUrl: string;
  /** Our id of the coffee's picture (contract `image_id`), derived from its checked address; undefined without a usable address. The address is not part of this value. */
  readonly imageId: string | undefined;
  /** Our id of the coffee's roaster; undefined when the source names none. */
  readonly roasterId: string | undefined;
  /** The roaster's description as plain text; present only on `coffee` asked with `description` while its switch is on. Untrusted, never logged, never stored by a caller. */
  readonly description?: string;
  /** CoffeeDB's identifiers, for the kept record of a saved coffee only. Never part of a response or a log. */
  readonly source: { readonly coffeeId: string; readonly roasterSlug: string | undefined };
}

/**
 * The user is taken from the token by the caller and used for the day cap
 * only; it is never sent to CoffeeDB. The two lists are read in fixed source
 * pages of SOURCE_PAGE (200) at offsets 0 to 800 (anything else is RangeError);
 * the caller cuts its own pages of any limit from them.
 */
export interface CoffeeDbLookup {
  /** The countries that have roasters (cached 24 h; built on a cold cache). */
  roasterCountries(user: UserId): Promise<LookupResult<readonly LookupCountry[]>>;
  /**
   * The source page of 200 roasters of a country at `offset` (0, 200, 400, 600
   * or 800, else RangeError), A to Z as the source sorts them. not_found for an
   * id that names no country.
   */
  roastersOfCountry(user: UserId, countryId: string, offset: number): Promise<LookupResult<LookupPage<LookupRoasterSummary>>>;
  /**
   * The source page of 200 coffees a roaster offers at `offset` (0, 200, 400,
   * 600 or 800, else RangeError), asked with `available=true`, in the source's
   * order. The caller drops what still arrives archived or not available, and
   * sorts.
   */
  offeredCoffeesOfRoaster(user: UserId, roasterId: string, offset: number): Promise<LookupResult<LookupPage<LookupCoffee>>>;
  /** One coffee, by our id: known from a listing in the last 24 h or from a kept record. `description` asks for the roaster's text too (the coffee page only). */
  coffee(user: UserId, catalogueCoffeeId: string, options?: { readonly description?: boolean }): Promise<LookupResult<LookupCoffee>>;
  /** One roaster, by our id: known from a listing or a coffee read in the last 24 h. */
  roaster(user: UserId, roasterId: string): Promise<LookupResult<LookupRoaster>>;
}

export type LookupStore = Pick<
  CoffeeDbStore,
  | 'readCountries'
  | 'writeCountries'
  | 'readRoasterPage'
  | 'writeRoasterPage'
  | 'readRoaster'
  | 'writeRoaster'
  | 'readRoasterCoffees'
  | 'writeRoasterCoffees'
  | 'readCoffee'
  | 'writeCoffee'
  | 'writeRefs'
  | 'readPicture'
  | 'reserve'
  | 'pauseUntil'
  | 'claimCountriesBuild'
  | 'releaseCountriesBuild'
  | 'failCountriesBuild'
>;

/**
 * The part of the store the "New today" job uses (ADR 0073). Kept
 * apart from LookupStore: the pick-flow routes do not need it.
 */
export type DailyStore = Pick<
  CoffeeDbStore,
  | 'readDailyPool'
  | 'writeDailyPool'
  | 'reserveJob'
  | 'readCoffee'
  | 'writeCoffee'
  | 'writeRefs'
  | 'readPicture'
  | 'readRoaster'
  | 'writeRoaster'
  | 'hasLiveCoffeeRef'
>;

/** The "New today" job's own source calls per UTC day (ADR 0073 point 3.6): not a caller's 100, and on top of the shared hourly budget. */
export const DAILY_JOB_CALL_CAP = 10;
/** The env name of the job's cap (ADR 0095 addendum): dev only sets it (40); unset or invalid is DAILY_JOB_CALL_CAP. */
export const DAILY_JOB_CALL_CAP_ENV = 'DAILY_JOB_CALL_CAP';
/** The largest cap accepted: the shared hourly budget (DEFAULT_LIMITS.hourlyBudget), above which a cap means nothing. */
export const MAX_DAILY_JOB_CALL_CAP = 800;

/** DAILY_JOB_CALL_CAP: a plain decimal 1..MAX_DAILY_JOB_CALL_CAP; missing or invalid is undefined (the default of 10 applies). */
export function dailyJobCallCapFromEnv(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!/^[1-9][0-9]{0,2}$/.test(trimmed)) return undefined;
  const cap = Number(trimmed);
  return cap <= MAX_DAILY_JOB_CALL_CAP ? cap : undefined;
}

export type JobResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_available' }
  | { readonly kind: 'not_reachable' };

/**
 * A lot of the newest-offered list, as the pick sees it: ids, the roaster's
 * country, the release time and the id of its picture. No name and no address. `source` is the parsed record, only for seeding the 24-hour
 * cache with the picked coffees (seed); the pick never reads text from it.
 */
export interface DailyLot {
  readonly catalogueCoffeeId: string;
  /** CoffeeDB's UUID. Never part of a response or a log. */
  readonly coffeeId: string;
  /** The roaster's slug. Never part of a response or a log. */
  readonly roasterSlug: string;
  /** Lower case; undefined when the lot did not carry its roaster's country. */
  readonly roasterCountryCode: string | undefined;
  readonly releasedAtMs: number | undefined;
  readonly offered: boolean;
  /** Our id of the lot's picture (ADR 0072); undefined when it has none or the address does not pass the check. */
  readonly imageId: string | undefined;
  /** When the page this lot was read from was fetched: everything seeded from the lot lives at most 24 h from then (ADR 0067). */
  readonly fetchedAt: Date;
  readonly source: CoffeeDbPoolLot;
}

/** What the "New today" service asks of CoffeeDB; every call is the job's, never a user's. */
export interface DailySource {
  /** The lookup switch and the key (as every lookup); false means no source call at all. */
  available(): Promise<boolean>;
  /** One source page of 200 of the newest offered lots (`offset` 0, 200 or 400); cached 24 h per day and page. */
  newestOfferedLots(date: string, offset: number): Promise<JobResult<LookupPage<DailyLot>>>;
  /** Writes the picked coffees' ways back and 24-hour cache items from the lots that were just read, so showing them costs no call. Returns the lots it wrote (a lot whose page has run out is not written, and is not returned); a lot already cached and live is not written again and is returned. */
  seed(lots: readonly DailyLot[]): Promise<readonly DailyLot[]>;
  /**
   * A picked coffee: from the 24-hour cache, else one `GET coffee-lot` by its UUID. not_found when CoffeeDB no longer has it.
   * With `description` asked while the descriptions switch is on, the answer carries the roaster's description when the record has one
   * (the caller only looks whether there is one; it never reaches a response or a log). A coffee cached without a description state is
   * read once more; one cached as having none (`null`) is not. With the switch off no described read is made and the answer has none.
   */
  coffee(
    entry: { readonly catalogueCoffeeId: string; readonly coffeeId: string; readonly roasterSlug: string },
    asked?: { readonly description?: boolean },
  ): Promise<JobResult<LookupCoffee>>;
  /** Whether the descriptions switch is on; one that cannot be read is off. Never throws. */
  descriptionsOn(): Promise<boolean>;
  /** The roaster of a picked coffee: from the cache, else one `GET roaster` by its slug. */
  roaster(roasterSlug: string): Promise<JobResult<LookupRoaster>>;
}

export type CoffeeDbLookupWithDaily = CoffeeDbLookup & {
  readonly daily: DailySource;
  /** Whether the CoffeeDB switch is on (the same reader the lookups use). Never throws a switch read: unreadable is off. */
  readonly switchIsOn: () => Promise<boolean>;
};

/** The source calls, as named in the log. */
export type SourceCall = 'countries' | 'probe' | 'roasters' | 'coffees' | 'coffee' | 'roaster' | 'lots';

/** The one log line per source call: fixed keys, counts and fixed words only. */
export interface LookupLogLine {
  readonly operation: 'coffeedb-lookup';
  readonly call: SourceCall;
  /** ok, not_found, rate_limited, access_withdrawn, configuration, or a CoffeeDbFailureReason. */
  readonly outcome: string;
  /** `X-RateLimit-Remaining` of the answer; null when there was none. */
  readonly quota_left: number | null;
  readonly duration_ms: number;
}

export interface CoffeeDbLookupOptions {
  readonly store: LookupStore;
  /** True while the switch is on (switch.ts). */
  readonly switchOn: () => Promise<boolean>;
  /** True while the descriptions switch is on (switch.ts); absent means off. */
  readonly descriptionsOn?: () => Promise<boolean>;
  /** The key loader (key.ts); read only while the switch is on. */
  readonly apiKey: () => Promise<string>;
  /** The HTTP client; tests pass a fake. Default: Node's global fetch. */
  readonly fetch?: Fetch;
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
  readonly log?: (line: LookupLogLine) => void;
  readonly limits?: CoffeeDbLimits;
  /** Per source call; default the client's 3 s. */
  readonly timeoutMs?: number;
  /** The store of the "New today" job; without it that job answers not_available. */
  readonly daily?: DailyStore;
  /** The job's cap of source calls a day (DAILY_JOB_CALL_CAP); absent: DAILY_JOB_CALL_CAP (10). */
  readonly dailyJobCallCap?: number;
}

type Fetched<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'not_found' } | { readonly kind: 'not_reachable' } | { readonly kind: 'caller_cap' };

const NOT_FOUND = { kind: 'not_found' } as const;
const NOT_AVAILABLE = { kind: 'not_available' } as const;
const NOT_REACHABLE = { kind: 'not_reachable' } as const;
const CALLER_CAP = { kind: 'caller_cap' } as const;

function defaultLog(line: LookupLogLine): void {
  console.log(JSON.stringify(line));
}

function checkOffset(offset: number): void {
  if (!Number.isInteger(offset) || offset < 0 || offset % SOURCE_PAGE !== 0 || offset + SOURCE_PAGE > MAX_LIST_POSITION) {
    throw new RangeError('invalid page position');
  }
}

function outcomeOf(error: unknown): string {
  if (error instanceof CoffeeDbRequestError) return error.reason;
  if (error instanceof CoffeeDbAccessWithdrawnError) return 'access_withdrawn';
  if (error instanceof CoffeeDbConfigurationError) return 'configuration';
  return 'error';
}

function pauseMs(retryAfterSeconds: number | undefined): number {
  const wanted = retryAfterSeconds === undefined ? DEFAULT_PAUSE_MS : retryAfterSeconds * 1000;
  return Math.min(MAX_PAUSE_MS, Math.max(1000, wanted));
}

function roasterSummaryOf(roaster: CoffeeDbRoaster): LookupRoasterSummary {
  return { roasterId: roasterId(roaster.slug), name: roaster.name, city: roaster.city, coffeedbUrl: roasterCoffeeDbUrl(roaster.slug), website: roaster.website };
}

function roasterOf(roaster: CoffeeDbRoaster): LookupRoaster {
  const code = roaster.countryCode;
  return { ...roasterSummaryOf(roaster), website: roaster.website, countryCode: code, countryId: code === undefined ? undefined : countryId(code) };
}

function coffeeOf(coffee: CoffeeDbCoffee): LookupCoffee {
  const slug = coffee.roasterSlug;
  return {
    catalogueCoffeeId: catalogueCoffeeId(coffee.id),
    name: coffee.name,
    available: coffee.available,
    archived: coffee.archived,
    originCountryCode: coffee.countryCode,
    varietyId: coffee.varietyId,
    processId: coffee.processId,
    roastLevel: coffee.roastLevel,
    ...(coffee.flavourCategories === undefined ? {} : { flavourCategories: coffee.flavourCategories }),
    coffeedbUrl: coffeeCoffeeDbUrl(coffee.id),
    imageId: coffee.imageUrl === undefined ? undefined : pictureId(coffee.imageUrl),
    roasterId: slug === undefined ? undefined : roasterId(slug),
    source: { coffeeId: coffee.id, roasterSlug: slug },
  };
}

/** The picture id of a coffee's address, if it has one (as coffeeOf maps it). */
const imageIdOf = (coffee: CoffeeDbCoffee): string | undefined => (coffee.imageUrl === undefined ? undefined : pictureId(coffee.imageUrl));

/**
 * Whether a coffee's picture can still be fetched: it has none, or its record of the 24-hour cache is live. A record that is
 * missing or expired makes the picture id of the cached coffee dead (GET /catalogue_pictures answers unknown).
 */
async function pictureLive(store: Pick<CoffeeDbStore, 'readPicture'>, imageId: string | undefined): Promise<boolean> {
  return imageId === undefined || (await store.readPicture(imageId)) !== undefined;
}

/** The coffee without its picture: the answer of a cached coffee whose picture cannot be read again now. */
const withoutPicture = (coffee: CoffeeDbCoffee): CoffeeDbCoffee => ({ ...coffee, imageUrl: undefined });

/** The way back of every picture the coffees name: written with the records, whatever the pictures switch says. */
function pictureRefsOf(coffees: readonly CoffeeDbCoffee[]): CoffeeDbRef[] {
  return coffees.flatMap((coffee): CoffeeDbRef[] =>
    coffee.imageUrl === undefined ? [] : [{ kind: 'picture', imageId: pictureId(coffee.imageUrl), imageUrl: coffee.imageUrl }],
  );
}

/** The coffee with the roaster's description, if the record has one: only for the caller that asked while the switch is on. */
function describedCoffeeOf(coffee: CoffeeDbCoffee): LookupCoffee {
  const description = coffee.description;
  return { ...coffeeOf(coffee), ...(typeof description === 'string' ? { description } : {}) };
}

function countryOf(country: CoffeeDbCountry): LookupCountry {
  return { countryId: countryId(country.code), countryCode: country.code, sourceName: country.name };
}

function fromCache<S, T>(cached: CachedLookup<S>, map: (value: S) => T): LookupResult<T> {
  return cached.kind === 'ok' ? { kind: 'ok', value: map(cached.value) } : NOT_FOUND;
}

function jobFromCache<S, T>(cached: CachedLookup<S>, map: (value: S) => T): JobResult<T> {
  return cached.kind === 'ok' ? { kind: 'ok', value: map(cached.value) } : NOT_FOUND;
}

function pageOf<S, T>(page: CachedPage<S>, map: (value: S) => T): LookupPage<T> {
  return { items: page.items.map(map), hasMore: page.hasMore };
}

export function createCoffeeDbLookup(options: CoffeeDbLookupOptions): CoffeeDbLookupWithDaily {
  const now = options.now ?? Date.now;
  const log = options.log ?? defaultLog;
  const limits = options.limits ?? DEFAULT_LIMITS;
  const store = options.store;
  const client: CoffeeDbClient = createCoffeeDbClient({
    apiKey: options.apiKey,
    now,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  let keyFailedAt: number | undefined;

  /** The switch, then the key. With the switch off the key is not read. */
  async function available(): Promise<boolean> {
    if (!(await options.switchOn())) return false;
    const at = now();
    if (keyFailedAt !== undefined && at >= keyFailedAt && at - keyFailedAt < KEY_RETRY_MS) return false;
    try {
      await options.apiKey();
      keyFailedAt = undefined;
      return true;
    } catch {
      keyFailedAt = at;
      return false;
    }
  }

  /** The descriptions switch; one that cannot be read is off. */
  async function descriptionsOn(): Promise<boolean> {
    try {
      return (await options.descriptionsOn?.()) === true;
    } catch {
      return false;
    }
  }

  /**
   * The limits for `calls` source calls. A reservation that raced another on
   * the same counter wrote nothing; it is answered as busy (not_reachable),
   * without a retry.
   */
  async function reserve(user: UserId | undefined, calls: number): Promise<Reservation> {
    try {
      return await store.reserve(user, calls, limits);
    } catch (error) {
      if (error instanceof WriteConflictError) return 'budget';
      throw error;
    }
  }

  /** One source call and its log line. A 429 starts the pause. Never throws for CoffeeDB. */
  async function call<T>(name: SourceCall, run: (source: CoffeeDbClient) => Promise<CoffeeDbResult<T>>): Promise<CoffeeDbResult<T> | undefined> {
    const started = now();
    let result: CoffeeDbResult<T>;
    try {
      result = await run(client);
    } catch (error) {
      log({ operation: 'coffeedb-lookup', call: name, outcome: outcomeOf(error), quota_left: null, duration_ms: Math.max(0, now() - started) });
      return undefined;
    }
    log({ operation: 'coffeedb-lookup', call: name, outcome: result.kind, quota_left: result.rateLimitRemaining ?? null, duration_ms: Math.max(0, now() - started) });
    if (result.kind === 'rate_limited') await store.pauseUntil(now() + pauseMs(result.retryAfterSeconds));
    return result;
  }

  /** Reserves one call for the caller, then makes it. */
  async function fetchOne<T>(user: UserId, name: SourceCall, run: (source: CoffeeDbClient) => Promise<CoffeeDbResult<T>>): Promise<Fetched<T>> {
    const reservation = await reserve(user, 1);
    if (reservation === 'caller_cap') return CALLER_CAP;
    if (reservation !== 'reserved') return NOT_REACHABLE;
    const result = await call(name, run);
    if (result === undefined || result.kind === 'rate_limited') return NOT_REACHABLE;
    return result.kind === 'ok' ? { kind: 'ok', value: result.value } : NOT_FOUND;
  }

  /** The build itself; `started` is when the request began, so the probes stop in time for the function's timeout. */
  async function buildCountries(user: UserId, started: number): Promise<LookupResult<readonly CoffeeDbCountry[]>> {
    const listed = await fetchOne(user, 'countries', (source) => source.countries());
    if (listed.kind === 'caller_cap') return CALLER_CAP;
    if (listed.kind !== 'ok') return NOT_REACHABLE;
    const fetchedAt = new Date(now());
    const countries = listed.value;
    const withRoasters: CoffeeDbCountry[] = [];
    let failed = 0;
    let stopped = false;
    let rateLimited = false;
    for (let start = 0; start < countries.length; start += PROBE_GROUP_SIZE) {
      const group = countries.slice(start, start + PROBE_GROUP_SIZE);
      if (stopped || now() - started >= COUNTRIES_BUILD_MS || (await reserve(undefined, group.length)) !== 'reserved') {
        stopped = true;
        failed += group.length;
        continue;
      }
      const results = await Promise.all(
        group.map(async (country) => ({ country, result: await call('probe', (source) => source.hasRoasters(country.code)) })),
      );
      for (const { country, result } of results) {
        if (result?.kind === 'ok') {
          if (result.value) withRoasters.push(country);
          continue;
        }
        failed += 1;
        if (result?.kind === 'rate_limited') {
          rateLimited = true;
          stopped = true;
        }
      }
    }
    if (rateLimited || failed * 4 > countries.length) return NOT_REACHABLE;
    await store.writeCountries(withRoasters, fetchedAt);
    return { kind: 'ok', value: withRoasters };
  }

  // ---- "New today": the job's calls, counted against the job's cap and the shared hour, never a caller ----

  const dailyStore = options.daily;
  /** The job's cap of source calls a day (ADR 0073 point 3.6: configurable, dev 40, prod 10). */
  const jobCap = options.dailyJobCallCap ?? DAILY_JOB_CALL_CAP;

  /** One source call for the job: reserved first (a raced counter is "busy"), never throws for CoffeeDB. */
  async function jobFetch<T>(store: DailyStore, name: SourceCall, run: (source: CoffeeDbClient) => Promise<CoffeeDbResult<T>>): Promise<Exclude<Fetched<T>, { readonly kind: 'caller_cap' }>> {
    let reservation: JobReservation;
    try {
      reservation = await store.reserveJob(1, limits, jobCap);
    } catch (error) {
      if (error instanceof WriteConflictError) return NOT_REACHABLE;
      throw error;
    }
    if (reservation !== 'reserved') return NOT_REACHABLE;
    const result = await call(name, run);
    if (result === undefined || result.kind === 'rate_limited') return NOT_REACHABLE;
    return result.kind === 'ok' ? { kind: 'ok', value: result.value } : NOT_FOUND;
  }

  const lotOf = (lot: CoffeeDbPoolLot, fetchedAt: Date): DailyLot | undefined => {
    const slug = lot.coffee.roasterSlug;
    if (slug === undefined) return undefined;
    return {
      catalogueCoffeeId: catalogueCoffeeId(lot.coffee.id),
      coffeeId: lot.coffee.id,
      roasterSlug: slug,
      roasterCountryCode: lot.roasterCountryCode,
      releasedAtMs: lot.releasedAtMs,
      offered: lot.coffee.available && !lot.coffee.archived,
      imageId: lot.coffee.imageUrl === undefined ? undefined : pictureId(lot.coffee.imageUrl),
      fetchedAt,
      source: lot,
    };
  };
  const lotsOf = (page: CachedPage<CoffeeDbPoolLot>, fetchedAt: Date): LookupPage<DailyLot> => ({
    items: page.items.flatMap((lot) => {
      const mapped = lotOf(lot, fetchedAt);
      return mapped === undefined ? [] : [mapped];
    }),
    hasMore: page.hasMore,
  });

  const daily: DailySource = {
    available,

    async newestOfferedLots(date, offset) {
      checkOffset(offset);
      if (dailyStore === undefined || !(await available())) return NOT_AVAILABLE;
      const cached = await dailyStore.readDailyPool(date, offset);
      if (cached?.kind === 'ok') return { kind: 'ok', value: lotsOf(cached.value, cached.fetchedAt) };
      const fetchedAt = new Date(now());
      const fetched = await jobFetch(dailyStore, 'lots', (source) => source.newestOfferedLots({ offset, limit: SOURCE_PAGE }));
      if (fetched.kind !== 'ok') return fetched;
      await dailyStore.writeDailyPool(date, offset, { kind: 'ok', value: fetched.value }, fetchedAt);
      return { kind: 'ok', value: lotsOf(fetched.value, fetchedAt) };
    },

    async seed(lots) {
      if (dailyStore === undefined || lots.length === 0) return [];
      const written: DailyLot[] = [];
      // Each lot is seeded with the fetch time of the page it came from, never with now: a page cached hours ago must not
      // give its data a new 24 hours (CoffeeDB's terms). A lot whose page has run out is not seeded.
      for (const lot of lots) {
        if (lot.fetchedAt.getTime() + 24 * 60 * 60 * 1000 <= now()) continue;
        // A lot seeded already: its coffee is cached and live, its picture record is live, and the coffee's own way back
        // (`REF`) is live. A cache written by coffee() has no coffee way back, so that lot is seeded again (the way back is written).
        // Nothing is written when all three are there, and the lot counts as seeded, so a repeated candidates call goes on past the
        // lots of the last one within its time budget.
        const stored = await dailyStore.readCoffee(lot.catalogueCoffeeId);
        if (
          stored.cache?.kind === 'ok' &&
          (await pictureLive(dailyStore, imageIdOf(stored.cache.value))) &&
          (await dailyStore.hasLiveCoffeeRef(lot.catalogueCoffeeId))
        ) {
          written.push(lot);
          continue;
        }
        const refs: CoffeeDbRef[] = [
          { kind: 'coffee', catalogueCoffeeId: lot.catalogueCoffeeId, coffeeId: lot.coffeeId, roasterSlug: lot.roasterSlug, roasterCountryCode: lot.roasterCountryCode },
          { kind: 'roaster', roasterId: roasterId(lot.roasterSlug), slug: lot.roasterSlug },
          ...pictureRefsOf([lot.source.coffee]),
        ];
        await dailyStore.writeRefs(refs, lot.fetchedAt);
        await dailyStore.writeCoffee(lot.catalogueCoffeeId, { kind: 'ok', value: lot.source.coffee }, lot.fetchedAt, { neverShorten: true });
        written.push(lot);
      }
      return written;
    },

    descriptionsOn,

    async coffee(entry, asked) {
      if (dailyStore === undefined || !(await available())) return NOT_AVAILABLE;
      const description = asked?.description === true && (await descriptionsOn());
      const answerOf = description ? describedCoffeeOf : coffeeOf;
      const stored = await dailyStore.readCoffee(entry.catalogueCoffeeId);
      const cached = stored.cache;
      // A cached coffee whose picture record has expired is read again; when that cannot be done it is served without its picture.
      const pictureGone = cached?.kind === 'ok' && !(await pictureLive(dailyStore, imageIdOf(cached.value)));
      // A live item written without the description state (a list page carries none) is read once more when it is asked for; `null` is known none.
      const incomplete = description && cached?.kind === 'ok' && cached.value.description === undefined;
      if (cached !== undefined && !pictureGone && !incomplete) return jobFromCache(cached, answerOf);
      const fetchedAt = new Date(now());
      const fetched = await jobFetch(dailyStore, 'coffee', (source) => source.coffee(entry.coffeeId, { description }));
      if (fetched.kind === 'not_found') {
        await dailyStore.writeCoffee(entry.catalogueCoffeeId, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return cached === undefined ? fetched : jobFromCache(cached, (c) => coffeeOf(pictureGone ? withoutPicture(c) : c));
      const coffee = { ...fetched.value, roasterSlug: fetched.value.roasterSlug ?? entry.roasterSlug };
      if (catalogueCoffeeId(coffee.id) !== entry.catalogueCoffeeId) return NOT_FOUND;
      const slug = coffee.roasterSlug;
      await dailyStore.writeRefs([{ kind: 'roaster', roasterId: roasterId(slug), slug }, ...pictureRefsOf([coffee])], fetchedAt);
      await dailyStore.writeCoffee(entry.catalogueCoffeeId, { kind: 'ok', value: coffee }, fetchedAt);
      return { kind: 'ok', value: answerOf(coffee) };
    },

    async roaster(roasterSlug) {
      if (dailyStore === undefined || !(await available())) return NOT_AVAILABLE;
      const id = roasterId(roasterSlug);
      const stored = await dailyStore.readRoaster(id);
      if (stored.cache !== undefined) return jobFromCache(stored.cache, roasterOf);
      const fetchedAt = new Date(now());
      const fetched = await jobFetch(dailyStore, 'roaster', (source) => source.roaster(roasterSlug));
      if (fetched.kind === 'not_found') {
        await dailyStore.writeRoaster(id, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return fetched;
      await dailyStore.writeRoaster(id, { kind: 'ok', value: fetched.value }, fetchedAt);
      return { kind: 'ok', value: roasterOf(fetched.value) };
    },
  };

  return {
    daily,

    async switchIsOn() {
      try {
        return await options.switchOn();
      } catch {
        return false;
      }
    },

    async roasterCountries(user) {
      const started = now();
      if (!(await available())) return NOT_AVAILABLE;
      const cached = await store.readCountries();
      if (cached !== undefined) return fromCache(cached, (countries) => countries.map(countryOf));
      const claim = await store.claimCountriesBuild(COUNTRIES_BUILD_HOLD_MS);
      if (claim.kind === 'busy') return NOT_REACHABLE;
      let failed = false;
      try {
        // A build that ended between the read above and the claim has cached the list.
        const again = await store.readCountries();
        if (again !== undefined) return fromCache(again, (countries) => countries.map(countryOf));
        const built = await buildCountries(user, started);
        failed = built.kind === 'not_reachable';
        return built.kind === 'ok' ? { kind: 'ok', value: built.value.map(countryOf) } : built;
      } finally {
        // A failed release leaves the claim to expire (at most COUNTRIES_BUILD_HOLD_MS); it never changes the answer.
        try {
          if (failed) await store.failCountriesBuild(claim.buildId, COUNTRIES_BUILD_RETRY_MS);
          else await store.releaseCountriesBuild(claim.buildId);
        } catch {
          // Nothing to do: the claim expires.
        }
      }
    },

    async roastersOfCountry(user, id, offset) {
      checkOffset(offset);
      if (!(await available())) return NOT_AVAILABLE;
      const code = countryCodeOfId(id);
      if (code === undefined) return NOT_FOUND;
      const cached = await store.readRoasterPage(code, offset);
      if (cached !== undefined) return fromCache(cached, (page) => pageOf(page, roasterSummaryOf));
      const fetchedAt = new Date(now());
      const fetched = await fetchOne(user, 'roasters', (source) => source.roastersOfCountry(code, { offset, limit: SOURCE_PAGE }));
      if (fetched.kind === 'not_found') {
        await store.writeRoasterPage(code, offset, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return fetched;
      // The way back first: a page is cached only when its ids can be followed.
      await store.writeRefs(
        fetched.value.items.map((roaster): CoffeeDbRef => ({ kind: 'roaster', roasterId: roasterId(roaster.slug), slug: roaster.slug })),
        fetchedAt,
      );
      await store.writeRoasterPage(code, offset, { kind: 'ok', value: fetched.value }, fetchedAt);
      return { kind: 'ok', value: pageOf(fetched.value, roasterSummaryOf) };
    },

    async offeredCoffeesOfRoaster(user, id, offset) {
      checkOffset(offset);
      if (!(await available())) return NOT_AVAILABLE;
      if (!IdSchema.safeParse(id).success) return NOT_FOUND;
      const stored = await store.readRoasterCoffees(id, offset);
      if (stored.cache !== undefined) return fromCache(stored.cache, (page) => pageOf(page, coffeeOf));
      const slug = stored.slug;
      if (slug === undefined) return NOT_FOUND;
      const fetchedAt = new Date(now());
      const fetched = await fetchOne(user, 'coffees', (source) => source.coffeesOfRoaster(slug, { offset, limit: SOURCE_PAGE }));
      if (fetched.kind === 'not_found') {
        await store.writeRoasterCoffees(id, offset, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return fetched;
      // The path names the roaster: its slug goes with every coffee of the page.
      const page = { items: fetched.value.items.map((coffee) => ({ ...coffee, roasterSlug: slug })), hasMore: fetched.value.hasMore };
      await store.writeRefs(
        [
          ...page.items.map((coffee): CoffeeDbRef => ({ kind: 'coffee', catalogueCoffeeId: catalogueCoffeeId(coffee.id), coffeeId: coffee.id, roasterSlug: slug })),
          ...pictureRefsOf(page.items),
        ],
        fetchedAt,
      );
      await store.writeRoasterCoffees(id, offset, { kind: 'ok', value: page }, fetchedAt);
      return { kind: 'ok', value: pageOf(page, coffeeOf) };
    },

    async coffee(user, id, asked) {
      if (!(await available())) return NOT_AVAILABLE;
      if (!IdSchema.safeParse(id).success) return NOT_FOUND;
      const description = asked?.description === true && (await descriptionsOn());
      const answerOf = description ? describedCoffeeOf : coffeeOf;
      const stored = await store.readCoffee(id);
      const cached = stored.cache;
      const known = stored.source;
      // A live item that was written without the description is read once more, when the way back is still there.
      const incomplete = description && cached?.kind === 'ok' && cached.value.description === undefined && known !== undefined;
      // A cached coffee whose picture record is missing or expired is read again too, so its picture id is live again.
      const pictureGone = cached?.kind === 'ok' && !(await pictureLive(store, imageIdOf(cached.value)));
      if (cached !== undefined && !incomplete && !pictureGone) return fromCache(cached, answerOf);
      if (known === undefined) return pictureGone ? fromCache(cached, (c) => answerOf(withoutPicture(c))) : NOT_FOUND;
      const fetchedAt = new Date(now());
      const fetched = await fetchOne(user, 'coffee', (source) => source.coffee(known.coffeeId, { description }));
      if (fetched.kind === 'not_found') {
        await store.writeCoffee(id, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      // The coffee itself is at hand: a limit or an unreachable source costs only the description (and a picture that cannot be read again).
      if (fetched.kind !== 'ok') return cached === undefined ? fetched : fromCache(cached, (c) => coffeeOf(pictureGone ? withoutPicture(c) : c));
      const coffee = { ...fetched.value, roasterSlug: fetched.value.roasterSlug ?? known.roasterSlug };
      // The coffee's answer names its roaster: the way back to it lets the roaster be read next. Written before the coffee is cached.
      const slug = coffee.roasterSlug;
      const refs: CoffeeDbRef[] = [...(slug === undefined ? [] : [{ kind: 'roaster' as const, roasterId: roasterId(slug), slug }]), ...pictureRefsOf([coffee])];
      if (refs.length > 0) await store.writeRefs(refs, fetchedAt);
      await store.writeCoffee(id, { kind: 'ok', value: coffee }, fetchedAt);
      return { kind: 'ok', value: answerOf(coffee) };
    },

    async roaster(user, id) {
      if (!(await available())) return NOT_AVAILABLE;
      if (!IdSchema.safeParse(id).success) return NOT_FOUND;
      const stored = await store.readRoaster(id);
      if (stored.cache !== undefined) return fromCache(stored.cache, roasterOf);
      const slug = stored.slug;
      if (slug === undefined) return NOT_FOUND;
      const fetchedAt = new Date(now());
      const fetched = await fetchOne(user, 'roaster', (source) => source.roaster(slug));
      if (fetched.kind === 'not_found') {
        await store.writeRoaster(id, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return fetched;
      await store.writeRoaster(id, { kind: 'ok', value: fetched.value }, fetchedAt);
      return { kind: 'ok', value: roasterOf(fetched.value) };
    },
  };
}

export interface CoffeeDbLookupEnvironment {
  readonly store: LookupStore;
  /** The store of the "New today" job; the CoffeeDB store passes itself. */
  readonly daily?: DailyStore;
  readonly ssm: Pick<SSMClient, 'send'>;
  readonly fetch?: Fetch;
}

/**
 * The lookup of the API function: the switch named by COFFEEDB_SWITCH_PARAMETER
 * and the key named by COFFEEDB_KEY_PARAMETER (both set by the infrastructure). Either
 * missing means off. DESCRIPTIONS_SWITCH_PARAMETER names the
 * descriptions switch; missing means no descriptions.
 */
export function coffeeDbLookupFromEnvironment(env: Readonly<Record<string, string | undefined>>, deps: CoffeeDbLookupEnvironment): CoffeeDbLookupWithDaily {
  const dailyJobCallCap = dailyJobCallCapFromEnv(env[DAILY_JOB_CALL_CAP_ENV]);
  return createCoffeeDbLookup({
    store: deps.store,
    limits: { ...DEFAULT_LIMITS, hourlyBudget: hourlyBudgetFromEnv(env[COFFEEDB_HOURLY_BUDGET_ENV]) },
    ...(deps.daily === undefined ? {} : { daily: deps.daily }),
    switchOn: coffeeDbSwitch({ parameterName: env[COFFEEDB_SWITCH_PARAMETER_ENV], client: deps.ssm }),
    descriptionsOn: descriptionsSwitch({ parameterName: env[DESCRIPTIONS_SWITCH_PARAMETER_ENV], client: deps.ssm }),
    apiKey: coffeeDbKeyFromParameterStore(env[COFFEEDB_KEY_PARAMETER_ENV], deps.ssm),
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    ...(dailyJobCallCap === undefined ? {} : { dailyJobCallCap }),
  });
}
