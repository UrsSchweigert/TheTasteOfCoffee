// A trusted contributor's submissions (ADR 0060, ADR 0069 point 4; contracts/openapi.yaml): GET and POST /contributions,
// DELETE /contributions/{contribution_id} and POST /contributions/{contribution_id}/photos, and the completion of such a
// photo, which shares POST /label_photos/{photo_id}/complete with the label photos.
//
// POST /contributions, in this order: 400 (body, text rule, vocabulary, barcode, nothing in it), 403 (role or consent),
// 404 (bean), 409 (bean from a catalogue coffee; barcode taken), 404 (maker), 429 (30 a day), then the write, which checks
// role and consent again.
//
// ContributionInput.name and .maker are the only typed text (CLAUDE.md invariant 1). No JSON answer holds them, and
// nothing here logs: the router logs operation, status, request id and a fixed code.
import { WITHDRAWAL_KIND } from '../account/deletion-log.ts';
import type { DeletionLogStore } from '../account/deletion-log.ts';
import type { UserId } from '../auth/user-id.ts';
import { ContributionPageSchema, ContributionSchema } from '../generated/contract.ts';
import type { Contribution, ContributionInput } from '../generated/contract.ts';
import { stripJpeg } from '../images/jpeg.ts';
import type { ContributionPhotoWriter, LabelPhotoStore, PresignedUpload } from '../images/label-photo-store.ts';
import type { PhotoDeletionStore } from '../images/photo-deletion-store.ts';
import type { ContributionStore } from '../repository/contribution-store.ts';
import { CONTRIBUTION_PHOTO_CAP, CONTRIBUTION_STARTED_UPLOAD_CAP } from '../repository/contribution-store.ts';
import type { ContributorStore } from '../repository/contributor-store.ts';
import { CuratedTextError, curatedMakerName, curatedName } from '../repository/curated-text.ts';
import type { ContributionRecord } from '../repository/curated-store.ts';
import { canonicalBarcode } from '../repository/keys.ts';
import { AccountDeletedError, InvalidKeyError } from '../repository/errors.ts';
import { conformsToVocabulary } from '../vocabulary/check.ts';
import { DeletionLogMissingError, eraseContribution } from './contribution-erasure.ts';
import type { ApiResult } from './http.ts';
import { empty, json } from './http.ts';
import { toLabelPhotoUpload } from './label-photos.ts';
import type { LabelPhotoOutcome } from './label-photos.ts';

export interface ContributorDependencies {
  readonly store: ContributorStore;
  readonly submissions: ContributionStore;
  /** The upload side of the photo bucket; absent without a usable PHOTO_BUCKET (the photo routes are 500). */
  readonly uploads?: (Pick<LabelPhotoStore, 'bucket' | 'presignUpload' | 'getUpload'> & ContributionPhotoWriter) | undefined;
  /** Deletes photo objects; absent without a usable PHOTO_BUCKET (a deletion that has photos is 500, nothing touched). */
  readonly deletion?: PhotoDeletionStore | undefined;
  /** The deletion log, for withdrawals; absent without a usable DELETION_LOG_BUCKET (a withdrawal is 500, nothing touched). */
  readonly deletionLog?: DeletionLogStore | undefined;
}

export interface ContributionOutcome {
  readonly result: ApiResult;
  /** A fixed code. */
  readonly error?: string;
  /** The id of a submission this request stored. */
  readonly contributionId?: string;
}

const refused = (status: number, error: string): ContributionOutcome => ({ result: empty(status), error });

function contributionOf(record: ContributionRecord): Contribution {
  return ContributionSchema.parse({
    contribution_id: record.contributionId,
    state: record.state,
    created_at: record.createdAt,
    ...(record.beanId === undefined ? {} : { bean_id: record.beanId }),
    ...(record.barcode === undefined ? {} : { barcode: record.barcode }),
    photo_ids: [...record.photoIds],
  });
}

