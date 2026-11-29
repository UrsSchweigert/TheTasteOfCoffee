// The `finished` flag of a shelf entry (M2-T66, ADR 0038): stored on create and
// replace and returned as stored: absent stays absent (clients treat it as
// false), explicit true/false round-trips, strict boolean.
import { describe, expect, it } from 'vitest';
import { BrewSchema, ShelfEntryPageSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody } from './helpers.ts';

const OTHER_BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';

async function create(h: ReturnType<typeof harness>, overrides: Record<string, unknown> = {}) {
  const response = await h.call('POST', '/shelf', { json: shelfBody(overrides) });
  expect(response.status).toBe(201);
  return ShelfEntrySchema.parse(response.body);
}

describe('finished on the shelf', () => {
  it('create returns and stores true, and read and list return it', async () => {
    const h = harness();
    const made = await create(h, { finished: true });
    expect(made.values.finished).toBe(true);
    const got = ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body);
    expect(got.values.finished).toBe(true);
    const list = ShelfEntryPageSchema.parse((await h.call('GET', '/shelf')).body);
    expect(list.items.map((i) => i.values.finished)).toEqual([true]);
  });

  it('an omitted finished stays absent in the create answer, the read and the list (no normalisation to false)', async () => {
    const h = harness();
    const made = await create(h);
    expect(made.values).not.toHaveProperty('finished');
    const got = (await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body as { values: Record<string, unknown> };
    expect(got.values).not.toHaveProperty('finished');
    const raw = (await h.call('GET', '/shelf')).body as { items: { values: Record<string, unknown> }[] };
    expect(raw.items[0]?.values).not.toHaveProperty('finished');
  });

  it('an explicit false round-trips as false', async () => {
    const h = harness();
    const made = await create(h, { finished: false });
    expect(made.values.finished).toBe(false);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body).values.finished).toBe(false);
  });

  it('a PUT replaces: true sets it, and a PUT that omits it drops the stored field', async () => {
    const h = harness();
    const made = await create(h);
    const id = made.shelf_entry_id;
    const set = await h.call('PUT', `/shelf/${id}`, { json: shelfBody({ finished: true }) });
    expect(set.status).toBe(200);
    expect(ShelfEntrySchema.parse(set.body).values.finished).toBe(true);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${id}`)).body).values.finished).toBe(true);
    const omitted = await h.call('PUT', `/shelf/${id}`, { json: shelfBody() });
    expect(omitted.status).toBe(200);
    expect(omitted.body as { values: Record<string, unknown> }).not.toHaveProperty('values.finished');
    expect((await h.call('GET', `/shelf/${id}`)).body as { values: Record<string, unknown> }).not.toHaveProperty('values.finished');
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).not.toContain('finished');
    const back = await h.call('PUT', `/shelf/${id}`, { json: shelfBody({ finished: true }) });
    const off = await h.call('PUT', `/shelf/${id}`, { json: shelfBody({ finished: false }) });
    expect([back.status, ShelfEntrySchema.parse(off.body).values.finished]).toEqual([200, false]);
  });

  it('an item stored without the field reads without it, and the stored item is untouched', async () => {
    const h = harness();
    const made = await create(h);
    const stored = h.store.snapshot(verifiedUserId(ALICE_SUB));
    expect(JSON.stringify(stored)).not.toContain('finished');
    expect((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body as { values: Record<string, unknown> }).not.toHaveProperty('values.finished');
  });

  it.each([['true'], ['yes'], [1], [0], [null], [[]], [{}]])('rejects %j with 400 and writes nothing', async (value) => {
    const h = harness();
    expect((await h.call('POST', '/shelf', { json: shelfBody({ finished: value }) })).status).toBe(400);
    const made = await create(h);
    const before = h.store.snapshot(verifiedUserId(ALICE_SUB));
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ finished: value }) })).status).toBe(400);
    expect(h.store.snapshot(verifiedUserId(ALICE_SUB))).toEqual(before);
  });

  it('the 409 on changing the bean under brews is unchanged, with finished set or not', async () => {
    const h = harness();
    h.store.beans.add(OTHER_BEAN);
    const made = await create(h);
    BrewSchema.parse((await h.call('POST', '/brews', { json: brewBody(made.shelf_entry_id) })).body);
    const conflict = await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ bean_id: OTHER_BEAN, finished: true }) });
    expect(conflict.status).toBe(409);
    // Marking the bag finished keeps its brews and is allowed.
    const ok = await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ finished: true }) });
    expect(ok.status).toBe(200);
    expect((await h.call('GET', '/brews')).status).toBe(200);
    expect((await h.call('DELETE', `/shelf/${made.shelf_entry_id}`)).status).toBe(409);
  });

  it('another user cannot set or read it', async () => {
    const h = harness();
    const made = await create(h);
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { sub: BOB_SUB, json: shelfBody({ finished: true }) })).status).toBe(404);
    expect((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body as { values: Record<string, unknown> }).not.toHaveProperty('values.finished');
  });
});
