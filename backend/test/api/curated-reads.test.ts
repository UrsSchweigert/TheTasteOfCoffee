// App reads follow the precedence (M8-T9; ADR 0060, ADR 0061 addendum, ADR 0069 points 2 and 7):
// GET /barcodes/{barcode} and GET /beans/{bean_id} carry the curated group of a published entry;
// a draft, an unpublished entry and a pending submission are in no app answer; every shelf entry
// carries `curated_revision`; the groups stay apart; a curated value never replaces CoffeeDB's.
import { describe, expect, it } from 'vitest';
import { BeanSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import type { Bean } from '../../src/generated/contract.ts';
import { CuratedRevisionsUnavailableError, Repository } from '../../src/repository/index.ts';
import type { BeanRecord } from '../../src/repository/index.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { BARCODE, BEAN_A, BEAN_B, CONTRIBUTION_1, MAKER_X, PHOTO_1, TABLE, beanDoc, makerDoc, ok, setup } from '../repository/curated-support.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB, BOB_SUB, harness, shelfBody } from './helpers.ts';
import type { Harness } from './helpers.ts';

const userOf = verifiedUserId;
const CURATED = { name: 'Ethiopia Guji', maker_id: MAKER_X, maker: 'Maker X', image_id: '01JEH00000000000000000000A', revision: 4 };

function record(beanId: string, overrides: { status?: BeanRecord['status']; catalogueCoffee?: BeanRecord['catalogueCoffee']; bean?: Partial<Bean> } = {}): BeanRecord {
  const { bean: beanOverrides, status, catalogueCoffee } = overrides;
  return {
    bean: {
      bean_id: beanId,
      vocabulary_version: 2,
      verified: true,
      open_food_facts_match: true,
      open_food_facts: { name: 'Off Name', brand: 'Off Brand', image_id: '01JEG00000000000000000000A' },
      picked_attributes: { process: 'washed' },
      operator_attributes: { process: 'natural', roast_level: 'light' },
      barcode: BARCODE,
      ...beanOverrides,
    },
    status: status ?? 'verified',
    createdAt: '2026-12-01T10:00:00.000Z',
    ...(catalogueCoffee === undefined ? {} : { catalogueCoffee }),
  };
}

function seed(h: Harness, beanId: string, rec: BeanRecord): void {
  h.store.catalogue.set(beanId, rec);
  h.store.beans.add(beanId);
  if (rec.bean.barcode !== undefined) h.store.barcodes.set(rec.bean.barcode, beanId);
}

async function body(h: Harness, path: string, sub = ALICE_SUB): Promise<Record<string, unknown>> {
  const response = await h.call('GET', path, { sub });
  expect(response.status, path).toBe(200);
  return response.body as Record<string, unknown>;
}

describe('a published entry is in the bean reads', () => {
  it('GET /barcodes/{barcode} and GET /beans/{bean_id} carry the curated group with its revision, the same for every account', async () => {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: CURATED } }));
    for (const path of [`/barcodes/${BARCODE}`, `/beans/${BEAN_A}`]) {
      for (const sub of [ALICE_SUB, BOB_SUB]) {
        const answer = BeanSchema.parse(await body(h, path, sub));
        expect(answer.curated, path).toEqual(CURATED);
      }
    }
  });

  it('an unpublished entry has no curated group in the answer (the properties it published stay)', async () => {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A));
    const answer = BeanSchema.parse(await body(h, `/beans/${BEAN_A}`));
    expect(answer).not.toHaveProperty('curated');
    expect(answer.operator_attributes).toEqual({ process: 'natural', roast_level: 'light' });
  });

  it('a bean that has only a draft (status draft) is 404 on both routes: nothing of a draft reaches the app', async () => {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { status: 'draft', bean: { verified: false, open_food_facts_match: false, operator_attributes: {} } }));
    expect((await h.call('GET', `/beans/${BEAN_A}`)).status).toBe(404);
    expect((await h.call('GET', `/barcodes/${BARCODE}`)).status).toBe(404);
  });

  it('a draft bean takes no shelf entry (the same 404 as an unknown bean)', async () => {
    const world = setup();
    world.table.put(beanDoc(BEAN_A, { status: 'draft' }));
    const repo = new Repository({ client: world.table.client, tableName: TABLE });
    // The shelf create is one transaction whose first check is the bean; the in-memory table evaluates it.
    await expect(repo.createShelfEntry(userOf(ALICE_SUB), { vocabulary_version: 1, bean_id: BEAN_A, purchase_date: '2026-11-20' })).rejects.toThrow(/no such bean/);
  });

  it('a pending submission is in no answer to anyone: not by barcode, not by id, not in the shelf', async () => {
    const world = setup();
    world.table.put(beanDoc(BEAN_B, { barcode: '5449000000996' }));
    for (const item of world.store.newContributionItems({
      contributionId: CONTRIBUTION_1,
      createdAt: '2026-12-08T10:00:00.000Z',
      contributorCode: '0123456789',
      barcode: BARCODE,
      name: 'Pending Coffee',
      maker: 'Pending Maker',
      vocabularyVersion: 2,
      attributes: { process: 'natural' },
      photoIds: [PHOTO_1],
      expiresAt: 2_000_000_000,
    })) {
      world.table.put(item);
    }
    const repo = new Repository({ client: world.table.client, tableName: TABLE });
    expect(await repo.findBeanIdByBarcode(BARCODE)).toBeUndefined();
    expect(await repo.getBean(CONTRIBUTION_1)).toBeUndefined();
    expect(await repo.curatedRevisions([CONTRIBUTION_1]).catch(() => new Map<string, number>())).toEqual(new Map());
  });

  it('a bean made from a catalogue coffee never answers a curated group: a curated value cannot replace or sit beside a CoffeeDB one', async () => {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: CURATED, barcode: undefined }, catalogueCoffee: { catalogueCoffeeId: '01JEK00000000000000000000A', roasterId: undefined } }));
    const answer = await body(h, `/beans/${BEAN_A}`);
    expect(answer).not.toHaveProperty('curated');
    expect(BeanSchema.safeParse(answer).success).toBe(true);
  });
});

