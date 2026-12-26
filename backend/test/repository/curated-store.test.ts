// The curated entry storage and its revision (M8-T8; ADR 0060, ADR 0069 points 1, 4 and 7).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CURATED_MAKER_MAX_CODE_POINTS, codePoints, CURATED_NAME_MAX_CODE_POINTS, CuratedTextError, curatedMakerName, curatedName, curatedText } from '../../src/repository/curated-text.ts';
import { Repository } from '../../src/repository/index.ts';
import { BARCODE, BEAN_A, BEAN_B, MAKER_X, MAKER_Y, TABLE, beanDoc, makerDoc, ok, save, setup } from './curated-support.ts';

describe('the text rule of the two typed fields', () => {
  it('trims the ends and normalises to NFC', () => {
    expect(curatedName('  Ethiopia Guji  ')).toBe('Ethiopia Guji');
    // e + combining acute becomes the one code point
    expect(curatedName('Café Bourbon')).toBe('Café Bourbon');
  });

  it('refuses empty text, however it is spelled', () => {
    for (const raw of ['', '   ', '  ']) expect(() => curatedName(raw), JSON.stringify(raw)).toThrow(CuratedTextError);
  });

  it('refuses every control character, in the middle too, and never removes it', () => {
    for (const raw of ['a\nb', 'a\tb', 'a\u0000b', 'a\u007Fb', 'a\u0085b', 'a b', 'a b', 'a‮b', 'a​b', 'a﻿b']) {
      expect(() => curatedName(raw), JSON.stringify(raw)).toThrow(CuratedTextError);
    }
  });

  it('refuses text that is not well-formed Unicode', () => {
    expect(() => curatedName('a\uD800b')).toThrow(CuratedTextError);
  });

  it('counts Unicode code points, not UTF-16 units: the limit itself is allowed, one more is refused, nothing is cut', () => {
    expect(curatedName('a'.repeat(CURATED_NAME_MAX_CODE_POINTS))).toHaveLength(CURATED_NAME_MAX_CODE_POINTS);
    expect(() => curatedName('a'.repeat(CURATED_NAME_MAX_CODE_POINTS + 1))).toThrow(CuratedTextError);
    // 80 astral code points are 160 UTF-16 units and still fit.
    expect(codePoints(curatedName('\u{1F600}'.repeat(CURATED_NAME_MAX_CODE_POINTS)))).toBe(CURATED_NAME_MAX_CODE_POINTS);
    expect(() => curatedName('\u{1F600}'.repeat(CURATED_NAME_MAX_CODE_POINTS + 1))).toThrow(CuratedTextError);
    expect(curatedMakerName('b'.repeat(CURATED_MAKER_MAX_CODE_POINTS))).toHaveLength(CURATED_MAKER_MAX_CODE_POINTS);
    expect(() => curatedMakerName('b'.repeat(CURATED_MAKER_MAX_CODE_POINTS + 1))).toThrow(CuratedTextError);
  });

  it('counts after NFC, so a decomposed text that composes under the limit is accepted', () => {
    expect(curatedText('é'.repeat(40), 40)).toBe('é'.repeat(40));
  });

  it('the refusal never carries the text (it is never logged)', () => {
    for (const raw of ['secret\nname', 'x'.repeat(200)]) {
      try {
        curatedName(raw);
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).not.toContain('secret');
        expect((error as Error).message).not.toContain('xxx');
      }
    }
  });
});

