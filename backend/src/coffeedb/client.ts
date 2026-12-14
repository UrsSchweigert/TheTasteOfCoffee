// The outbound CoffeeDB client (M7-T5 transport, M7-T73 calls; ADR 0067 and its
// addendum of 2026-12-06). Only the lookup service (lookup.ts) calls it: a
// structural test holds every other module off.
//
// - Only the calls of the addendum, each for one page or one record:
//   the countries, the one-roaster probe of a country, the roasters of a
//   country, the coffees of a roaster, one coffee and one roaster. No call
//   walks, pages on by itself or asks for anything in bulk.
// - A request is built from a country code, a CoffeeDB id or slug and a page
//   position only. Nothing about a user is ever sent: the headers are fixed.
// - One origin and path prefix, `https://www.coffeedb.pro/api/v1`; paths and
//   query parameters are built here from checked parts. Node's built-in
//   fetch, no dependency. Redirects are not followed: a 3xx, or an answer
//   that claims another URL, is an error.
// - A 3 s deadline over headers and body, and a 2 MiB body limit, per call.
// - The key goes out as `X-API-Key` and nowhere else. This module logs
//   nothing, and no error carries the key, the URL or any response text.
// - A source 404 is its own result. `X-RateLimit-Remaining` is handed to the
//   caller. A 429 is a typed stop with `Retry-After`; the client never sleeps
//   or retries. `403 access_withdrawn` throws CoffeeDbAccessWithdrawnError.
//
// Paths, parameters and the envelope follow CoffeeDB's OpenAPI description as
// read on 2026-12-04 and 2026-12-06. The description does not show the body of
// a one-record read; both `{ "data": { ... } }` and the bare record are taken.
import { BodyNotBytes, BodyTooLarge, discard, isRedirect, readLimitedBytes, withDeadline } from '../openfoodfacts/fetching.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbRequestError } from './errors.ts';
import {
  COFFEEDB_UUID,
  COUNTRY_CODE,
  MAX_COUNTRIES,
  ROASTER_SLUG,
  errorEnvelope,
  pageEnvelope,
  parseCoffee,
  parseCoffeeWithDescription,
  parseCountry,
  parsePoolLot,
  parseRoaster,
} from './schemas.ts';
import type { CoffeeDbCoffee, CoffeeDbCountry, CoffeeDbPoolLot, CoffeeDbRoaster } from './schemas.ts';

export type { Fetch } from '../openfoodfacts/fetching.ts';

export const COFFEEDB_BASE_URL = 'https://www.coffeedb.pro/api/v1';
export const DEFAULT_TIMEOUT_MS = 3_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** The largest page CoffeeDB gives. */
export const PAGE_LIMIT = 200;
/** Lists stop at this many results on plans with a catalogue limit (`offset + limit` may not exceed it). */
export const LIST_RESULT_LIMIT = 1_000;

/** The fields asked for, by call: only what the contract and the mappings need (schemas.ts). */
export const FIELDS = {
  probe: 'id',
  roasterList: 'slug,name,city',
  roaster: 'slug,name,city,country_code,website',
  /** `tasting_notes` since M12-T23a: mapped to flavour category ids at once (flavour.ts), never kept as words. */
  coffeeList: 'id,name,available,archived,country_code,variety_id,process_id,roast_level,image_url,tasting_notes',
  coffee: 'id,roaster_slug,name,available,archived,country_code,variety_id,process_id,roast_level,image_url,tasting_notes',
  /** The one-coffee read of the coffee page while the descriptions switch is on (M7-T116; ADR 0076): the coffee fields and `description`. */
  coffeeWithDescription: 'id,roaster_slug,name,available,archived,country_code,variety_id,process_id,roast_level,image_url,tasting_notes,description',
  /** "New today" (M7-T100): the coffee fields plus `released_at` and the roaster the lot carries. The exact name of the roaster's country field is confirmed by one live read (ADR 0073). */
  newestLots: 'id,roaster_slug,name,available,archived,country_code,variety_id,process_id,roast_level,image_url,tasting_notes,released_at,roaster',
} as const;