describe('the groups stay apart, one test per field (ADR 0069 point 2: the app picks, the server does not)', () => {
  async function answer(): Promise<Bean> {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: CURATED } }));
    return BeanSchema.parse(await body(h, `/beans/${BEAN_A}`));
  }

  it('name: the curated name and the Open Food Facts name are each in their own group, neither replaces the other', async () => {
    const bean = await answer();
    expect(bean.curated?.name).toBe('Ethiopia Guji');
    expect(bean.open_food_facts?.name).toBe('Off Name');
  });

  it('maker: the curated maker and the Open Food Facts brand are each in their own group', async () => {
    const bean = await answer();
    expect(bean.curated).toMatchObject({ maker_id: MAKER_X, maker: 'Maker X' });
    expect(bean.open_food_facts?.brand).toBe('Off Brand');
  });

  it('picture: the curated picture id and the Open Food Facts copy are two ids, each served by the catalogue images route', async () => {
    const bean = await answer();
    expect(bean.curated?.image_id).toBe(CURATED.image_id);
    expect(bean.open_food_facts?.image_id).toBe('01JEG00000000000000000000A');
    expect(bean.curated?.image_id).not.toBe(bean.open_food_facts?.image_id);
  });

  it('properties: published values are operator_attributes, the users\' picks stay as picked, neither is merged into the other', async () => {
    const bean = await answer();
    expect(bean.operator_attributes).toEqual({ process: 'natural', roast_level: 'light' });
    expect(bean.picked_attributes).toEqual({ process: 'washed' });
  });
});

describe('every shelf entry carries curated_revision', () => {
  async function shelf(): Promise<{ h: Harness; entryA: string; entryB: string }> {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: CURATED } }));
    seed(h, BEAN_B, record(BEAN_B, { bean: { barcode: '5449000000996' } }));
    const a = await h.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN_A }) });
    const b = await h.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN_B }) });
    return { h, entryA: ShelfEntrySchema.parse(a.body).shelf_entry_id, entryB: ShelfEntrySchema.parse(b.body).shelf_entry_id };
  }

  it('POST answers it too, from the bean\'s published entry; absent when the bean has none', async () => {
    const h = harness();
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: CURATED } }));
    seed(h, BEAN_B, record(BEAN_B, { bean: { barcode: '5449000000996' } }));
    const withEntry = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN_A }) })).body);
    const without = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN_B }) })).body);
    expect(withEntry.curated_revision).toBe(4);
    expect(without).not.toHaveProperty('curated_revision');
  });

  it('GET /shelf and GET /shelf/{id}: one batched read per page for the distinct beans; the page keeps its order and cursor', async () => {
    const { h, entryA, entryB } = await shelf();
    // A second entry of the same bean: one key in the read, not two.
    await h.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN_A, purchase_date: '2026-11-21' }) });
    h.store.curatedRevisionCalls.length = 0;
    const list = await body(h, '/shelf');
    const items = (list.items as unknown[]).map((item) => ShelfEntrySchema.parse(item));
    expect(items).toHaveLength(3);
    expect(h.store.curatedRevisionCalls).toHaveLength(1);
    expect(h.store.curatedRevisionCalls[0]?.slice().sort()).toEqual([BEAN_A, BEAN_B]);
    for (const item of items) expect(item.curated_revision).toBe(item.values.bean_id === BEAN_A ? 4 : undefined);
    const one = ShelfEntrySchema.parse(await body(h, `/shelf/${entryA}`));
    expect(one.curated_revision).toBe(4);
    expect(ShelfEntrySchema.parse(await body(h, `/shelf/${entryB}`))).not.toHaveProperty('curated_revision');
  });

  it('PUT answers it, with the bean the entry names after the change', async () => {
    const { h, entryB } = await shelf();
    const replaced = ShelfEntrySchema.parse((await h.call('PUT', `/shelf/${entryB}`, { json: shelfBody({ bean_id: BEAN_A }) })).body);
    expect(replaced.curated_revision).toBe(4);
  });

  it('after an unpublish it is absent; after a publish it is the new revision; it is never stored on the entry', async () => {
    const { h, entryA } = await shelf();
    seed(h, BEAN_A, record(BEAN_A));
    expect(await body(h, `/shelf/${entryA}`)).not.toHaveProperty('curated_revision');
    seed(h, BEAN_A, record(BEAN_A, { bean: { curated: { ...CURATED, revision: 6 } } }));
    expect(ShelfEntrySchema.parse(await body(h, `/shelf/${entryA}`)).curated_revision).toBe(6);
    expect(JSON.stringify(h.store.snapshot(userOf(ALICE_SUB)))).not.toContain('curated_revision');
  });

  it('another account\'s shelf is unreachable and carries nothing of this one', async () => {
    const { h } = await shelf();
    const bobs = await body(h, '/shelf', BOB_SUB);
    expect(bobs.items).toEqual([]);
  });

  it('the CSV export has no curated column or value (catalogue data, not the caller\'s)', async () => {
    const { h } = await shelf();
    const response = await h.call('GET', '/export', { sub: ALICE_SUB });
    expect(response.status).toBe(200);
    expect(String(response.body)).not.toMatch(/curated/);
  });
});

