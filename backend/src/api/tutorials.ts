// GET /tutorials (M10-T15; ADR 0092 points 7 and 9; contracts/openapi.yaml 0.34.0, getTutorials): the published brew tutorials,
// texts and picture ids, the same for every signed-in user. GET /tutorial_pictures/{picture_id} (M10-T17, getTutorialPicture): the
// stripped JPEG of a picture that a published revision references, and nothing else (see getTutorialPicture below).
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
import { IdSchema, TutorialETagSchema, TutorialsSchema } from '../generated/contract.ts';
import type { TutorialPictureReader } from '../images/tutorial-photo-store.ts';
import type { TutorialReadStore } from '../repository/tutorial-store.ts';
import { TUTORIAL_CONTRACT_VERSION, TUTORIAL_METHODS } from '../tutorials/reference.ts';
import { CATALOGUE_IMAGE_HEADERS } from './catalogue-images.ts';
import { empty } from './http.ts';
import type { ApiEvent, ApiResult } from './http.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';

export interface TutorialsDependencies {
  readonly store: TutorialReadStore;
  /** The switch. Off unless exactly `on` (src/coffeedb/switch.ts, tutorialsSwitch). */
  readonly enabled: () => Promise<boolean>;
  /** The stripped pictures under `tutorial/` in the photo bucket. Absent (no usable PHOTO_BUCKET): the picture route is 404. */
  readonly pictures?: TutorialPictureReader | undefined;
}

export interface TutorialsOutcome {
  readonly result: ApiResult;
  readonly error?: string;
  /** Hash of the thrown error's place, set on a caught 500 (M19-T25). */
  readonly fingerprint?: string;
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

/** The If-None-Match value when it is exactly one quoted revision; anything else (weak, a list, junk) is no match, never an error. */
function ifNoneMatch(event: ApiEvent): string | undefined {
  const value = headerOf(event.headers, 'if-none-match');
  const parsed = value === undefined ? undefined : TutorialETagSchema.safeParse(value);
  return parsed?.success === true ? parsed.data : undefined;
}

/** The answer of GET /tutorials. `deps` absent: the feature is not configured, which reads as off. */
export async function getTutorials(deps: TutorialsDependencies | undefined, event: ApiEvent): Promise<TutorialsOutcome> {
  const known = ifNoneMatch(event);
  if (deps === undefined) return answer({ available: false }, '"0"');
  if (!(await deps.enabled())) return answer({ available: false }, '"0"');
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

// ---- GET /tutorial_pictures/{picture_id} (M10-T17; ADR 0092 points 7 and 8) ----

function looksLikeJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * The stripped JPEG of a tutorial picture, only for a picture id that a published revision references (the reverse pointer
 * written at publish): a draft-only, a replaced-and-never-published, an unknown or a malformed id is 404, so a draft never shows
 * and the route cannot be used to probe the bucket. The id is checked against the contract's `Id` before anything is read, the
 * pointer is read before the bucket, and the one object read is `tutorial/<id>.jpg`.
 *
 * A picture that a later revision no longer references keeps its pointer and keeps answering: the id names one picture forever
 * and the objects are never deleted (ADR 0092 point 5), so the answer can be cached without end like `/catalogue_images`. Only
 * the operator's withdrawal (M10-T26a) deletes the pointer; from then on the id is 404 here, and GET /tutorials no longer names
 * it, under a new revision. A phone that already cached the bytes keeps them until it drops its cache (immutable cache).
 *
 * 404 as well while the tutorials switch is off (the take-down path: nothing is served), and without a usable PHOTO_BUCKET. The
 * headers are those of `/catalogue_images`: `private` because the request carries a token, `immutable` because an id names one
 * picture. Nothing about the caller is read or stored.
 */
export async function getTutorialPicture(deps: TutorialsDependencies | undefined, pictureId: string): Promise<TutorialsOutcome> {
  if (!IdSchema.safeParse(pictureId).success) return { result: empty(400) };
  if (deps === undefined) return { result: empty(404), error: 'TutorialsNotConfigured' };
  const { pictures } = deps;
  if (pictures === undefined) return { result: empty(404), error: 'PhotoBucketNotConfigured' };
  if (!(await deps.enabled())) return { result: empty(404) };
  if (!(await deps.store.isPublishedPicture(pictureId))) return { result: empty(404) };
  const bytes = await pictures.getTutorialPhoto(pictureId);
  if (bytes === undefined) return { result: empty(404), error: 'TutorialPictureMissing' };
  if (!looksLikeJpeg(bytes)) return { result: empty(500), error: 'TutorialPictureNotJpeg' };
  return { result: { statusCode: 200, headers: { ...CATALOGUE_IMAGE_HEADERS }, body: Buffer.from(bytes).toString('base64'), isBase64Encoded: true } };
}

// ---- the tutorials function (M10-T18 deploys it): the two app routes of the tutorials, nothing else ----

const PICTURE_PATH = /^\/tutorial_pictures\/([^/]+)$/;

export interface TutorialsReadDependencies {
  readonly tutorials: TutorialsDependencies | undefined;
  readonly log?: (entry: { readonly operation: string; readonly status: number; readonly request_id: string; readonly error?: string; readonly fingerprint?: string }) => void;
}

/**
 * The handler of the small read-only tutorials function (ADR 0092 point 8). It serves GET /tutorials and GET /tutorial_pictures/{id}, reads
 * no caller identity (the token only limits the rate at the gateway) and never throws: every failure is a status.
 */
export function createTutorialsReadApi(deps: TutorialsReadDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const requestId = event.requestContext?.requestId ?? '';
    const done = (operation: string, outcome: TutorialsOutcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...fingerprintFields(outcome.result.statusCode ?? 0, outcome) });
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
      const picture = method === 'GET' ? PICTURE_PATH.exec(event.rawPath)?.[1] : undefined;
      if (picture !== undefined) {
        if (event.rawQueryString !== '' || (event.body !== undefined && event.body !== '')) return done('getTutorialPicture', { result: empty(400) });
        return done('getTutorialPicture', await getTutorialPicture(deps.tutorials, picture));
      }
      return done('unknown', { result: empty(404) });
    } catch (error) {
      return done(method === 'GET' && event.rawPath === '/tutorials' ? 'getTutorials' : method === 'GET' && PICTURE_PATH.test(event.rawPath) ? 'getTutorialPicture' : 'unknown', { result: empty(500), error: error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error', fingerprint: fingerprintOf(error) });
    }
  };
}
