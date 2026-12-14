// The admin shop-capture routes (M11-T5 and M11-T26; ADR 0088 points 1 to 8 and
// addendum 3; contracts/admin.openapi.yaml 0.5.0). Their own Lambda and entry
// (src/handlers/admin-capture.ts), not part of the app's router: the app's
// routes never see an operator token, and these routes never accept an app token.
//
//   GET  /admin/visits                                   list visits, newest first
//   POST /admin/visits                                   start a visit (closed shop kind; audited)
//   GET  /admin/visits/{visit_id}/captures               a visit's bags with their photos
//   POST /admin/visits/{visit_id}/captures               a new, empty bag
//   POST /admin/captures/{capture_id}/photos             a presigned POST for one photo (cap 6)
//   POST /admin/captures/{capture_id}/photos/{photo_id}/complete   check, strip, store
//   DELETE /admin/captures/{capture_id}/photos/{photo_id}          delete one photo
//   DELETE /admin/captures/{capture_id}                  delete a bag and its photos (audited)
//   PUT  /admin/captures/{capture_id}/ean                set the bag's barcode (GS1 check)
//   GET  /admin/barcodes/{barcode}                       cache-only lookup (reads, never writes)
//   GET  /admin/nearby_shops                             shops near the tapped position, closed ids only (M11-T33)
//   POST /admin/visits/{visit_id}/analysis/dry_run       what an analysis would take and cost; starts nothing (M11-T6)
//   POST /admin/visits/{visit_id}/analysis               start it, with the dry run's confirmation (M11-T6)
//   GET  /admin/runs/{run_id}                            one run's state, counts and spend (M11-T6)
//   GET  /admin/capture_proposals                        the proposals, newest first (M11-T8)
// The four analysis routes answer 404 until `analysis` is configured: the analysis is built dark (M11-T14 wires it).
//
// Order of checks for every request:
// 1. Route: method and `rawPath`. No match is 404, no body.
// 2. Caller: operatorFromEvent (access token of the operator client; an app
//    token fails). Not an operator, or the client id is not configured, is 403.
//    The operator id is the token's subject; no body, path or query names one.
// 3. Input: path ids (ULIDs), the query (a list's own names), the body (the
//    contract's strict schema), 400 otherwise.
// 4. The store and, for photos, the bucket. The answer is parsed against the
//    contract's response schema before it is sent (a mismatch is a 500).
//
// The barcode lookup is cache-only (ADR 0088 addendum 3): it takes the two reads
// of `BarcodeCaches` and nothing that writes or fetches, so it cannot fill a
// cache, copy an image or count against a user's cap.
//
// One log line per request: operation, status, request id and, on failure, the
// error class name. Never an id, a body, a query, a token or a barcode.
import type { z } from 'zod';
import { lookupBarcode } from '../api/catalogue.ts';
import { empty, hasNoBody, json, parseJsonBody, parseLimit, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import type { LogEntry } from '../api/router.ts';
import {
  AdminBarcodeLookupSchema,
  AdminCaptureProposalPageSchema,
  AnalysisRunSchema,
  AnalysisStartConfirmedSchema,
  AnalysisStartSchema,
  DryRunSchema,
  ProposalStateSchema,
  AdminCapturePageSchema,
  AdminCapturePhotoSchema,
  AdminVisitPageSchema,
  AppliedSchema,
  CaptureCreatedSchema,
  CaptureEanSchema,
  CapturePhotoRequestSchema,
  CapturePhotoUploadSchema,
  CursorSchema,
  EanSchema,
  IdSchema,
  LatMilliSchema,
  LonMilliSchema,
  NearbyShopsSchema,
  VisitStartSchema,
  VisitStartedSchema,
} from '../generated/admin.ts';
import type { CapturePhotoStore } from '../images/capture-photo-store.ts';
import { stripJpeg } from '../images/jpeg.ts';
import { InvalidCursorError } from '../repository/errors.ts';
import type { AnalysisStore } from '../repository/analysis-repository.ts';
import type { CaptureStore } from '../repository/capture-repository.ts';
import type { Repository } from '../repository/repository.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import type { AnalysisService } from './analysis/runner.ts';
import { checkedEan } from './gs1.ts';
import type { NearbyShopsLookup } from './nearby-shops.ts';
import { operatorFromEvent } from './operator.ts';

/** The two reads of the barcode lookup: a bean with the code, and an Open Food Facts hit already cached. Nothing else. */
export type BarcodeCaches = Pick<Repository, 'getBeanByBarcode' | 'getOpenFoodFactsCache'>;

export interface AdminCaptureDependencies {
  readonly store: CaptureStore;
  /** The photo bucket. Absent: the photo routes answer 500 (the others work). */
  readonly photos: CapturePhotoStore | undefined;
  readonly barcodes: BarcodeCaches;
  /** The nearby shops lookup (M11-T33). Absent: the route answers `available: false`. */
  readonly nearby?: NearbyShopsLookup;
  /** The capture analysis (M11-T6, M11-T8). Absent: its four routes answer 404 (built dark). */
  readonly analysis?: { readonly service: AnalysisService; readonly store: Pick<AnalysisStore, 'readRun' | 'listProposals'> };
  /** The operator app client id (OPERATOR_CLIENT_ID). Absent: every request is refused (403). */
  readonly operatorClientId: string | undefined;
  /** One structured line per request. */
  readonly log?: (entry: LogEntry) => void;
}

interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  /** Hash of the thrown error's place, set on a caught 500 (M19-T25). */
  readonly fingerprint?: string;
}

