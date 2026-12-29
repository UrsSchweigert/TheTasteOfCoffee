// The deal list against DynamoDB Local: one item, replaced as a whole. Run with
// `npm run test:integration`; see test/integration/dynamodb-local.ts.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPromotions } from '../../src/awin/scan.ts';
import { AwinDealStore } from '../../src/repository/awin-deal-store.ts';
import { awinRemovedDealsKey } from '../../src/repository/keys.ts';
import { item, MERCHANTS, NOW, PUBLISHER_ID } from '../awin/fixtures.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

describe.skipIf(!local.reachable)('Awin deals on DynamoDB Local', () => {
  let tableName = '';
  const { client, documentClient } = local;

  beforeAll(async () => {
    tableName = await createTestTable(client);
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('writes, reads, replaces and empties the list, and leaves the removals', async () => {
    const store = new AwinDealStore({ client: documentClient, tableName });
    await expect(store.readScan()).resolves.toBeUndefined();
    await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...awinRemovedDealsKey(), type: 'awin_removed_deals', placement_ids: ['awin_1'] } }));
    const items = Array.from({ length: 50 }, (_, index) =>
      item({ promotionId: index + 1, description: '€'.repeat(600), type: 'voucher', voucher: { code: 'BEANS10' } }),
    );
    const scan = { scannedAt: NOW, ...checkPromotions([...items, {}], { merchants: MERCHANTS, publisherId: PUBLISHER_ID, now: NOW }) };
    await store.writeScan(scan);
    await expect(store.readScan()).resolves.toEqual(scan);
    await store.writeScan({ scannedAt: NOW, deals: [], repaired: 0, dropped: [] });
    await expect(store.readScan()).resolves.toMatchObject({ deals: [] });
    const removals = await documentClient.send(new GetCommand({ TableName: tableName, Key: awinRemovedDealsKey() }));
    expect(removals.Item?.placement_ids).toEqual(['awin_1']);
    await expect(store.readRemoved()).resolves.toEqual(new Set(['awin_1']));
  });
});
