// Characterisation of CuratedStore.planEntrySave (M19-T39): the whole plan (kind, items, fingerprint, effect, audit, photo ids)
// of every branch is pinned as a snapshot, taken before the function was split into steps. A split must not change any of it.
import { describe, expect, it } from 'vitest';
import type { EntrySaveInput, Plan } from '../../src/repository/curated-store.ts';
import { BARCODE, BEAN_A, BEAN_B, CONTRIBUTION_1, MAKER_X, MAKER_Y, PHOTO_1, PHOTO_2, makerDoc, beanDoc, save, setup } from './curated-support.ts';
import type { CuratedTable } from './curated-table.ts';
import type { CuratedStore } from '../../src/repository/curated-store.ts';

interface World {
  table: CuratedTable;
  store: CuratedStore;
}

interface Case {
  readonly name: string;
  readonly seed: (world: World) => Promise<void> | void;
  readonly input: Partial<EntrySaveInput>;
}

const OTHER_BARCODE = '5449000000996';
const BEAN_C = '01JEA00000000000000000000C';
const IMAGE_NEW = '01JEB00000000000000000000N';
const IMAGE_OLD = '01JEB00000000000000000000M';

const maker = ({ table }: World): void => void table.put(makerDoc(MAKER_X, 'Maker X'));
const withBean = (world: World, extra: Record<string, unknown> = {}): void => {
  maker(world);
  world.table.put(beanDoc(BEAN_A, extra));
};
const withEntry = async (world: World, input: Partial<EntrySaveInput> = {}): Promise<void> => {
  withBean(world);
  await world.store.commit(okPlan(await world.store.planEntrySave(save({ beanId: BEAN_A, ...input }))));
};
const okPlan = (plan: Plan): Plan & { kind: 'ok' } => {
  if (plan.kind !== 'ok') throw new Error(`seed plan is ${plan.kind}`);
  return plan;
};
const pending = (world: World, photoIds: readonly string[] = [PHOTO_1, PHOTO_2], state?: string): void => {
  maker(world);
  for (const item of world.store.newContributionItems({ contributionId: CONTRIBUTION_1, createdAt: '2026-12-08T09:00:00.000Z', contributorCode: 'ABCD234567', vocabularyVersion: 2, attributes: {}, photoIds, expiresAt: 2000000000 })) {
    world.table.put(state !== undefined && item.sk === 'META' ? { ...item, state } : item);
  }
};
const manyPhotos = (world: World): void => {
  maker(world);
  const ids = Array.from({ length: 3 }, (_, index) => `01JEP0000000000000000000${String(index)}Z`);
  for (const item of world.store.newContributionItems({ contributionId: CONTRIBUTION_1, createdAt: '2026-12-08T09:00:00.000Z', contributorCode: 'ABCD234567', vocabularyVersion: 2, attributes: {}, photoIds: ids, expiresAt: 2000000000 })) world.table.put(item);
};

