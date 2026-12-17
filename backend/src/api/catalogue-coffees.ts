// The pick flow and beans made from a catalogue coffee (ADR 0067 points 1 to 6
// and its addendum of 2026-12-06; ADR 0053 points 3, 5, 6 and 7):
//
// - the four read routes (paid since ADR 0093; the router checks the entitlement first): GET /roaster_countries, GET /roasters,
//   GET /roasters/{roaster_id}/coffees and GET /catalogue_coffees/{id};
// - POST /beans with `catalogue_coffee_id`;
// - `catalogue_coffee` and `roaster` on every bean read.
//
// Everything from CoffeeDB comes through the lookup service
// (src/coffeedb/lookup.ts), which owns the switch, the 24-hour cache,
// the way back from our ids and the limits; this module never calls CoffeeDB
// and never sees the key. The caller is the token's subject, used by the
// lookup for the caller's day cap only. No request field reaches CoffeeDB but
// our ids, a cursor position and a limit.
//
// What a lookup answers, and what each route makes of it:
//
// | lookup        | /roaster_countries   | /roasters  | coffees, one coffee, POST /beans | bean reads                   |
// | ok            | 200 ok               | 200 page   | 200 / 201                        | catalogue_coffee and roaster |
// | not_available | 200 not_available    | 200 empty  | 404                              | kept name, no roaster        |
// | not_found     | (never)              | 200 empty  | 404                              | kept name, no roaster        |
// | not_reachable | 503                  | 503        | 503                              | kept name, no roaster        |
// | caller_cap    | 429                  | 429        | 429                              | kept name, no roaster        |
//
// So a bean read never fails because of CoffeeDB (it is never 503 or 429),
// and a bean without a catalogue coffee causes no lookup at all. The lookup's
// `source` (CoffeeDB's UUID and slug) is used only for the kept record; no
// answer is built from it, and every answer is built field by field and
// checked against the contract before it is sent. Answers with CoffeeDB text
// are `Cache-Control: private, no-store`. CoffeeDB text is never logged: the
// router logs the operation, the status and a fixed error name only.
import type { UserId } from '../auth/user-id.ts';
import { coffeeCoffeeDbUrl } from '../coffeedb/ids.ts';
import { MAX_LIST_POSITION, SOURCE_PAGE } from '../coffeedb/lookup.ts';
import type { CoffeeDbLookup, LookupCoffee, LookupResult, LookupRoaster, LookupRoasterSummary } from '../coffeedb/lookup.ts';
import { countryLabel, prefillOf } from '../coffeedb/prefill.ts';
import {
  BeanCatalogueCoffeeSchema,
  CatalogueCoffeeDetailSchema,
  CatalogueCoffeePageSchema,
  IdSchema,
  RoasterCountryListSchema,
  RoasterPageSchema,
  RoasterSchema,
} from '../generated/contract.ts';
import type { Bean, BeanCreate, CatalogueCoffee, Roaster, RoasterCountry, RoasterSummary } from '../generated/contract.ts';
import { keptCoffeeItem } from '../repository/coffeedb-store.ts';
import type { CoffeeDbStore, KeptCoffee } from '../repository/coffeedb-store.ts';
import { CorruptItemError, InvalidCursorError, ItemNotFoundError } from '../repository/index.ts';
import type { BeanRecord, IdempotencyWrite, Repository } from '../repository/index.ts';
import type { CursorList, CursorSigner } from './cursor.ts';
import { ROASTER_LIMIT_QUERY, empty, parseLimit, privateJson } from './http.ts';
import type { ApiResult } from './http.ts';

/** The kept record's reads and the rename. */
export type KeptCoffeeStore = Pick<CoffeeDbStore, 'readKeptCoffee' | 'renameKeptCoffee'>;

/**
 * What the API needs of CoffeeDB: the lookup service and the kept records.
 * No lookup means "not set up": as the switch off (bean reads answer the kept
 * name). No dependencies at all: the same for the pick flow, and a bean read
 * answers the bean as stored (200, without catalogue_coffee, as the kept
 * record cannot be read).
 */
