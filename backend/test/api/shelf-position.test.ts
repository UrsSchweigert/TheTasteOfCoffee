// The optional `position` of a shelf entry (M2-T77, ADR 0041): stored on create
// and replace and returned as given. Absent stays absent (no default), a PUT is
// a full replace, integer 0 to 9999 only.
import { describe, expect, it } from 'vitest';
import { BrewSchema, ShelfEntryPageSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import { exportCsv } from '../../src/api/export.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody } from './helpers.ts';

const OTHER_BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';

async function create(h: ReturnType<typeof harness>, overrides: Record<string, unknown> = {}) {
  const response = await h.call('POST', '/shelf', { json: shelfBody(overrides) });
  expect(response.status).toBe(201);
  return ShelfEntrySchema.parse(response.body);
}

describe('position on the shelf', () => {
  it.each([0, 3, 9999])('create returns and stores %j, and read and list return it', async (position) => {
    const h = harness();
    const made = await create(h, { position });
    expect(made.values.position).toBe(position);
    const got = ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body);
    expect(got.values.position).toBe(position);
    const list = ShelfEntryPageSchema.parse((await h.call('GET', '/shelf')).body);
    expect(list.items.map((i) => i.values.position)).toEqual([position]);
  });

  it('an omitted position stays absent in the create answer, the read and the list', async () => {
    const h = harness();
    const made = await create(h);
    expect(made.values).not.toHaveProperty('position');
    const got = (await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body as { values: Record<string, unknown> };
    expect(got.values).not.toHaveProperty('position');
    const raw = (await h.call('GET', '/shelf')).body as { items: { values: Record<string, unknown> }[] };
    expect(raw.items[0]?.values).not.toHaveProperty('position');
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).not.toContain('position');
  });

  it('a PUT replaces: a value sets it, a PUT without it removes it', async () => {
    const h = harness();
    const made = await create(h, { position: 2 });
    const id = made.shelf_entry_id;
    const set = await h.call('PUT', `/shelf/${id}`, { json: shelfBody({ position: 0 }) });
    expect(set.status).toBe(200);
    expect(ShelfEntrySchema.parse(set.body).values.position).toBe(0);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${id}`)).body).values.position).toBe(0);
    const omitted = await h.call('PUT', `/shelf/${id}`, { json: shelfBody() });
    expect(omitted.status).toBe(200);
    expect(omitted.body as { values: Record<string, unknown> }).not.toHaveProperty('values.position');
    expect((await h.call('GET', `/shelf/${id}`)).body as { values: Record<string, unknown> }).not.toHaveProperty('values.position');
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).not.toContain('position');
  });

  it('position and finished are independent', async () => {
    const h = harness();
    const made = await create(h, { position: 1, finished: false });
    const put = await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ finished: true }) });
    const values = ShelfEntrySchema.parse(put.body).values;
    expect([values.finished, values.position]).toEqual([true, undefined]);
  });

  it.each([[-1], [10000], [1.5], ['1'], [null], [true], [[]], [{}]])('rejects %j with 400 and writes nothing', async (value) => {
    const h = harness();
    expect((await h.call('POST', '/shelf', { json: shelfBody({ position: value }) })).status).toBe(400);
    const made = await create(h, { position: 1 });
    const before = h.store.snapshot(verifiedUserId(ALICE_SUB));
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ position: value }) })).status).toBe(400);
    expect(h.store.snapshot(verifiedUserId(ALICE_SUB))).toEqual(before);
  });

  it('the bean may change under brews, with position set or not (ADR 0064); the delete stays 409', async () => {
    const h = harness();
    h.store.beans.add(OTHER_BEAN);
    const made = await create(h, { position: 1 });
    BrewSchema.parse((await h.call('POST', '/brews', { json: brewBody(made.shelf_entry_id) })).body);
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ bean_id: OTHER_BEAN, position: 2 }) })).status).toBe(200);
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ position: 2 }) })).status).toBe(200);
    expect((await h.call('DELETE', `/shelf/${made.shelf_entry_id}`)).status).toBe(409);
  });

  it('another user cannot set or read it', async () => {
    const h = harness();
    const made = await create(h, { position: 4 });
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { sub: BOB_SUB, json: shelfBody({ position: 0 }) })).status).toBe(404);
    expect((await h.call('GET', `/shelf/${made.shelf_entry_id}`, { sub: BOB_SUB })).status).toBe(404);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body).values.position).toBe(4);
  });

  it('the export has an empty cell for an entry without a position and the number for one with it', () => {
    const base = { vocabulary_version: 1, bean_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF', purchase_date: '2026-11-01' };
    const csv = exportCsv({
      shelfEntries: [
        { shelf_entry_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0D1', values: base },
        { shelf_entry_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0D2', values: { ...base, position: 0 } },
      ],
      brews: [],
      recipes: [],
      labelPhotos: [],
      feedback: [], coachRatings: [],
    });
    const rows = csv.split('\r\n').filter((l) => l !== '').map((l) => l.split(',').map((c) => c.replace(/^"|"$/g, '')));
    const col = (rows[0] ?? []).indexOf('position');
    expect(col).toBeGreaterThan(0);
    expect(rows[1]?.[col]).toBe('');
    expect(rows[2]?.[col]).toBe('0');
  });
});
