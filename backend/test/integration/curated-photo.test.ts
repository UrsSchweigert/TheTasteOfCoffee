// The package photo upload records against DynamoDB Local (M8-T42): the update expressions and the transaction of a
// completion (draft picture, record, audit) on real DynamoDB. Run with `npm run test:integration`.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newUlid } from '../../src/ids/ulid.ts';
import { CuratedPhotoRepository } from '../../src/repository/curated-photo-repository.ts';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import { curatedUploadKey } from '../../src/repository/keys.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

describe.skipIf(!local.reachable)('package photo uploads on DynamoDB Local', () => {
  let tableName = '';
  const { client, documentClient } = local;

  beforeAll(async () => {
    tableName = await createTestTable(client);
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('issues, completes once, keeps the record without a TTL, and refuses a stale revision', async () => {
    const curated = new CuratedStore({ client: documentClient, tableName });
    const uploads = new CuratedPhotoRepository({ client: documentClient, tableName });
    const maker = await curated.planMakerSave({ name: 'Maker' });
    if (maker.kind !== 'ok') throw new Error('maker');
    expect(await curated.commit(maker)).toBe(true);
    const saved = await curated.planEntrySave({ makerId: maker.createdId ?? '', name: 'Ethiopia Guji', vocabularyVersion: 2, attributes: { process: 'natural' } });
    if (saved.kind !== 'ok') throw new Error('entry');
    expect(await curated.commit(saved)).toBe(true);
    const beanId = saved.createdId ?? '';

    const ids: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const issued = await uploads.issueUpload(beanId, undefined, (photoId) => Promise.resolve(photoId));
      if (issued.kind !== 'ok') throw new Error('issue');
      ids.push(issued.value);
    }
    const [first = '', second = ''] = ids;
    const found = await uploads.findUpload(beanId, first);
    if (found.kind !== 'found') throw new Error('find');
    const imageId = uploads.mintImageId();
    const operator = '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f';
    expect(await uploads.setPicture(operator, found.entry, first, imageId)).toBe(true);
    expect(await curated.getEntry(beanId)).toMatchObject({ imageId, revision: 2 });
    const record = await documentClient.send(new GetCommand({ TableName: tableName, Key: curatedUploadKey(first), ConsistentRead: true }));
    expect(record.Item).toMatchObject({ state: 'complete', image_id: imageId });
    expect(record.Item).not.toHaveProperty('expires_at');
    // The entry read before the first completion is stale now, and the applied record is not pending any more.
    expect(await uploads.setPicture(operator, found.entry, second, newUlid())).toBe(false);
    const current = await uploads.findUpload(beanId, first);
    if (current.kind !== 'found') throw new Error('find');
    expect(await uploads.setPicture(operator, current.entry, first, newUlid())).toBe(false);
    expect(await curated.getEntry(beanId)).toMatchObject({ imageId, revision: 2 });
  });
});