const CASES: readonly Case[] = [
  { name: 'invalid name (control character)', seed: maker, input: { name: 'a\nb' } },
  { name: 'invalid name (empty)', seed: maker, input: { name: ' ' } },
  { name: 'invalid attributes', seed: maker, input: { attributes: { process: 'not_a_process' } as never } },
  { name: 'invalid barcode', seed: maker, input: { barcode: '1234567890123' } },
  { name: 'unknown maker', seed: () => undefined, input: {} },
  { name: 'unknown contribution', seed: maker, input: { contributionId: CONTRIBUTION_1 } },
  { name: 'contribution already decided', seed: (world) => { pending(world, [PHOTO_1], 'accepted'); }, input: { contributionId: CONTRIBUTION_1 } },
  { name: 'promoted photo without a contribution', seed: maker, input: { promotedPhotoId: PHOTO_1 } },
  { name: 'promoted photo not in the contribution', seed: (world) => { pending(world, [PHOTO_1]); }, input: { contributionId: CONTRIBUTION_1, promotedPhotoId: PHOTO_2 } },
  { name: 'new bean, no barcode', seed: maker, input: {} },
  { name: 'new bean, barcode', seed: maker, input: { barcode: BARCODE } },
  { name: 'new bean, expected revision', seed: maker, input: { expectedRevision: 1 } },
  { name: 'new bean, barcode pointer taken', seed: (world) => { maker(world); world.table.put({ pk: `BARCODE#${BARCODE}`, sk: 'BEAN', beanId: BEAN_B }); }, input: { barcode: BARCODE } },
  { name: 'new bean, barcode held by another draft', seed: async (world) => { withBean(world); await world.store.commit(okPlan(await world.store.planEntrySave(save({ beanId: BEAN_A, barcode: BARCODE })))); }, input: { barcode: BARCODE } },
  { name: 'new bean, image id', seed: maker, input: { imageId: IMAGE_NEW } },
  { name: 'new bean, image id and remove picture', seed: maker, input: { imageId: IMAGE_NEW, removePicture: true } },
  { name: 'new bean, bad image id', seed: maker, input: { imageId: 'not an id' } },
  { name: 'new bean, remove picture', seed: maker, input: { removePicture: true } },
  { name: 'new bean, accepting a contribution with photos', seed: manyPhotos, input: { contributionId: CONTRIBUTION_1 } },
  { name: 'new bean, accepting a contribution, promoted photo', seed: (world) => { pending(world); }, input: { contributionId: CONTRIBUTION_1, promotedPhotoId: PHOTO_2, imageId: IMAGE_NEW } },
  { name: 'existing bean, first draft', seed: withBean, input: { beanId: BEAN_A } },
  { name: 'existing bean, first draft, with an expected revision', seed: withBean, input: { beanId: BEAN_A, expectedRevision: 1 } },
  { name: 'existing bean, unknown', seed: maker, input: { beanId: BEAN_A } },
  { name: 'existing bean, rejected', seed: (world) => { withBean(world, { status: 'rejected' }); }, input: { beanId: BEAN_A } },
  { name: 'existing bean, catalogue coffee', seed: (world) => { withBean(world, { catalogue_coffee_id: '01JEK00000000000000000000A' }); }, input: { beanId: BEAN_A } },
  { name: 'existing bean, barcode of its own, same', seed: (world) => { withBean(world, { barcode: OTHER_BARCODE }); }, input: { beanId: BEAN_A, barcode: OTHER_BARCODE } },
  { name: 'existing bean, barcode of its own, other', seed: (world) => { withBean(world, { barcode: OTHER_BARCODE }); }, input: { beanId: BEAN_A, barcode: BARCODE } },
  { name: 'existing bean, barcode of its own, none given', seed: (world) => { withBean(world, { barcode: OTHER_BARCODE }); }, input: { beanId: BEAN_A } },
  { name: 'existing bean, new barcode, free', seed: withBean, input: { beanId: BEAN_A, barcode: BARCODE } },
  { name: 'existing bean, new barcode, pointer taken', seed: (world) => { withBean(world); world.table.put({ pk: `BARCODE#${BARCODE}`, sk: 'BEAN', beanId: BEAN_B }); }, input: { beanId: BEAN_A, barcode: BARCODE } },
  { name: 'existing bean, new barcode, other draft holds it', seed: async (world) => { withBean(world); world.table.put(beanDoc(BEAN_C)); await world.store.commit(okPlan(await world.store.planEntrySave(save({ beanId: BEAN_C, barcode: BARCODE })))); }, input: { beanId: BEAN_A, barcode: BARCODE } },
  { name: 'existing draft, resave with right revision', seed: (world) => withEntry(world), input: { beanId: BEAN_A, expectedRevision: 1, name: 'Second' } },
  { name: 'existing draft, resave without revision', seed: (world) => withEntry(world), input: { beanId: BEAN_A } },
  { name: 'existing draft, resave with stale revision', seed: (world) => withEntry(world), input: { beanId: BEAN_A, expectedRevision: 2 } },
  { name: 'existing draft keeps its barcode', seed: (world) => withEntry(world, { barcode: BARCODE }), input: { beanId: BEAN_A, expectedRevision: 1 } },
  { name: 'existing draft keeps its picture', seed: (world) => withEntry(world, { imageId: IMAGE_OLD }), input: { beanId: BEAN_A, expectedRevision: 1 } },
  { name: 'existing draft, same picture again', seed: (world) => withEntry(world, { imageId: IMAGE_OLD }), input: { beanId: BEAN_A, expectedRevision: 1, imageId: IMAGE_OLD } },
  { name: 'existing draft, new picture', seed: (world) => withEntry(world, { imageId: IMAGE_OLD }), input: { beanId: BEAN_A, expectedRevision: 1, imageId: IMAGE_NEW } },
  { name: 'existing draft, remove picture', seed: (world) => withEntry(world, { imageId: IMAGE_OLD }), input: { beanId: BEAN_A, expectedRevision: 1, removePicture: true } },
  { name: 'existing draft, new picture and remove', seed: (world) => withEntry(world, { imageId: IMAGE_OLD }), input: { beanId: BEAN_A, expectedRevision: 1, removePicture: true, imageId: IMAGE_NEW } },
  {
    name: 'published entry keeps its published revision',
    seed: async (world) => {
      await withEntry(world);
      const entry = world.table.get('CURATED_ENTRIES', BEAN_A);
      world.table.put({ ...entry, pk: 'CURATED_ENTRIES', sk: BEAN_A, publishedRevision: 1 });
    },
    input: { beanId: BEAN_A, expectedRevision: 1 },
  },
  {
    name: 'revision at the ceiling',
    seed: async (world) => {
      await withEntry(world);
      world.table.put({ ...world.table.get('CURATED_ENTRIES', BEAN_A), pk: 'CURATED_ENTRIES', sk: BEAN_A, revision: 1000000 });
    },
    input: { beanId: BEAN_A, expectedRevision: 1000000 },
  },
  { name: 'existing bean, accepting a contribution', seed: (world) => { pending(world); world.table.put(beanDoc(BEAN_A)); }, input: { beanId: BEAN_A, contributionId: CONTRIBUTION_1, promotedPhotoId: PHOTO_1 } },
  { name: 'other maker', seed: (world) => { maker(world); world.table.put(makerDoc(MAKER_Y, 'Maker Y', '2026-12-02T10:00:00.000Z')); }, input: { makerId: MAKER_Y } },
];

describe('planEntrySave, every branch (characterisation)', () => {
  it('has the cases listed once', () => {
    expect(new Set(CASES.map((entry) => entry.name)).size).toBe(CASES.length);
  });

  for (const entry of CASES) {
    it(entry.name, async () => {
      const world = setup();
      await entry.seed(world);
      const plan = await world.store.planEntrySave(save(entry.input));
      // A new bean's id is random: it is replaced by a marker so the snapshot is stable.
      const text = JSON.stringify(plan, null, 2);
      const created = plan.kind === 'ok' ? plan.createdId : undefined;
      expect(created === undefined ? text : text.split(created).join('<CREATED>')).toMatchSnapshot();
    });
  }

  it('does not write while planning', async () => {
    const world = setup();
    maker(world);
    const before = JSON.stringify([...world.table.items.entries()]);
    await world.store.planEntrySave(save({ barcode: BARCODE }));
    expect(JSON.stringify([...world.table.items.entries()])).toBe(before);
  });
});
