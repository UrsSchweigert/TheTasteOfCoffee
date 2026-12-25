// The package photo of a curated entry (ADR 0118 point 13; contracts/admin.openapi.yaml). Served by the admin write Lambda
// (src/handlers/admin-write.ts) next to the confirmed writes; own-record writes, so no dry run.
//
//   POST /admin/curated_entries/{entry_id}/photos                       a presigned POST for the admin's own photo
//   POST /admin/curated_entries/{entry_id}/photos/{photo_id}/complete   check, strip, store under catalogue/, set in the draft
//
// The page's presigned POST puts the raw picture at the staging key. On `complete` the server reads it, checks that it is a
// JPEG with a long edge of at most 1600 pixels, strips all metadata with images/jpeg.ts, checks that the copy is at most
// 1 MiB, writes only that copy to `catalogue/<new image id>.jpg` and only then makes the id the draft's picture. A refusal
// stores nothing. Users see the picture after the entry is published (POST /admin/curated_publications).
//
// Order of checks: route (404), operator (403), ids, query and body (400), the upload record of this entry (404), then the
// revision and the picture (409). One log line per request: operation, status, request id, error class. Never an id or a body.
import { empty, hasNoBody, json, parseJsonBody } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import { ADMIN_PART, routeMatcher } from '../api/route-table.ts';
import type { PathRoute } from '../api/route-table.ts';
import type { LogEntry } from '../api/router.ts';
import { AdminCuratedEntrySchema, CapturePhotoUploadSchema, CuratedPhotoCompletionSchema, CuratedPhotoRequestSchema, IdSchema } from '../generated/admin.ts';
import type { CuratedPhotoStore } from '../images/curated-photo-store.ts';
import { jpegDimensions, stripJpeg } from '../images/jpeg.ts';
import { MAX_CATALOGUE_IMAGE_BYTES } from '../images/limits.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import { MAX_CURATED_PICTURE_EDGE } from '../repository/admin-write-repository.ts';
import type { CuratedPhotoRecords } from '../repository/curated-photo-repository.ts';
import { adminEntryOf } from '../repository/curated-store.ts';
import type { EntryRecord } from '../repository/curated-store.ts';
import { operatorFromEvent } from './operator.ts';

export interface CuratedPhotoDependencies {
  readonly records: CuratedPhotoRecords;
  /** The photo bucket. Absent: both routes answer 500. */
  readonly photos: CuratedPhotoStore | undefined;
  /** The operator app client id (OPERATOR_CLIENT_ID). Absent: every request is refused (403). */
  readonly operatorClientId: string | undefined;
  readonly log?: (entry: LogEntry) => void;
}

interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  readonly fingerprint?: string;
}

interface Context {
  readonly event: ApiEvent;
  readonly records: CuratedPhotoRecords;
  readonly photos: CuratedPhotoStore;
  readonly operator: string;
  /** The captured path parts: the entry id and, for `complete`, the photo id. */
  readonly params: readonly string[];
}

const bad = (): Outcome => ({ result: empty(400) });
const notFound = (): Outcome => ({ result: empty(404) });
const conflict = (error: string): Outcome => ({ result: empty(409), error });
const invalidResponse = (): Outcome => ({ result: empty(500), error: 'ResponseInvalid' });