describe('an entry draft', () => {
  it('on a new bean: the draft is stored with revision 1; the bean is a draft that no app read can see', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X'));
    const plan = ok(await store.planEntrySave(save({ barcode: BARCODE })));
    expect(plan.effect).toEqual({ items_affected: 1, to_revision: 1 });
    expect(plan.audit).toEqual({ decision: 'curated_entry_saved', subject: { kind: 'bean', id: plan.createdId ?? '' } });
    expect(await store.commit(plan)).toBe(true);
    const beanId = plan.createdId ?? '';
    const entry = await store.getEntry(beanId);
    expect(entry).toMatchObject({ beanId, makerId: MAKER_X, name: 'Ethiopia Guji', revision: 1, barcode: BARCODE });
    expect(entry?.publishedRevision).toBeUndefined();
    const bean = table.get(`BEAN#${beanId}`, 'META');
    expect(bean).toMatchObject({ status: 'draft', pickedAttributes: {}, operatorAttributes: {} });
    // A draft holds no barcode and no BARCODE# pointer: the code stays in the entry until publish.
    expect(bean).not.toHaveProperty('barcode');
    // Not in the review queue, no curated group, no operator attributes: nothing of the draft is in the bean.
    expect(bean).not.toHaveProperty('curated');
    expect(bean).not.toHaveProperty('gsi1pk');
    expect(table.get(`BARCODE#${BARCODE}`, 'BEAN')).toBeUndefined();
    // A scan of the code finds no bean, and a user's POST /beans with it still works.
    const repo = new Repository({ client: table.client, tableName: TABLE });
    expect(await repo.getBeanByBarcode(BARCODE)).toBeUndefined();
    expect((await repo.createBean({ vocabularyVersion: 2, barcode: BARCODE, openFoodFactsMatch: false, pickedAttributes: { process: 'washed' } })).bean.barcode).toBe(BARCODE);
  });

  it('on a new bean without a barcode', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X'));
    const plan = ok(await store.planEntrySave(save()));
    expect(await store.commit(plan)).toBe(true);
    expect(table.keys('BARCODE#')).toEqual([]);
    expect(table.get(`BEAN#${plan.createdId ?? ''}`, 'META')).not.toHaveProperty('barcode');
  });

  it('on an existing bean: the bean is untouched, the entry holds the draft', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    const before = table.get(`BEAN#${BEAN_A}`, 'META');
    expect(await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))))).toBe(true);
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toEqual(before);
    expect((await store.getEntry(BEAN_A))?.revision).toBe(1);
  });

  it('a bean without a barcode may get one if no other bean has it; a barcode of another bean is refused; another barcode on a bean that has one is invalid', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A)).put(beanDoc(BEAN_B, { barcode: '5449000000996' })).put({ pk: 'BARCODE#5449000000996', sk: 'BEAN', beanId: BEAN_B });
    expect((await store.planEntrySave(save({ beanId: BEAN_A, barcode: '5449000000996' }))).kind).toBe('refused');
    expect((await store.planEntrySave(save({ beanId: BEAN_B, barcode: BARCODE }))).kind).toBe('invalid');
    expect((await store.planEntrySave(save({ beanId: BEAN_A, barcode: '1234567890123' }))).kind).toBe('invalid');
    expect(await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, barcode: BARCODE }))))).toBe(true);
    // The existing bean gets no barcode and no pointer until publish; the entry holds the draft's.
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).not.toHaveProperty('barcode');
    expect(table.get(`BARCODE#${BARCODE}`, 'BEAN')).toBeUndefined();
    expect((await store.getEntry(BEAN_A))?.barcode).toBe(BARCODE);
    // Another draft cannot hold the same code.
    table.put(beanDoc('01JEA00000000000000000000C'));
    expect((await store.planEntrySave(save({ beanId: '01JEA00000000000000000000C', barcode: BARCODE }))).kind).toBe('refused');
  });

  it('every write raises the revision by one, on the condition of the revision it read; a stale write is refused', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A)).put(beanDoc(BEAN_B));
    expect(await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))))).toBe(true);
    // Two admins read revision 1 and both save; the first wins, the second is refused and writes nothing.
    const first = ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'First', expectedRevision: 1 })));
    const second = ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'Second', expectedRevision: 1 })));
    expect(first.effect.to_revision).toBe(2);
    expect(await store.commit(first)).toBe(true);
    expect(await store.commit(second)).toBe(false);
    expect(await store.getEntry(BEAN_A)).toMatchObject({ name: 'First', revision: 2 });
    // The same stale revision is refused at planning time too, and a missing revision on an existing entry is.
    expect((await store.planEntrySave(save({ beanId: BEAN_A, expectedRevision: 1 }))).kind).toBe('refused');
    expect((await store.planEntrySave(save({ beanId: BEAN_A }))).kind).toBe('refused');
    // An entry that does not exist yet cannot be written against a revision.
    expect((await store.planEntrySave(save({ beanId: BEAN_B, expectedRevision: 1 }))).kind).toBe('refused');
    expect((await store.planEntrySave(save({ expectedRevision: 1 }))).kind).toBe('invalid');
  });

  it('a lost race on a first save: the second create fails the condition and writes nothing', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    const a = ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'A' })));
    const b = ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'B' })));
    expect(await store.commit(a)).toBe(true);
    expect(await store.commit(b)).toBe(false);
    expect((await store.getEntry(BEAN_A))?.name).toBe('A');
  });

  it('a bean that changed since the plan (a review in between) fails the write', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    const plan = ok(await store.planEntrySave(save({ beanId: BEAN_A })));
    table.put(beanDoc(BEAN_A, { updatedAt: '2026-12-08T00:00:00.000Z' }));
    expect(await store.commit(plan)).toBe(false);
    expect(await store.getEntry(BEAN_A)).toBeUndefined();
  });

  it('an unknown or rejected bean, an unknown maker: not found; a bean from a catalogue coffee: refused (CoffeeDB stays apart)', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A, { status: 'rejected' })).put(beanDoc(BEAN_B, { catalogue_coffee_id: '01JEK00000000000000000000A' }));
    expect((await store.planEntrySave(save({ beanId: '01JEA00000000000000000000C' }))).kind).toBe('not_found');
    expect((await store.planEntrySave(save({ beanId: BEAN_A }))).kind).toBe('not_found');
    expect((await store.planEntrySave(save({ makerId: MAKER_Y }))).kind).toBe('not_found');
    expect((await store.planEntrySave(save({ beanId: BEAN_B }))).kind).toBe('refused');
  });

  it('refuses text the rule refuses and picks outside the vocabulary version: invalid, nothing planned', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X'));
    expect((await store.planEntrySave(save({ name: 'a\nb' }))).kind).toBe('invalid');
    expect((await store.planEntrySave(save({ name: ' ' }))).kind).toBe('invalid');
    expect((await store.planEntrySave(save({ name: 'x'.repeat(81) }))).kind).toBe('invalid');
    // origin needs vocabulary 2; version 1 has none.
    expect((await store.planEntrySave(save({ vocabularyVersion: 1, attributes: { origin: 'ethiopia' } as never }))).kind).toBe('invalid');
    expect((await store.planEntrySave(save({ attributes: { process: 'not_a_process' } as never }))).kind).toBe('invalid');
    expect(table.transactions).toHaveLength(0);
  });

  it('stores the name as the rule leaves it (trimmed, NFC)', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, name: '  Café  ' }))));
    expect((await store.getEntry(BEAN_A))?.name).toBe('Café');
  });

  it('a new picture always gets a new image id: the id of the current picture is never taken again', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))));
    const ids = new Set<string>();
    let revision = 1;
    for (let i = 0; i < 3; i += 1) {
      const imageId = store.mintImageId();
      expect(ids.has(imageId)).toBe(false);
      ids.add(imageId);
      const plan = ok(await store.planEntrySave(save({ beanId: BEAN_A, expectedRevision: revision, imageId })));
      await store.commit(plan);
      revision += 1;
      expect((await store.getEntry(BEAN_A))?.imageId).toBe(imageId);
    }
    const current = (await store.getEntry(BEAN_A))?.imageId;
    expect((await store.planEntrySave(save({ beanId: BEAN_A, expectedRevision: revision, imageId: current }))).kind).toBe('invalid');
    // A save that names no picture keeps it, remove_picture removes it, and the removed id is not set again either.
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, expectedRevision: revision }))));
    expect((await store.getEntry(BEAN_A))?.imageId).toBe(current);
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, expectedRevision: revision + 1, removePicture: true }))));
    expect((await store.getEntry(BEAN_A))?.imageId).toBeUndefined();
  });
});

