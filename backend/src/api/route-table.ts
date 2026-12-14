// The route table shared by the app API and the five admin routers (M19-T34, M19-T35; assessment B9):
// the route shape (a method and a path template as in the contracts), the one matcher, and the guards
// every route used to repeat (a query string allowed or not, a body allowed or not).
//
// Matching, for every router: the method as sent (upper case only) and `rawPath` as sent, never decoded,
// against the template; the first route of the method whose shape fits wins. A literal segment must be
// equal, a `{parameter}` is one non-empty segment without a slash, at most `part` long (the admin routers
// cap it at 64 characters; the app has no cap and checks the value against the contract's pattern later).
// A trailing slash, an extra or a missing segment, another method (HEAD and OPTIONS included) and a path
// or method that is not a string match nothing: the caller answers 404 with no body (the contracts declare
// no 405). Nothing here reads a token, a body or a header; the order of the checks stays with each router.
import { hasNoBody, parseQuery } from './http.ts';
import type { ApiEvent } from './http.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** The app's path part: any non-empty text without a slash (the id patterns are checked afterwards). */
export const APP_PART = '[^/]+';
/** The admin routers' path part: 1 to 64 characters without a slash (the handlers validate the value). */
export const ADMIN_PART = '[^/]{1,64}';

/** What a table needs of a route: a method and a path template as in the contract (`/beans/{bean_id}/community`). */
export interface PathRoute {
  readonly method: HttpMethod;
  readonly path: string;
}

/** What a route's input must look like before its handler runs, for the routes whose input is not parsed by the handler alone. */
export type InputGuard =
  /** No query string and no body (GET, DELETE and the POSTs without a body). */
  | 'bare'
  /** No query string; the handler checks the body (content type, size, schema). */
  | 'no_query';

/** True if the request has no query string at all (and so no query parameter). */
export function noQuery(event: ApiEvent): boolean {
  return parseQuery(event, [])?.size === 0;
}

/** True if the route's guard refuses the request (answer 400). A route without a guard checks its own input. */
export function refusedByGuard(guard: InputGuard | undefined, event: ApiEvent): boolean {
  if (guard === undefined) return false;
  if (!noQuery(event)) return true;
  return guard === 'bare' && !hasNoBody(event);
}

const SEGMENT = /^(?:[A-Za-z0-9_]+|\{[a-z][a-z0-9_]*\})$/;
const PARAMETER = /^\{([a-z][a-z0-9_]*)\}$/;

/** The parameter names of a template, in order. Throws on a template this module does not understand. */
export function parameterNames(path: string): string[] {
  if (!path.startsWith('/')) throw new Error(`route path without a leading slash: ${path}`);
  const names: string[] = [];
  for (const segment of path.slice(1).split('/')) {
    if (!SEGMENT.test(segment)) throw new Error(`unsupported route path segment: ${path}`);
    const name = PARAMETER.exec(segment)?.[1];
    if (name !== undefined) names.push(name);
  }
  return names;
}

/** The regular expression of a template: `^/a/([^/]{1,64})/b$`, every parameter one capture group. */
export function patternOf(path: string, part: string): RegExp {
  parameterNames(path);
  return new RegExp(`^${path.replace(/\{[a-z][a-z0-9_]*\}/g, `(${part})`)}$`);
}

export interface Matched<R> {
  readonly route: R;
  /** The path parameters by name, as sent. */
  readonly params: Record<string, string>;
  /** The same values in path order. */
  readonly values: string[];
}

/** A matcher over a table: the first route whose method and path fit, or undefined. */
export function routeMatcher<R extends PathRoute>(routes: readonly R[], part: string): (method: unknown, rawPath: unknown) => Matched<R> | undefined {
  const compiled = routes.map((route) => ({ route, names: parameterNames(route.path), pattern: patternOf(route.path, part) }));
  return (method, rawPath) => {
    if (typeof rawPath !== 'string') return undefined;
    for (const { route, names, pattern } of compiled) {
      if (route.method !== method) continue;
      const found = pattern.exec(rawPath);
      if (found === null) continue;
      const values = found.slice(1);
      return { route, params: Object.fromEntries(names.map((name, index) => [name, values[index] ?? ''])), values };
    }
    return undefined;
  };
}
