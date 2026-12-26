// DELETE /account (task M1-T6; ADR 0017 and its Addendum; D2, D10, D11;
// contracts/openapi.yaml, deleteAccount). Runs in the request, in this order:
//
// 0. Configuration and the caller's Cognito username: no usable PHOTO_BUCKET
//    (`PhotoBucketNotConfigured`), DELETION_LOG_BUCKET
//    (`DeletionLogNotConfigured`) or USER_POOL_ID (`UserPoolNotConfigured`),
//    or no valid `username` claim in the token (`UsernameMissing`), is 500
//    before anything is changed.
// 1. The tombstone `DELETED#<sub>` / `META` (Repository.markAccountDeleted):
//    from here on every write of the caller answers 401, so nothing can be
//    added to the partition while it is emptied, or after.
// 2. Label photos (D10). For each completed photo (`PHOTO#`): if its bean is
//    not verified (unverified, rejected or missing), the photo is deleted in
//    full: its id is first recorded on the tombstone, then every version and
//    delete marker of `labels/<id>.jpg` and `uploads/<id>.jpg` is deleted,
//    then the bean's `PHOTO#` item. A photo already recorded on the tombstone
//    by an earlier attempt is deleted in full whatever its bean's status now,
//    so a retry finishes what the first attempt began. For a verified bean
//    the stored photo and the bean's item stay (shared catalogue) and only
//    the raw upload `uploads/<id>.jpg`, which still has its metadata, is
//    deleted; the user-side item goes with the partition, which drops the
//    only link to the caller. For each pending upload (`PHOTO_PENDING#`)
//    every version of both keys is deleted too (a `labels/` copy exists if a
//    completion wrote it and then failed), and the id is recorded. Ids
//    already on the tombstone without an item (a completion that raced the
//    deletion and could not clean up, label-photos.ts) get the same.
// 2b. A trusted contributor's submissions (ADR 0069 point 8): their ids, the
//    photo ids and the contributor code are recorded on the tombstone, then each is deleted with every
//    version of its photos (contribution-erasure.ts), then the contributor
//    code's pointer. Published entries and pictures copied from a photo stay;
//    they name no account. Role and consent go with the partition.
// 3a. The coach's session records (M15-T19; ADR 0078 addendum section 7): every
//    record under the review key on the profile, and the key is replaced. Before
//    the partition, which holds the profile and so the only way to the records;
//    after the tombstone, so no new record can be written (the record write
//    checks it).
// 3. Every item of `USER#<sub>` (Repository.deleteUserPartition): profile,
//    shelf entries, brews and pointers, recipes, label photo items, pending
//    uploads, counters. Nothing needs to subtract the deleted brews: the
//    nightly rebuild (ADR 0035) recomputes every aggregate from the table
//    without them, so they leave the numbers at the next rebuild (D2). Nothing
//    reads the table's change stream.
// 4. The deletion log entry `{sub, photo_ids, deleted_at}` (ids only;
//    photo_ids are the ids recorded on the tombstone, submission photos
//    included, with `contribution_ids` when there were submissions and
//    `contributor_code` when the account had a code; deleted_at is when the deletion began), unless this tombstone was logged already; then the
//    tombstone is marked as logged.
// 4a. Sign in with Apple (ADR 0119), only when the request carried Apple's
//    one-time code: exchanged and revoked at Apple under one deadline. It
//    never fails the deletion: a failure is reported as a fixed reason code.
// 5. The Cognito user (AdminDeleteUser; a missing user is success).
//
// 204 only when every step but 4a succeeded. Any failure is 500 with the error class
// name, and the retry runs all steps again; each is idempotent, so a retry
// after a 204 (tombstone present, partition empty, user gone) is 204 too.
//
// Nothing here logs. The router logs operation, status, request id and a
// fixed error code; never the sub, the username, a photo or bean id, a key,
// a bucket, a pool id or a count. The code of 4a is never stored or logged.
import type { AppleRevoker } from '../account/apple-revoke.ts';
import type { CognitoUsername, UserId } from '../auth/user-id.ts';
import type { DeletionLogStore } from '../account/deletion-log.ts';
import type { CoachReviewRecords } from '../coach/review.ts';
import type { AppleAuthorizationCode } from '../generated/contract.ts';
import type { UserDirectory } from '../account/user-pool.ts';
import type { PhotoDeletionStore } from '../images/photo-deletion-store.ts';
import { eraseAllContributions } from './contribution-erasure.ts';
import type { ContributorDependencies } from './contributions.ts';
import type { BeanStatus, LabelPhoto, Repository } from '../repository/index.ts';
import type { ApiResult } from './http.ts';
import { empty } from './http.ts';

/** S3 deletions run at most this many photos at a time, to stay well inside the 10 s timeout. */
export const PHOTO_DELETION_CONCURRENCY = 8;

/** The part of the repository account deletion uses. */
export type AccountDeletionRepository = Pick<
  Repository,
  | 'markAccountDeleted'
  | 'accountPhotos'
  | 'getBean'
  | 'recordDeletedPhotos'
  | 'deleteBeanLabelPhoto'
  | 'deleteUserPartition'
  | 'markDeletionLogged'
>;

/** What DELETE /account needs besides the table. Each part is absent without its configuration. */
export interface AccountDeletionConfig {
  readonly photos?: PhotoDeletionStore;
  readonly deletionLog?: DeletionLogStore;
  readonly users?: UserDirectory;
  /** Absent without the Apple settings: the deletion runs, and a sent code is reported as not revoked. */
  readonly apple?: AppleRevoker;
}