export interface CoffeeDbDependencies {
  readonly lookup?: CoffeeDbLookup;
  readonly kept: KeptCoffeeStore;
  /**
   * Whether pictures are on (the `pictures-enabled` switch and a
   * bucket). Absent or false: `image_id` is left out of every coffee, as if
   * the coffee had no picture.
   */
  readonly picturesOn?: () => Promise<boolean>;
  /**
   * Whether the CoffeeDB switch is on, read by the router before the entitlement (ADR 0093 point 2). Absent: on
   * whenever there is a lookup (the lookup itself still answers its own off).
   */
  readonly switchOn?: () => Promise<boolean>;
}

/** The bean store's part: the pointer from a catalogue coffee to its bean, and the create. */
export type CatalogueCoffeeBeanStore = Pick<Repository, 'findBeanIdByCatalogueCoffee' | 'createBean'>;

export interface PickFlowOutcome {
  readonly result: ApiResult;
  readonly error?: string;
  /** How many source coffees a list left out (logged as a number only). */
  readonly dropped?: number;
}

/** The most extra source pages one coffee list request reads to fill a page (ADR 0070 point 1.3). */
export const MAX_EXTRA_SOURCE_PAGES = 2;

/** CoffeeDB could not be asked (down, slow, our shared budget, its 429): 503. */
export class CoffeeDbNotReachableError extends Error {
  public override readonly name = 'CoffeeDbNotReachableError';
}

/** The caller's lookups of the UTC day are used up: 429. */
export class CoffeeDbCallerCapError extends Error {
  public override readonly name = 'CoffeeDbCallerCapError';
}

/** The query names of the two lists. */
export const ROASTERS_QUERY = ['country_id', 'cursor', 'limit'] as const;
export const ROASTER_COFFEES_QUERY = ['cursor', 'limit'] as const;

const BAD_REQUEST: PickFlowOutcome = { result: empty(400) };
const NOT_FOUND: PickFlowOutcome = { result: empty(404), error: ItemNotFoundError.name };
const NOT_REACHABLE: PickFlowOutcome = { result: empty(503), error: CoffeeDbNotReachableError.name };
const CALLER_CAP: PickFlowOutcome = { result: empty(429), error: CoffeeDbCallerCapError.name };

/** An answer checked against its contract schema; one that does not fit is never sent (CorruptItemError, 500). */
function answer(status: number, schema: { safeParse(value: unknown): { success: boolean; data?: unknown } }, body: unknown): PickFlowOutcome {
  const checked = schema.safeParse(body);
  if (!checked.success) throw new CorruptItemError('a pick-flow answer does not fit the contract');
  return { result: privateJson(status, checked.data) };
}

// ---- paging: our signed cursor over fixed source pages ----

/**
 * The source is read in fixed pages of 200 at offsets 0 to 800 (ADR 0070
 * points 1.3 and 3.4); the app's pages, of any `limit`, are cut from them.
 * The roasters' inner cursor is the next position in the list, a decimal
 * number below MAX_LIST_POSITION; the coffees' is `<source page offset>-<items
 * of that page already served>` (the page after leaving out what is not
 * offered, sorted), both signed for this list and caller.
 */
const OFFSET = /^[1-9][0-9]{0,2}$/;
const COFFEE_POSITION = /^(0|[1-9][0-9]{0,2})-(0|[1-9][0-9]{0,2})$/;

interface PagePlan {
  readonly offset: number;
  readonly limit: number;
}

/**
 * The position of a roaster-list request: the offset from our cursor (signed
 * for this list and caller), the limit from the query (1 to 200, default 50:
 * the route's own range, `RoasterLimitQuery`), shortened so that `offset +
 * limit` stays within the source's 1,000. Anything else is 400 before any
 * lookup. `LimitQuery` (1 to 100) stays for every other list.
 */