interface RouteContext {
  readonly event: ApiEvent;
  readonly deps: AdminCaptureDependencies;
  readonly operator: string;
  /** The captured path parts, in order. */
  readonly params: readonly string[];
}

const bad = (): Outcome => ({ result: empty(400) });
const notFound = (): Outcome => ({ result: empty(404) });
const conflict = (error?: string): Outcome => ({ result: empty(409), ...(error === undefined ? {} : { error }) });
const reply = <T>(status: number, schema: z.ZodType<T>, body: unknown): Outcome => {
  const parsed = schema.safeParse(body);
  // An answer that does not fit its own contract is a bug or a corrupt item; it is never sent.
  return parsed.success ? { result: json(status, parsed.data) } : { result: empty(500), error: 'ResponseInvalid' };
};

function idParam(value: string | undefined): string | undefined {
  const parsed = IdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function paging(query: Map<string, string>): { limit: number; cursor: string | undefined } | undefined {
  const limit = parseLimit(query.get('limit'));
  const cursor = query.get('cursor');
  if (limit === undefined || (cursor !== undefined && !CursorSchema.safeParse(cursor).success)) return undefined;
  return { limit, cursor };
}

const withCursor = (page: { readonly items: readonly unknown[]; readonly nextCursor?: string }): object => ({
  items: page.items,
  ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }),
});

// ---- visits ----

async function listVisits({ event, deps }: RouteContext): Promise<Outcome> {
  const query = parseQuery(event, ['cursor', 'limit']);
  const page = query === undefined ? undefined : paging(query);
  if (page === undefined) return bad();
  return reply(200, AdminVisitPageSchema, withCursor(await deps.store.listVisits(page)));
}

async function startVisit({ event, deps, operator }: RouteContext): Promise<Outcome> {
  if (parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, VisitStartSchema);
  if (body === undefined) return bad();
  const visit = await deps.store.startVisit(operator, body.shop_kind, body.chain_id);
  return reply(201, VisitStartedSchema, { visit_id: visit.visitId, ...(body.chain_id === undefined ? {} : { chain_id: body.chain_id }), started_at: visit.startedAt, audit_id: visit.auditId });
}

// ---- bags ----

async function listCaptures({ event, deps, params }: RouteContext): Promise<Outcome> {
  const visitId = idParam(params[0]);
  const query = parseQuery(event, ['cursor', 'limit']);
  const page = query === undefined ? undefined : paging(query);
  if (visitId === undefined || page === undefined) return bad();
  const found = await deps.store.listCaptures(visitId, page);
  return found === undefined ? notFound() : reply(200, AdminCapturePageSchema, withCursor(found));
}

