// The outbound CoffeeDB client (M7-T5; ADR 0053 points 1 and 4). Used by the
// scheduled import only: no user request ever causes a call to CoffeeDB, and
// the API handlers do not import this module.
//
// - One origin and path prefix, `https://www.coffeedb.pro/api/v1`; paths and
//   query parameters are built here. Nothing about a user is ever sent.
// - Node's built-in fetch, no dependency. Redirects are not followed: a 3xx,
//   or an answer that claims another URL, is an error.
// - A 10 s deadline over headers and body, and a 2 MiB body limit, per call.
// - The key goes out as `X-API-Key` and nowhere else. This module logs
//   nothing, and no error carries the key, the URL or any response text.
// - `X-RateLimit-Remaining` is handed to the caller. A 429 is returned as a
//   typed stop with `Retry-After`; the client never sleeps or retries.
// - `403 access_withdrawn` throws CoffeeDbAccessWithdrawnError.
//
// ASSUMED, to be checked against CoffeeDB's OpenAPI document before the first
// real run: `/v1/coffee-lots/by-ids` is a GET with a comma-separated `ids`
// parameter (see also schemas.ts).
import { BodyNotBytes, BodyTooLarge, discard, isRedirect, readLimitedBytes, withDeadline } from '../openfoodfacts/fetching.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import { CoffeeDbAccessWithdrawnError, CoffeeDbRequestError } from './errors.ts';
import { COFFEE_LOT_ID, errorEnvelope, pageEnvelope, parseCoffeeLot, parseRoaster } from './schemas.ts';
import type { CoffeeDbCoffeeLot, CoffeeDbRoaster } from './schemas.ts';

export type { Fetch } from '../openfoodfacts/fetching.ts';

export const COFFEEDB_BASE_URL = 'https://www.coffeedb.pro/api/v1';
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** The largest page CoffeeDB gives, and the most ids `by-ids` takes. */
export const PAGE_LIMIT = 200;
/** The largest `offset` CoffeeDB takes. */
export const MAX_OFFSET = 10_000;
/** `cursor=start` begins a full walk. */
export const FIRST_CURSOR = 'start';

/** A date, or a UTC timestamp. */
const UPDATED_SINCE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/;
/** Printable ASCII without spaces; URLSearchParams encodes it. */
const CURSOR = /^[!-~]{1,1024}$/;

export type CoffeeDbResult<T> =
  | {
      readonly kind: 'page';
      readonly items: readonly T[];
      /** The cursor of the next page of a cursor walk; undefined at the end and on offset pages. */
      readonly nextCursor: string | undefined;
      /** `X-RateLimit-Remaining`; undefined if the header is missing or not a number. */
      readonly rateLimitRemaining: number | undefined;
    }
  | {
      /** HTTP 429: stop here and carry on at the next run. */
      readonly kind: 'rate_limited';
      readonly retryAfterSeconds: number | undefined;
      readonly rateLimitRemaining: number | undefined;
    };

export interface RoasterQuery {
  readonly offset: number;
  readonly updatedSince?: string;
}

export interface CoffeeLotQuery {
  /** FIRST_CURSOR, or the `nextCursor` of the page before. */
  readonly cursor: string;
  readonly updatedSince?: string;
}

/**
 * Every method rejects with CoffeeDbConfigurationError (no usable key, no
 * call), CoffeeDbAccessWithdrawnError or CoffeeDbRequestError.
 */
