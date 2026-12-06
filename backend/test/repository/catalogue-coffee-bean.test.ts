// The bean store's side of a bean from a catalogue coffee (M7-T23): the bean,
// the `CATCOFFEE#` pointer and the kept `CDB#` record in one transaction, our
// ids only on the bean, the 409 of a coffee that has a bean, and the reject
// that frees the pointer. Also the kept record of the CoffeeDB store
// (keptCoffeeItem, readKeptCoffee, renameKeptCoffee). In-memory tables only;
// every id is made up.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { catalogueCoffeeId, roasterId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore, KEPT_COFFEE_ATTRIBUTES, keptCoffeeItem } from '../../src/repository/coffeedb-store.ts';
import type { KeptCoffee } from '../../src/repository/coffeedb-store.ts';
import {
  AccountDeletedError,
  CatalogueCoffeeTakenError,
  InvalidKeyError,
  InvalidValuesError,
  Repository,
  WriteConflictError,
  catalogueCoffeeBeanKey,
  coffeeDbCoffeeKeptKey,
  tombstoneKey,
} from '../../src/repository/index.ts';
import type { NewBean } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { COFFEE_ID, ROASTER_SLUG } from '../coffeedb/fixtures.ts';
import { ConditionTable } from './condition-table.ts';

const TABLE = 'cupmark-test-main';
const NOW = new Date('2026-12-06T10:20:30.000Z');
const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);
const BEAN_ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';

const KEPT: KeptCoffee = { catalogueCoffeeId: COFFEE, coffeeId: COFFEE_ID, roasterId: ROASTER, roasterSlug: ROASTER_SLUG, name: 'Made-up Lot' };

function newBean(kept: KeptCoffee = KEPT): NewBean {
  return {
    vocabularyVersion: 5,
    openFoodFactsMatch: false,
    pickedAttributes: { process: 'washed' },
    catalogueCoffee: { catalogueCoffeeId: kept.catalogueCoffeeId, roasterId: kept.roasterId, keptRecord: keptCoffeeItem(kept, NOW) },
  };
}

function setup(): { table: ConditionTable; repo: Repository; coffeeStore: CoffeeDbStore } {
  const table = new ConditionTable();
  const repo = new Repository({ client: table.client, tableName: TABLE, now: () => NOW });
  return { table, repo, coffeeStore: new CoffeeDbStore({ client: table.client, tableName: TABLE, now: () => NOW }) };
}

