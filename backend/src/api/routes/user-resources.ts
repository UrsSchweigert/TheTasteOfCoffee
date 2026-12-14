// The routes of the three user-scoped collections (shelf, brews, recipes): five operations each, built from
// one resource definition (resources.ts).
import { IdSchema } from '../../generated/contract.ts';
import { empty, hasNoBody, json, parseBody, parseLimit, parseQuery } from '../http.ts';
import type { ApiEvent } from '../http.ts';
import type { Resource } from '../resources.ts';
import { BAD_REQUEST, attempt, jitteredDelay, run } from './kit.ts';
import type { Call, RouteDef } from './kit.ts';

export function routesOf<I extends { vocabulary_version: number }, O>(resource: Resource<I, O>): RouteDef[] {
  const collection = `/${resource.collection}`;
  const item = `${collection}/{${resource.idParam}}`;
  // Every item id in these paths is a server-generated `Id` (contracts/openapi.yaml, *IdPath).
  const none = {};
  const id = { [resource.idParam]: IdSchema };
  const idOf = (call: Call): string => call.params[resource.idParam] ?? '';
  const body = (event: ApiEvent): I | undefined =>
    parseBody(event, resource.inputSchema, resource.inputSchemaName, resource.accepts);

  return [
    {
      method: 'GET',
      path: collection,
      parameters: none,
      operation: resource.operations.list,
      handle: async ({ event, user, deps }) => {
        const query = parseQuery(event, ['cursor', 'limit']);
        if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
        const limit = parseLimit(query.get('limit'));
        if (limit === undefined) return BAD_REQUEST;
        // Fail closed: without the key no cursor is accepted or issued.
        const signer = await deps.cursorSigner();
        if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
        const given = query.get('cursor');
        const inner = given === undefined ? undefined : signer.verify(resource.collection, user, given);
        if (given !== undefined && inner === undefined) return { result: empty(400), error: 'InvalidCursorError' };
        return run(async () => {
          const page = await resource.list(deps.store, user, inner === undefined ? { limit } : { limit, cursor: inner });
          const next = page.nextCursor === undefined ? {} : { next_cursor: signer.sign(resource.collection, user, page.nextCursor) };
          return json(200, { items: page.items, ...next });
        });
      },
    },
    {
      method: 'POST',
      path: collection,
      parameters: none,
      operation: resource.operations.create,
      guard: 'no_query',
      rateLimited: true,
      handle: async ({ event, user, deps }) => {
        const input = body(event);
        if (input === undefined) return BAD_REQUEST;
        return run(async () => json(201, await attempt(() => resource.create(deps.store, user, input), deps.retryDelayMs ?? jitteredDelay)));
      },
    },
    {
      method: 'GET',
      path: item,
      parameters: id,
      operation: resource.operations.get,
      guard: 'bare',
      handle: async (call) => {
        return run(async () => {
          const found = await resource.get(call.deps.store, call.user, idOf(call));
          return found === undefined ? empty(404) : json(200, found);
        });
      },
    },
    {
      method: 'PUT',
      path: item,
      parameters: id,
      operation: resource.operations.replace,
      guard: 'no_query',
      rateLimited: true,
      handle: async (call) => {
        const input = body(call.event);
        if (input === undefined) return BAD_REQUEST;
        return run(async () => json(200, await attempt(() => resource.replace(call.deps.store, call.user, idOf(call), input), call.deps.retryDelayMs ?? jitteredDelay)));
      },
    },
    {
      method: 'DELETE',
      path: item,
      parameters: id,
      operation: resource.operations.delete,
      guard: 'bare',
      rateLimited: true,
      handle: async (call) => {
        return run(async () => {
          await attempt(() => resource.remove(call.deps.store, call.user, idOf(call)), call.deps.retryDelayMs ?? jitteredDelay);
          return empty(204);
        });
      },
    },
  ];
}