export type CoffeeDbResult<T> =
  | {
      readonly kind: 'ok';
      readonly value: T;
      /** `X-RateLimit-Remaining`; undefined if the header is missing or not a number. */
      readonly rateLimitRemaining: number | undefined;
    }
  | {
      /** HTTP 404: CoffeeDB has no such record. */
      readonly kind: 'not_found';
      readonly rateLimitRemaining: number | undefined;
    }
  | {
      /** HTTP 429: stop; the caller pauses for `retryAfterSeconds`. */
      readonly kind: 'rate_limited';
      readonly retryAfterSeconds: number | undefined;
      readonly rateLimitRemaining: number | undefined;
    };

export interface CoffeeDbPage<T> {
  readonly items: readonly T[];
  /** Whether the source has more after this page. */
  readonly hasMore: boolean;
}

/** One page of an offset list: `limit` 1 to PAGE_LIMIT, `offset + limit` at most LIST_RESULT_LIMIT. */
export interface PagePosition {
  readonly offset: number;
  readonly limit: number;
}

/**
 * Every method rejects with CoffeeDbConfigurationError (no usable key, no
 * call), CoffeeDbAccessWithdrawnError or CoffeeDbRequestError.
 */
export interface CoffeeDbClient {
  /** `GET /v1/countries`: every country the source knows, with or without roasters. */
  countries(): Promise<CoffeeDbResult<readonly CoffeeDbCountry[]>>;
  /** `GET /v1/roasters?country=xx&limit=1&fields=id`: whether the country has at least one roaster. */
  hasRoasters(countryCode: string): Promise<CoffeeDbResult<boolean>>;
  /** `GET /v1/roasters?country=xx&order=name`: one page of a country's roasters, A to Z by name. */
  roastersOfCountry(countryCode: string, position: PagePosition): Promise<CoffeeDbResult<CoffeeDbPage<CoffeeDbRoaster>>>;
  /** `GET /v1/roasters/{slug}/coffee-lots?available=true`: one page of the coffees the roaster offers (ADR 0070 point 1.1), in the source's order. */
  coffeesOfRoaster(roasterSlug: string, position: PagePosition): Promise<CoffeeDbResult<CoffeeDbPage<CoffeeDbCoffee>>>;
  /** `GET /v1/coffee-lots?available=true&order=-released`: one page of the newest offered coffees of all roasters ("New today", ADR 0073). Records the pick cannot use are skipped. */
  newestOfferedLots(position: PagePosition): Promise<CoffeeDbResult<CoffeeDbPage<CoffeeDbPoolLot>>>;
  /** `GET /v1/coffee-lots/{id}`: one coffee; its description only when asked for. */
  coffee(coffeeId: string, options?: { readonly description?: boolean }): Promise<CoffeeDbResult<CoffeeDbCoffee>>;
  /** `GET /v1/roasters/{slug}`: one roaster. */
  roaster(roasterSlug: string): Promise<CoffeeDbResult<CoffeeDbRoaster>>;
}

export interface CoffeeDbClientOptions {
  /** The key loader (key.ts). */
  readonly apiKey: () => Promise<string>;
  /** The HTTP client; tests pass a fake. Default: Node's global fetch. */
  readonly fetch?: Fetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  /** Clock in milliseconds, for a `Retry-After` date. */
  readonly now?: () => number;
}

function requestUrl(path: string, parameters: Record<string, string>): string {
  const url = new URL(`${COFFEEDB_BASE_URL}${path}`);
  url.search = new URLSearchParams(parameters).toString();
  return url.toString();
}

function invalidRequest(): Promise<never> {
  return Promise.reject(new CoffeeDbRequestError('invalid_request'));
}

function isPosition(position: PagePosition): boolean {
  const { offset, limit } = position;
  return Number.isInteger(offset) && Number.isInteger(limit) && offset >= 0 && limit >= 1 && limit <= PAGE_LIMIT && offset + limit <= LIST_RESULT_LIMIT;
}

function remainingOf(response: Response): number | undefined {
  const value = response.headers.get('x-ratelimit-remaining')?.trim();
  return value !== undefined && /^\d{1,9}$/.test(value) ? Number(value) : undefined;
}