describe('createBean with a catalogue coffee (M7-T23)', () => {
  it('writes the bean, the pointer and the kept record in one transaction, with the tombstone check', async () => {
    const { table, repo } = setup();
    const record = await repo.createBean(newBean(), ALICE);
    expect(record.catalogueCoffee).toStrictEqual({ catalogueCoffeeId: COFFEE, roasterId: ROASTER });
    expect(record.bean).not.toHaveProperty('catalogue_coffee');
    expect(table.transactions).toHaveLength(1);
    const items = table.transactions[0] ?? [];
    expect(items).toHaveLength(4);
    expect(items[3]).toStrictEqual({ ConditionCheck: expect.objectContaining({ Key: tombstoneKey(ALICE) }) as unknown });

    const meta = table.get(`BEAN#${record.bean.bean_id}`, 'META');
    // Our ids only: no CoffeeDB text, id or slug on the bean.
    expect(meta).toMatchObject({ catalogue_coffee_id: COFFEE, roaster_link: { roaster_id: ROASTER, link_source: 'catalogue' } });
    expect(Object.keys(meta ?? {}).sort()).toEqual(
      ['beanId', 'catalogue_coffee_id', 'createdAt', 'gsi1pk', 'gsi1sk', 'openFoodFactsMatch', 'operatorAttributes', 'pickedAttributes', 'pk', 'roaster_link', 'sk', 'status', 'type', 'updatedAt', 'vocabularyVersion'].sort(),
    );
    expect(JSON.stringify(meta)).not.toContain('Made-up Lot');
    expect(JSON.stringify(meta)).not.toContain(COFFEE_ID);
    expect(JSON.stringify(meta)).not.toContain(ROASTER_SLUG);

    // The pointer: our ids only, no user id.
    const pointer = table.get(catalogueCoffeeBeanKey(COFFEE).pk, 'BEAN');
    expect(pointer).toStrictEqual({ ...catalogueCoffeeBeanKey(COFFEE), type: 'CATCOFFEE', beanId: record.bean.bean_id, createdAt: NOW.toISOString() });
    expect(await repo.findBeanIdByCatalogueCoffee(COFFEE)).toBe(record.bean.bean_id);

    // The kept record, without a TTL and without a user id.
    const kept = table.get(coffeeDbCoffeeKeptKey(COFFEE).pk, 'KEPT');
    expect(kept).not.toHaveProperty('expires_at');
    expect(Object.keys(kept ?? {}).sort()).toEqual([...KEPT_COFFEE_ATTRIBUTES].sort());
    expect(JSON.stringify([pointer, kept])).not.toContain(ALICE.value);
    // Nothing in the caller's partition, so account deletion and the export have nothing new to do.
    expect(table.keys('USER#')).toEqual([]);
    expect(table.keys().map((key) => key.split('#')[0])).toEqual(['BEAN', 'CATCOFFEE', 'CDB']);

    // Read back, the record carries the reference.
    expect((await repo.getBean(record.bean.bean_id))?.catalogueCoffee).toStrictEqual({ catalogueCoffeeId: COFFEE, roasterId: ROASTER });
  });

  it('a coffee that has a bean is CatalogueCoffeeTakenError, and nothing is written', async () => {
    const { table, repo } = setup();
    await repo.createBean(newBean(), ALICE);
    const before = new Map(table.items);
    await expect(repo.createBean(newBean({ ...KEPT, name: 'Another name' }), ALICE)).rejects.toThrow(CatalogueCoffeeTakenError);
    expect(table.items).toStrictEqual(before);
  });

  it('a deleted account writes nothing', async () => {
    const { table, repo } = setup();
    table.put({ ...tombstoneKey(ALICE), deletedAt: NOW.toISOString(), expires_at: Math.floor(NOW.getTime() / 1000) + 3600 });
    await expect(repo.createBean(newBean(), ALICE)).rejects.toThrow(AccountDeletedError);
    expect(table.keys('BEAN#')).toEqual([]);
    expect(table.keys('CATCOFFEE#')).toEqual([]);
    expect(table.keys('CDB#')).toEqual([]);
  });

  it('a catalogue coffee with a barcode or a bad id is refused before any write', async () => {
    const { table, repo } = setup();
    await expect(repo.createBean({ ...newBean(), barcode: '4006381333931' }, ALICE)).rejects.toThrow(InvalidValuesError);
    const bad = newBean();
    await expect(repo.createBean({ ...bad, catalogueCoffee: { ...(bad.catalogueCoffee ?? KEPT_REF), catalogueCoffeeId: COFFEE_ID } }, ALICE)).rejects.toThrow(InvalidValuesError);
    expect(table.transactions).toEqual([]);
    expect(() => catalogueCoffeeBeanKey(COFFEE_ID)).toThrow(InvalidKeyError);
  });

  it('a bean without a catalogue coffee is stored as before: no pointer, no kept record, no new attribute', async () => {
    const { table, repo } = setup();
    const record = await repo.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} }, ALICE);
    expect(record).not.toHaveProperty('catalogueCoffee');
    expect(table.transactions[0]).toHaveLength(2);
    expect(table.get(`BEAN#${record.bean.bean_id}`, 'META')).not.toHaveProperty('catalogue_coffee_id');
  });
});

const KEPT_REF = { catalogueCoffeeId: COFFEE, roasterId: ROASTER, keptRecord: {} };

describe('rejecting a bean from a catalogue coffee frees its pointer (M7-T23)', () => {
  const metaItem = (): Record<string, unknown> => ({
    pk: `BEAN#${BEAN_ID}`,
    sk: 'META',
    beanId: BEAN_ID,
    status: 'unverified',
    createdAt: '2026-12-06T07:00:00.000Z',
    vocabularyVersion: 5,
    openFoodFactsMatch: false,
    pickedAttributes: { process: 'washed' },
    operatorAttributes: {},
    catalogue_coffee_id: COFFEE,
    roaster_link: { roaster_id: ROASTER, link_source: 'catalogue' },
  });

  function stub(pointerBean: string | undefined, write: (input: Record<string, unknown>) => unknown = () => ({})): { repo: Repository; sent: Record<string, unknown>[] } {
    const sent: Record<string, unknown>[] = [];
    const client = {
      send: (command: { input: Record<string, unknown> }) => {
        sent.push(command.input);
        const input = command.input;
        if ('Key' in input && !('UpdateExpression' in input)) {
          const key = input.Key as { pk: string; sk: string };
          if (key.sk === 'META') return Promise.resolve({ Item: metaItem() });
          return Promise.resolve({ Item: pointerBean === undefined ? undefined : { ...catalogueCoffeeBeanKey(COFFEE), beanId: pointerBean } });
        }
        try {
          return Promise.resolve(write(input));
        } catch (error) {
          return Promise.reject(error instanceof Error ? error : new Error('stub'));
        }
      },
    } as unknown as DynamoDBDocumentClient;
    return { repo: new Repository({ client, tableName: TABLE }), sent };
  }

  it('deletes the CATCOFFEE# pointer in the same transaction, only while it names this bean', async () => {
    const { repo, sent } = stub(BEAN_ID);
    const rejected = await repo.rejectBean(BEAN_ID);
    expect(rejected.status).toBe('rejected');
    const transaction = sent.find((input) => 'TransactItems' in input) as { TransactItems: Record<string, Record<string, unknown>>[] } | undefined;
    expect(transaction?.TransactItems[1]?.Delete).toStrictEqual({
      TableName: TABLE,
      Key: catalogueCoffeeBeanKey(COFFEE),
      ConditionExpression: 'beanId = :bean',
      ExpressionAttributeValues: { ':bean': BEAN_ID },
    });
    // The kept record stays: it is never part of the reject.
    expect(JSON.stringify(sent)).not.toContain('KEPT');
  });

  it('a pointer that names another bean (or none) is left alone: the reject is the single update', async () => {
    for (const pointer of ['01JDQ8Z6V3W4X5Y6Z7A8B9C0DG', undefined]) {
      const { repo, sent } = stub(pointer, () => ({ Attributes: { ...metaItem(), status: 'rejected' } }));
      expect((await repo.rejectBean(BEAN_ID)).status).toBe('rejected');
      expect(sent.some((input) => 'TransactItems' in input)).toBe(false);
    }
  });

  it('verify keeps the pointer', async () => {
    const { repo, sent } = stub(BEAN_ID, () => ({ Attributes: { ...metaItem(), status: 'verified' } }));
    expect((await repo.verifyBean(BEAN_ID)).status).toBe('verified');
    expect(sent.some((input) => 'TransactItems' in input)).toBe(false);
  });

  it('a pointer that changed during the write is a retryable conflict', async () => {
    const cancelled = (): never => {
      throw new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }] });
    };
    await expect(stub(BEAN_ID, cancelled).repo.rejectBean(BEAN_ID)).rejects.toThrow(WriteConflictError);
  });
});