export interface CoffeeDbClient {
  listRoasters(query: RoasterQuery): Promise<CoffeeDbResult<CoffeeDbRoaster>>;
  /** Enriched lots only (ADR 0053 point 1). */
  listCoffeeLots(query: CoffeeLotQuery): Promise<CoffeeDbResult<CoffeeDbCoffeeLot>>;
  /** 1 to PAGE_LIMIT lot ids; ids CoffeeDB no longer has are left out of the answer. */
  coffeeLotsByIds(ids: readonly string[]): Promise<CoffeeDbResult<CoffeeDbCoffeeLot>>;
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

type Path = '/roasters' | '/coffee-lots' | '/coffee-lots/by-ids';

function requestUrl(path: Path, parameters: Record<string, string>): string {
  const url = new URL(`${COFFEEDB_BASE_URL}${path}`);
  url.search = new URLSearchParams(parameters).toString();
  return url.toString();
}

function invalidRequest(): Promise<never> {
  return Promise.reject(new CoffeeDbRequestError('invalid_request'));
}

function since(value: string | undefined): Record<string, string> {
  return value === undefined ? {} : { updated_since: value };
}

function isUpdatedSince(value: string | undefined): boolean {
  return value === undefined || UPDATED_SINCE.test(value);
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

async function isAccessWithdrawn(response: Response, limit: number): Promise<boolean> {
  try {
    const body = errorEnvelope.safeParse(await readJson(response, limit));
    return body.success && body.data.error.code === 'access_withdrawn';
  } catch {
    return false;
  }
}

function pageOf<T>(payload: unknown, parse: (value: unknown) => T | undefined, rateLimitRemaining: number | undefined): CoffeeDbResult<T> {
  const envelope = pageEnvelope.safeParse(payload);
  if (!envelope.success || envelope.data.data.length > PAGE_LIMIT) throw new CoffeeDbRequestError('malformed');
  const nextCursor = envelope.data.next_cursor ?? undefined;
  if (nextCursor !== undefined && !CURSOR.test(nextCursor)) throw new CoffeeDbRequestError('malformed');
  const items = envelope.data.data.map((value) => {
    const item = parse(value);
    // All or nothing: a page is never half used.
    if (item === undefined) throw new CoffeeDbRequestError('malformed');
    return item;
  });
  return { kind: 'page', items, nextCursor, rateLimitRemaining };
}

export function createCoffeeDbClient(options: CoffeeDbClientOptions): CoffeeDbClient {
  const fetchImpl: Fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const now = options.now ?? Date.now;

  async function exchange<T>(url: string, key: string, parse: (value: unknown) => T | undefined, signal: AbortSignal): Promise<CoffeeDbResult<T>> {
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
    const remaining = remainingOf(response);
    if (response.status === 429) {
      discard(response);
      return { kind: 'rate_limited', retryAfterSeconds: retryAfterOf(response, now()), rateLimitRemaining: remaining };
    }
    if (response.status === 403) {
      if (await isAccessWithdrawn(response, maxBytes)) throw new CoffeeDbAccessWithdrawnError();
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
    return pageOf(await readJson(response, maxBytes), parse, remaining);
  }

  async function get<T>(url: string, parse: (value: unknown) => T | undefined): Promise<CoffeeDbResult<T>> {
    // Read before the deadline starts: the 10 s are for CoffeeDB.
    const key = await options.apiKey();
    const result = await withDeadline<CoffeeDbResult<T> | 'timeout'>(
      timeoutMs,
      (signal) => exchange(url, key, parse, signal),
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

  return {
    listRoasters({ offset, updatedSince }) {
      if (!Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET || !isUpdatedSince(updatedSince)) return invalidRequest();
      return get(requestUrl('/roasters', { limit: String(PAGE_LIMIT), offset: String(offset), ...since(updatedSince) }), parseRoaster);
    },
    listCoffeeLots({ cursor, updatedSince }) {
      if (!CURSOR.test(cursor) || !isUpdatedSince(updatedSince)) return invalidRequest();
      return get(requestUrl('/coffee-lots', { enriched: 'true', limit: String(PAGE_LIMIT), cursor, ...since(updatedSince) }), parseCoffeeLot);
    },
    coffeeLotsByIds(ids) {
      if (ids.length === 0 || ids.length > PAGE_LIMIT || !ids.every((id) => COFFEE_LOT_ID.test(id))) return invalidRequest();
      return get(requestUrl('/coffee-lots/by-ids', { ids: ids.join(',') }), parseCoffeeLot);
    },
  };
}
