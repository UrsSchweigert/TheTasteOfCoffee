// The admin Highlight pool routes (M7-T146; ADR 0095; contracts/admin.openapi.yaml 0.7.0).
// Their own Lambda and entry (src/handlers/admin-highlight.ts), with its own role: the
// one table, nothing else.
//
//   GET /admin/highlight_pool               the flagged coffees, newest flag first (cursor, limit, quality, country_id)
//   PUT /admin/highlight_pool/{coffee_id}   set one coffee's flag to good or poor
//
// The PUT is an own-record write without a dry run (ADMIN_OWN_RECORD_WRITES): it
// changes only that coffee's flag, repeating it changes nothing, and it is not
// audited separately.
//
// Order of checks for every request:
// 1. Route: method and `rawPath`. No match is 404, no body.
// 2. Caller: operatorFromEvent. Not an operator, or the client id is not configured, is 403.
// 3. Input: the path id, the query (its own names), the body (the contract's strict schema), 400 otherwise.
// 4. The store. A coffee that is unknown to the server (no flag, no cached or way-back record) is 404.
// 5. The answer is parsed against the contract's response schema before it is sent.
//
// The coffee's name comes from the 24-hour CoffeeDB cache and is only in the response; it is
// never stored. One log line per request: operation, status, request id and, on failure, the
// error class name. Never an id, a body or a token.
import type { z } from 'zod';
import { countryCodeOfId, countryId, roasterId } from '../coffeedb/ids.ts';
import { empty, hasNoBody, json, parseJsonBody, parseLimit, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import type { LogEntry } from '../api/router.ts';
import { AdminHighlightPoolItemSchema, AdminHighlightPoolPageSchema, CursorSchema, HighlightQualityChangeSchema, HighlightQualitySchema, IdSchema } from '../generated/admin.ts';
import type { HighlightFlag, HighlightSource, HighlightStore } from '../repository/coffeedb-store.ts';
import { decodeCursor, encodeCursor } from '../repository/cursor.ts';
import { InvalidCursorError } from '../repository/errors.ts';
import { operatorFromEvent } from './operator.ts';

export interface AdminHighlightDependencies {
  readonly store: HighlightStore;
  /** The operator app client id (OPERATOR_CLIENT_ID). Absent: every request is refused (403). */
  readonly operatorClientId: string | undefined;
  /** The clock; default the system clock. */
  readonly now?: () => Date;
  /** One structured line per request. */
  readonly log?: (entry: LogEntry) => void;
}

interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
}

const bad = (): Outcome => ({ result: empty(400) });
const reply = <T>(schema: z.ZodType<T>, body: unknown): Outcome => {
  const parsed = schema.safeParse(body);
  // An answer that does not fit its own contract is a bug or a corrupt item; it is never sent.
  return parsed.success ? { result: json(200, parsed.data) } : { result: empty(500), error: 'ResponseInvalid' };
};

/** The sort key of a cursor: the flag's time and coffee id. The list is newest first, then by id. */
const CURSOR_KEY = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|[0-9A-Za-z_-]{1,64}$/;

const newestFirst = (a: HighlightFlag, b: HighlightFlag): number =>
  a.setAt < b.setAt ? 1 : a.setAt > b.setAt ? -1 : a.catalogueCoffeeId < b.catalogueCoffeeId ? -1 : a.catalogueCoffeeId > b.catalogueCoffeeId ? 1 : 0;

/** The coffee's name from the cache, when it is there and the source knows the coffee. */
async function nameOf(store: HighlightStore, catalogueCoffeeId: string): Promise<string | undefined> {
  const stored = await store.readCoffee(catalogueCoffeeId);
  return stored.cache?.kind === 'ok' ? stored.cache.value.name : undefined;
}

async function itemOf(store: HighlightStore, flag: HighlightFlag): Promise<unknown> {
  const name = await nameOf(store, flag.catalogueCoffeeId);
  return {
    catalogue_coffee_id: flag.catalogueCoffeeId,
    quality: flag.quality,
    set_at: flag.setAt,
    ...(flag.countryCode === undefined ? {} : { country_id: countryId(flag.countryCode) }),
    ...(name === undefined ? {} : { name }),
  };
}