async function createCapture({ event, deps, params }: RouteContext): Promise<Outcome> {
  const visitId = idParam(params[0]);
  if (visitId === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const captureId = await deps.store.createCapture(visitId);
  return captureId === undefined ? notFound() : reply(201, CaptureCreatedSchema, { capture_id: captureId });
}

async function setEan({ event, deps, params }: RouteContext): Promise<Outcome> {
  const captureId = idParam(params[0]);
  if (captureId === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, CaptureEanSchema);
  const stored = body === undefined ? undefined : checkedEan(body.ean);
  if (stored === undefined) return bad();
  return (await deps.store.setEan(captureId, stored)) ? reply(200, CaptureEanSchema, { ean: stored }) : notFound();
}

async function deleteCapture({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const captureId = idParam(params[0]);
  if (captureId === undefined || parseQuery(event, []) === undefined) return bad();
  if (deps.photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const found = await deps.store.findCapture(captureId);
  if (found.kind === 'not_found') return notFound();
  // Objects first: a failure here leaves the bag in place, so the operator can try again.
  for (const photoId of found.photoIds) await deps.photos.deletePhoto(found.visitId, captureId, photoId);
  const removed = await deps.store.removeCapture(operator, captureId);
  if (removed.kind === 'not_found') return notFound();
  // Every photo the transaction removed has its objects deleted again: a completion may have written between the first pass and now (idempotent).
  for (const photoId of removed.photoIds) await deps.photos.deletePhoto(removed.visitId, captureId, photoId);
  return reply(200, AppliedSchema, { audit_id: removed.auditId });
}

// ---- photos ----

async function createPhoto({ event, deps, params }: RouteContext): Promise<Outcome> {
  const captureId = idParam(params[0]);
  if (captureId === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, CapturePhotoRequestSchema);
  if (body === undefined) return bad();
  const { photos } = deps;
  if (photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const issued = await deps.store.issuePhoto(captureId, { angle: body.angle, photoId: body.photo_id }, (photoId, issuedAt) => photos.presignUpload(photoId, issuedAt));
  if (issued.kind === 'not_found') return notFound();
  if (issued.kind === 'refused') return conflict('CapturePhotoCapReached');
  if (issued.kind === 'unavailable') return { result: empty(500), error: 'UploadTargetInvalid' };
  return reply(201, CapturePhotoUploadSchema, issued.value);
}

async function completePhoto({ event, deps, params }: RouteContext): Promise<Outcome> {
  const captureId = idParam(params[0]);
  const photoId = idParam(params[1]);
  if (captureId === undefined || photoId === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const { photos } = deps;
  if (photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const found = await deps.store.findPhoto(captureId, photoId);
  if (found.kind !== 'found') return notFound();
  // A repeat of a finished completion changes nothing and answers the same.
  if (found.photo.state === 'uploaded') return reply(200, AdminCapturePhotoSchema, found.photo);
  if (found.photo.state !== 'pending') return conflict('CapturePhotoNotPending');
  const upload = await photos.getUpload(photoId);
  if (upload.kind === 'missing') return conflict('UploadMissing');
  if (upload.kind === 'too_large') return conflict('UploadTooLarge');
  // The stripped copy is the only thing written under operator-captures/; a file that is not an acceptable JPEG writes nothing.
  const stripped = stripJpeg(upload.bytes);
  if (stripped === undefined) return conflict('UploadNotJpeg');
  await photos.putCapture(found.visitId, captureId, photoId, stripped);
  const done = await deps.store.markUploaded(captureId, photoId);
  if (done.kind === 'full') {
    // The place of this old target was taken; its copy is taken back and the page asks for a new target.
    await photos.deletePhoto(found.visitId, captureId, photoId);
    return conflict('CapturePhotoCapReached');
  }
  if (done.kind === 'gone') {
    // The photo or its bag was deleted while this ran: take back the copy just written.
    await photos.deletePhoto(found.visitId, captureId, photoId);
    return notFound();
  }
  return reply(200, AdminCapturePhotoSchema, done.photo);
}

async function deletePhoto({ event, deps, params }: RouteContext): Promise<Outcome> {
  const captureId = idParam(params[0]);
  const photoId = idParam(params[1]);
  if (captureId === undefined || photoId === undefined || parseQuery(event, []) === undefined) return bad();
  if (deps.photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const found = await deps.store.findPhoto(captureId, photoId);
  if (found.kind === 'no_capture') return notFound();
  // Already gone is as good as deleted (the page retries).
  if (found.kind === 'no_photo') return { result: empty(204) };
  await deps.photos.deletePhoto(found.visitId, captureId, photoId);
  await deps.store.removePhoto(captureId, photoId);
  // A completion that wrote its copy between the first delete and the item's removal: the objects go again (idempotent).
  await deps.photos.deletePhoto(found.visitId, captureId, photoId);
  return { result: empty(204) };
}

// ---- barcode lookup (cache-only) ----

/** The key the app's caches use for a scanned code: 12 and 13 digits as EAN-13, a 14-digit code with a leading 0 as its EAN-13; other lengths have no cache entry. */
function cacheKey(code: string): string | undefined {
  if (code.length === 13) return code;
  if (code.length === 14 && code.startsWith('0')) return code.slice(1);
  return undefined;
}

async function getBarcode({ event, deps, params }: RouteContext): Promise<Outcome> {
  const parsed = EanSchema.safeParse(params[0]);
  const code = parsed.success ? checkedEan(parsed.data) : undefined;
  if (code === undefined || parseQuery(event, []) === undefined) return bad();
  const key = cacheKey(code);
  if (key === undefined) return reply(200, AdminBarcodeLookupSchema, { known: false });
  const record = await lookupBarcode(deps.barcodes, key);
  if (record !== undefined) {
    const { curated, open_food_facts: product } = record.bean;
    const name = curated?.name ?? product?.name;
    return reply(200, AdminBarcodeLookupSchema, { known: true, source: curated === undefined ? 'catalogue' : 'curated', ...(name === undefined ? {} : { name }) });
  }
  const cached = await deps.barcodes.getOpenFoodFactsCache(key);
  if (cached?.kind === 'hit') return reply(200, AdminBarcodeLookupSchema, { known: true, source: 'open_food_facts', ...(cached.product.name === undefined ? {} : { name: cached.product.name }) });
  return reply(200, AdminBarcodeLookupSchema, { known: false });
}

// ---- nearby shops (ADR 0088 addendum 5) ----

const MILLI = /^-?[0-9]{1,6}$/;

// The position (lat_milli, lon_milli) is read here and handed to the lookup; it is never
// logged, stored or echoed: a 400 has no body, and the log line holds the operation and the status only.
async function nearbyShops({ event, deps, operator }: RouteContext): Promise<Outcome> {
  const query = parseQuery(event, ['lat_milli', 'lon_milli']);
  const rawLat = query?.get('lat_milli');
  const rawLon = query?.get('lon_milli');
  if (rawLat === undefined || rawLon === undefined || !MILLI.test(rawLat) || !MILLI.test(rawLon)) return bad();
  const lat = LatMilliSchema.safeParse(Number(rawLat));
  const lon = LonMilliSchema.safeParse(Number(rawLon));
  if (!lat.success || !lon.success) return bad();
  if (deps.nearby === undefined) return reply(200, NearbyShopsSchema, { available: false, candidates: [] });
  const found = await deps.nearby.lookup(operator, lat.data, lon.data);
  if (found.kind === 'rate_limited') return { result: empty(429), error: 'NearbyRateLimited' };
  return reply(200, NearbyShopsSchema, found.body);
}

// ---- the analysis (M11-T6, M11-T8; ADR 0088 points 9 to 13) ----

async function analysisDryRun({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const visitId = idParam(params[0]);
  if (visitId === undefined || parseQuery(event, []) === undefined || parseJsonBody(event, AnalysisStartSchema) === undefined) return bad();
  if (deps.analysis === undefined) return notFound();
  const dry = await deps.analysis.service.dryRun(operator, visitId);
  return dry.kind === 'not_found' ? notFound() : reply(200, DryRunSchema, { confirmation_id: dry.confirmationId, expires_at: dry.expiresAt, effect: dry.effect });
}

async function analysisStart({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const visitId = idParam(params[0]);
  if (visitId === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, AnalysisStartConfirmedSchema);
  if (body === undefined) return bad();
  if (deps.analysis === undefined) return notFound();
  const started = await deps.analysis.service.start(operator, visitId, body.confirmation_id);
  if (started.kind === 'not_found') return notFound();
  if (started.kind === 'refused') return conflict('ConfirmationRefused');
  return reply(200, AppliedSchema, { audit_id: started.auditId, run_id: started.runId });
}

async function getRun({ event, deps, params }: RouteContext): Promise<Outcome> {
  const runId = idParam(params[0]);
  if (runId === undefined || parseQuery(event, []) === undefined) return bad();
  if (deps.analysis === undefined) return notFound();
  const run = await deps.analysis.store.readRun(runId);
  return run === undefined ? notFound() : reply(200, AnalysisRunSchema, run);
}

async function listProposals({ event, deps }: RouteContext): Promise<Outcome> {
  const query = parseQuery(event, ['cursor', 'limit', 'visit_id', 'state']);
  const page = query === undefined ? undefined : paging(query);
  const rawVisit = query?.get('visit_id');
  const rawState = query?.get('state');
  const visit = rawVisit === undefined ? undefined : IdSchema.safeParse(rawVisit);
  const state = rawState === undefined ? undefined : ProposalStateSchema.safeParse(rawState);
  if (page === undefined || visit?.success === false || state?.success === false) return bad();
  if (deps.analysis === undefined) return notFound();
  const found = await deps.analysis.store.listProposals({ visitId: visit?.data, state: state?.data }, page);
  return reply(200, AdminCaptureProposalPageSchema, withCursor(found));
}

// ---- routes ----

interface Route {
  readonly operation: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly pattern: RegExp;
  /** True for the routes that take a body (the others must not). */
  readonly body: boolean;
  readonly handle: (context: RouteContext) => Promise<Outcome>;
}

const ID_PART = '([^/]{1,64})';

const ROUTES: readonly Route[] = [
  { operation: 'adminListVisits', method: 'GET', pattern: /^\/admin\/visits$/, body: false, handle: listVisits },
  { operation: 'adminStartVisit', method: 'POST', pattern: /^\/admin\/visits$/, body: true, handle: startVisit },
  { operation: 'adminListCaptures', method: 'GET', pattern: new RegExp(`^/admin/visits/${ID_PART}/captures$`), body: false, handle: listCaptures },
  { operation: 'adminCreateCapture', method: 'POST', pattern: new RegExp(`^/admin/visits/${ID_PART}/captures$`), body: false, handle: createCapture },
  { operation: 'adminCreateCapturePhoto', method: 'POST', pattern: new RegExp(`^/admin/captures/${ID_PART}/photos$`), body: true, handle: createPhoto },
  { operation: 'adminCompleteCapturePhoto', method: 'POST', pattern: new RegExp(`^/admin/captures/${ID_PART}/photos/${ID_PART}/complete$`), body: false, handle: completePhoto },
  { operation: 'adminDeleteCapturePhoto', method: 'DELETE', pattern: new RegExp(`^/admin/captures/${ID_PART}/photos/${ID_PART}$`), body: false, handle: deletePhoto },
  { operation: 'adminDeleteCapture', method: 'DELETE', pattern: new RegExp(`^/admin/captures/${ID_PART}$`), body: false, handle: deleteCapture },
  { operation: 'adminSetCaptureEan', method: 'PUT', pattern: new RegExp(`^/admin/captures/${ID_PART}/ean$`), body: true, handle: setEan },
  { operation: 'adminStartAnalysisDryRun', method: 'POST', pattern: new RegExp(`^/admin/visits/${ID_PART}/analysis/dry_run$`), body: true, handle: analysisDryRun },
  { operation: 'adminStartAnalysis', method: 'POST', pattern: new RegExp(`^/admin/visits/${ID_PART}/analysis$`), body: true, handle: analysisStart },
  { operation: 'adminGetRun', method: 'GET', pattern: new RegExp(`^/admin/runs/${ID_PART}$`), body: false, handle: getRun },
  { operation: 'adminListCaptureProposals', method: 'GET', pattern: /^\/admin\/capture_proposals$/, body: false, handle: listProposals },
  { operation: 'adminNearbyShops', method: 'GET', pattern: /^\/admin\/nearby_shops$/, body: false, handle: nearbyShops },
  { operation: 'adminGetBarcode', method: 'GET', pattern: new RegExp(`^/admin/barcodes/${ID_PART}$`), body: false, handle: getBarcode },
];

/** The routes' operation ids, for the structural tests. */
export const CAPTURE_OPERATIONS: readonly string[] = ROUTES.map((route) => route.operation);

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The handler of the admin capture Lambda. It never throws: every failure is a status. */
export function createAdminCaptureApi(deps: AdminCaptureDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const requestId = event.requestContext?.requestId ?? '';
    const finish = (operation: string, outcome: Outcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...fingerprintFields(outcome.result.statusCode ?? 0, outcome) });
      return outcome.result;
    };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const method = event.requestContext?.http?.method;
    let matched: { route: Route; params: string[] } | undefined;
    for (const route of ROUTES) {
      if (route.method !== method) continue;
      const found = route.pattern.exec(event.rawPath);
      if (found !== null) matched = { route, params: found.slice(1) };
    }
    if (matched === undefined) return finish('adminNoRoute', { result: empty(404) });
    const { route, params } = matched;
    try {
      const operator = operatorFromEvent(event, deps.operatorClientId);
      if (operator === undefined) {
        return finish(route.operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      // GET and DELETE take no body; the other routes check theirs in the handler.
      if (!route.body && route.method !== 'POST' && !hasNoBody(event)) return finish(route.operation, bad());
      return finish(route.operation, await route.handle({ event, deps, operator, params }));
    } catch (error) {
      if (error instanceof InvalidCursorError) return finish(route.operation, { result: empty(400), error: errorName(error) });
      return finish(route.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
