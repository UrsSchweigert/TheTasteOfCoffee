// The HTTP API's routes: exactly the operations of contracts/openapi.yaml.
// test/api.test.ts fails if this list and the contract differ (method and path),
// or if a route's authorisation differs from the contract's `security`.

export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** Which Lambda serves a route. */
export type RouteTarget = 'api' | 'health' | 'pictures' | 'tutorials' | 'coach';

export interface ApiRoute {
  readonly method: RouteMethod;
  /** Path in the contract's (and API Gateway's) `{param}` syntax. */
  readonly path: string;
  readonly target: RouteTarget;
  /**
   * `jwt`: the Cognito JWT authorizer. `none`: only for the routes in
   * UNAUTHENTICATED_ROUTES, each backed by an ADR.
   */
  readonly auth: 'jwt' | 'none';
}

/**
 * The only routes without the authorizer. ADR 0007: `GET /health`. ADR 0049: the App
 * Store notifications route, which carries no token and is verified by Apple's signed
 * payload (docs/05 Subscriptions); it has its own, tighter route throttle (api.ts).
 * ADR 0121 and ADR 0081 point g: `GET /go/{placement_id}` is opened in the browser, which has
 * no token; it reads the path only and has its own route throttle too.
 */
export const NOTIFICATIONS_ROUTE = 'POST /apple/notifications';
export const GO_ROUTE = 'GET /go/{placement_id}';
export const UNAUTHENTICATED_ROUTES: readonly string[] = ['GET /health', NOTIFICATIONS_ROUTE, GO_ROUTE];

const api = (method: RouteMethod, path: string): ApiRoute => ({ method, path, target: 'api', auth: 'jwt' });

export const API_ROUTES: readonly ApiRoute[] = [
  api('GET', '/barcodes/{barcode}'),
  api('GET', '/barcodes/{barcode}/open_food_facts'),
  api('POST', '/beans'),
  api('GET', '/beans/{bean_id}'),
  // The pick flow (M7-T22, ADR 0067): live CoffeeDB lookups in the API function.
  api('GET', '/roaster_countries'),
  api('GET', '/roasters'),
  api('GET', '/roasters/{roaster_id}/coffees'),
  api('GET', '/catalogue_coffees/{catalogue_coffee_id}'),
  api('POST', '/beans/{bean_id}/label_photos'),
  api('POST', '/label_photos/{photo_id}/complete'),
  api('GET', '/catalogue_images/{image_id}'),
  // ADR 0069: the published curated list, and a trusted contributor's own role, consent and submissions.
  api('GET', '/curated_makers'),
  api('GET', '/curated_makers/{maker_id}/coffees'),
  api('GET', '/contributor'),
  api('PUT', '/contributor/consent'),
  api('GET', '/contributions'),
  api('POST', '/contributions'),
  api('DELETE', '/contributions/{contribution_id}'),
  api('POST', '/contributions/{contribution_id}/photos'),
  // ADR 0072 addendum (M7-T104): the server copy of a CoffeeDB picture.
  { method: 'GET', path: '/catalogue_pictures/{image_id}', target: 'pictures', auth: 'jwt' },
  // ADR 0073 (M7-T101): the daily coffees.
  api('GET', '/catalogue_daily'),
  // ADR 0095 addendum (M7-T146): a phone reports whether a picture made a good bag.
  api('PUT', '/catalogue_coffees/{catalogue_coffee_id}/look_result'),
  // ADR 0092 (M10-T18): the published brew tutorials and their pictures, a read-only function, dark behind a switch.
  { method: 'GET', path: '/tutorials', target: 'tutorials', auth: 'jwt' },
  { method: 'GET', path: '/tutorial_pictures/{picture_id}', target: 'tutorials', auth: 'jwt' },
  // ADR 0078: the AI coach, a function of its own (the only one that may call the model), dark behind its switch.
  { method: 'POST', path: '/coach/explanations', target: 'coach', auth: 'jwt' },
  { method: 'GET', path: '/coach/status', target: 'coach', auth: 'jwt' },
  { method: 'POST', path: '/coach/shop_explanations', target: 'coach', auth: 'jwt' },
  { method: 'POST', path: '/coach/brew_steps', target: 'coach', auth: 'jwt' },
  api('GET', '/shelf'),
  api('POST', '/shelf'),
  api('GET', '/shelf/{shelf_entry_id}'),
  api('PUT', '/shelf/{shelf_entry_id}'),
  api('DELETE', '/shelf/{shelf_entry_id}'),
  api('GET', '/brews'),
  api('POST', '/brews'),
  api('GET', '/brews/{brew_id}'),
  api('PUT', '/brews/{brew_id}'),
  api('DELETE', '/brews/{brew_id}'),
  api('GET', '/recipes'),
  api('POST', '/recipes'),
  api('GET', '/recipes/{recipe_id}'),
  api('PUT', '/recipes/{recipe_id}'),
  api('DELETE', '/recipes/{recipe_id}'),
  api('GET', '/profile'),
  api('PUT', '/profile'),
  api('POST', '/subscription/transactions'),
  { method: 'POST', path: '/apple/notifications', target: 'api', auth: 'none' },
  api('GET', '/beans/{bean_id}/community'),
  api('GET', '/beans/{bean_id}/recipes/top'),
  api('GET', '/rankings'),
  api('GET', '/shelf_community'),
  // ADR 0083 point j: the published editorial lists, read only.
  api('GET', '/lists'),
  api('GET', '/lists/{list_id}'),
  api('POST', '/feedback'),
  // ADR 0117: the coach rating calls no model, so the API function serves it.
  api('POST', '/coach/ratings'),
  api('POST', '/placement_events'),
  // ADR 0121: the deals of the daily Awin scan. The per-bean offers route stays contract-only.
  api('GET', '/offers/status'),
  // ADR 0127: the coffees the shop sells, matched to a person's bags on the phone.
  api('GET', '/offers/coffees'),
  api('GET', '/deals'),
  // ADR 0122: the pictures of the deals' bags. Only the stage's throttle: one open list asks for up to 36 at once.
  api('GET', '/deals/pictures/{image_id}'),
  { method: 'GET', path: '/go/{placement_id}', target: 'api', auth: 'none' },
  { method: 'GET', path: '/health', target: 'health', auth: 'none' },
  api('GET', '/export'),
  api('DELETE', '/account'),
];

export function routeKey(route: Pick<ApiRoute, 'method' | 'path'>): string {
  return `${route.method} ${route.path}`;
}
