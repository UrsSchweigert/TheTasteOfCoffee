// The editorial lists (ADR 0083 point j): the index is free; one list is paid except the free one (the newest published).
// Order for the detail route: 404 for an unknown or unpublished list, then the entitlement.
import { IdSchema } from '../../generated/contract.ts';
import { empty, hasNoBody, parseQuery } from '../http.ts';
import { LISTS_QUERY, editorialListCoffees, findPublishedList, listEditorialLists } from '../lists.ts';
import { BAD_REQUEST, NOT_FOUND, outcomeOf } from './kit.ts';
import type { Outcome, RouteDef } from './kit.ts';

const listRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/lists',
    parameters: {},
    operation: 'listEditorialLists',
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, LISTS_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      if (deps.lists === undefined) return { result: empty(500), error: 'ListsUnavailable' };
      // Fail closed: without the key no cursor is accepted or issued.
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      try {
        return { result: await listEditorialLists(deps.lists, signer, user, query) };
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
  {
    method: 'GET',
    path: '/lists/{list_id}',
    parameters: { list_id: IdSchema },
    operation: 'getEditorialList',
    guard: 'bare',
    paid: true,
    beforePaid: async ({ params, deps }): Promise<{ readonly refuse: Outcome } | { readonly bean?: never }> => {
      if (deps.lists === undefined) return { refuse: { result: empty(500), error: 'ListsUnavailable' } };
      if ((await findPublishedList(deps.lists, params.list_id ?? '')) === undefined) return { refuse: NOT_FOUND };
      return {};
    },
    // The free list is open to everyone.
    paidUnless: async ({ params, deps }) => deps.lists !== undefined && (await findPublishedList(deps.lists, params.list_id ?? ''))?.free === true,
    handle: async ({ params, deps }) => {
      if (deps.lists === undefined) return { result: empty(500), error: 'ListsUnavailable' };
      const list = await findPublishedList(deps.lists, params.list_id ?? '');
      return list === undefined ? NOT_FOUND : { result: editorialListCoffees(list) };
    },
  },
];

export function listRoutes(): readonly RouteDef[] {
  return listRoutesTable;
}
