// The editorial lists against DynamoDB Local: the confirmed writes (conditions, transaction, audit) and the app's batch read
// are real DynamoDB, not the in-memory fake. Run with `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminWriteRepository } from '../../src/repository/admin-write-repository.ts';
import { EditorialListBrowse } from '../../src/repository/editorial-list-read.ts';
import { EditorialListStore } from '../../src/repository/editorial-list-store.ts';
import { moderatedBeanKey } from '../../src/repository/keys.ts';
import { newUlid } from '../../src/ids/ulid.ts';
import { beanItem } from '../lists/world.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();
const OPERATOR = '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f';

describe.skipIf(!local.reachable)('editorial lists on DynamoDB Local', () => {
  let tableName = '';
  const { client, documentClient } = local;

  beforeAll(async () => {
    tableName = await createTestTable(client);
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('save, publish, read, a coffee drops out, unpublish', async () => {
    const writes = new AdminWriteRepository({ client: documentClient, tableName });
    const [first, second] = [newUlid(), newUlid()];
    for (const id of [first, second]) await documentClient.send(new PutCommand({ TableName: tableName, Item: beanItem(id) }));
    const edit = { list: { title: 'Winter picks', blurb: 'Coffees we like.', bean_ids: [second, first] } };
    const binding = { action: 'editorial_list' as const, bodyHash: 'a' };
    const dry = await writes.dryRunEditorialList(OPERATOR, edit, binding);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    const saved = await writes.applyEditorialList(OPERATOR, edit, dry.confirmationId, binding);
    if (saved.kind !== 'ok' || saved.createdId === undefined) throw new Error(saved.kind);
    expect((await writes.applyEditorialList(OPERATOR, edit, dry.confirmationId, binding)).kind).toBe('refused');

    const publish = async (published: boolean): Promise<string> => {
      const change = { list_id: saved.createdId ?? '', published };
      const b = { action: 'editorial_list_publication' as const, bodyHash: String(published) };
      const plan = await writes.dryRunListPublication(OPERATOR, change, b);
      if (plan.kind !== 'ok') return plan.kind;
      return (await writes.applyListPublication(OPERATOR, change, plan.confirmationId, b)).kind;
    };
    expect(await publish(true)).toBe('ok');
    const read = (): ReturnType<EditorialListBrowse['published']> => new EditorialListBrowse({ client: documentClient, tableName }).published();
    expect(await read()).toMatchObject([{ listId: saved.createdId, beanIds: [second, first], free: true }]);
    await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...moderatedBeanKey(second), state: 'blocked' } }));
    expect((await read())[0]?.beanIds).toEqual([first]);
    expect(await publish(false)).toBe('ok');
    expect(await read()).toEqual([]);
    expect((await new EditorialListStore({ client: documentClient, tableName }).adminList())[0]).toMatchObject({ published: false, free: false });
  });
});
