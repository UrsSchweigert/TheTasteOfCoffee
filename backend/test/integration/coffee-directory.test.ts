// The coffee directory against DynamoDB Local (ADR 0118 point 5): the nightly job writes one row, the key alone, for each
// bean that has none, and writes nothing when all exist. Skipped with a message when DynamoDB Local is not reachable.
import { BatchWriteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { BEAN, OTHER_BEAN, RUN_MS, seedCrowd } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

describe.skipIf(!local.reachable)('the coffee directory on DynamoDB Local', () => {
  let tableName = '';
  const { client, documentClient } = local;

  beforeAll(async () => {
    tableName = await createTestTable(client);
  });
  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('writes the missing rows, key only, then nothing', async () => {
    const fake = new FakeTable();
    seedCrowd(fake, 6);
    seedCrowd(fake, 2, { beanId: OTHER_BEAN, first: 7 });
    const items = [...fake.items.values()];
    for (let i = 0; i < items.length; i += 25) {
      await documentClient.send(new BatchWriteCommand({ RequestItems: { [tableName]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) } }));
    }
    const lines: string[] = [];
    const run = createNightlyHandler({ store: new AggregateRepository({ client: documentClient, tableName, sleep: () => Promise.resolve() }), now: () => RUN_MS, log: (line) => lines.push(line) });
    await run({}, { getRemainingTimeInMillis: () => 100_000 });
    await run({}, { getRemainingTimeInMillis: () => 100_000 });
    const found = await documentClient.send(new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': 'ADMIN_COFFEES' }, ConsistentRead: true }));
    expect(found.Items).toEqual([BEAN, OTHER_BEAN].sort().map((sk) => ({ pk: 'ADMIN_COFFEES', sk })));
    expect(lines.map((line) => (JSON.parse(line) as { directory_added: number }).directory_added)).toEqual([2, 0]);
  });
});
