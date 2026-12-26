// The browse lists of curated coffees (ADR 0069 point 3). Free and shared: the caller only has to be signed in; the
// token's subject only binds the cursor.
import { IdSchema } from '../../generated/contract.ts';
import { CURATED_LIST_QUERY, listCuratedMakerCoffees, listCuratedMakers } from '../curated-find.ts';
import type { CuratedBrowse, PageRequest } from '../curated-find.ts';
import { empty, hasNoBody, json, parseLimit, parseQuery } from '../http.ts';
import { BAD_REQUEST, run } from './kit.ts';
import type { Call, Outcome, RouteDef } from './kit.ts';

async function listed({ event, user, deps }: Call, operation: (store: CuratedBrowse, request: PageRequest) => Promise<object | undefined>): Promise<Outcome> {
  const query = parseQuery(event, CURATED_LIST_QUERY);
  const limit = query === undefined ? undefined : parseLimit(query.get('limit'));
  if (query === undefined || limit === undefined || !hasNoBody(event)) return BAD_REQUEST;
  // Fail closed: without the key no cursor is accepted or issued.
  const signer = await deps.cursorSigner();
  if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
  const store = deps.curated;
  if (store === undefined) return { result: empty(500), error: 'CuratedStoreMissing' };
  return run(async () => {
    const page = await operation(store, { signer, user, cursor: query.get('cursor'), limit });
    return page === undefined ? empty(404) : json(200, page);
  });
}

const curatedRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/curated_makers',
    parameters: {},
    operation: 'listCuratedMakers',
    handle: (call) => listed(call, listCuratedMakers),
  },
  {
    method: 'GET',
    path: '/curated_makers/{maker_id}/coffees',
    // MakerIdPath: the contract's `Id`.
    parameters: { maker_id: IdSchema },
    operation: 'listCuratedMakerCoffees',
    handle: (call) => listed(call, (store, request) => listCuratedMakerCoffees(store, call.params.maker_id ?? '', request)),
  },
];

export function curatedRoutes(): readonly RouteDef[] {
  return curatedRoutesTable;
}