describe('publishing, unpublishing and the revision of the bean\'s curated group', () => {
  async function drafted(): Promise<ReturnType<typeof setup>> {
    const world = setup();
    world.table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A, { openFoodFacts: { name: 'Off Name', brand: 'Off Brand' }, openFoodFactsMatch: true, barcode: BARCODE }));
    await world.store.commit(ok(await world.store.planEntrySave(save({ beanId: BEAN_A }))));
    return world;
  }

  it('publish copies the draft into the bean\'s curated group and operator attributes, verifies the bean, leaves the queue and raises the revision', async () => {
    const { table, store } = await drafted();
    const plan = ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    expect(plan.effect).toEqual({ items_affected: 1, to_revision: 2 });
    expect(plan.audit.decision).toBe('curated_entry_published');
    expect(await store.commit(plan)).toBe(true);
    const bean = table.get(`BEAN#${BEAN_A}`, 'META');
    expect(bean).toMatchObject({ status: 'verified', curated: { name: 'Ethiopia Guji', makerId: MAKER_X, maker: 'Maker X', revision: 2 }, operatorAttributes: { process: 'natural', roast_level: 'light' }, pickedAttributes: { process: 'washed' } });
    expect(bean).not.toHaveProperty('gsi1pk');
    expect(await store.getEntry(BEAN_A)).toMatchObject({ revision: 2, publishedRevision: 2 });
    // Read through the repository as the app reads it.
    const record = await new Repository({ client: table.client, tableName: TABLE }).getBean(BEAN_A);
    expect(record?.bean).toMatchObject({ verified: true, curated: { name: 'Ethiopia Guji', maker_id: MAKER_X, maker: 'Maker X', revision: 2 } });
  });

  it('the curated group never holds anything of the Open Food Facts group, and the Open Food Facts group stays as it was', async () => {
    const { table, store } = await drafted();
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    const bean = table.get(`BEAN#${BEAN_A}`, 'META') ?? {};
    expect(JSON.stringify(bean.curated)).not.toMatch(/Off Name|Off Brand/);
    expect(JSON.stringify(table.get('CURATED_ENTRIES', BEAN_A))).not.toMatch(/Off Name|Off Brand/);
    expect(bean.openFoodFacts).toEqual({ name: 'Off Name', brand: 'Off Brand' });
  });

  it('a save after a publish raises the revision but the app keeps the published one until the next publish', async () => {
    const { table, store } = await drafted();
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'Changed', expectedRevision: 2 }))));
    expect(await store.getEntry(BEAN_A)).toMatchObject({ name: 'Changed', revision: 3, publishedRevision: 2 });
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ curated: { name: 'Ethiopia Guji', revision: 2 } });
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 3 })));
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ curated: { name: 'Changed', revision: 4 } });
  });

  it('unpublish removes the curated group, keeps operator attributes and verified, raises the revision, and never lowers it', async () => {
    const { table, store } = await drafted();
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    const plan = ok(await store.planPublication({ beanId: BEAN_A, publish: false, expectedRevision: 2 }));
    expect(plan.audit.decision).toBe('curated_entry_unpublished');
    expect(await store.commit(plan)).toBe(true);
    const bean = table.get(`BEAN#${BEAN_A}`, 'META');
    expect(bean).not.toHaveProperty('curated');
    expect(bean).toMatchObject({ status: 'verified', operatorAttributes: { process: 'natural', roast_level: 'light' } });
    expect(await store.getEntry(BEAN_A)).toMatchObject({ revision: 3 });
    expect((await store.getEntry(BEAN_A))?.publishedRevision).toBeUndefined();
    // Published again later: the revision goes on from where it was.
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 3 })));
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ curated: { revision: 4 } });
  });

  it('a stale expected revision is refused; unpublishing what is not published, and publishing an unknown entry, are not applied', async () => {
    const { store } = await drafted();
    expect((await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 9 })).kind).toBe('refused');
    expect((await store.planPublication({ beanId: BEAN_A, publish: false, expectedRevision: 1 })).kind).toBe('invalid');
    expect((await store.planPublication({ beanId: BEAN_B, publish: true, expectedRevision: 1 })).kind).toBe('not_found');
  });

  it('two admins publishing the same revision: one wins, the other is refused', async () => {
    const { store } = await drafted();
    const a = ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    const b = ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    expect(await store.commit(a)).toBe(true);
    expect(await store.commit(b)).toBe(false);
  });

  it('publishing a new bean (made as a draft) makes it verified for the first time', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X'));
    const saved = ok(await store.planEntrySave(save()));
    await store.commit(saved);
    const beanId = saved.createdId ?? '';
    await store.commit(ok(await store.planPublication({ beanId, publish: true, expectedRevision: 1 })));
    expect(table.get(`BEAN#${beanId}`, 'META')).toMatchObject({ status: 'verified', curated: { revision: 2 } });
  });

  it('the bean takes the entry\'s vocabulary version when that is higher, never a lower one', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A, { vocabularyVersion: 1 }));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, vocabularyVersion: 2 }))));
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ vocabularyVersion: 2 });
  });
});

