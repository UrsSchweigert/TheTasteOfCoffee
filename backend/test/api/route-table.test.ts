// The shared route table and matcher (M19-T34): the matcher's rules, and every route of the app router
// against contracts/openapi.yaml (method, path, operation id, auth, and the input guard each route
// carries). Behaviour of the router itself is pinned in route-matching.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, ROUTES } from '../../src/api/router.ts';
import { ADMIN_PART, APP_PART, parameterNames, patternOf, refusedByGuard, routeMatcher } from '../../src/api/route-table.ts';
import type { HttpMethod, InputGuard, PathRoute } from '../../src/api/route-table.ts';
import { OPENAPI_FILE, parseOpenApi } from '../../scripts/codegen/paths.ts';
import { apiEvent } from './helpers.ts';

describe('the matcher', () => {
  const table: (PathRoute & { readonly name: string })[] = [
    { name: 'list', method: 'GET', path: '/things' },
    { name: 'one', method: 'GET', path: '/things/{thing_id}' },
    { name: 'sub', method: 'GET', path: '/things/{thing_id}/parts/{part_id}' },
    { name: 'add', method: 'POST', path: '/things' },
  ];

  it('picks the first route of the method whose shape fits, with the parameters by name and in order', () => {
    const match = routeMatcher(table, APP_PART);
    expect(match('GET', '/things')?.route.name).toBe('list');
    expect(match('POST', '/things')?.route.name).toBe('add');
    expect(match('GET', '/things/a')).toMatchObject({ route: { name: 'one' }, params: { thing_id: 'a' }, values: ['a'] });
    expect(match('GET', '/things/a/parts/b')).toMatchObject({ route: { name: 'sub' }, params: { thing_id: 'a', part_id: 'b' }, values: ['a', 'b'] });
  });

  it.each(['/things/', '/things//', '//things', 'things', '', '/things/a/', '/things/a/parts', '/things/a/parts/', '/things/a/parts//', '/Things', '/things/a/b', '/x/things'])('%j matches nothing', (path) => {
    expect(routeMatcher(table, APP_PART)('GET', path)).toBeUndefined();
    expect(routeMatcher(table, APP_PART)('PUT', path)).toBeUndefined();
  });

  it('treats the path as sent: an encoded slash stays inside one part, nothing is decoded', () => {
    const match = routeMatcher(table, APP_PART);
    expect(match('GET', '/things/a%2Fb')?.params).toEqual({ thing_id: 'a%2Fb' });
    expect(match('GET', '/things/%41')?.params).toEqual({ thing_id: '%41' });
    expect(match('GET', '/things/a\nb')?.params).toEqual({ thing_id: 'a\nb' });
  });

  it('matches the method exactly and a non-string path or method never', () => {
    const match = routeMatcher(table, APP_PART);
    for (const method of ['get', 'HEAD', 'OPTIONS', 'PATCH', 'DELETE', '', undefined, null, 1]) expect(match(method, '/things')).toBeUndefined();
    for (const path of [undefined, null, 1, {}, ['/things']]) expect(match('GET', path)).toBeUndefined();
  });

  it('caps a part at the length of the table: the app none, the admin routers 64 characters', () => {
    expect(routeMatcher(table, APP_PART)('GET', `/things/${'a'.repeat(5000)}`)?.route.name).toBe('one');
    expect(routeMatcher(table, ADMIN_PART)('GET', `/things/${'a'.repeat(64)}`)?.route.name).toBe('one');
    expect(routeMatcher(table, ADMIN_PART)('GET', `/things/${'a'.repeat(65)}`)).toBeUndefined();
    expect(routeMatcher(table, ADMIN_PART)('GET', '/things/')).toBeUndefined();
  });

  it('reads a template: names in order, a regular expression with one group per parameter, and refuses other shapes', () => {
    expect(parameterNames('/a/{x_1}/b/{y}')).toEqual(['x_1', 'y']);
    expect(patternOf('/admin/tutorials/{method_id}', ADMIN_PART).source.replace(/\\\//g, '/')).toBe('^/admin/tutorials/([^/]{1,64})$');
    for (const bad of ['a/b', '/a/{B}', '/a/x-y', '/a/{x}y', '/a/', '//a', '/a/{}']) expect(() => parameterNames(bad), bad).toThrow();
  });

  it('applies the input guards: bare is no query and no body; no_query only no query; none checks nothing', () => {
    const none = apiEvent('GET', '/x');
    const query = apiEvent('GET', '/x', { query: 'a=1' });
    const body = apiEvent('POST', '/x', { json: {} });
    const refused = (guard: InputGuard | undefined): boolean[] => [none, query, body].map((event) => refusedByGuard(guard, event));
    expect(refused('bare')).toEqual([false, true, true]);
    expect(refused('no_query')).toEqual([false, true, false]);
    expect(refused(undefined)).toEqual([false, false, false]);
  });
});

interface Operation {
  readonly operationId: string;
  readonly security?: readonly unknown[];
  readonly requestBody?: unknown;
  readonly parameters?: readonly { readonly $ref?: string; readonly in?: string }[];
  readonly 'x-cupmark-entitlement'?: string;
}
interface OpenApi {
  readonly paths: Record<string, Record<string, Operation>>;
  readonly components: { readonly parameters: Record<string, { readonly in: string }> };
}
const contract = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi;
const VERBS = new Set(['get', 'put', 'post', 'delete']);

function queryParameters(operation: Operation): number {
  return (operation.parameters ?? []).filter((parameter) => (parameter.$ref === undefined ? parameter.in : contract.components.parameters[parameter.$ref.split('/').at(-1) ?? '']?.in) === 'query').length;
}

/** The contract's operations, keyed `METHOD path`. */
const declared = new Map<string, Operation>();
for (const [path, item] of Object.entries(contract.paths)) {
  for (const [verb, operation] of Object.entries(item)) if (VERBS.has(verb)) declared.set(`${verb.toUpperCase()} ${path}`, operation);
}

/** Routes served by other Lambdas or not built yet (their own routers and tests): the health check and the M8 routes. */
const NOT_SERVED_HERE = (path: string): boolean =>
  path === '/health' ||
  path.startsWith('/curated_makers') ||
  path.startsWith('/contributor') ||
  path.startsWith('/contributions') ||
  // The offers routes are in the contract (0.48.0) but not served yet; the tasks that serve them drop these three lines.
  path === '/offers/status' ||
  path === '/deals' ||
  path === '/lists' ||
  path === '/lists/{list_id}' ||
  path === '/beans/{bean_id}/offers' ||
  path.startsWith('/go/');

describe('the app route table against contracts/openapi.yaml', () => {
  const served = new Map<string, PathRoute & { readonly operation: string; readonly guard?: InputGuard | undefined; readonly paid?: true }>();
  for (const route of [...ROUTES, ...PUBLIC_ROUTES]) served.set(`${route.method} ${route.path}`, route);

  it('serves exactly the contract operations (method, path, operation id), none twice', () => {
    expect(served.size).toBe(ROUTES.length + PUBLIC_ROUTES.length);
    const expected = [...declared].filter(([key]) => !NOT_SERVED_HERE(key.split(' ')[1] ?? '')).map(([key, operation]) => `${key} ${operation.operationId}`);
    expect([...served].map(([key, route]) => `${key} ${route.operation}`).sort()).toEqual(expected.sort());
  });

  it('every path template has the contract parameter names, so params are read by the contract name', () => {
    for (const route of [...ROUTES, ...PUBLIC_ROUTES]) {
      expect(route.path, route.operation).toMatch(/^\/[a-z_]+(?:\/(?:[a-z_]+|\{[a-z_]+\}))*$/);
      expect(Object.keys(contract.paths), route.operation).toContain(route.path);
    }
  });

  it('a route is public exactly where the contract says `security: []`', () => {
    const publicKeys = new Set(PUBLIC_ROUTES.map((route) => `${route.method} ${route.path}`));
    for (const [key, operation] of declared) {
      if (!served.has(key)) continue;
      expect({ key, public: publicKeys.has(key) }).toEqual({ key, public: Array.isArray(operation.security) && operation.security.length === 0 });
    }
  });

  it('a route declares its input guard from the contract: bare where the operation has neither query parameters nor a body, no_query where it has a body and no query parameters', () => {
    // The routes that check their own input: the lists and filters (query parameters), the coach routes
    // (their own order of checks, ADR 0078) and the routes whose contract takes a body of their own kind.
    const OWN_INPUT = new Set(['postCoachExplanation', 'postCoachShopExplanation', 'postCoachBrewStep', 'getCoachStatus']);
    for (const [key, route] of served) {
      const operation = declared.get(key);
      if (operation === undefined) throw new Error(key);
      const hasBody = operation.requestBody !== undefined;
      const queries = queryParameters(operation);
      const expected: InputGuard | undefined = OWN_INPUT.has(route.operation) || queries > 0 ? undefined : hasBody ? 'no_query' : 'bare';
      expect({ key, guard: route.guard }, `${key} ${JSON.stringify(operation.parameters ?? [])}`).toEqual({ key, guard: expected });
    }
  });

  it('only GET, PUT, POST and DELETE are routes (the contract has no other verb, and no 405)', () => {
    const methods: HttpMethod[] = [...served.values()].map((route) => route.method);
    expect(new Set(methods)).toEqual(new Set(['GET', 'PUT', 'POST', 'DELETE']));
  });
});
