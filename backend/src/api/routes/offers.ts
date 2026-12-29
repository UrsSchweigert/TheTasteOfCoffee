// The offers reads (token, free) and the redirect (no token, ADR 0081 point g).
import { json } from '../http.ts';
import { goToPlacement, listDeals, offersStatus } from '../offers.ts';
import { defaultNow, run } from './kit.ts';
import type { RouteDef } from './kit.ts';
import type { PublicRouteDef } from './subscription.ts';

const offerRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/offers/status',
    parameters: {},
    operation: 'getOffersStatus',
    guard: 'bare',
    // The token only lets the caller in: the user is not read, stored or logged.
    handle: ({ deps }) => run(async () => json(200, await offersStatus(deps.offers, (deps.now ?? defaultNow)()))),
  },
  {
    method: 'GET',
    path: '/deals',
    parameters: {},
    operation: 'listDeals',
    guard: 'bare',
    handle: ({ deps }) => run(async () => json(200, await listDeals(deps.offers, (deps.now ?? defaultNow)()))),
  },
];

/** No guard: the redirect reads no query, header, cookie or body, so nothing of them can change or refuse it. */
const offerPublicRoutesTable: readonly PublicRouteDef[] = [
  {
    method: 'GET',
    path: '/go/{placement_id}',
    operation: 'goToPlacement',
    handle: ({ params, deps }) => goToPlacement(deps.offers, params.placement_id ?? '', (deps.now ?? defaultNow)()),
  },
];

export function offerRoutes(): readonly RouteDef[] {
  return offerRoutesTable;
}

export function offerPublicRoutes(): readonly PublicRouteDef[] {
  return offerPublicRoutesTable;
}