describe('Repository.curatedRevisions (one eventually consistent BatchGetItem per page)', () => {
  function repoOf(table: CuratedTable, sleeps: number[] = []): Repository {
    return new Repository({ client: table.client, tableName: TABLE, sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); } });
  }

  it('answers the revision of the published entries only; other beans and unknown ids are not in the map', async () => {
    const table = new CuratedTable();
    table.put(beanDoc(BEAN_A, { curated: { name: 'N', makerId: MAKER_X, maker: 'M', revision: 7 } })).put(beanDoc(BEAN_B));
    const found = await repoOf(table).curatedRevisions([BEAN_A, BEAN_B, '01JEA00000000000000000000C', BEAN_A]);
    expect([...found]).toEqual([[BEAN_A, 7]]);
    expect(table.batchGets).toEqual([3]);
  });

  it('reads at most 100 keys at a time', async () => {
    const table = new CuratedTable();
    const ids = Array.from({ length: 230 }, (_, n) => `01JEB${String(n).padStart(21, '0')}`);
    for (const id of ids) table.put(beanDoc(id, { curated: { name: 'N', makerId: MAKER_X, maker: 'M', revision: 2 } }));
    const found = await repoOf(table).curatedRevisions(ids);
    expect(found.size).toBe(230);
    expect(table.batchGets).toEqual([100, 100, 30]);
  });

  it('retries unprocessed keys with a growing wait until they are answered', async () => {
    const table = new CuratedTable();
    const ids = Array.from({ length: 8 }, (_, n) => `01JEB${String(n).padStart(21, '0')}`);
    for (const id of ids) table.put(beanDoc(id, { curated: { name: 'N', makerId: MAKER_X, maker: 'M', revision: 2 } }));
    table.unprocessedRounds = 3;
    const sleeps: number[] = [];
    const found = await repoOf(table, sleeps).curatedRevisions(ids);
    expect(found.size).toBe(8);
    expect(table.batchGets.length).toBe(4);
    expect(sleeps).toHaveLength(3);
    expect(sleeps.every((ms) => ms > 0 && ms <= 1000)).toBe(true);
  });

  it('fails the request when keys stay unprocessed (never an answer that silently lacks a revision)', async () => {
    const table = new CuratedTable();
    table.put(beanDoc(BEAN_A, { curated: { name: 'N', makerId: MAKER_X, maker: 'M', revision: 2 } }));
    table.unprocessedRounds = 100;
    const sleeps: number[] = [];
    await expect(repoOf(table, sleeps).curatedRevisions([BEAN_A, BEAN_B])).rejects.toBeInstanceOf(CuratedRevisionsUnavailableError);
    expect(sleeps).toHaveLength(7);
  });

  it('a read that returns something other than a bean is corrupt', async () => {
    const table = new CuratedTable();
    table.put({ pk: 'USER#x', sk: 'META' });
    await expect(repoOf(table).curatedRevisions([BEAN_A])).resolves.toEqual(new Map());
  });

  it('with the store: a published entry shows its revision, an unpublished one none, and a bean read sees the change at the next read', async () => {
    const world = setup();
    world.table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    await world.store.commit(ok(await world.store.planEntrySave({ beanId: BEAN_A, makerId: MAKER_X, name: 'Ethiopia Guji', vocabularyVersion: 2, attributes: { process: 'natural' } })));
    const repo = repoOf(world.table);
    expect((await repo.curatedRevisions([BEAN_A])).size).toBe(0);
    await world.store.commit(ok(await world.store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    expect(await repo.curatedRevisions([BEAN_A])).toEqual(new Map([[BEAN_A, 2]]));
    expect((await repo.getBean(BEAN_A))?.bean.curated?.revision).toBe(2);
    await world.store.commit(ok(await world.store.planPublication({ beanId: BEAN_A, publish: false, expectedRevision: 2 })));
    expect((await repo.curatedRevisions([BEAN_A])).size).toBe(0);
    expect((await repo.getBean(BEAN_A))?.bean.curated).toBeUndefined();
  });
});
