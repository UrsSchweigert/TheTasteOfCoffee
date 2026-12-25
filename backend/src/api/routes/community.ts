// The paid community numbers of one bean, its top recipes and the rankings (ADR 0046, ADR 0047, ADR 0035
// point 14). Aggregates are read through the injected reader only; the caller is the token's subject.
import { IdSchema } from '../../generated/contract.ts';
import type { Bean } from '../../generated/contract.ts';
import { getBean } from '../catalogue.ts';
import { getBeanCommunity } from '../community.ts';
import { empty, hasNoBody, parseQuery } from '../http.ts';
import { RANKING_QUERY, listRankings } from '../rankings.ts';
import { getShelfCommunity } from '../shelf-community.ts';
import { TOP_RECIPES_QUERY, getBeanTopRecipes } from '../top-recipes.ts';
import { BAD_REQUEST, NOT_FOUND, defaultNow, outcomeOf } from './kit.ts';
import type { Call, Outcome, RouteDef } from './kit.ts';

/** beforePaid of the two community routes: the bean from the catalogue, or the 404 (also for a rejected bean). */
async function knownBean({ params, deps }: Omit<Call, 'entitled' | 'bean'>): Promise<{ readonly refuse: Outcome } | { readonly bean: Bean }> {
  const bean = await getBean(deps.store, params.bean_id ?? '');
  return bean === undefined ? { refuse: NOT_FOUND } : { bean };
}

/** The paid community numbers (M4-T11, M4-T13, ADR 0046, ADR 0047). The caller is the token's subject; nothing about the caller comes from the request. */
const communityRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/beans/{bean_id}/community',
    parameters: { bean_id: IdSchema },
    operation: 'getBeanCommunity',
    sharingConsent: true,
    guard: 'bare',
    paid: true,
    beforePaid: knownBean,
    // Give-to-get (ADR 0046): a free caller who logged a brew of this bean is let in and gets the overall only.
    paidUnless: ({ user, params, deps }) => deps.store.hasRatedBrewOfBean(user, params.bean_id ?? ''),
    handle: async ({ bean, deps, entitled }) => {
      if (bean === undefined) return { result: empty(404) };
      // Fail closed: without the aggregate store nothing is answered.
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      const reader = deps.aggregates;
      try {
        return await getBeanCommunity(reader, bean, entitled);
      } catch (error) {
        // CorruptItemError and any store failure: 500 with no body; the log has the class name only.
        return outcomeOf(error);
      }
    },
  },
  {
    method: 'GET',
    path: '/beans/{bean_id}/recipes/top',
    parameters: { bean_id: IdSchema },
    operation: 'getBeanTopRecipes',
    sharingConsent: true,
    paid: true,
    beforePaid: knownBean,
    handle: async ({ event, params, deps }) => {
      const query = parseQuery(event, TOP_RECIPES_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      try {
        return await getBeanTopRecipes(deps.aggregates, params.bean_id ?? '', query);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

/** The paid rankings (M4-T12, ADR 0046, ADR 0035 point 14): one filter at most, read through the aggregate store only. */
const rankingRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/rankings',
    parameters: {},
    operation: 'listRankings',
    sharingConsent: true,
    paid: true,
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, RANKING_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      // Fail closed: without the key no cursor is accepted or issued.
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      try {
        return await listRankings(deps.aggregates, signer, user, query);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

/**
 * The title screen's community numbers (ADR 0098). Not `paid`: it never answers 403, a free or expired caller gets
 * `overall_only` for the beans of their own rated brews and `locked` for the rest, so the handler reads the entitlement itself.
 * No query and no body (`bare`); the beans are the caller's own, from the token's subject.
 */
const shelfCommunityRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/shelf_community',
    parameters: {},
    operation: 'getShelfCommunity',
    sharingConsent: true,
    guard: 'bare',
    handle: async ({ user, deps }) => {
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      try {
        return await getShelfCommunity(deps.store, deps.aggregates, user, (deps.now ?? defaultNow)());
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

export function communityRoutes(): readonly RouteDef[] {
  return communityRoutesTable;
}

export function rankingRoutes(): readonly RouteDef[] {
  return rankingRoutesTable;
}

export function shelfCommunityRoutes(): readonly RouteDef[] {
  return shelfCommunityRoutesTable;
}