describe('makers', () => {
  it('a new maker is a record with no user id; the text rule applies', async () => {
    const { table, store } = setup();
    expect((await store.planMakerSave({ name: 'a\nb' })).kind).toBe('invalid');
    const plan = ok(await store.planMakerSave({ name: '  Maker  ' }));
    expect(plan.effect).toEqual({ items_affected: 0 });
    expect(await store.commit(plan)).toBe(true);
    expect(await store.getMaker(plan.createdId ?? '')).toMatchObject({ name: 'Maker' });
    expect(JSON.stringify([...table.items.values()])).not.toMatch(/USER#|sub/);
  });

  it('renaming a maker changes every published entry of it (curated.maker) and raises their revisions; drafts and other makers\' entries stay', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Old Name')).put(makerDoc(MAKER_Y, 'Other')).put(beanDoc(BEAN_A)).put(beanDoc(BEAN_B));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))));
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_B }))));
    expect((await store.planMakerSave({ makerId: MAKER_X, name: 'Old Name' })).kind).toBe('invalid');
    const plan = ok(await store.planMakerSave({ makerId: MAKER_X, name: 'New Name' }));
    expect(plan.effect.items_affected).toBe(1);
    expect(await store.commit(plan)).toBe(true);
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ curated: { maker: 'New Name', revision: 3, name: 'Ethiopia Guji' } });
    expect(await store.getEntry(BEAN_A)).toMatchObject({ revision: 3, publishedRevision: 3 });
    expect(table.get(`BEAN#${BEAN_B}`, 'META')).not.toHaveProperty('curated');
    expect(await store.getEntry(BEAN_B)).toMatchObject({ revision: 1 });
    expect((await store.planMakerSave({ makerId: '01JEM00000000000000000000Z', name: 'x' })).kind).toBe('not_found');
  });

  it('a rename keeps an entry whose draft has unpublished changes unequal: revision stays above publishedRevision', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Old Name')).put(beanDoc(BEAN_A));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))));
    await store.commit(ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, name: 'Changed', expectedRevision: 2 }))));
    expect(await store.getEntry(BEAN_A)).toMatchObject({ revision: 3, publishedRevision: 2 });
    expect(await store.commit(ok(await store.planMakerSave({ makerId: MAKER_X, name: 'New Name' })))).toBe(true);
    expect(await store.getEntry(BEAN_A)).toMatchObject({ name: 'Changed', revision: 4, publishedRevision: 3 });
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ curated: { maker: 'New Name', name: 'Ethiopia Guji', revision: 3 } });
  });

  it('a rename of a maker with more than 40 published entries is invalid', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Old Name'));
    for (let i = 0; i < 41; i += 1) {
      const id = `01JEE${String(i).padStart(21, '0')}`;
      table.put({ pk: 'CURATED_ENTRIES', sk: id, type: 'CURATED_ENTRY', beanId: id, makerId: MAKER_X, name: 'N', vocabularyVersion: 2, attributes: { process: 'washed' }, revision: 2, publishedRevision: 2, updatedAt: '2026-12-01T10:00:00.000Z' });
    }
    expect((await store.planMakerSave({ makerId: MAKER_X, name: 'New Name' })).kind).toBe('invalid');
  });

  it('an entry published before a rename of its maker, and a rename that races a publish, cannot leave an old maker name', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Old Name')).put(beanDoc(BEAN_A));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A }))));
    const publish = ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    await store.commit(ok(await store.planMakerSave({ makerId: MAKER_X, name: 'New Name' })));
    expect(await store.commit(publish)).toBe(false);
  });
});

