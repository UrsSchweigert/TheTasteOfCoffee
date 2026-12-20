// The pick flow (roaster countries, roasters, their coffees, one catalogue coffee), "New today", the look result
// and the tutorials. Paid since ADR 0093 for everything that reads CoffeeDB (the router checks the stage switch, then the
// entitlement, before any handler here runs); the tutorials stay free;
// CoffeeDB not reachable is 503 and the caller's day cap 429 on the pick-flow routes only.
import { IdSchema, LookResultReportSchema } from '../../generated/contract.ts';
import { LOOK_CANDIDATE_DEFAULT, LOOK_CANDIDATE_MAX } from '../../coffeedb/daily.ts';
import { getCatalogueCoffee, listRoasterCoffees, listRoasterCountries, listRoasters, ROASTERS_QUERY, ROASTER_COFFEES_QUERY } from '../catalogue-coffees.ts';
import type { PickFlowOutcome } from '../catalogue-coffees.ts';
import { getCatalogueDaily } from '../catalogue-daily.ts';
import { dailyGate, lookupGate } from '../coffeedb-gate.ts';
import { empty, hasNoBody, parseJsonBody, parseLimit, parseQuery } from '../http.ts';
import { putLookResult } from '../look-result.ts';
import { getTutorials } from '../tutorials.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf } from './kit.ts';
import type { Outcome, RouteDef } from './kit.ts';

/** The contract's LookLimitQuery (M7-T150): the look candidates of GET /catalogue_daily. */
const LOOK_LIMIT_QUERY = { minimum: 1, maximum: LOOK_CANDIDATE_MAX, default: LOOK_CANDIDATE_DEFAULT } as const;

async function pickFlowOutcome(operation: () => Promise<PickFlowOutcome>): Promise<Outcome> {
  try {
    return await operation();
  } catch (error) {
    return outcomeOf(error);
  }
}

/** The pick flow (ADR 0067, ADR 0053 point 7) and the tutorials. Shared: the caller only has to be signed in; the token's subject counts for the day cap. */
const catalogueRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/tutorials',
    parameters: {},
    operation: 'getTutorials',
    guard: 'bare',
    // No caller is read: the answer is the same for every signed-in user (the token only limits the rate).
    handle: async ({ event, deps }) => {
      return getTutorials(deps.tutorials, event);
    },
  },
  {
    method: 'GET',
    path: '/roaster_countries',
    parameters: {},
    operation: 'listRoasterCountries',
    guard: 'bare',
    paid: true,
    gate: lookupGate,
    handle: async ({ user, deps }) => {
      return pickFlowOutcome(() => listRoasterCountries(deps.coffeeDb, user));
    },
  },
  {
    method: 'GET',
    path: '/roasters',
    parameters: {},
    operation: 'listRoasters',
    paid: true,
    gate: lookupGate,
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, ROASTERS_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      // Fail closed: without the key no cursor is accepted or issued.
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      return pickFlowOutcome(() => listRoasters(deps.coffeeDb, signer, user, query));
    },
  },
  {
    method: 'GET',
    path: '/roasters/{roaster_id}/coffees',
    // RoasterIdPath: the contract's `Id`.
    parameters: { roaster_id: IdSchema },
    operation: 'listRoasterCoffees',
    paid: true,
    gate: lookupGate,
    handle: async ({ event, user, params, deps }) => {
      const query = parseQuery(event, ROASTER_COFFEES_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      return pickFlowOutcome(() => listRoasterCoffees(deps.coffeeDb, signer, user, params.roaster_id ?? '', query));
    },
  },
  {
    method: 'GET',
    path: '/catalogue_daily',
    parameters: {},
    operation: 'getCatalogueDaily',
    paid: true,
    gate: dailyGate,
    handle: async ({ event, deps }) => {
      const query = parseQuery(event, ['country_id', 'look_limit']);
      const rawCountry = query?.get('country_id');
      const country = rawCountry === undefined ? undefined : IdSchema.safeParse(rawCountry);
      // look_limit: 1 to 300, default 30 (M7-T150, M7-T162: the contract's LookLimitQuery); anything else is 400.
      const lookLimit = query === undefined ? undefined : parseLimit(query.get('look_limit'), LOOK_LIMIT_QUERY);
      if (query === undefined || country?.success === false || lookLimit === undefined || !hasNoBody(event)) return BAD_REQUEST;
      const now = (deps.now ?? defaultNow)();
      // Paid since ADR 0093: the router's central check has run before this.
      return pickFlowOutcome(() => getCatalogueDaily(deps.daily, deps.coffeeDb, now, country?.data, lookLimit));
    },
  },
  {
    method: 'PUT',
    path: '/catalogue_coffees/{catalogue_coffee_id}/look_result',
    parameters: { catalogue_coffee_id: IdSchema },
    operation: 'putCatalogueCoffeeLookResult',
    guard: 'no_query',
    rateLimited: true,
    paid: true,
    handle: async ({ event, user, params, deps }) => {
      const body = parseJsonBody(event, LookResultReportSchema);
      if (body === undefined) return BAD_REQUEST;
      return pickFlowOutcome(() =>
        putLookResult(
          deps.lookReports,
          user,
          params.catalogue_coffee_id ?? '',
          body.result,
          (deps.now ?? defaultNow)(),
          deps.lookReportDailyCap,
          (call) => attempt(call, deps.retryDelayMs ?? jitteredDelay),
        ),
      );
    },
  },
  {
    method: 'GET',
    path: '/catalogue_coffees/{catalogue_coffee_id}',
    // CatalogueCoffeeIdPath: the contract's `Id`.
    parameters: { catalogue_coffee_id: IdSchema },
    operation: 'getCatalogueCoffee',
    guard: 'bare',
    paid: true,
    gate: lookupGate,
    handle: async ({ user, params, deps }) => {
      return pickFlowOutcome(() => getCatalogueCoffee(deps.store, deps.coffeeDb, user, params.catalogue_coffee_id ?? ''));
    },
  },
];

export function catalogueRoutes(): readonly RouteDef[] {
  return catalogueRoutesTable;
}
