// GET /tutorials (M10-T15; ADR 0092 points 7 and 9; contracts/openapi.yaml 0.34.0, getTutorials): the published brew tutorials,
// texts and picture ids, the same for every signed-in user.
//
// - Behind the token like every route, but nothing here reads who the caller is: the token only limits the rate (at the
//   gateway). There is no user field in the request or the answer, nothing is stored per person and nothing is written.
// - The switch `/cupmark/<stage>/tutorials-enabled` is off unless exactly `on` (read once per start, at most 60 seconds
//   stale). Off, or without a configured store: `{ "available": false }` and nothing else, and the app shows its shipped
//   content.
// - On: every published method (a method never published is absent, the app keeps its shipped texts for it), `contract_version`
//   of the reference file, and `revision`, the global revision, also sent as the `ETag`. An `If-None-Match` with the same
//   value is 304 with no body. Only published items are read: a draft is never read, so none can be returned.
// - Answers are `Cache-Control: private`. One log line per request (the router's): operation, status, request id, the error
//   class name on failure. Never a text, a picture id or a header.
import { TutorialETagSchema, TutorialsSchema } from '../generated/contract.ts';
import type { TutorialReadStore } from '../repository/tutorial-store.ts';
import { TUTORIAL_CONTRACT_VERSION, TUTORIAL_METHODS } from '../tutorials/reference.ts';
import { empty } from './http.ts';
import type { ApiEvent, ApiResult } from './http.ts';

export interface TutorialsDependencies {
  readonly store: TutorialReadStore;
  /** The switch. Off unless exactly `on` (src/coffeedb/switch.ts, tutorialsSwitch). */
  readonly enabled: () => Promise<boolean>;
}

export interface TutorialsOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

const PRIVATE = 'private, no-cache';

const answer = (body: unknown, etag?: string): TutorialsOutcome => {
  const parsed = TutorialsSchema.safeParse(body);
  // An answer that does not fit its own contract is a bug or a corrupt item; it is never sent.
  if (!parsed.success) return { result: empty(500), error: 'ResponseInvalid' };
  return { result: { statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': PRIVATE, ...(etag === undefined ? {} : { etag }) }, body: JSON.stringify(parsed.data) } };
};

/** A request header by its lower-case name; the event may lack headers at run time. */
const headerOf = (headers: Readonly<Record<string, string | undefined>> | undefined, name: string): string | undefined => headers?.[name];

/** The If-None-Match value; undefined when the header is absent, null when it is not a quoted revision (400). */
function ifNoneMatch(event: ApiEvent): string | null | undefined {
  const value = headerOf(event.headers, 'if-none-match');
  const parsed = value === undefined ? undefined : TutorialETagSchema.safeParse(value);
  return parsed === undefined ? undefined : parsed.success ? parsed.data : null;
}

/** The answer of GET /tutorials. `deps` absent: the feature is not configured, which reads as off. */
export async function getTutorials(deps: TutorialsDependencies | undefined, event: ApiEvent): Promise<TutorialsOutcome> {
  const known = ifNoneMatch(event);
  if (known === null) return { result: empty(400) };
  if (deps === undefined) return answer({ available: false });
  if (!(await deps.enabled())) return answer({ available: false });
  const { revision, methods } = await deps.store.readPublished();
  const etag = `"${String(revision)}"`;
  if (known === etag) return { result: { statusCode: 304, headers: { etag, 'cache-control': PRIVATE } } };
  const order = (method: string): number => (TUTORIAL_METHODS as readonly string[]).indexOf(method);
  return answer(
    {
      available: true,
      contract_version: TUTORIAL_CONTRACT_VERSION,
      revision,
      methods: [...methods]
        .sort((a, b) => order(a.methodId) - order(b.methodId))
        .map((method) => ({
          method_id: method.methodId,
          revision: method.revision,
          ...(method.heroPhotoId === undefined ? {} : { hero_photo_id: method.heroPhotoId }),
          steps: method.steps.map((step) => ({ step_id: step.stepId, text_en: step.textEn, text_de: step.textDe, ...(step.photoId === undefined ? {} : { photo_id: step.photoId }) })),
        })),
    },
    etag,
  );
}

// ---- the tutorials function (M10-T18 deploys it): the two app routes of the tutorials, nothing else ----

export interface TutorialsReadDependencies {
  readonly tutorials: TutorialsDependencies | undefined;
  readonly log?: (entry: { readonly operation: string; readonly status: number; readonly request_id: string; readonly error?: string }) => void;
}

/**
 * The handler of the small read-only tutorials function (ADR 0092 point 8). It serves GET /tutorials and nothing else, reads
 * no caller identity (the token only limits the rate at the gateway) and never throws: every failure is a status.
 */
export function createTutorialsReadApi(deps: TutorialsReadDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const requestId = event.requestContext?.requestId ?? '';
    const done = (operation: string, outcome: TutorialsOutcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }) });
      return outcome.result;
    };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const method = event.requestContext?.http?.method;
    try {
      if (method === 'GET' && event.rawPath === '/tutorials') {
        // No query and no body: anything else is a bad request.
        if (event.rawQueryString !== '' || (event.body !== undefined && event.body !== '')) return done('getTutorials', { result: empty(400) });
        return done('getTutorials', await getTutorials(deps.tutorials, event));
      }
      return done('unknown', { result: empty(404) });
    } catch (error) {
      return done(method === 'GET' && event.rawPath === '/tutorials' ? 'getTutorials' : 'unknown', { result: empty(500), error: error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error' });
    }
  };
}