describe('the draft barcode goes live at publish', () => {
  it('publish claims the barcode for the bean in the same transaction; a code taken meanwhile refuses it', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A)).put(beanDoc(BEAN_B));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_A, barcode: BARCODE }))));
    await store.commit(ok(await store.planEntrySave(save({ beanId: BEAN_B }))));
    const plan = ok(await store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    expect(await store.commit(plan)).toBe(true);
    expect(table.get(`BEAN#${BEAN_A}`, 'META')).toMatchObject({ barcode: BARCODE });
    expect(table.get(`BARCODE#${BARCODE}`, 'BEAN')).toMatchObject({ beanId: BEAN_A });
    // Taken between the plan and the write: the transaction fails and nothing changes.
    const other = setup();
    other.table.put(makerDoc(MAKER_X, 'Maker X')).put(beanDoc(BEAN_A));
    await other.store.commit(ok(await other.store.planEntrySave(save({ beanId: BEAN_A, barcode: BARCODE }))));
    const racing = ok(await other.store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 }));
    other.table.put({ pk: `BARCODE#${BARCODE}`, sk: 'BEAN', beanId: BEAN_B });
    expect(await other.store.commit(racing)).toBe(false);
    expect(other.table.get(`BEAN#${BEAN_A}`, 'META')).not.toHaveProperty('curated');
    // Taken before the plan: refused up front.
    expect((await other.store.planPublication({ beanId: BEAN_A, publish: true, expectedRevision: 1 })).kind).toBe('refused');
  });
});

