// The admin tutorial routes (M10-T14 texts, M10-T16 photos; ADR 0092 points 3 to 6; contracts/admin.openapi.yaml 0.9.0).
// Their own Lambda and entry (src/handlers/admin-tutorials.ts), not part of the app's router: the app's routes never see an
// operator token, and these routes never accept an app token.
//
//   GET    /admin/tutorials                                       every method with the status of its steps, and the totals
//   GET    /admin/tutorials/{method_id}                           one method: seed, published state, draft
//   PUT    /admin/tutorials/{method_id}/steps/{step_id}           save the two texts of a step into the draft
//   DELETE /admin/tutorials/{method_id}/draft                     throw the draft away
//   POST   /admin/tutorials/{method_id}/publication/dry_run       what a publish would change (counts only)
//   POST   /admin/tutorials/{method_id}/publication               publish the draft as the next revision, with the dry run's confirmation
//   POST   /admin/tutorials/{method_id}/photos                    a presigned POST for one photo of a step, or of the hero (no step_id)
//   POST   /admin/tutorials/{method_id}/photos/{photo_id}/complete check, strip, store under tutorial/, set in the draft
//   DELETE /admin/tutorials/{method_id}/steps/{step_id}/photo     unlink a step's photo in the draft (no object is deleted)
//   DELETE /admin/tutorials/{method_id}/hero_photo                unlink the hero picture in the draft
//   POST   /admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal/dry_run  what withdrawing a published picture would change
//   POST   /admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal          withdraw it (M10-T26a, admin 0.11.0): the pointer goes,
//                                                                               the app's picture route is 404, the object stays
//
// A photo goes to the staging key by the page's own presigned POST; on `complete` the server reads that object, checks that it
// is a JPEG of at most 2048 pixels a side, strips all metadata with images/jpeg.ts, writes only the stripped copy to
// `tutorial/<photo_id>.jpg` (never the raw object) and only then sets the id in the draft. Nothing here deletes an object.
//
// Order of checks for every request:
// 1. Route: method and `rawPath`. No match is 404, no body.
// 2. Caller: operatorFromEvent (access token of the operator client; an app token fails). Not an operator, or the client id
//    is not configured, is 403. The operator id is the token's subject; no body, path or query names one.
// 3. Input: path ids, no query, the body (the contract's strict schema), 400 otherwise. The one typed text of the exception
//    (ADR 0092, the seventh) is taken as a string of a bounded size and judged by the shared checker, so a refused text is
//    422 with reason ids (never cleaned, never echoed), also for an empty or an over-long one.
// 4. The store. A method outside the reference file, or a step outside the method's list, is 404.
// 5. The answer is parsed against the contract's response schema before it is sent.
//
// One log line per request: operation, status, request id and, on failure, the error class name. Never an id from the
// path or body, a text, a body or a token.
import { z } from 'zod';
import { empty, hasNoBody, json, parseJsonBody, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import type { LogEntry } from '../api/router.ts';
import {
  AdminTutorialListSchema,
  AdminTutorialMethodSchema,
  AppliedSchema,
  CapturePhotoUploadSchema,
  DryRunSchema,
  IdSchema,
  TutorialPhotoRequestSchema,
  TutorialPublicationConfirmedSchema,
  TutorialPublicationSchema,
  TutorialRevisionSchema,
  TutorialStepIdSchema,
  TutorialTextRefusalSchema,
  TutorialWithdrawalConfirmedSchema,
  TutorialWithdrawalSchema,
} from '../generated/admin.ts';
import { jpegDimensions, stripJpeg } from '../images/jpeg.ts';
import { MAX_TUTORIAL_PHOTO_EDGE, MAX_TUTORIAL_PICTURE_BYTES } from '../images/tutorial-photo-store.ts';
import type { TutorialPhotoStore } from '../images/tutorial-photo-store.ts';
import type { TutorialStore } from '../repository/tutorial-store.ts';
import type { MethodTutorial } from '../tutorials/state.ts';
import { baselineOf, differenceOf, hasDifference, seedSteps, shownOf } from '../tutorials/state.ts';
import { operatorFromEvent } from './operator.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';

/** What the routes need of the table: the admin side of the tutorial store. A fake of it is enough for the route tests. */
export type TutorialAdminStore = Pick<TutorialStore, 'readMethod' | 'listMethods' | 'saveStep' | 'discardDraft' | 'dryRunPublish' | 'publish' | 'clearPhoto' | 'issueUpload' | 'findUpload' | 'completeUpload' | 'dryRunWithdrawPicture' | 'withdrawPicture'>;

export interface AdminTutorialDependencies {
  readonly store: TutorialAdminStore;
  /** The photo bucket. Absent: the photo routes answer 500 (the text routes work). */
  readonly photos?: TutorialPhotoStore | undefined;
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
  readonly deps: AdminTutorialDependencies;
  readonly operator: string;
  /** The captured path parts, in order. */
  readonly params: readonly string[];
}

const bad = (): Outcome => ({ result: empty(400) });
const notFound = (): Outcome => ({ result: empty(404) });
const conflict = (error?: string): Outcome => ({ result: empty(409), ...(error === undefined ? {} : { error }) });
const reply = <T>(schema: z.ZodType<T>, body: unknown): Outcome => {
  const parsed = schema.safeParse(body);
  // An answer that does not fit its own contract is a bug or a corrupt item; it is never sent.
  return parsed.success ? { result: json(200, parsed.data) } : { result: empty(500), error: 'ResponseInvalid' };
};

/** A method id of the path: the shape of an id here, so an id outside the vocabulary reaches the store and is 404, not 400. */
const METHOD_PATH = /^[a-z][a-z0-9_]{1,39}$/;
const methodParam = (value: string | undefined): string | undefined => (value !== undefined && METHOD_PATH.test(value) ? value : undefined);
const stepParam = (value: string | undefined): string | undefined => {
  const parsed = TutorialStepIdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/** A typed text is taken up to this many code points; the shared checker then judges it (limit 160, in the rules file). */
const MAX_TYPED_CODE_POINTS = 1000;
const TypedText = z.string().refine((value) => value.isWellFormed() && Array.from(value).length <= MAX_TYPED_CODE_POINTS, { error: 'Not accepted' });
const StepSaveBody = z.strictObject({ base_revision: TutorialRevisionSchema, text_en: TypedText, text_de: TypedText });

// ---- answers ----

const stepBody = (step: { readonly stepId: string; readonly textEn: string; readonly textDe: string; readonly photoId?: string }): object => ({
  step_id: step.stepId,
  text_en: step.textEn,
  text_de: step.textDe,
  ...(step.photoId === undefined ? {} : { photo_id: step.photoId }),
});

/** The contract's `AdminTutorialMethod`: the seed with its safety flags, the published state and the draft. */
export function methodBody(method: MethodTutorial): object {
  const { published, draft } = method;
  return {
    method_id: method.methodId,
    seed: method.seed.map((step) => ({ step_id: step.stepId, safety: step.safety, text_en: step.textEn, text_de: step.textDe })),
    ...(published === undefined
      ? {}
      : {
          published: {
            revision: published.revision,
            published_at: published.publishedAt,
            ...(published.heroPhotoId === undefined ? {} : { hero_photo_id: published.heroPhotoId }),
            steps: published.steps.map(stepBody),
          },
        }),
    ...(draft === undefined ? {} : { draft: { base_revision: draft.baseRevision, ...(draft.heroPhotoId === undefined ? {} : { hero_photo_id: draft.heroPhotoId }), steps: draft.steps.map(stepBody) } }),
  };
}

/** One entry of the list: the status of every step of the state shown (draft over published over seed). Counts and flags only, no text. */
function statusOf(method: MethodTutorial): { readonly body: object; readonly stepCount: number; readonly edited: number; readonly photos: number; readonly hero: boolean; readonly changes: boolean } {
  const shown = shownOf(method);
  const seed = seedSteps(method.seed);
  const steps = shown.steps.map((step, index) => {
    const shipped = seed[index];
    return { step_id: step.stepId, text_edited: step.textEn !== shipped?.textEn || step.textDe !== shipped.textDe, photo_present: step.photoId !== undefined };
  });
  const hero = shown.heroPhotoId !== undefined;
  const changes = method.draft !== undefined && hasDifference(differenceOf(baselineOf(method), method.draft));
  return {
    body: { method_id: method.methodId, revision: method.published?.revision ?? 0, unpublished_changes: changes, hero_present: hero, steps },
    stepCount: steps.length,
    edited: steps.filter((step) => step.text_edited).length,
    photos: steps.filter((step) => step.photo_present).length,
    hero,
    changes,
  };
}

// ---- routes ----

async function list({ event, deps }: RouteContext): Promise<Outcome> {
  if (parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const { revision, methods } = await deps.store.listMethods();
  const statuses = methods.map(statusOf);
  return reply(AdminTutorialListSchema, {
    revision,
    totals: {
      methods: methods.length,
      methods_with_changes: statuses.filter((status) => status.changes).length,
      steps: statuses.reduce((sum, status) => sum + status.stepCount, 0),
      steps_text_edited: statuses.reduce((sum, status) => sum + status.edited, 0),
      steps_with_photo: statuses.reduce((sum, status) => sum + status.photos, 0),
      heroes: statuses.filter((status) => status.hero).length,
    },
    methods: statuses.map((status) => status.body),
  });
}

async function read({ event, deps, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const found = await deps.store.readMethod(method);
  return found === undefined ? notFound() : reply(AdminTutorialMethodSchema, methodBody(found));
}

async function saveStep({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  const step = stepParam(params[1]);
  if (method === undefined || step === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, StepSaveBody);
  if (body === undefined) return bad();
  const written = await deps.store.saveStep(operator, method, step, { baseRevision: body.base_revision, textEn: body.text_en, textDe: body.text_de });
  if (written.kind === 'not_found') return notFound();
  if (written.kind === 'conflict') return conflict('TutorialRevisionStale');
  if (written.kind === 'refused') {
    // The reason ids of each language and of the pair; never the text.
    const refusal = TutorialTextRefusalSchema.safeParse({ en: written.reasons.en, de: written.reasons.de, pair: written.reasons.pair });
    return refusal.success ? { result: json(422, refusal.data) } : { result: empty(500), error: 'ResponseInvalid' };
  }
  return reply(AdminTutorialMethodSchema, methodBody(written.method));
}

async function discardDraft({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const written = await deps.store.discardDraft(operator, method);
  if (written.kind === 'ok') return reply(AdminTutorialMethodSchema, methodBody(written.method));
  return written.kind === 'not_found' ? notFound() : conflict();
}

async function dryRun({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, TutorialPublicationSchema);
  if (body === undefined) return bad();
  const result = await deps.store.dryRunPublish(operator, method, body.expected_revision);
  if (result.kind === 'not_found') return notFound();
  if (result.kind === 'refused') return conflict('TutorialPublishRefused');
  return reply(DryRunSchema, { confirmation_id: result.confirmationId, expires_at: result.expiresAt, effect: result.effect });
}

async function publish({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, TutorialPublicationConfirmedSchema);
  if (body === undefined) return bad();
  const result = await deps.store.publish(operator, method, body.expected_revision, body.confirmation_id);
  if (result.kind === 'not_found') return notFound();
  if (result.kind === 'refused') return conflict('TutorialPublishRefused');
  return reply(AppliedSchema, { audit_id: result.auditId });
}

// ---- photos (M10-T16) ----

const photoIdParam = (value: string | undefined): string | undefined => {
  const parsed = IdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

async function createPhoto({ event, deps, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, TutorialPhotoRequestSchema);
  if (body === undefined) return bad();
  const { photos } = deps;
  if (photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const issued = await deps.store.issueUpload(method, { stepId: body.step_id, photoId: body.photo_id }, (photoId, issuedAt) => photos.presignUpload(photoId, issuedAt));
  if (issued.kind === 'not_found') return notFound();
  if (issued.kind === 'refused') return conflict('TutorialPhotoComplete');
  if (issued.kind === 'unavailable') return { result: empty(500), error: 'UploadTargetInvalid' };
  const parsed = CapturePhotoUploadSchema.safeParse(issued.value);
  return parsed.success ? { result: json(201, parsed.data) } : { result: empty(500), error: 'ResponseInvalid' };
}

async function completePhoto({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  const photoId = photoIdParam(params[1]);
  if (method === undefined || photoId === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const { photos } = deps;
  if (photos === undefined) return { result: empty(500), error: 'PhotoBucketNotConfigured' };
  const found = await deps.store.findUpload(method, photoId);
  if (found.kind === 'not_found') return notFound();
  // A repeat of a finished completion changes nothing and answers the method as it is.
  if (found.state === 'complete') {
    const current = await deps.store.readMethod(method);
    return current === undefined ? notFound() : reply(AdminTutorialMethodSchema, methodBody(current));
  }
  const upload = await photos.getUpload(photoId);
  if (upload.kind === 'missing') return conflict('UploadMissing');
  if (upload.kind === 'too_large') return conflict('UploadTooLarge');
  // The stripped copy is the only thing written under tutorial/; a file that is not an acceptable JPEG writes nothing.
  const stripped = stripJpeg(upload.bytes);
  if (stripped === undefined) return conflict('UploadNotJpeg');
  const size = jpegDimensions(stripped);
  if (size === undefined || Math.max(size.width, size.height) > MAX_TUTORIAL_PHOTO_EDGE) return conflict('UploadTooBig');
  if (stripped.byteLength > MAX_TUTORIAL_PICTURE_BYTES) return conflict('UploadTooLarge');
  await photos.putTutorialPhoto(photoId, stripped);
  const written = await deps.store.completeUpload(operator, method, photoId);
  if (written.kind === 'not_found') return notFound();
  if (written.kind !== 'ok') return conflict('TutorialRevisionStale');
  return reply(AdminTutorialMethodSchema, methodBody(written.method));
}

async function removeStepPhoto({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  const step = stepParam(params[1]);
  if (method === undefined || step === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const written = await deps.store.clearPhoto(operator, method, { stepId: step });
  if (written.kind === 'not_found') return notFound();
  return written.kind === 'ok' ? reply(AdminTutorialMethodSchema, methodBody(written.method)) : conflict('TutorialRevisionStale');
}

async function removeHeroPhoto({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  if (method === undefined || parseQuery(event, []) === undefined || !hasNoBody(event)) return bad();
  const written = await deps.store.clearPhoto(operator, method, {});
  if (written.kind === 'not_found') return notFound();
  return written.kind === 'ok' ? reply(AdminTutorialMethodSchema, methodBody(written.method)) : conflict('TutorialRevisionStale');
}

// ---- withdrawing a published picture (M10-T26a) ----

async function withdrawDryRun({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  const photoId = photoIdParam(params[1]);
  if (method === undefined || photoId === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, TutorialWithdrawalSchema);
  if (body === undefined) return bad();
  const result = await deps.store.dryRunWithdrawPicture(operator, method, photoId, body.expected_revision);
  if (result.kind === 'not_found') return notFound();
  if (result.kind === 'refused') return conflict('TutorialRevisionStale');
  return reply(DryRunSchema, { confirmation_id: result.confirmationId, expires_at: result.expiresAt, effect: result.effect });
}

async function withdraw({ event, deps, operator, params }: RouteContext): Promise<Outcome> {
  const method = methodParam(params[0]);
  const photoId = photoIdParam(params[1]);
  if (method === undefined || photoId === undefined || parseQuery(event, []) === undefined) return bad();
  const body = parseJsonBody(event, TutorialWithdrawalConfirmedSchema);
  if (body === undefined) return bad();
  const result = await deps.store.withdrawPicture(operator, method, photoId, body.expected_revision, body.confirmation_id);
  if (result.kind === 'not_found') return notFound();
  if (result.kind === 'refused') return conflict('TutorialWithdrawRefused');
  return reply(AppliedSchema, { audit_id: result.auditId });
}

interface Route {
  readonly operation: string;
  readonly method: 'GET' | 'PUT' | 'POST' | 'DELETE';
  readonly pattern: RegExp;
  readonly handle: (context: RouteContext) => Promise<Outcome>;
}

const PART = '([^/]{1,64})';

const ROUTES: readonly Route[] = [
  { operation: 'adminListTutorials', method: 'GET', pattern: /^\/admin\/tutorials$/, handle: list },
  { operation: 'adminGetTutorial', method: 'GET', pattern: new RegExp(`^/admin/tutorials/${PART}$`), handle: read },
  { operation: 'adminSaveTutorialStep', method: 'PUT', pattern: new RegExp(`^/admin/tutorials/${PART}/steps/${PART}$`), handle: saveStep },
  { operation: 'adminDiscardTutorialDraft', method: 'DELETE', pattern: new RegExp(`^/admin/tutorials/${PART}/draft$`), handle: discardDraft },
  { operation: 'adminPublishTutorialDryRun', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/publication/dry_run$`), handle: dryRun },
  { operation: 'adminPublishTutorial', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/publication$`), handle: publish },
  { operation: 'adminCreateTutorialPhoto', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/photos$`), handle: createPhoto },
  { operation: 'adminCompleteTutorialPhoto', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/photos/${PART}/complete$`), handle: completePhoto },
  { operation: 'adminRemoveTutorialStepPhoto', method: 'DELETE', pattern: new RegExp(`^/admin/tutorials/${PART}/steps/${PART}/photo$`), handle: removeStepPhoto },
  { operation: 'adminRemoveTutorialHeroPhoto', method: 'DELETE', pattern: new RegExp(`^/admin/tutorials/${PART}/hero_photo$`), handle: removeHeroPhoto },
  { operation: 'adminWithdrawTutorialPictureDryRun', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/pictures/${PART}/withdrawal/dry_run$`), handle: withdrawDryRun },
  { operation: 'adminWithdrawTutorialPicture', method: 'POST', pattern: new RegExp(`^/admin/tutorials/${PART}/pictures/${PART}/withdrawal$`), handle: withdraw },
];

/** The routes' operation ids, for the structural tests. */
export const TUTORIAL_OPERATIONS: readonly string[] = ROUTES.map((route) => route.operation);

/** Each route's operation id, method and path pattern, for the structural tests (they are compared with the contract's paths). */
export const TUTORIAL_ROUTES: readonly { readonly operation: string; readonly method: string; readonly pattern: RegExp }[] = ROUTES;

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The handler of the admin tutorials Lambda. It never throws: every failure is a status. */
export function createAdminTutorialApi(deps: AdminTutorialDependencies): (event: ApiEvent) => Promise<ApiResult> {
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
      if (found !== null) {
        matched = { route, params: found.slice(1) };
        break;
      }
    }
    if (matched === undefined) return finish('adminNoRoute', notFound());
    const { route, params } = matched;
    try {
      const operator = operatorFromEvent(event, deps.operatorClientId);
      if (operator === undefined) {
        return finish(route.operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      return finish(route.operation, await route.handle({ event, deps, operator, params }));
    } catch (error) {
      return finish(route.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