/** `Retry-After` as whole seconds, from either of its two forms. */
function retryAfterOf(response: Response, now: number): number | undefined {
  const value = response.headers.get('retry-after')?.trim();
  if (value === undefined) return undefined;
  if (/^\d{1,9}$/.test(value)) return Number(value);
  // An HTTP date starts with the day name; Date.parse alone would accept almost anything.
  const date = /^[A-Z][a-z]{2}, /.test(value) ? Date.parse(value) : Number.NaN;
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
}

async function readJson(response: Response, limit: number): Promise<unknown> {
  const bytes = await readLimitedBytes(response, limit);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new CoffeeDbRequestError('malformed');
  }
}

/** `error.code` of an error answer, or undefined if there is none to read. */
async function errorCodeOf(response: Response, limit: number): Promise<string | undefined> {
  try {
    const body = errorEnvelope.safeParse(await readJson(response, limit));
    return body.success ? body.data.error.code : undefined;
  } catch {
    return undefined;
  }
}

/** The data list of an envelope; more than `max` items is refused. */
function listOf(payload: unknown, max: number): { data: readonly unknown[]; hasMore: boolean | undefined } {
  const envelope = pageEnvelope.safeParse(payload);
  if (!envelope.success || envelope.data.data.length > max) throw new CoffeeDbRequestError('malformed');
  return { data: envelope.data.data, hasMore: envelope.data.pagination?.has_more };
}

/**
 * One page of an offset list. A page that does not say whether more follows is
 * refused, and so is a page with a record that does not decode: a page is
 * never half used.
 */
function pageOf<T>(payload: unknown, limit: number, parse: (value: unknown) => T | undefined): CoffeeDbPage<T> {
  const { data, hasMore } = listOf(payload, limit);
  if (hasMore === undefined) throw new CoffeeDbRequestError('malformed');
  const items = data.map((value) => {
    const item = parse(value);
    if (item === undefined) throw new CoffeeDbRequestError('malformed');
    return item;
  });
  return { items, hasMore };
}

/** One page of the newest offered lots: a page that does not say whether more follows is refused; a record the pick cannot use is skipped. */
function poolPageOf(payload: unknown, limit: number): CoffeeDbPage<CoffeeDbPoolLot> {
  const { data, hasMore } = listOf(payload, limit);
  if (hasMore === undefined) throw new CoffeeDbRequestError('malformed');
  return {
    items: data.flatMap((value) => {
      const lot = parsePoolLot(value);
      return lot === undefined ? [] : [lot];
    }),
    hasMore,
  };
}

/** The record of a one-record read: `{ data: { ... } }` or the bare record. */
function recordOf<T>(payload: unknown, parse: (value: unknown) => T | undefined): T {
  const inner =
    typeof payload === 'object' && payload !== null && !Array.isArray(payload) && 'data' in payload && typeof payload.data === 'object' && payload.data !== null && !Array.isArray(payload.data)
      ? payload.data
      : payload;
  const record = parse(inner);
  if (record === undefined) throw new CoffeeDbRequestError('malformed');
  return record;
}

/** A one-record answer about another record than the one asked for is refused. */
function sameRecord<T>(record: T, matches: (record: T) => boolean): T {
  if (!matches(record)) throw new CoffeeDbRequestError('malformed');
  return record;
}

/** The countries: unusable records are skipped and a repeated code is kept once. */
function countriesOf(payload: unknown): readonly CoffeeDbCountry[] {
  const { data } = listOf(payload, MAX_COUNTRIES);
  const byCode = new Map<string, CoffeeDbCountry>();
  for (const value of data) {
    const country = parseCountry(value);
    if (country !== undefined && !byCode.has(country.code)) byCode.set(country.code, country);
  }
  return [...byCode.values()];
}

