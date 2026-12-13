// The curated store against DynamoDB Local (M8-T8, M8-T10): the update expressions, the
// transactions and the index `gsi1` of the plans are real DynamoDB, not the in-memory fake.
// Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import type { Plan } from '../../src/repository/curated-store.ts';
import { Repository } from '../../src/repository/index.ts';
import { listUnverifiedBeans } from '../../src/repository/unverified-beans-read.ts';
import { newUlid } from '../../src/ids/ulid.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

function ok(plan: Plan): Plan & { kind: 'ok' } {
  if (plan.kind !== 'ok') throw new Error(`plan is ${plan.kind}`);
  return plan;
}

describe.skipIf(!local.reachable)('curated entries on DynamoDB Local', () => {
  let tableName = '';
  let store: CuratedStore;
  let repo: Repository;
  const { client, documentClient } = local;

  beforeAll(async () => {
    tableName = await createTestTable(client);
    store = new CuratedStore({ client: documentClient, tableName });
    repo = new Repository({ client: documentClient, tableName });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  async function maker(name: string): Promise<string> {
    const plan = ok(await store.planMakerSave({ name }));
    expect(await store.commit(plan)).toBe(true);
    return plan.createdId ?? '';
  }

  it('save, publish, rename, unpublish: the bean, the entry and the revision follow, and a stale write fails the condition', async () => {
    const makerId = await maker('Old Maker');
    const input = { makerId, name: 'Ethiopia Guji', vocabularyVersion: 2, attributes: { process: 'natural' as const } };
    const saved = ok(await store.planEntrySave(input));
    expect(await store.commit(saved)).toBe(true);
    const beanId = saved.createdId ?? '';
    expect((await repo.getBean(beanId))?.status).toBe('draft');
    expect(await store.commit(ok(await store.planPublication({ beanId, publish: true, expectedRevision: 1 })))).toBe(true);
    expect((await repo.getBean(beanId))?.bean).toMatchObject({ verified: true, curated: { name: 'Ethiopia Guji', maker: 'Old Maker', revision: 2 }, operator_attributes: { process: 'natural' } });
    const stale = ok(await store.planMakerSave({ makerId, name: 'New Maker' }));
    const winner = ok(await store.planMakerSave({ makerId, name: 'Newer Maker' }));
    expect(await store.commit(winner)).toBe(true);
    expect(await store.commit(stale)).toBe(false);
    expect((await repo.getBean(beanId))?.bean.curated).toMatchObject({ maker: 'Newer Maker', revision: 3 });
    expect(await store.commit(ok(await store.planPublication({ beanId, publish: false, expectedRevision: 3 })))).toBe(true);
    const bean = await documentClient.send(new GetCommand({ TableName: tableName, Key: { pk: `BEAN#${beanId}`, sk: 'META' }, ConsistentRead: true }));
    expect(bean.Item).not.toHaveProperty('curated');
    expect(bean.Item).toMatchObject({ status: 'verified' });
    expect((await store.getEntry(beanId))?.revision).toBe(4);
  });

  it('the submissions queue is oldest first on gsi1, a decision moves the item to its state\'s queue, and the unverified queue lists the users\' beans', async () => {
    const photoId = newUlid();
    const ids = [newUlid(Date.now() - 2000), newUlid(Date.now() - 1000)];
    for (const [index, contributionId] of ids.entries()) {
      for (const item of store.newContributionItems({
        contributionId,
        createdAt: new Date(Date.now() - 2000 + index * 1000).toISOString(),
        contributorCode: '0123456789',
        name: `Name ${String(index)}`,
        vocabularyVersion: 2,
        attributes: {},
        photoIds: index === 0 ? [photoId] : [],
        expiresAt: Math.floor(Date.now() / 1000) + 86400,
      })) {
        await documentClient.send(new PutCommand({ TableName: tableName, Item: item }));
      }
    }
    const pending = await store.listContributions({ state: 'pending', limit: 10 });
    expect(pending.items.map((item) => item.contribution_id)).toEqual(ids);
    expect(await store.findPhoto(photoId)).toEqual({ kind: 'contribution' });
    const rejected = ok(await store.planRejection(ids[0] ?? ''));
    expect(rejected.deletePhotoIds).toEqual([photoId]);
    expect(await store.commit(rejected)).toBe(true);
    expect((await store.listContributions({ state: 'pending', limit: 10 })).items.map((item) => item.contribution_id)).toEqual([ids[1]]);
    expect((await store.listContributions({ state: 'rejected', limit: 10 })).items.map((item) => item.contribution_id)).toEqual([ids[0]]);
    expect(await store.findPhoto(photoId)).toBeUndefined();
    expect((await store.planRejection(ids[0] ?? '')).kind).toBe('refused');

    const bean = await repo.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: { process: 'washed' } });
    const queue = await listUnverifiedBeans(documentClient, tableName, { limit: 100 });
    expect(queue.items.map((item) => item.bean_id)).toContain(bean.bean.bean_id);
  });
});
