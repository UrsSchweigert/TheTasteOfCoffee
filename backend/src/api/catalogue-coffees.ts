// The pick flow and beans made from a catalogue coffee (ADR 0067 points 1 to 6
// and its addendum of 2026-12-06; ADR 0053 points 3, 5, 6 and 7):
//
// - M7-T22, the four free read routes: GET /roaster_countries, GET /roasters,
//   GET /roasters/{roaster_id}/coffees and GET /catalogue_coffees/{id};
// - M7-T23, POST /beans with `catalogue_coffee_id`;
// - M7-T13, `catalogue_coffee` and `roaster` on every bean read.
//
// Everything from CoffeeDB comes through the lookup service
// (src/coffeedb/lookup.ts, M7-T74), which owns the switch, the 24-hour cache,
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
import { MAX_LIST_POSITION } from '../coffeedb/lookup.ts';
import type { CoffeeDbLookup, LookupCoffee, LookupResult, LookupRoaster } from '../coffeedb/lookup.ts';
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
import type { BeanRecord, Repository } from '../repository/index.ts';
import type { CursorList, CursorSigner } from './cursor.ts';
import { empty, parseLimit, privateJson } from './http.ts';
import type { ApiResult } from './http.ts';

/** The kept record's reads and the rename (M7-T13). */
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
}

/** The bean store's part: the pointer from a catalogue coffee to its bean, and the create. */
export type CatalogueCoffeeBeanStore = Pick<Repository, 'findBeanIdByCatalogueCoffee' | 'createBean'>;

export interface PickFlowOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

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

// ---- paging: our signed cursor over the source's offset ----

/** The inner cursor is the next offset, a decimal number below MAX_LIST_POSITION. */
const OFFSET = /^[1-9][0-9]{0,3}$/;

interface PagePlan {
  readonly offset: number;
  readonly limit: number;
}

/**
 * The source position of a request: the offset from our cursor (signed for
 * this list and caller), the limit from the query (1 to 100, default 50),
 * shortened so that `offset + limit` stays within the source's 1,000. Anything
 * else is 400 before any lookup.
 */
function planPage(signer: CursorSigner, list: CursorList, user: UserId, query: ReadonlyMap<string, string>): PagePlan | PickFlowOutcome {
  const limit = parseLimit(query.get('limit'));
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

/** The next cursor, when the source has more and the next position is still one the source takes. */
function nextCursor(signer: CursorSigner, list: CursorList, user: UserId, plan: PagePlan, hasMore: boolean): { next_cursor?: string } {
  const next = plan.offset + plan.limit;
  return hasMore && next < MAX_LIST_POSITION ? { next_cursor: signer.sign(list, user, String(next)) } : {};
}

function refused(found: { readonly kind: 'not_reachable' } | { readonly kind: 'caller_cap' }): PickFlowOutcome {
  return found.kind === 'caller_cap' ? CALLER_CAP : NOT_REACHABLE;
}

// ---- the answers' records ----

function roasterSummaryOf(roaster: { readonly roasterId: string; readonly name: string; readonly city: string | undefined; readonly coffeedbUrl: string }): RoasterSummary {
  return { roaster_id: roaster.roasterId, name: roaster.name, ...(roaster.city === undefined ? {} : { city: roaster.city }), coffeedb_url: roaster.coffeedbUrl };
}

/** A coffee as an item of a roaster's list. `available` is false for an archived coffee too (only the detail shows those). */
function catalogueCoffeeOf(coffee: LookupCoffee): CatalogueCoffee {
  const prefill = prefillOf(coffee);
  return {
    catalogue_coffee_id: coffee.catalogueCoffeeId,
    name: coffee.name,
    available: coffee.available && !coffee.archived,
    vocabulary_version: prefill.vocabularyVersion,
    prefill_attributes: prefill.attributes,
    coffeedb_url: coffee.coffeedbUrl,
  };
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

// ---- M7-T22: the four read routes ----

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
 * GET /roasters?country_id=: one page in CoffeeDB's A-to-Z order. A country id
 * that names no country, and every id while lookups are off or not set up, is
 * an empty page (the contract has no 404 here).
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
  const found = await lookup.roastersOfCountry(user, countryId.data, plan);
  switch (found.kind) {
    case 'not_available':
    case 'not_found':
      return emptyPage();
    case 'not_reachable':
    case 'caller_cap':
      return refused(found);
    case 'ok':
      return answer(200, RoasterPageSchema, { items: found.value.items.map(roasterSummaryOf), ...nextCursor(signer, list, user, plan, found.value.hasMore) });
  }
}

/**
 * GET /roasters/{roaster_id}/coffees: one page, archived coffees left out, the
 * rest sorted A to Z within the page. Unknown, not at CoffeeDB, or off: 404.
 */
export async function listRoasterCoffees(
  coffeeDb: CoffeeDbDependencies | undefined,
  signer: CursorSigner,
  user: UserId,
  roasterId: string,
  query: ReadonlyMap<string, string>,
): Promise<PickFlowOutcome> {
  const list: CursorList = `coffees#${roasterId}`;
  const plan = planPage(signer, list, user, query);
  if (!isPlan(plan)) return plan;
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return NOT_FOUND;
  const found = await lookup.coffeesOfRoaster(user, roasterId, plan);
  switch (found.kind) {
    case 'not_available':
    case 'not_found':
      return NOT_FOUND;
    case 'not_reachable':
    case 'caller_cap':
      return refused(found);
    case 'ok': {
      const items = found.value.items.filter((coffee) => !coffee.archived).map(catalogueCoffeeOf).sort(compareCoffees);
      return answer(200, CatalogueCoffeePageSchema, { items, ...nextCursor(signer, list, user, plan, found.value.hasMore) });
    }
  }
}

/** GET /catalogue_coffees/{id}: the coffee (archived ones too, with available false) and its bean, if one was made. */
export async function getCatalogueCoffee(
  store: Pick<CatalogueCoffeeBeanStore, 'findBeanIdByCatalogueCoffee'>,
  coffeeDb: CoffeeDbDependencies | undefined,
  user: UserId,
  catalogueCoffeeId: string,
): Promise<PickFlowOutcome> {
  const lookup = coffeeDb?.lookup;
  if (lookup === undefined) return NOT_FOUND;
  const found = await lookup.coffee(user, catalogueCoffeeId);
  switch (found.kind) {
    case 'not_available':
    case 'not_found':
      return NOT_FOUND;
    case 'not_reachable':
    case 'caller_cap':
      return refused(found);
    case 'ok': {
      const beanId = await store.findBeanIdByCatalogueCoffee(catalogueCoffeeId);
      return answer(200, CatalogueCoffeeDetailSchema, { ...catalogueCoffeeOf(found.value), ...(beanId === undefined ? {} : { bean_id: beanId }) });
    }
  }
}

// ---- M7-T23: a bean from a catalogue coffee ----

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
  );
  return withCatalogueCoffee(record, coffeeDb, caller, coffee);
}

// ---- M7-T13: the kept coffee name and the roaster on bean reads ----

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