async function list(event: ApiEvent, deps: AdminHighlightDependencies): Promise<Outcome> {
  const query = parseQuery(event, ['cursor', 'limit', 'quality', 'country_id']);
  if (query === undefined || !hasNoBody(event)) return bad();
  const limit = parseLimit(query.get('limit'));
  const rawCursor = query.get('cursor');
  const rawQuality = query.get('quality');
  const rawCountry = query.get('country_id');
  const quality = rawQuality === undefined ? undefined : HighlightQualitySchema.safeParse(rawQuality);
  const country = rawCountry === undefined ? undefined : IdSchema.safeParse(rawCountry);
  if (limit === undefined || quality?.success === false || country?.success === false) return bad();
  if (rawCursor !== undefined && !CursorSchema.safeParse(rawCursor).success) return bad();
  const after = rawCursor === undefined ? undefined : decodeCursor(rawCursor, (key) => CURSOR_KEY.test(key)).split('|');
  // An id that is no country of ours matches no coffee.
  const code = country === undefined ? undefined : countryCodeOfId(country.data);
  const flags = (await deps.store.listHighlightFlags())
    .filter((flag) => quality === undefined || flag.quality === quality.data)
    .filter((flag) => country === undefined || (code !== undefined && flag.countryCode === code))
    .sort(newestFirst)
    .filter((flag) => {
      if (after === undefined) return true;
      const [setAt = '', id = ''] = after;
      return newestFirst({ ...flag, setAt, catalogueCoffeeId: id }, flag) < 0;
    });
  const page = flags.slice(0, limit);
  const last = page.at(-1);
  const items = await Promise.all(page.map((flag) => itemOf(deps.store, flag)));
  return reply(AdminHighlightPoolPageSchema, {
    items,
    ...(flags.length > limit && last !== undefined ? { next_cursor: encodeCursor(`${last.setAt}|${last.catalogueCoffeeId}`) } : {}),
  });
}

/** The ids a first flag needs, from the cache and the way back only (no source call); undefined when the server does not know the coffee. */
async function sourceOf(store: HighlightStore, catalogueCoffeeId: string): Promise<HighlightSource | undefined> {
  const stored = await store.readCoffee(catalogueCoffeeId);
  if (stored.cache?.kind === 'not_found') return undefined;
  const cached = stored.cache?.kind === 'ok' ? stored.cache.value : undefined;
  const coffeeId = stored.source?.coffeeId ?? cached?.id;
  const roasterSlug = stored.source?.roasterSlug ?? cached?.roasterSlug;
  if (coffeeId === undefined || roasterSlug === undefined) return undefined;
  const roaster = await store.readRoaster(roasterId(roasterSlug));
  const countryCode = roaster.cache?.kind === 'ok' ? roaster.cache.value.countryCode : undefined;
  return { coffeeId, roasterSlug, countryCode };
}

async function set(event: ApiEvent, deps: AdminHighlightDependencies, rawId: string | undefined): Promise<Outcome> {
  const coffeeId = IdSchema.safeParse(rawId);
  if (!coffeeId.success || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, HighlightQualityChangeSchema);
  if (body === undefined) return bad();
  const source = await sourceOf(deps.store, coffeeId.data);
  const flag = await deps.store.setHighlightQuality(coffeeId.data, body.quality, source, (deps.now ?? (() => new Date()))());
  if (flag === undefined) return { result: empty(404) };
  return reply(AdminHighlightPoolItemSchema, await itemOf(deps.store, flag));
}

const SET_PATH = /^\/admin\/highlight_pool\/([^/]{1,64})$/;

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The operations of this module, for the structural tests. */
export const HIGHLIGHT_OPERATIONS: readonly string[] = ['adminListHighlightPool', 'adminSetHighlightQuality'];

/** The handler of the admin Highlight Lambda. It never throws: every failure is a status. */
export function createAdminHighlightApi(deps: AdminHighlightDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const requestId = event.requestContext?.requestId ?? '';
    const finish = (operation: string, outcome: Outcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }) });
      return outcome.result;
    };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const method = event.requestContext?.http?.method;
    const setId = method === 'PUT' ? SET_PATH.exec(event.rawPath)?.[1] : undefined;
    const operation = method === 'GET' && event.rawPath === '/admin/highlight_pool' ? 'adminListHighlightPool' : setId === undefined ? undefined : 'adminSetHighlightQuality';
    if (operation === undefined) return finish('adminNoRoute', { result: empty(404) });
    try {
      const operator = operatorFromEvent(event, deps.operatorClientId);
      if (operator === undefined) {
        return finish(operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      return finish(operation, operation === 'adminListHighlightPool' ? await list(event, deps) : await set(event, deps, setId));
    } catch (error) {
      if (error instanceof InvalidCursorError) return finish(operation, { result: empty(400), error: errorName(error) });
      return finish(operation, { result: empty(500), error: errorName(error) });
    }
  };
}
