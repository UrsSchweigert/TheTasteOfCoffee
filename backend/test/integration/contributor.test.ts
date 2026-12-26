// The trusted contributor's expressions against DynamoDB Local: code, role, submission, photo, export, withdrawal and
// account deletion, so the conditional writes are checked by the real engine and not only by the in-memory table.
import { randomBytes } from 'node:crypto';
import { DeleteTableCommand } from '@aws-sdk/client-dynamodb';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deletionLogBody } from '../../src/account/deletion-log.ts';
import type { DeletionLogStore } from '../../src/account/deletion-log.ts';
import type { ContributorDependencies } from '../../src/api/contributions.ts';
import { CursorSigner } from '../../src/api/cursor.ts';
import { createApi } from '../../src/api/router.ts';
import { AdminWriteRepository } from '../../src/repository/admin-write-repository.ts';
import { ContributionStore } from '../../src/repository/contribution-store.ts';
import { ContributorStore } from '../../src/repository/contributor-store.ts';
import { Repository } from '../../src/repository/repository.ts';
import { apiEvent } from '../api/helpers.ts';
import type { RequestOptions } from '../api/helpers.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable } from './dynamodb-local.ts';

const db = await connectDynamoDbLocal();
const SUB = '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
const OPERATOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const user = verifiedUserId(SUB);

describe.skipIf(!db.reachable)('trusted contributors on DynamoDB Local', () => {
  let tableName = '';
  let contributors: ContributorDependencies;
  let call: (method: string, path: string, options?: RequestOptions) => Promise<{ status: number; body: string }>;
  // The deletion log lives in S3, not in the table: kept in memory, each entry checked as the S3 store checks it.
  const logged: unknown[] = [];
  const deletionLog: DeletionLogStore = {
    append: (entry) => {
      logged.push(JSON.parse(deletionLogBody(entry)));
      return Promise.resolve();
    },
  };

  beforeAll(async () => {
    tableName = await createTestTable(db.client);
    const client = db.documentClient;
    const nothing = (): Promise<number> => Promise.resolve(0);
    const deletion = { deleteLabel: nothing, deleteUpload: nothing, deleteContribution: nothing };
    contributors = { store: new ContributorStore({ client, tableName }), submissions: new ContributionStore({ client, tableName }), deletion, deletionLog };
    const signer = new CursorSigner(randomBytes(32));
    const api = createApi({
      store: new Repository({ client, tableName }),
      contributors,
      coachReview: new FakeReviewRecords(),
      cursorSigner: () => Promise.resolve(signer),
      accountDeletion: { photos: deletion, deletionLog, users: { deleteUser: () => Promise.resolve() } },
      log: () => undefined,
    });
    call = async (method, path, options = {}) => {
      const result = await api(apiEvent(method, path, { username: 'apple_user', ...options }));
      return { status: result.statusCode ?? 0, body: result.body ?? '' };
    };
  });

  afterAll(async () => {
    await db.client.send(new DeleteTableCommand({ TableName: tableName }));
  });

  async function setRole(code: string, grant: boolean): Promise<void> {
    const admin = new AdminWriteRepository({ client: db.documentClient, tableName });
    const change = { contributor_code: code, grant, reason_id: 'owner_decision' } as const;
    const binding = { action: 'contributor' as const, bodyHash: `h${String(grant)}` };
    const dry = await admin.dryRunContributor(OPERATOR, change, binding);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    expect((await admin.applyContributor(OPERATOR, change, dry.confirmationId, binding)).kind).toBe('ok');
  }

  const submit = () => call('POST', '/contributions', { json: { vocabulary_version: 2, name: 'Guji', attributes: { process: 'washed' } } });

  async function withPhoto(): Promise<{ contributionId: string; photoId: string }> {
    const made = await submit();
    expect(made.status).toBe(201);
    const { contribution_id: contributionId } = JSON.parse(made.body) as { contribution_id: string };
    const photoId = await contributors.submissions.startUpload(user, contributionId);
    const record = await contributors.submissions.read(contributionId);
    if (photoId === undefined || record === undefined) throw new Error('no upload');
    expect(await contributors.submissions.completePhoto(user, photoId, record)).toBe(true);
    // Spent: the same upload cannot be recorded twice.
    expect(await contributors.submissions.completePhoto(user, photoId, record)).toBe(false);
    return { contributionId, photoId };
  }

  it('runs the whole path', async () => {
    const { contributor_code: code } = JSON.parse((await call('GET', '/contributor')).body) as { contributor_code: string };
    expect((await submit()).status).toBe(403);
    await setRole(code, true);
    expect((await contributors.store.adminList({ limit: 10 })).items).toMatchObject([{ contributor_code: code }]);
    expect((await call('PUT', '/contributor/consent', { json: { publication_consent: true } })).status).toBe(200);

    const first = await withPhoto();
    expect((await contributors.store.adminState(code))?.pending).toBe(1);
    expect((await call('GET', '/contributions')).body).toContain(first.photoId);
    expect((await call('GET', '/export')).body).toContain(first.photoId);
    expect((await call('DELETE', `/contributions/${first.contributionId}`)).status).toBe(204);
    expect(logged).toMatchObject([{ kind: 'contribution_withdrawal', sub: SUB, contribution_ids: [first.contributionId] }]);

    const second = await withPhoto();
    expect((await call('PUT', '/contributor/consent', { json: { publication_consent: false } })).status).toBe(200);
    expect(logged[1]).toMatchObject({ kind: 'contribution_withdrawal', contribution_ids: [second.contributionId], consent_withdrawn: true, contributor_code: code });
    expect(JSON.parse((await call('GET', '/contributions')).body)).toEqual({ items: [] });

    await call('PUT', '/contributor/consent', { json: { publication_consent: true } });
    const last = await withPhoto();
    await setRole(code, false);
    expect((await submit()).status).toBe(403);
    expect((await call('DELETE', '/account')).status).toBe(204);
    expect(await contributors.submissions.read(last.contributionId)).toBeUndefined();
    const pointer = await db.documentClient.send(new GetCommand({ TableName: tableName, Key: { pk: `CONTRIBUTOR#${code}`, sk: 'META' } }));
    expect(pointer.Item).toBeUndefined();
    expect(await contributors.submissions.tombstoneIds(user)).toMatchObject({ contributionIds: [last.contributionId], contributorCode: code });
    expect((await submit()).status).not.toBe(201);
  });
});