function planPage(signer: CursorSigner, list: CursorList, user: UserId, query: ReadonlyMap<string, string>): PagePlan | PickFlowOutcome {
  const limit = parseLimit(query.get('limit'), ROASTER_LIMIT_QUERY);
  if (limit === undefined) return BAD_REQUEST;
  const given = query.get('cursor');
  if (given === undefined) return { offset: 0, limit };
  const inner = signer.verify(list, user, given);
  const offset = inner !== undefined && OFFSET.test(inner) ? Number(inner) : undefined;
  if (offset === undefined || offset >= MAX_LIST_POSITION) return { result: empty(400), error: InvalidCursorError.name };
  return { offset, limit: Math.min(limit, MAX_LIST_POSITION - offset) };
}

function isPlan(value: PagePlan | PickFlowOutcome): value is PagePlan {
  return 'offset' in value;
}

/** Where a coffee list request starts: a source page and the items of it already served. */
interface CoffeeStart {
  readonly pageOffset: number;
  readonly skip: number;
}

function planCoffeePage(
  signer: CursorSigner,
  list: CursorList,
  user: UserId,
  query: ReadonlyMap<string, string>,
): { readonly limit: number; readonly start: CoffeeStart } | PickFlowOutcome {
  const limit = parseLimit(query.get('limit'));
  if (limit === undefined) return BAD_REQUEST;
  const given = query.get('cursor');
  if (given === undefined) return { limit, start: { pageOffset: 0, skip: 0 } };
  const inner = signer.verify(list, user, given);
  const match = inner === undefined ? null : COFFEE_POSITION.exec(inner);
  const pageOffset = match?.[1] === undefined ? undefined : Number(match[1]);
  const skip = match?.[2] === undefined ? undefined : Number(match[2]);
  // Only a cursor this server issues: a page offset of the fixed pages, a count within one page, and never the start.
  if (pageOffset === undefined || skip === undefined || pageOffset % SOURCE_PAGE !== 0 || pageOffset + SOURCE_PAGE > MAX_LIST_POSITION || skip >= SOURCE_PAGE || (pageOffset === 0 && skip === 0)) {
    return { result: empty(400), error: InvalidCursorError.name };
  }
  return { limit, start: { pageOffset, skip } };
}

function refused(found: { readonly kind: 'not_reachable' } | { readonly kind: 'caller_cap' }): PickFlowOutcome {
  return found.kind === 'caller_cap' ? CALLER_CAP : NOT_REACHABLE;
}

// ---- the answers' records ----

const SUMMARY_WEBSITE_MAX = 200;

/** The website of a list item, only if, trimmed and at most 200 characters (a longer one is dropped, never cut: a cut URL is another URL), it is an https URL with a host and no user or password. Never logged. */
export function httpsWebsiteOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (Array.from(text).length > SUMMARY_WEBSITE_MAX) return undefined;
  if (!/^https:\/\//i.test(text)) return undefined;
  if (/\s/.test(text) || Array.from(text).some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return undefined; // the URL parser would silently strip tabs and newlines
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.hostname === '' || url.username !== '' || url.password !== '') return undefined;
  return text;
}

export function roasterSummaryOf(roaster: { readonly roasterId: string; readonly name: string; readonly city: string | undefined; readonly coffeedbUrl: string; readonly website?: string | undefined }): RoasterSummary {
  const website = httpsWebsiteOf(roaster.website);
  return {
    roaster_id: roaster.roasterId,
    name: roaster.name,
    ...(roaster.city === undefined ? {} : { city: roaster.city }),
    ...(website === undefined ? {} : { website }),
    coffeedb_url: roaster.coffeedbUrl,
  };
}

/** Offered: on sale and not archived. The source is asked for offered coffees only; this is the second check. */
function isOffered(coffee: LookupCoffee): boolean {
  return coffee.available && !coffee.archived;
}

/** A coffee as an item of a list (always `available: true` there, ADR 0070) or of the detail, where `available` is false for an archived coffee too. */
export function catalogueCoffeeOf(coffee: LookupCoffee, pictures: boolean): CatalogueCoffee {
  const prefill = prefillOf(coffee);
  return {
    catalogue_coffee_id: coffee.catalogueCoffeeId,
    name: coffee.name,
    available: coffee.available && !coffee.archived,
    vocabulary_version: prefill.vocabularyVersion,
    prefill_attributes: prefill.attributes,
    coffeedb_url: coffee.coffeedbUrl,
    ...(pictures && coffee.imageId !== undefined ? { image_id: coffee.imageId } : {}),
    // The roaster's declared categories (ADR 0053 point 5): ids in the mapping's vocabulary version, left out when none maps.
    ...(coffee.flavourCategories === undefined || coffee.flavourCategories.length === 0 ? {} : { flavour_categories: [...coffee.flavourCategories] }),
  };
}