const idParam = (value: string | undefined): string | undefined => {
  const parsed = IdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

const entryAnswer = (entry: EntryRecord): Outcome => {
  const parsed = AdminCuratedEntrySchema.safeParse(adminEntryOf(entry));
  return parsed.success ? { result: json(200, parsed.data) } : invalidResponse();
};

async function createPhoto({ event, records, photos, params }: Context): Promise<Outcome> {
  const entryId = idParam(params[0]);
  if (entryId === undefined || event.rawQueryString !== '') return bad();
  const body = parseJsonBody(event, CuratedPhotoRequestSchema);
  if (body === undefined) return bad();
  const issued = await records.issueUpload(entryId, body.photo_id, (photoId, issuedAt) => photos.presignUpload(photoId, issuedAt));
  if (issued.kind === 'not_found') return notFound();
  if (issued.kind === 'refused') return conflict('UploadComplete');
  if (issued.kind === 'unavailable') return { result: empty(500), error: 'UploadTargetInvalid' };
  const parsed = CapturePhotoUploadSchema.safeParse(issued.value);
  return parsed.success ? { result: json(201, parsed.data) } : invalidResponse();
}

async function completePhoto({ event, records, photos, operator, params }: Context): Promise<Outcome> {
  const entryId = idParam(params[0]);
  const photoId = idParam(params[1]);
  if (entryId === undefined || photoId === undefined || event.rawQueryString !== '' || hasNoBody(event)) return bad();
  const body = parseJsonBody(event, CuratedPhotoCompletionSchema);
  if (body === undefined) return bad();
  const found = await records.findUpload(entryId, photoId);
  if (found.kind === 'not_found') return notFound();
  // A repeat of a completion that applied changes nothing, whatever revision it names.
  if (found.state === 'complete') return entryAnswer(found.entry);
  if (body.expected_revision !== found.entry.revision) return conflict('RevisionStale');
  const upload = await photos.getUpload(photoId);
  if (upload.kind === 'missing') return conflict('UploadMissing');
  if (upload.kind === 'too_large') return conflict('UploadTooLarge');
  const stripped = stripJpeg(upload.bytes);
  const size = stripped === undefined ? undefined : jpegDimensions(stripped);
  if (stripped === undefined || size === undefined) return conflict('UploadNotJpeg');
  if (Math.max(size.width, size.height) > MAX_CURATED_PICTURE_EDGE) return conflict('UploadTooBig');
  if (stripped.byteLength > MAX_CATALOGUE_IMAGE_BYTES) return conflict('UploadTooLarge');
  // The copy first, so the entry never names a missing picture. A copy whose write then loses a race stays unreferenced under
  // its own new id (nothing may delete in `catalogue/`).
  const imageId = records.mintImageId();
  await photos.putCuratedPicture(imageId, stripped);
  const applied = await records.setPicture(operator, found.entry, photoId, imageId);
  const after = await records.findUpload(entryId, photoId);
  if (after.kind === 'not_found') return notFound();
  // Applied by this request, or by a repeat that ran at the same time.
  return applied || after.state === 'complete' ? entryAnswer(after.entry) : conflict('RevisionStale');
}

interface Route extends PathRoute {
  readonly operation: string;
  readonly handle: (context: Context) => Promise<Outcome>;
}

export const CURATED_PHOTO_ROUTES: readonly Route[] = [
  { operation: 'adminCreateCuratedPhoto', method: 'POST', path: '/admin/curated_entries/{entry_id}/photos', handle: createPhoto },
  { operation: 'adminCompleteCuratedPhoto', method: 'POST', path: '/admin/curated_entries/{entry_id}/photos/{photo_id}/complete', handle: completePhoto },
];

/** The routes' operation ids, for the structural tests. */
export const CURATED_PHOTO_OPERATIONS: readonly string[] = CURATED_PHOTO_ROUTES.map((route) => route.operation);

const matchRoute = routeMatcher(CURATED_PHOTO_ROUTES, ADMIN_PART);

/** Whether this request is one of these routes (the admin write Lambda then answers it here). */
export function isCuratedPhotoRequest(event: ApiEvent): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
  return matchRoute(event.requestContext?.http?.method, event.rawPath) !== undefined;
}

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The handler of the two routes. It never throws: every failure is a status. */
export function createCuratedPhotoApi(deps: CuratedPhotoDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const requestId = event.requestContext?.requestId ?? '';
    const finish = (operation: string, outcome: Outcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...fingerprintFields(outcome.result.statusCode ?? 0, outcome) });
      return outcome.result;
    };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const matched = matchRoute(event.requestContext?.http?.method, event.rawPath);
    if (matched === undefined) return finish('adminNoRoute', notFound());
    const { route, values: params } = matched;
    try {
      const operator = operatorFromEvent(event, deps.operatorClientId);
      if (operator === undefined) {
        return finish(route.operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      const { records, photos } = deps;
      if (photos === undefined) return finish(route.operation, { result: empty(500), error: 'PhotoBucketNotConfigured' });
      return finish(route.operation, await route.handle({ event, records, photos, operator, params }));
    } catch (error) {
      return finish(route.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
