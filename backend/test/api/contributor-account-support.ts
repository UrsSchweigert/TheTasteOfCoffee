// The export and deletion tests of a trusted contributor's data: the real router, Repository and contributor stores on one
// in-memory table, a versioned bucket, and submissions made through the app's routes.
import { randomBytes } from 'node:crypto';
import type { ContributorDependencies } from '../../src/api/contributions.ts';
import { CursorSigner } from '../../src/api/cursor.ts';
import { createApi } from '../../src/api/router.ts';
import type { DeletionLogEntry } from '../../src/account/deletion-log.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import { Repository } from '../../src/repository/repository.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { verifiedUserId } from '../events.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { contributorDeps } from './contributor-support.ts';
import { ALICE_SUB, apiEvent } from './helpers.ts';
import type { RequestOptions } from './helpers.ts';

export const BUCKET = 'cupmark-test-photos';

interface AccountWorld {
  readonly table: CuratedTable;
  readonly bucket: VersionedBucket;
  readonly clock: { now: Date };
  readonly log: DeletionLogEntry[];
  readonly call: (method: string, path: string, options?: RequestOptions) => Promise<{ status: number; body: string }>;
  readonly contribute: (input: Record<string, unknown>, sub?: string) => Promise<{ contributionId: string; photoId: string; code: string }>;
  readonly contributors: ContributorDependencies;
}

export function accountWorld(): AccountWorld {
  const table = new CuratedTable();
  const bucket = new VersionedBucket(BUCKET);
  const clock = { now: new Date('2026-12-26T10:00:00.000Z') };
  const now = (): Date => clock.now;
  const deletion = s3PhotoDeletionStore(bucket.client, BUCKET);
  if (deletion === undefined) throw new Error('no deletion store');
  const log: DeletionLogEntry[] = [];
  const deletionLog = {
    append: (entry: DeletionLogEntry) => {
      log.push(entry);
      return Promise.resolve();
    },
  };
  const contributors = contributorDeps({ table, now, deletion, deletionLog });
  const signer = new CursorSigner(randomBytes(32));
  const api = createApi({
    store: new Repository({ client: table.client, tableName: 'cupmark-test-main', now, sleep: () => Promise.resolve() }),
    contributors,
    coachReview: new FakeReviewRecords(),
    cursorSigner: () => Promise.resolve(signer),
    accountDeletion: {
      photos: deletion,
      deletionLog,
      users: { deleteUser: () => Promise.resolve() },
    },
    now,
    log: () => undefined,
    retryDelayMs: () => 0,
  });
  const call = async (method: string, path: string, options: RequestOptions = {}): Promise<{ status: number; body: string }> => {
    const result = await api(apiEvent(method, path, { username: 'apple_user', ...options }));
    return { status: result.statusCode ?? 0, body: result.body ?? '' };
  };

  /** The role (as an admin leaves it), the consent and one submission with a stored photo of two versions. */
  const contribute = async (input: Record<string, unknown>, sub = ALICE_SUB): Promise<{ contributionId: string; photoId: string; code: string }> => {
    const { contributor_code: code } = JSON.parse((await call('GET', '/contributor', { sub })).body) as { contributor_code: string };
    const item = table.get(`USER#${sub}`, 'CONTRIBUTOR') as Record<string, unknown>;
    table.put({ ...item, contributor: true, roleGrantedAt: '2026-12-20T10:00:00.000Z' });
    await call('PUT', '/contributor/consent', { sub, json: { publication_consent: true } });
    const made = await call('POST', '/contributions', { sub, json: { vocabulary_version: 2, attributes: {}, ...input } });
    const { contribution_id: contributionId } = JSON.parse(made.body) as { contribution_id: string };
    const userId = verifiedUserId(sub);
    const photoId = await contributors.submissions.startUpload(userId, contributionId);
    if (photoId === undefined) throw new Error('no upload');
    const record = await contributors.submissions.read(contributionId);
    if (record === undefined || !(await contributors.submissions.completePhoto(userId, photoId, record))) throw new Error('no photo');
    bucket.put(`contributions/${photoId}.jpg`);
    bucket.put(`contributions/${photoId}.jpg`);
    bucket.put(`uploads/${photoId}.jpg`);
    return { contributionId, photoId, code };
  };

  return { table, bucket, clock, log, call, contribute, contributors };
}
