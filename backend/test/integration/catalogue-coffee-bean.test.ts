// A bean from a catalogue coffee against DynamoDB Local (M7-T23, M7-T13): the
// transaction of the bean, the `CATCOFFEE#` pointer and the kept `CDB#` record,
// the 409 of a second create (also in parallel), the reject that frees the
// pointer, and the rename of the kept record, as DynamoDB really evaluates
// them. Made-up records only. Run with `npm run test:integration`.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { catalogueCoffeeId, roasterId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore, KEPT_COFFEE_ATTRIBUTES, keptCoffeeItem } from '../../src/repository/coffeedb-store.ts';
import type { KeptCoffee } from '../../src/repository/coffeedb-store.ts';
import { CatalogueCoffeeTakenError, Repository, catalogueCoffeeBeanKey, coffeeDbCoffeeKeptKey } from '../../src/repository/index.ts';
import type { NewBean } from '../../src/repository/index.ts';
import { COFFEE_ID, ROASTER_SLUG } from '../coffeedb/fixtures.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const NOW = new Date('2026-12-06T10:20:30.000Z');
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const KEPT: KeptCoffee = { catalogueCoffeeId: COFFEE, coffeeId: COFFEE_ID, roasterId: ROASTER, roasterSlug: ROASTER_SLUG, name: 'Made-up Lot' };

function newBean(name = KEPT.name): NewBean {
  return {
    vocabularyVersion: 5,
    openFoodFactsMatch: false,
    pickedAttributes: { process: 'washed' },
    catalogueCoffee: { catalogueCoffeeId: COFFEE, roasterId: ROASTER, keptRecord: keptCoffeeItem({ ...KEPT, name }, NOW) },
  };
}

describe.skipIf(!local.reachable)('a bean from a catalogue coffee on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';
  let repo: Repository;
  let coffeeStore: CoffeeDbStore;

  const get = async (pk: string, sk: string): Promise<Record<string, unknown> | undefined> =>
    (await documentClient.send(new GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }))).Item;

  beforeAll(async () => {
    tableName = await createTestTable(client);
    repo = new Repository({ client: documentClient, tableName, now: () => NOW });
    coffeeStore = new CoffeeDbStore({ client: documentClient, tableName, now: () => NOW });
  });

  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  it('one of two parallel creates wins; the bean, the pointer and the kept record exist together', async () => {
    const results = await Promise.allSettled([repo.createBean(newBean(), ALICE), repo.createBean(newBean('Other name'), BOB)]);
    const won = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    const lost = results.flatMap((result) => (result.status === 'rejected' ? [result.reason as unknown] : []));
    expect(won).toHaveLength(1);
    // The loser met the pointer (409) or the winner's transaction in flight (a conflict the API retries into a 409).
    expect(lost).toHaveLength(1);
    const winner = won[0];
    if (winner === undefined) throw new Error('no winner');
    expect(await repo.findBeanIdByCatalogueCoffee(COFFEE)).toBe(winner.bean.bean_id);
    expect((await repo.getBean(winner.bean.bean_id))?.catalogueCoffee).toStrictEqual({ catalogueCoffeeId: COFFEE, roasterId: ROASTER });
    const kept = await get(coffeeDbCoffeeKeptKey(COFFEE).pk, 'KEPT');
    expect(Object.keys(kept ?? {}).sort()).toEqual([...KEPT_COFFEE_ATTRIBUTES].sort());
    expect(kept).not.toHaveProperty('expires_at');
    await expect(repo.createBean(newBean(), BOB)).rejects.toThrow(CatalogueCoffeeTakenError);
  });

  it('the kept record is read and renamed in place', async () => {
    const kept = await coffeeStore.readKeptCoffee(COFFEE);
    expect(kept?.coffeeId).toBe(COFFEE_ID);
    if (kept === undefined) throw new Error('no kept record');
    await coffeeStore.renameKeptCoffee(kept, 'Renamed Lot');
    expect((await coffeeStore.readKeptCoffee(COFFEE))?.name).toBe('Renamed Lot');
    expect((await coffeeStore.readCoffee(COFFEE)).source).toStrictEqual({ coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG });
  });

  it('rejecting the bean frees the pointer, keeps the kept record, and a new bean can be made', async () => {
    const beanId = await repo.findBeanIdByCatalogueCoffee(COFFEE);
    if (beanId === undefined) throw new Error('no bean');
    expect((await repo.rejectBean(beanId)).status).toBe('rejected');
    expect(await get(catalogueCoffeeBeanKey(COFFEE).pk, 'BEAN')).toBeUndefined();
    expect(await coffeeStore.readKeptCoffee(COFFEE)).toBeDefined();
    const again = await repo.createBean(newBean(), BOB);
    expect(await repo.findBeanIdByCatalogueCoffee(COFFEE)).toBe(again.bean.bean_id);
  });
});