export function createCoffeeDbClient(options: CoffeeDbClientOptions): CoffeeDbClient {
  const fetchImpl: Fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const now = options.now ?? Date.now;

  async function exchange<T>(url: string, key: string, read: (payload: unknown) => T, signal: AbortSignal): Promise<CoffeeDbResult<T>> {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'x-api-key': key, accept: 'application/json' },
      redirect: 'manual',
      signal,
    });
    if (isRedirect(response, url)) {
      discard(response);
      throw new CoffeeDbRequestError('redirect');
    }
    const rateLimitRemaining = remainingOf(response);
    if (response.status === 404) {
      discard(response);
      return { kind: 'not_found', rateLimitRemaining };
    }
    if (response.status === 429) {
      discard(response);
      return { kind: 'rate_limited', retryAfterSeconds: retryAfterOf(response, now()), rateLimitRemaining };
    }
    if (response.status === 403) {
      const code = await errorCodeOf(response, maxBytes);
      if (code === 'access_withdrawn') throw new CoffeeDbAccessWithdrawnError();
      throw new CoffeeDbRequestError('forbidden');
    }
    if (response.status !== 200) {
      discard(response);
      throw new CoffeeDbRequestError(response.status === 401 ? 'unauthorized' : 'status');
    }
    if (!/^application\/json(?:\s*;.*)?$/i.test((response.headers.get('content-type') ?? '').trim())) {
      discard(response);
      throw new CoffeeDbRequestError('content_type');
    }
    return { kind: 'ok', value: read(await readJson(response, maxBytes)), rateLimitRemaining };
  }

  async function get<T>(url: string, read: (payload: unknown) => T): Promise<CoffeeDbResult<T>> {
    // Read before the deadline starts: the 3 s are for CoffeeDB.
    const key = await options.apiKey();
    const result = await withDeadline<CoffeeDbResult<T> | 'timeout'>(
      timeoutMs,
      (signal) => exchange(url, key, read, signal),
      'timeout',
      (error) => {
        if (error instanceof CoffeeDbAccessWithdrawnError || error instanceof CoffeeDbRequestError) throw error;
        if (error instanceof BodyTooLarge) throw new CoffeeDbRequestError('too_large');
        if (error instanceof BodyNotBytes) throw new CoffeeDbRequestError('malformed');
        // The original error is dropped: it may quote the request.
        throw new CoffeeDbRequestError('network');
      },
    );
    if (result === 'timeout') throw new CoffeeDbRequestError('timeout');
    return result;
  }

  const page = (position: PagePosition): Record<string, string> => ({ limit: String(position.limit), offset: String(position.offset) });

  return {
    countries() {
      return get(requestUrl('/countries', {}), countriesOf);
    },
    hasRoasters(countryCode) {
      if (!COUNTRY_CODE.test(countryCode)) return invalidRequest();
      const url = requestUrl('/roasters', { country: countryCode, limit: '1', fields: FIELDS.probe });
      return get(url, (payload) => listOf(payload, 1).data.length > 0);
    },
    roastersOfCountry(countryCode, position) {
      if (!COUNTRY_CODE.test(countryCode) || !isPosition(position)) return invalidRequest();
      const url = requestUrl('/roasters', { country: countryCode, order: 'name', fields: FIELDS.roasterList, ...page(position) });
      return get(url, (payload) => pageOf(payload, position.limit, parseRoaster));
    },
    coffeesOfRoaster(roasterSlug, position) {
      if (!ROASTER_SLUG.test(roasterSlug) || !isPosition(position)) return invalidRequest();
      const url = requestUrl(`/roasters/${roasterSlug}/coffee-lots`, { available: 'true', fields: FIELDS.coffeeList, ...page(position) });
      return get(url, (payload) => pageOf(payload, position.limit, parseCoffee));
    },
    newestOfferedLots(position) {
      if (!isPosition(position)) return invalidRequest();
      const url = requestUrl('/coffee-lots', { available: 'true', order: '-released', fields: FIELDS.newestLots, ...page(position) });
      return get(url, (payload) => poolPageOf(payload, position.limit));
    },
    coffee(coffeeId, options) {
      if (!COFFEEDB_UUID.test(coffeeId)) return invalidRequest();
      const description = options?.description === true;
      const url = requestUrl(`/coffee-lots/${coffeeId}`, { fields: description ? FIELDS.coffeeWithDescription : FIELDS.coffee });
      const parse = description ? parseCoffeeWithDescription : parseCoffee;
      return get(url, (payload) => sameRecord(recordOf(payload, parse), (coffee) => coffee.id === coffeeId));
    },
    roaster(roasterSlug) {
      if (!ROASTER_SLUG.test(roasterSlug)) return invalidRequest();
      const url = requestUrl(`/roasters/${roasterSlug}`, { fields: FIELDS.roaster });
      return get(url, (payload) => sameRecord(recordOf(payload, parseRoaster), (roaster) => roaster.slug === roasterSlug));
    },
  };
}
