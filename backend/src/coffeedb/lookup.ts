// The CoffeeDB lookup service (M7-T74; ADR 0067 points 2, 4 and 6 and its
// addendum of 2026-12-06; ADR 0053 point 4; ADR 0013). The only caller of the
// client (client.ts); the pick-flow routes (M7-T22), the bean create (M7-T23)
// and the bean reads (M7-T13) use this and nothing below it.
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
// The way back of a listing is written before the page is cached, so a page
// is never served from the cache with ids that cannot be followed.
import type { SSMClient } from '@aws-sdk/client-ssm';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import type { CachedLookup, CachedPage, CoffeeDbLimits, CoffeeDbRef, CoffeeDbStore, Reservation } from '../repository/coffeedb-store.ts';
import { WriteConflictError } from '../repository/errors.ts';
import { LIST_RESULT_LIMIT, PAGE_LIMIT, createCoffeeDbClient } from './client.ts';
import type { CoffeeDbClient, CoffeeDbResult, Fetch } from './client.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbConfigurationError, CoffeeDbRequestError } from './errors.ts';
import { catalogueCoffeeId, coffeeCoffeeDbUrl, countryCodeOfId, countryId, pictureId, roasterCoffeeDbUrl, roasterId } from './ids.ts';
import { COFFEEDB_KEY_PARAMETER_ENV, coffeeDbKeyFromParameterStore } from './key.ts';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbRoaster } from './schemas.ts';
import { COFFEEDB_SWITCH_PARAMETER_ENV, coffeeDbSwitch } from './switch.ts';

/**
 * Lists are read from the source in fixed pages of SOURCE_PAGE at offsets 0,
 * SOURCE_PAGE, ... up to MAX_LIST_POSITION - SOURCE_PAGE (800), and cached per
 * page (ADR 0070 points 1.4 and 3.4). The API cuts its own pages from them.
 */
export const SOURCE_PAGE = PAGE_LIMIT;
export const MAX_LIST_POSITION = LIST_RESULT_LIMIT;
/** The limits of the addendum: 800 source calls per UTC clock hour per stage, 100 lookups per caller and UTC day. */
export const DEFAULT_LIMITS: CoffeeDbLimits = { hourlyBudget: 800, userDailyCap: 100 };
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
  /** The source's values for the mappings of contracts/mappings/coffeedb (M7-T22), unmapped. */
  readonly originCountryCode: string | undefined;
  readonly varietyId: string | undefined;
  readonly processId: string | undefined;
  readonly roastLevel: string | undefined;
  readonly coffeedbUrl: string;
  /** Our id of the coffee's picture (contract `image_id`), derived from its checked address; undefined without a usable address. The address is not part of this value. */
  readonly imageId: string | undefined;
  /** Our id of the coffee's roaster; undefined when the source names none. */
  readonly roasterId: string | undefined;
  /** CoffeeDB's identifiers, for the kept record of M7-T23 only. Never part of a response or a log. */
  readonly source: { readonly coffeeId: string; readonly roasterSlug: string | undefined };
}

/**
 * The user is taken from the token by the caller and used for the day cap
 * only; it is never sent to CoffeeDB. The two lists are read in fixed source
 * pages of SOURCE_PAGE (200) at offsets 0 to 800 (anything else is RangeError);
 * the caller cuts its own pages of any limit from them (M7-T81, M7-T82).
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
  /** One coffee, by our id: known from a listing in the last 24 h or from a kept record. */
  coffee(user: UserId, catalogueCoffeeId: string): Promise<LookupResult<LookupCoffee>>;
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
  | 'reserve'
  | 'pauseUntil'
  | 'claimCountriesBuild'
  | 'releaseCountriesBuild'
  | 'failCountriesBuild'
>;