describe('small rules', () => {
  it('a decided submission keeps no photo ids', async () => {
    const { table, store } = setup();
    for (const item of store.newContributionItems({ contributionId: '01JEC00000000000000000000A', createdAt: '2026-12-08T09:00:00.000Z', contributorCode: 'ABCD234567', vocabularyVersion: 2, attributes: {}, photoIds: ['01JEP00000000000000000000A'], expiresAt: 2000000000 })) table.put(item);
    expect(await store.commit(ok(await store.planRejection('01JEC00000000000000000000A')))).toBe(true);
    expect((await store.getContribution('01JEC00000000000000000000A'))?.photoIds).toEqual([]);
  });

  it('a cursor whose id is not in the list is invalid', async () => {
    const { table, store } = setup();
    table.put(makerDoc(MAKER_X, 'Maker X')).put(makerDoc(MAKER_Y, 'Maker Y'));
    const page = await store.listMakers({ limit: 1 });
    expect(page.nextCursor).toBeDefined();
    expect((await store.listMakers({ limit: 1, ...(page.nextCursor === undefined ? {} : { cursor: page.nextCursor }) })).items).toHaveLength(1);
    const gone = Buffer.from('01JEM0000000000000000000ZZ').toString('base64url');
    await expect(store.listMakers({ limit: 1, cursor: gone })).rejects.toThrow();
  });
});

describe('the code', () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
    .map((name) => join(SRC, name));
  const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
  const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const only = (pattern: RegExp, allowed: readonly string[]): void => {
    expect(files.filter((f) => pattern.test(code(f))).map(rel).sort()).toEqual([...allowed].sort());
  };

  it('only the repository builds the keys of makers, entries and submissions', () => {
    only(/\bcuratedMakerKey\b|\bcuratedEntryKey\b|\bcontributionKey\b|\bcontributionPhotoKey\b|PREFIX\.curated|PREFIX\.contribution\b|CURATED_ENTRIES|CURATED_MAKERS|\bcontributionIndexKey\b/, ['repository/admin-coffees-read.ts', 'repository/contribution-store.ts', 'repository/curated-store.ts', 'repository/keys.ts']);
  });

  it('only the repository writes the bean\'s curated group: nothing outside src/repository names it in a write', () => {
    for (const file of files.filter((f) => !rel(f).startsWith('repository/'))) {
      expect(code(file), rel(file)).not.toMatch(/curated\s*=\s*:|SET\s+curated|REMOVE\s+curated|Item:\s*\{[^}]*\bcurated\b/);
    }
  });

  it('builds an entry from nothing of Open Food Facts or CoffeeDB: the store never names either (licences; ADR 0061)', () => {
    expect(code(join(SRC, 'repository', 'curated-store.ts'))).not.toMatch(/openFoodFacts(?!Match)|open_food_facts|OpenFoodFacts|coffeedb|CoffeeDb|CDB#/);
    expect(code(join(SRC, 'repository', 'curated-text.ts'))).not.toMatch(/openfoodfacts/i);
  });

  it('never logs the typed text: the store and the text rule have no log call', () => {
    for (const name of ['repository/curated-store.ts', 'repository/curated-text.ts']) expect(code(join(SRC, name)), name).not.toMatch(/console\.|\blog\(/);
  });
});