/** Whether pictures are on; a switch that cannot be read is off. */
export async function picturesAreOn(coffeeDb: CoffeeDbDependencies): Promise<boolean> {
  try {
    return (await coffeeDb.picturesOn?.()) === true;
  } catch {
    return false;
  }
}

/** A locale-independent sort key: compatibility-decomposed, marks removed, lower-cased without a locale. */
function sortKey(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

function byCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A to Z by the normalised name, then the name as given, then our id (stable for equal names). */
export function compareCoffees(a: CatalogueCoffee, b: CatalogueCoffee): number {
  return byCodeUnits(sortKey(a.name), sortKey(b.name)) || byCodeUnits(a.name, b.name) || byCodeUnits(a.catalogue_coffee_id, b.catalogue_coffee_id);
}

// ---- the four read routes ----

/** GET /roaster_countries. Off or not set up: `not_available` with no items, and no source call. */
export async function listRoasterCountries(coffeeDb: CoffeeDbDependencies | undefined, user: UserId): Promise<PickFlowOutcome> {
  const notAvailable = (): PickFlowOutcome => answer(200, RoasterCountryListSchema, { status: 'not_available', items: [] });
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return notAvailable();
  const found = await lookup.roasterCountries(user);
  switch (found.kind) {
    case 'not_available':
      return notAvailable();
    case 'not_found':
      // The countries are never cached as "not found"; should one appear, the list cannot be answered.
      return NOT_REACHABLE;
    case 'not_reachable':
    case 'caller_cap':
      return refused(found);
    case 'ok': {
      const items: RoasterCountry[] = found.value.map((country) => ({
        country_id: country.countryId,
        label: countryLabel(country.countryCode, country.sourceName),
        country_code: country.countryCode,
      }));
      return answer(200, RoasterCountryListSchema, { status: 'ok', items });
    }
  }
}

/**
 * GET /roasters?country_id=: one page in CoffeeDB's A-to-Z order. The
 * source is read in fixed pages of 200 (cached per page), and the app's page,
 * of any limit up to 200 and from any cursor, is cut from them: at most two
 * source pages per request, none when they are cached. A list ends at the
 * source's 1,000. A country id that names no country, and every id while
 * lookups are off or not set up, is an empty page (the contract has no 404
 * here). A later source page that cannot be had fails the whole request (503
 * or 429), so a page is never short for that reason.
 */
export async function listRoasters(coffeeDb: CoffeeDbDependencies | undefined, signer: CursorSigner, user: UserId, query: ReadonlyMap<string, string>): Promise<PickFlowOutcome> {
  const countryId = IdSchema.safeParse(query.get('country_id'));
  if (!countryId.success) return BAD_REQUEST;
  const list: CursorList = `roasters#${countryId.data}`;
  const plan = planPage(signer, list, user, query);
  if (!isPlan(plan)) return plan;
  const emptyPage = (): PickFlowOutcome => answer(200, RoasterPageSchema, { items: [] });
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return emptyPage();
  const firstPage = plan.offset - (plan.offset % SOURCE_PAGE);
  const lastPage = plan.offset + plan.limit - 1 - ((plan.offset + plan.limit - 1) % SOURCE_PAGE);
  const loaded: LookupRoasterSummary[] = [];
  let sourceHasMore = false;
  for (let pageOffset = firstPage; pageOffset <= lastPage; pageOffset += SOURCE_PAGE) {
    const found = await lookup.roastersOfCountry(user, countryId.data, pageOffset);
    if (found.kind === 'not_reachable' || found.kind === 'caller_cap') return refused(found);
    if (found.kind !== 'ok') {
      // Off, or no such country: an empty page. A later page the source no longer has ends the list.
      if (pageOffset === firstPage) return emptyPage();
      sourceHasMore = false;
      break;
    }
    loaded.push(...found.value.items);
    // A short page that claims more would shift every later position: it is the end.
    sourceHasMore = found.value.hasMore && found.value.items.length === SOURCE_PAGE;
    if (!sourceHasMore) break;
  }
  const from = plan.offset - firstPage;
  const to = from + plan.limit;
  const more = loaded.length > to || (loaded.length === to && sourceHasMore && plan.offset + plan.limit < MAX_LIST_POSITION);
  const next = more ? { next_cursor: signer.sign(list, user, String(plan.offset + plan.limit)) } : {};
  return answer(200, RoasterPageSchema, { items: loaded.slice(from, to).map(roasterSummaryOf), ...next });
}

/**
 * GET /roasters/{roaster_id}/coffees: one page of the coffees the roaster
 * offers (ADR 0070 point 1). The source is asked with `available=true`
 * in fixed pages of 200 (cached per page); anything archived or not available
 * that still arrives is dropped, and each source page is sorted A to Z. The
 * app's page is cut from the sorted pages. When dropping leaves a page short
 * and the source says more follow, the next source page is read in the same
 * request, at most MAX_EXTRA_SOURCE_PAGES times; then the answer is full, ends
 * the list, or carries `next_cursor` (nothing is lost). Nothing is read ahead
 * of that. Unknown, not at CoffeeDB, or off: 404. If a page after the first
 * cannot be had, the page so far is answered with a cursor to it.
 */
export async function listRoasterCoffees(
  coffeeDb: CoffeeDbDependencies | undefined,
  signer: CursorSigner,
  user: UserId,
  roasterId: string,
  query: ReadonlyMap<string, string>,
): Promise<PickFlowOutcome> {
  const list: CursorList = `coffees#${roasterId}`;
  const plan = planCoffeePage(signer, list, user, query);
  if (!('limit' in plan)) return plan;
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return NOT_FOUND;
  const { limit } = plan;
  const sign = (pageOffset: number, skip: number): { next_cursor: string } => ({ next_cursor: signer.sign(list, user, [pageOffset, skip].join('-')) });
  const items: CatalogueCoffee[] = [];
  const pictures = coffeeDb !== undefined && (await picturesAreOn(coffeeDb));
  // Dropped in the source pages this request looked at (a re-read cached page counts again).
  let dropped = 0;
  let extra = 0;
  let pageOffset = plan.start.pageOffset;
  let skip = plan.start.skip;
  let next: { next_cursor?: string } = {};
  for (;;) {
    const found = await lookup.offeredCoffeesOfRoaster(user, roasterId, pageOffset);
    if (found.kind !== 'ok') {
      if (items.length === 0 && pageOffset === plan.start.pageOffset) {
        if (found.kind === 'not_reachable' || found.kind === 'caller_cap') return refused(found);
        return NOT_FOUND;
      }
      // A read-on that failed: answer what is full so far, and point at the page that was not read.
      next = found.kind === 'not_reachable' || found.kind === 'caller_cap' ? sign(pageOffset, 0) : {};
      break;
    }
    const offered = found.value.items.filter(isOffered);
    dropped += found.value.items.length - offered.length;
    const sorted = offered.map((coffee) => catalogueCoffeeOf(coffee, pictures)).sort(compareCoffees);
    const taken = sorted.slice(skip, skip + (limit - items.length));
    items.push(...taken);
    const served = skip + taken.length;
    if (served < sorted.length) {
      next = sign(pageOffset, served);
      break;
    }
    // This source page is used up.
    const nextOffset = pageOffset + SOURCE_PAGE;
    if (!found.value.hasMore || nextOffset + SOURCE_PAGE > MAX_LIST_POSITION) break;
    if (items.length >= limit || extra >= MAX_EXTRA_SOURCE_PAGES) {
      next = sign(nextOffset, 0);
      break;
    }
    extra += 1;
    pageOffset = nextOffset;
    skip = 0;
  }
  // A page that spans two source pages is two sorted runs: sort the whole page. Cursor positions stay counted per source page.
  items.sort(compareCoffees);
  const outcome = answer(200, CatalogueCoffeePageSchema, { items, ...next });
  return { ...outcome, dropped };
}

/**
 * GET /catalogue_coffees/{id}: the coffee (archived ones too, with available
 * false), its bean if one was made, and `roaster_description` while the
 * descriptions switch is on (ADR 0076). This is the only caller that
 * asks the lookup for the description; the answer is `private, no-store`.
 */
export async function getCatalogueCoffee(
  store: Pick<CatalogueCoffeeBeanStore, 'findBeanIdByCatalogueCoffee'>,
  coffeeDb: CoffeeDbDependencies | undefined,
  user: UserId,
  catalogueCoffeeId: string,
): Promise<PickFlowOutcome> {
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return NOT_FOUND;
  const found = await lookup.coffee(user, catalogueCoffeeId, { description: true });
  switch (found.kind) {
    case 'not_available':
    case 'not_found':
      return NOT_FOUND;
    case 'not_reachable':
    case 'caller_cap':
      return refused(found);
    case 'ok': {
      const beanId = await store.findBeanIdByCatalogueCoffee(catalogueCoffeeId);
      const pictures = coffeeDb !== undefined && (await picturesAreOn(coffeeDb));
      const description = found.value.description;
      return answer(200, CatalogueCoffeeDetailSchema, {
        ...catalogueCoffeeOf(found.value, pictures),
        ...(beanId === undefined ? {} : { bean_id: beanId }),
        ...(description === undefined ? {} : { roaster_description: description }),
      });
    }
  }
}

// ---- a bean from a catalogue coffee ----

/**
 * POST /beans with `catalogue_coffee_id` (the schema already refused it with a
 * barcode). The coffee is looked up (cache first); then one transaction writes
 * the unverified bean (the request's attributes as `picked_attributes`, the
 * coffee and roaster as our ids), the `CATCOFFEE#` pointer and the kept
 * record. Off, not set up or unknown: ItemNotFoundError (404); not reachable:
 * CoffeeDbNotReachableError (503); the caller's cap: CoffeeDbCallerCapError
 * (429); a coffee that has a bean: CatalogueCoffeeTakenError (409). In each
 * of these nothing is written.
 */
export async function createBeanFromCatalogueCoffee(
  store: Pick<CatalogueCoffeeBeanStore, 'createBean'>,
  coffeeDb: CoffeeDbDependencies | undefined,
  input: BeanCreate & { readonly catalogue_coffee_id: string },
  caller: UserId,
  now: Date,
  idempotency?: IdempotencyWrite,
): Promise<Bean> {
  const lookup = coffeeDb?.lookup;
  if (coffeeDb === undefined || lookup === undefined) throw new ItemNotFoundError('no such catalogue coffee');
  const id = input.catalogue_coffee_id;
  const found = await lookup.coffee(caller, id);
  if (found.kind === 'not_reachable') throw new CoffeeDbNotReachableError('CoffeeDB could not be asked');
  if (found.kind === 'caller_cap') throw new CoffeeDbCallerCapError('the caller cap is used up');
  if (found.kind !== 'ok') throw new ItemNotFoundError('no such catalogue coffee');
  const coffee = found.value;
  if (coffee.catalogueCoffeeId !== id) throw new CorruptItemError('the looked-up coffee has another id');
  const kept: KeptCoffee = {
    catalogueCoffeeId: id,
    coffeeId: coffee.source.coffeeId,
    roasterId: coffee.roasterId,
    roasterSlug: coffee.source.roasterSlug,
    name: coffee.name,
  };
  const record = await store.createBean(
    {
      vocabularyVersion: input.vocabulary_version,
      openFoodFactsMatch: false,
      pickedAttributes: input.attributes,
      catalogueCoffee: { catalogueCoffeeId: id, roasterId: coffee.roasterId, keptRecord: keptCoffeeItem(kept, now) },
    },
    caller,
    idempotency,
  );
  return withCatalogueCoffee(record, coffeeDb, caller, coffee);
}

// ---- the kept coffee name and the roaster on bean reads ----

/** A lookup whose table or account failure must not fail a bean read: it then counts as no answer. */
async function quietly<T>(lookup: () => Promise<LookupResult<T>>): Promise<LookupResult<T> | undefined> {
  try {
    return await lookup();
  } catch {
    return undefined;
  }
}

function roasterOf(roaster: LookupRoaster): Roaster | undefined {
  const candidate = {
    roaster_id: roaster.roasterId,
    name: roaster.name,
    ...(roaster.city === undefined ? {} : { city: roaster.city }),
    ...(roaster.website === undefined ? {} : { website: roaster.website }),
    ...(roaster.countryId === undefined || roaster.countryCode === undefined ? {} : { country_id: roaster.countryId, country_code: roaster.countryCode }),
    coffeedb_url: roaster.coffeedbUrl,
    link_source: 'catalogue' as const,
  };
  const parsed = RoasterSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The bean as answered: for a bean made from a catalogue coffee,
 * `catalogue_coffee` always (the name of a lookup within the 24-hour cache,
 * else the kept name) and `roaster` only from a live or cached lookup. A
 * lookup with a new name renames the kept record. Every other bean is
 * returned as stored, with no lookup, no switch read and no item read.
 *
 * `known` is the coffee a create just looked up (no second lookup, and its
 * name is the kept one). The kept record of a bean from a catalogue coffee is
 * written with the bean, so a missing one is CorruptItemError (500) when the
 * lookup cannot name the coffee either. Without a lookup (not set up) the
 * kept name is answered, as with lookups off; without any CoffeeDB
 * dependency the bean is answered as stored.
 */
export async function withCatalogueCoffee(record: BeanRecord, coffeeDb: CoffeeDbDependencies | undefined, user: UserId, known?: LookupCoffee): Promise<Bean> {
  const ref = record.catalogueCoffee;
  if (ref === undefined || coffeeDb === undefined) return record.bean;
  const id = ref.catalogueCoffeeId;
  const lookup = coffeeDb.lookup;
  const [kept, found] = await Promise.all([
    known === undefined ? coffeeDb.kept.readKeptCoffee(id) : Promise.resolve(undefined),
    known !== undefined
      ? Promise.resolve<LookupResult<LookupCoffee>>({ kind: 'ok', value: known })
      : lookup === undefined
        ? Promise.resolve<LookupResult<LookupCoffee>>({ kind: 'not_available' })
        : quietly(() => lookup.coffee(user, id)),
  ]);
  const coffee = found?.kind === 'ok' && found.value.catalogueCoffeeId === id ? found.value : undefined;

  let catalogueCoffee: { catalogue_coffee_id: string; name: string; coffeedb_url: string };
  if (coffee !== undefined) {
    catalogueCoffee = { catalogue_coffee_id: id, name: coffee.name, coffeedb_url: coffee.coffeedbUrl };
    if (kept !== undefined && kept.name !== coffee.name) {
      // The kept name follows CoffeeDB; a failed rename changes nothing in the answer.
      try {
        await coffeeDb.kept.renameKeptCoffee(kept, coffee.name);
      } catch {
        // The next read tries again.
      }
    }
  } else if (kept !== undefined) {
    catalogueCoffee = { catalogue_coffee_id: id, name: kept.name, coffeedb_url: coffeeCoffeeDbUrl(kept.coffeeId) };
  } else {
    throw new CorruptItemError('a bean from a catalogue coffee has no kept record');
  }
  const checked = BeanCatalogueCoffeeSchema.safeParse(catalogueCoffee);
  if (!checked.success) throw new CorruptItemError('a kept coffee does not fit the contract');

  // The roaster only from a lookup that answered for the coffee: never from the kept record.
  const roasterId = coffee === undefined ? undefined : (ref.roasterId ?? coffee.roasterId);
  const roasterFound = roasterId === undefined || lookup === undefined ? undefined : await quietly(() => lookup.roaster(user, roasterId));
  const roaster = roasterFound?.kind === 'ok' ? roasterOf(roasterFound.value) : undefined;
  return { ...record.bean, catalogue_coffee: checked.data, ...(roaster === undefined ? {} : { roaster }) };
}
