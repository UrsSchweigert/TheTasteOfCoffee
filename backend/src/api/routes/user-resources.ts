// The routes of the three user-scoped collections (shelf, brews, recipes): five operations each, built from
// one resource definition (resources.ts).
import { IdSchema } from '../../generated/contract.ts';
import { empty, hasNoBody, json, parseBody, parseLimit, parseQuery } from '../http.ts';
import { idempotencyKeyOf, idempotently } from '../idempotency.ts';
import { pageInner, readPageInner, readSyncTime, timeToken } from '../sync-cursor.ts';
import type { ApiEvent } from '../http.ts';
import type { Resource } from '../resources.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf, run } from './kit.ts';
import type { Call, RouteDef } from './kit.ts';

export function routesOf<I extends { vocabulary_version: number }, O>(resource: Resource<I, O>): RouteDef[] {
  // Shelf and brew writes are shared data (ADR 0120); no aggregate reads a recipe. Reads and deletes are never refused.
  const shared = resource.collection === 'recipes' ? {} : ({ sharingConsent: true } as const);
  const collection = `/${resource.collection}`;
  const item = `${collection}/{${resource.idParam}}`;
  // Every item id in these paths is a server-generated `Id` (contracts/openapi.yaml, *IdPath).
  const none = {};
  const id = { [resource.idParam]: IdSchema };
  const idOf = (call: Call): string => call.params[resource.idParam] ?? '';
  const body = (event: ApiEvent, now: Date): I | undefined =>
    parseBody(event, resource.inputSchema, resource.inputSchemaName, (value) => resource.accepts(value, now));

  return [
    {
      method: 'GET',
      path: collection,
      parameters: none,
      operation: resource.operations.list,
      handle: async ({ event, user, deps }) => {
        const query = parseQuery(event, ['cursor', 'limit', 'updated_since']);
        if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
        const limit = parseLimit(query.get('limit'));
        if (limit === undefined) return BAD_REQUEST;
        // Fail closed: without the key no cursor is accepted or issued.
        const signer = await deps.cursorSigner();
        if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
        const syncList = `sync#${resource.collection}` as const;
        // The change cursor (ADR 0101): signed for this route, and a time inside; anything else is 400.
        const sinceGiven = query.get('updated_since');
        const sinceInner = sinceGiven === undefined ? undefined : signer.verify(syncList, user, sinceGiven);
        const since = sinceInner === undefined ? undefined : readSyncTime(sinceInner);
        if (sinceGiven !== undefined && since === undefined) return { result: empty(400), error: 'InvalidCursorError' };
        // The page cursor: the time of this pull, then the position (made by the repository).
        const given = query.get('cursor');
        const inner = given === undefined ? undefined : signer.verify(resource.collection, user, given);
        const read = inner === undefined ? undefined : readPageInner(inner);
        if (given !== undefined && (read === undefined || read.since !== since)) return { result: empty(400), error: 'InvalidCursorError' };
        return run(async () => {
          const change = await resource.changes(deps.store, user, {
            limit,
            ...(since === undefined ? {} : { since }),
            ...(read === undefined ? {} : { stamp: read.stamp, cursor: read.position }),
          });
          if (change.fullResync === true) return json(200, { items: [], full_resync: true });
          const stamp = change.stamp ?? 0;
          const next = change.nextCursor === undefined ? {} : { next_cursor: signer.sign(resource.collection, user, pageInner(stamp, since, change.nextCursor)) };
          return json(200, {
            items: change.items,
            ...next,
            sync_cursor: signer.sign(syncList, user, timeToken(stamp)),
            ...(since === undefined ? {} : { deleted_ids: change.deletedIds }),
          });
        });
      },
    },
    {
      method: 'POST',
      path: collection,
      parameters: none,
      operation: resource.operations.create,
      ...shared,
      guard: 'no_query',
      rateLimited: true,
      handle: async ({ event, user, deps }) => {
        const input = body(event, (deps.now ?? defaultNow)());
        if (input === undefined) return BAD_REQUEST;
        const given = idempotencyKeyOf(event);
        if (given === undefined) return BAD_REQUEST;
        const delay = deps.retryDelayMs ?? jitteredDelay;
        try {
          return await idempotently({
            store: deps.store,
            user,
            route: resource.route,
            key: given.key,
            input,
            create: async (write) => json(201, await attempt(() => resource.create(deps.store, user, input, write), delay)),
            replay: async (id) => {
              const first = await resource.get(deps.store, user, id);
              return first === undefined ? undefined : json(200, first);
            },
          });
        } catch (error) {
          return outcomeOf(error);
        }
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
      ...shared,
      guard: 'no_query',
      rateLimited: true,
      handle: async (call) => {
        const input = body(call.event, (call.deps.now ?? defaultNow)());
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
