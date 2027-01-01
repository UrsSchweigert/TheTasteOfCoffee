// The offers reads and the bag pictures (token, free) and the redirect (no token, ADR 0081 point g).
import { IdSchema } from '../../generated/contract.ts';
import { json } from '../http.ts';
import { getDealPicture, goToPlacement, listDeals, listOfferCoffees, offersStatus } from '../offers.ts';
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
    path: '/offers/coffees',
    parameters: {},
    operation: 'listOfferCoffees',
    guard: 'bare',
    // As above: the user is not read, stored or logged, and the answer is the same for everyone.
    handle: ({ deps }) => run(async () => json(200, await listOfferCoffees(deps.offers, (deps.now ?? defaultNow)()))),
  },
  {
    method: 'GET',
    path: '/deals',
    parameters: {},
    operation: 'listDeals',
    guard: 'bare',
    handle: async ({ deps }) => {
      const { body, error } = await listDeals(deps.offers, (deps.now ?? defaultNow)());
      return { result: json(200, body), ...(error === undefined ? {} : { error }) };
    },
  },
  {
    method: 'GET',
    path: '/deals/pictures/{image_id}',
    // ImageIdPath: the contract's `Id`.
    parameters: { image_id: IdSchema },
    operation: 'getDealPicture',
    guard: 'bare',
    // As above: the user is not read, stored or logged.
    handle: ({ params, deps }) => getDealPicture(deps.offers, params.image_id ?? '', (deps.now ?? defaultNow)()),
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