/** The fields after the input rules (400 otherwise): the text trimmed and NFC, the barcode in its canonical form. */
function checked(input: ContributionInput): { name?: string; maker?: string; barcode?: string } | undefined {
  try {
    const name = input.name === undefined ? undefined : curatedName(input.name);
    const maker = input.maker === undefined ? undefined : curatedMakerName(input.maker);
    const barcode = input.barcode === undefined ? undefined : canonicalBarcode(input.barcode);
    const version = input.vocabulary_version;
    if (!conformsToVocabulary('BeanCreate', { vocabulary_version: version, attributes: input.attributes }, version)) return undefined;
    if (name === undefined && maker === undefined && input.maker_id === undefined && Object.keys(input.attributes).length === 0) return undefined;
    return { ...(name === undefined ? {} : { name }), ...(maker === undefined ? {} : { maker }), ...(barcode === undefined ? {} : { barcode }) };
  } catch (error) {
    if (error instanceof CuratedTextError || error instanceof InvalidKeyError) return undefined;
    throw error;
  }
}

export async function createContribution(deps: ContributorDependencies, user: UserId, input: ContributionInput): Promise<ContributionOutcome> {
  const fields = checked(input);
  if (fields === undefined) return refused(400, 'ContributionRefused');
  const contributor = await deps.store.get(user);
  if (contributor?.contributor !== true || !contributor.publicationConsent) return refused(403, 'NotContributor');
  if (input.bean_id !== undefined) {
    const bean = await deps.submissions.bean(input.bean_id);
    if (bean === undefined || bean.status === 'rejected' || bean.status === 'draft') return refused(404, 'BeanNotFoundError');
    // CoffeeDB stays apart (ADR 0061).
    if (bean.catalogueCoffee !== undefined) return refused(409, 'CatalogueCoffeeBean');
  }
  if (fields.barcode !== undefined && (await deps.submissions.barcodeTaken(fields.barcode))) return refused(409, 'BarcodeTakenError');
  if (input.maker_id !== undefined && !(await deps.submissions.makerExists(input.maker_id))) return refused(404, 'MakerNotFound');
  if (!(await deps.submissions.countSubmission(user))) return refused(429, 'ContributionCapReached');
  const record = await deps.submissions.create(user, contributor.contributorCode, {
    vocabularyVersion: input.vocabulary_version,
    beanId: input.bean_id,
    makerId: input.maker_id,
    attributes: input.attributes,
    ...fields,
  });
  return record === undefined ? refused(403, 'NotContributor') : { result: json(201, contributionOf(record)), contributionId: record.contributionId };
}

