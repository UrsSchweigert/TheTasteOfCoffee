// The editorial lists (ADR 0083 point j): the index is free; one list is paid except the free one (the newest published list that has a coffee).
// Order for the detail route: 404 for an unknown or unpublished list, then the entitlement. The 404, the free check and the
// answer of one request come from one read of the published lists, so a cache that runs out in between cannot split them.
import { IdSchema } from '../../generated/contract.ts';
import { empty, hasNoBody, parseQuery } from '../http.ts';
import type { PublishedList } from '../../repository/editorial-list-read.ts';
import type { ApiEvent } from '../http.ts';
import { LISTS_QUERY, editorialListCoffees, listEditorialLists } from '../lists.ts';
import type { EditorialListReader } from '../lists.ts';
import { BAD_REQUEST, NOT_FOUND, outcomeOf } from './kit.ts';
import type { Outcome, RouteDef } from './kit.ts';

/** The published lists as this request first read them; the event is one object per request. */
const snapshots = new WeakMap<ApiEvent, Promise<readonly PublishedList[]>>();

async function listOfRequest(event: ApiEvent, reader: EditorialListReader, listId: string): Promise<PublishedList | undefined> {
  let snapshot = snapshots.get(event);
  if (snapshot === undefined) {
    snapshot = reader.published();
    snapshots.set(event, snapshot);
  }
  return (await snapshot).find((list) => list.listId === listId);
}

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
    beforePaid: async ({ event, params, deps }): Promise<{ readonly refuse: Outcome } | { readonly bean?: never }> => {
      if (deps.lists === undefined) return { refuse: { result: empty(500), error: 'ListsUnavailable' } };
      if ((await listOfRequest(event, deps.lists, params.list_id ?? '')) === undefined) return { refuse: NOT_FOUND };
      return {};
    },
    // The free list is open to everyone.
    paidUnless: async ({ event, params, deps }) => deps.lists !== undefined && (await listOfRequest(event, deps.lists, params.list_id ?? ''))?.free === true,
    handle: async ({ event, params, deps }) => {
      if (deps.lists === undefined) return { result: empty(500), error: 'ListsUnavailable' };
      const list = await listOfRequest(event, deps.lists, params.list_id ?? '');
      return list === undefined ? NOT_FOUND : { result: editorialListCoffees(list) };
    },
  },
];

export function listRoutes(): readonly RouteDef[] {
  return listRoutesTable;
}