/** The source calls, as named in the log. */
export type SourceCall = 'countries' | 'probe' | 'roasters' | 'coffees' | 'coffee' | 'roaster';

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
  return { roasterId: roasterId(roaster.slug), name: roaster.name, city: roaster.city, coffeedbUrl: roasterCoffeeDbUrl(roaster.slug) };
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
    coffeedbUrl: coffeeCoffeeDbUrl(coffee.id),
    imageId: coffee.imageUrl === undefined ? undefined : pictureId(coffee.imageUrl),
    roasterId: slug === undefined ? undefined : roasterId(slug),
    source: { coffeeId: coffee.id, roasterSlug: slug },
  };
}

/** The way back of every picture the coffees name (M7-T93): written with the records, whatever the pictures switch says. */
function pictureRefsOf(coffees: readonly CoffeeDbCoffee[]): CoffeeDbRef[] {
  return coffees.flatMap((coffee): CoffeeDbRef[] =>
    coffee.imageUrl === undefined ? [] : [{ kind: 'picture', imageId: pictureId(coffee.imageUrl), imageUrl: coffee.imageUrl }],
  );
}

function countryOf(country: CoffeeDbCountry): LookupCountry {
  return { countryId: countryId(country.code), countryCode: country.code, sourceName: country.name };
}

function fromCache<S, T>(cached: CachedLookup<S>, map: (value: S) => T): LookupResult<T> {
  return cached.kind === 'ok' ? { kind: 'ok', value: map(cached.value) } : NOT_FOUND;
}

function pageOf<S, T>(page: CachedPage<S>, map: (value: S) => T): LookupPage<T> {
  return { items: page.items.map(map), hasMore: page.hasMore };
}

export function createCoffeeDbLookup(options: CoffeeDbLookupOptions): CoffeeDbLookup {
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

  return {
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

    async coffee(user, id) {
      if (!(await available())) return NOT_AVAILABLE;
      if (!IdSchema.safeParse(id).success) return NOT_FOUND;
      const stored = await store.readCoffee(id);
      if (stored.cache !== undefined) return fromCache(stored.cache, coffeeOf);
      const known = stored.source;
      if (known === undefined) return NOT_FOUND;
      const fetchedAt = new Date(now());
      const fetched = await fetchOne(user, 'coffee', (source) => source.coffee(known.coffeeId));
      if (fetched.kind === 'not_found') {
        await store.writeCoffee(id, NOT_FOUND, fetchedAt);
        return NOT_FOUND;
      }
      if (fetched.kind !== 'ok') return fetched;
      const coffee = { ...fetched.value, roasterSlug: fetched.value.roasterSlug ?? known.roasterSlug };
      // The coffee's answer names its roaster: the way back to it lets the roaster be read next (M7-T13). Written before the coffee is cached.
      const slug = coffee.roasterSlug;
      const refs: CoffeeDbRef[] = [...(slug === undefined ? [] : [{ kind: 'roaster' as const, roasterId: roasterId(slug), slug }]), ...pictureRefsOf([coffee])];
      if (refs.length > 0) await store.writeRefs(refs, fetchedAt);
      await store.writeCoffee(id, { kind: 'ok', value: coffee }, fetchedAt);
      return { kind: 'ok', value: coffeeOf(coffee) };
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
  readonly ssm: Pick<SSMClient, 'send'>;
  readonly fetch?: Fetch;
}

/**
 * The lookup of the API function: the switch named by COFFEEDB_SWITCH_PARAMETER
 * and the key named by COFFEEDB_KEY_PARAMETER (both set by M7-T25). Either
 * missing means off.
 */
export function coffeeDbLookupFromEnvironment(env: Readonly<Record<string, string | undefined>>, deps: CoffeeDbLookupEnvironment): CoffeeDbLookup {
  return createCoffeeDbLookup({
    store: deps.store,
    switchOn: coffeeDbSwitch({ parameterName: env[COFFEEDB_SWITCH_PARAMETER_ENV], client: deps.ssm }),
    apiKey: coffeeDbKeyFromParameterStore(env[COFFEEDB_KEY_PARAMETER_ENV], deps.ssm),
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
  });
}