describe('the kept record of the CoffeeDB store (M7-T23, M7-T13)', () => {
  it('keptCoffeeItem holds only the named attributes and refuses odd values without echoing them', () => {
    const item = keptCoffeeItem(KEPT, NOW);
    expect(Object.keys(item).sort()).toEqual([...KEPT_COFFEE_ATTRIBUTES].sort());
    expect(Object.keys(keptCoffeeItem({ ...KEPT, roasterId: undefined, roasterSlug: undefined }, NOW))).not.toContain('roaster_slug');
    for (const bad of [{ coffeeId: 'not-a-uuid' }, { roasterSlug: 'Bad Slug' }, { name: '' }, { name: 'x'.repeat(151) }, { catalogueCoffeeId: COFFEE_ID }, { roasterId: ROASTER_SLUG }]) {
      const error = ((): unknown => {
        try {
          keptCoffeeItem({ ...KEPT, ...bad }, NOW);
          return undefined;
        } catch (caught) {
          return caught;
        }
      })();
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain('Bad Slug');
    }
  });

  it('readKeptCoffee answers the record; renameKeptCoffee changes only the name of an existing record of the same coffee', async () => {
    const { table, coffeeStore } = setup();
    expect(await coffeeStore.readKeptCoffee(COFFEE)).toBeUndefined();
    table.put(keptCoffeeItem(KEPT, NOW));
    expect(await coffeeStore.readKeptCoffee(COFFEE)).toStrictEqual(KEPT);
    await coffeeStore.renameKeptCoffee(KEPT, 'Renamed Lot');
    expect((await coffeeStore.readKeptCoffee(COFFEE))?.name).toBe('Renamed Lot');
    expect(table.get(coffeeDbCoffeeKeptKey(COFFEE).pk, 'KEPT')?.kept_at).toBe(NOW.toISOString());
    // Another coffee's UUID in the condition: nothing changes, and no error.
    await coffeeStore.renameKeptCoffee({ ...KEPT, coffeeId: '00000000-0000-4000-8000-000000000009' }, 'Wrong');
    expect((await coffeeStore.readKeptCoffee(COFFEE))?.name).toBe('Renamed Lot');
    // A record that is gone is not made again.
    const other = catalogueCoffeeId('00000000-0000-4000-8000-000000000009');
    await coffeeStore.renameKeptCoffee({ ...KEPT, catalogueCoffeeId: other, coffeeId: '00000000-0000-4000-8000-000000000009' }, 'Ghost');
    expect(table.get(coffeeDbCoffeeKeptKey(other).pk, 'KEPT')).toBeUndefined();
    await expect(coffeeStore.renameKeptCoffee(KEPT, '')).rejects.toThrow(InvalidValuesError);
  });

  it('the lookup still finds its way back through the kept record', async () => {
    const { table, coffeeStore } = setup();
    table.put(keptCoffeeItem(KEPT, NOW));
    expect((await coffeeStore.readCoffee(COFFEE)).source).toStrictEqual({ coffeeId: COFFEE_ID, roasterSlug: ROASTER_SLUG });
  });
});