export async function listContributions(
  deps: ContributorDependencies,
  user: UserId,
  options: { readonly limit: number; readonly cursor?: string },
): Promise<{ readonly items: readonly Contribution[]; readonly nextCursor?: string }> {
  const page = await deps.submissions.list(user, options);
  return { items: page.items.map(contributionOf), ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
}

export function contributionPageBody(items: readonly Contribution[], nextCursor: string | undefined): unknown {
  return ContributionPageSchema.parse({ items, ...(nextCursor === undefined ? {} : { next_cursor: nextCursor }) });
}

export async function deleteContribution(deps: ContributorDependencies, user: UserId, contributionId: string, now: Date): Promise<ContributionOutcome> {
  if (await deps.submissions.accountDeleted(user)) return refused(401, 'AccountDeletedError');
  const pointer = await deps.submissions.pointer(user, contributionId);
  if (pointer === undefined) return refused(404, 'ContributionNotFound');
  if (!pointer.withdrawn) {
    const record = await deps.submissions.read(contributionId);
    if (record === undefined) return refused(404, 'ContributionNotFound');
    if (record.state !== 'pending') return refused(409, 'ContributionDecided');
  }
  const { deletionLog } = deps;
  if (deletionLog === undefined) throw new DeletionLogMissingError('no deletion log');
  const done = await eraseContribution(deps.submissions, deps.deletion, user, contributionId, true, (ids) =>
    deletionLog.append({ kind: WITHDRAWAL_KIND, sub: user.value, contribution_ids: ids, deleted_at: now.toISOString() }),
  );
  return done ? { result: empty(204) } : refused(409, 'ContributionDecided');
}

export async function createContributionPhotoUpload(deps: ContributorDependencies, user: UserId, contributionId: string, now: Date): Promise<ContributionOutcome> {
  const { uploads } = deps;
  if (uploads === undefined) return refused(500, 'PhotoBucketNotConfigured');
  if (!(await deps.store.maySubmit(user))) return refused(403, 'NotContributor');
  const pointer = await deps.submissions.pointer(user, contributionId);
  const record = pointer === undefined || pointer.withdrawn ? undefined : await deps.submissions.read(contributionId);
  if (record === undefined) return refused(404, 'ContributionNotFound');
  if (record.state !== 'pending') return refused(409, 'ContributionDecided');
  if (record.photoIds.length >= CONTRIBUTION_PHOTO_CAP || (pointer?.uploads ?? 0) >= CONTRIBUTION_STARTED_UPLOAD_CAP) return refused(409, 'ContributionPhotoCapReached');
  if (!(await deps.submissions.countUpload(user))) return refused(429, 'ContributionUploadCapReached');
  const photoId = await deps.submissions.startUpload(user, contributionId);
  if (photoId === undefined) return refused(409, 'ContributionChanged');
  let presigned: PresignedUpload;
  try {
    presigned = await uploads.presignUpload(photoId);
  } catch (error) {
    return refused(500, error instanceof Error ? error.name : 'unknown');
  }
  const body = toLabelPhotoUpload(photoId, presigned, uploads.bucket, now);
  return body === undefined ? refused(500, 'LabelPhotoUploadInvalid') : { result: json(201, body) };
}

/**
 * The completion of a submission photo. Undefined when the id is no submission photo of the caller, so the label photo
 * completion answers it (404 for another account's id, like any unknown one).
 */
export async function completeContributionPhoto(deps: ContributorDependencies, user: UserId, photoId: string): Promise<LabelPhotoOutcome | undefined> {
  const pending = await deps.submissions.pendingUpload(user, photoId);
  if (pending === undefined) return (await deps.submissions.hasPhoto(user, photoId)) ? refused(409, 'LabelPhotoCompletedError') : undefined;
  const { uploads, deletion } = deps;
  if (uploads === undefined) return refused(500, 'PhotoBucketNotConfigured');
  const submission = await deps.submissions.read(pending.contributionId);
  if (submission?.state !== 'pending') return refused(409, 'ContributionDecided');
  if (submission.photoIds.length >= CONTRIBUTION_PHOTO_CAP) return refused(409, 'ContributionPhotoCapReached');

  const reject = async (error: string): Promise<LabelPhotoOutcome> => {
    await deps.submissions.discardUpload(user, photoId);
    return refused(400, error);
  };
  const read = await uploads.getUpload(photoId);
  if (read.kind === 'missing') return { result: empty(404), error: 'LabelPhotoUploadMissing', reason: read.reason };
  if (read.kind === 'too_large') return reject('LabelPhotoTooLarge');
  const stripped = stripJpeg(read.bytes);
  if (stripped === undefined) return reject('LabelPhotoNotJpeg');

  await uploads.putContribution(photoId, stripped);
  let deleted = false;
  try {
    if (await deps.submissions.completePhoto(user, photoId, submission)) return { result: empty(204) };
  } catch (error) {
    if (!(error instanceof AccountDeletedError)) throw error;
    deleted = true;
  }
  // Decided, withdrawn or deleted meanwhile: the copy just written must not stay behind. A failure here is 500; while the
  // account lives the photo id is on its pointer, so a later deletion finds it, and the bucket's lifecycle rule expires
  // the object at the latest.
  if (deletion === undefined) return refused(500, 'LabelCleanupFailed');
  await deletion.deleteContribution(photoId);
  await deletion.deleteUpload(photoId);
  return deleted ? refused(401, 'AccountDeletedError') : refused(409, 'ContributionChanged');
}