export interface AccountDeletionOutcome {
  readonly result: ApiResult;
  /** A fixed code: an error class name or one of the configuration codes above. */
  readonly error?: string;
  /** Set on a 204 whose Apple revocation did not happen: a fixed code. */
  readonly reason?: 'apple_revoke_failed' | 'apple_revoke_not_configured';
}

function failure(error: string): AccountDeletionOutcome {
  return { result: empty(500), error };
}

/** Step 4a. Never throws: nothing about Apple may block a deletion. */
async function revokeApple(apple: AppleRevoker | undefined, code: AppleAuthorizationCode): Promise<AccountDeletionOutcome['reason']> {
  if (apple === undefined) return 'apple_revoke_not_configured';
  try {
    await apple.revoke(code);
    return undefined;
  } catch {
    return 'apple_revoke_failed';
  }
}

/** Runs `task` for every item, at most `limit` at a time; the first failure rejects. */
async function forEachLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export async function deleteAccount(
  store: AccountDeletionRepository,
  config: AccountDeletionConfig | undefined,
  coachReview: CoachReviewRecords,
  contributors: ContributorDependencies,
  user: UserId,
  username: CognitoUsername | undefined,
  appleCode?: AppleAuthorizationCode,
): Promise<AccountDeletionOutcome> {
  const photos = config?.photos;
  const deletionLog = config?.deletionLog;
  const users = config?.users;
  if (photos === undefined) return failure('PhotoBucketNotConfigured');
  if (deletionLog === undefined) return failure('DeletionLogNotConfigured');
  if (users === undefined) return failure('UserPoolNotConfigured');
  if (username === undefined) return failure('UsernameMissing');

  // 1. The tombstone.
  const tombstone = await store.markAccountDeleted(user);

  // 2. Label photos.
  const { photos: completed, pendingPhotoIds } = await store.accountPhotos(user);
  const recorded = new Set(tombstone.photoIds);
  const statuses = new Map<string, BeanStatus | undefined>();
  const full: LabelPhoto[] = [];
  const linkOnly: LabelPhoto[] = [];
  for (const photo of completed) {
    if (!recorded.has(photo.photoId)) {
      if (!statuses.has(photo.beanId)) statuses.set(photo.beanId, (await store.getBean(photo.beanId))?.status);
      if (statuses.get(photo.beanId) === 'verified') {
        linkOnly.push(photo);
        continue;
      }
    }
    full.push(photo);
  }
  const newlyRecorded = [...full.map((photo) => photo.photoId), ...pendingPhotoIds].filter((photoId) => !recorded.has(photoId));
  // Recorded before any of it is deleted, so a retry still knows these ids for the log.
  await store.recordDeletedPhotos(user, newlyRecorded);
  await forEachLimited(full, PHOTO_DELETION_CONCURRENCY, async ({ photoId, beanId }) => {
    await photos.deleteLabel(photoId);
    await photos.deleteUpload(photoId);
    await store.deleteBeanLabelPhoto(beanId, photoId);
  });
  await forEachLimited(linkOnly, PHOTO_DELETION_CONCURRENCY, async ({ photoId }) => {
    await photos.deleteUpload(photoId);
  });
  // Pending uploads, and ids on the tombstone with no item left: a completion
  // that raced an earlier attempt records its photo there when it could not
  // delete its copy itself (label-photos.ts, step 8). Deleting a key with no
  // versions left costs one list call.
  const known = new Set([...completed.map((photo) => photo.photoId), ...pendingPhotoIds]);
  const uploadsOnly = [...pendingPhotoIds, ...[...recorded].filter((photoId) => !known.has(photoId))];
  await forEachLimited(uploadsOnly, PHOTO_DELETION_CONCURRENCY, async (photoId) => {
    await photos.deleteLabel(photoId);
    await photos.deleteUpload(photoId);
  });

  // 2b. Submissions, then the code's pointer.
  const pointers = await contributors.submissions.pointers(user);
  await contributors.submissions.recordOnTombstone(user, pointers.map((pointer) => pointer.contributionId), pointers.flatMap((pointer) => pointer.photoIds));
  await eraseAllContributions(contributors.submissions, photos, user);
  await contributors.submissions.forgetCode(user);

  // 3a. The coach's session records, while the profile still names their review key.
  await coachReview.deleteAllOf(user);

  // 3. The partition.
  await store.deleteUserPartition(user);

  // 4. The deletion log.
  if (!tombstone.logged) {
    const submitted = await contributors.submissions.tombstoneIds(user);
    const photoIds = [...new Set([...recorded, ...newlyRecorded, ...submitted.photoIds])].sort();
    await deletionLog.append({
      sub: user.value,
      photo_ids: photoIds,
      deleted_at: tombstone.deletedAt,
      ...(submitted.contributionIds.length === 0 ? {} : { contribution_ids: submitted.contributionIds }),
      ...(submitted.contributorCode === undefined ? {} : { contributor_code: submitted.contributorCode }),
    });
    await store.markDeletionLogged(user);
  }

  // 4a. Sign in with Apple.
  const reason = appleCode === undefined ? undefined : await revokeApple(config?.apple, appleCode);

  // 5. The Cognito user.
  await users.deleteUser(username);
  return { result: empty(204), ...(reason === undefined ? {} : { reason }) };
}
