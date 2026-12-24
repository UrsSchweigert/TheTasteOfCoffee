// The optional `attribute_overrides` of a shelf entry (M2-T103, ADR 0052): the
// per-bag statement of process, roast level, origin, species and variety.
// Validated against the request's vocabulary version by the generated schema
// (origin, species and variety need version 2, as for POST /beans), stored in
// the shelf item, returned by GET and the export, replaced as a whole by a PUT,
// visible to its owner only, and never read by the aggregation rebuild.
import { describe, expect, it } from 'vitest';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import type { RebuildInput } from '../../src/aggregation/rebuild/types.ts';
import { exportCsv } from '../../src/api/export.ts';
import { ShelfEntryPageSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import { EXPORT_CSV_COLUMNS } from '../../src/generated/export.ts';
import { verifiedUserId } from '../events.ts';
import { crowd, input } from '../aggregation/rebuild-fixtures.ts';
import { ALICE_SUB, BOB_SUB, harness, shelfBody } from './helpers.ts';
import type { Harness } from './helpers.ts';

const ALL = { process: 'natural', roast_level: 'medium', origin: 'sumatra', species: 'arabica', variety: 'heirloom' };

async function create(h: Harness, overrides: Record<string, unknown> = {}) {
  const response = await h.call('POST', '/shelf', { json: shelfBody(overrides) });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return ShelfEntrySchema.parse(response.body);
}

describe('attribute_overrides on the shelf', () => {
  it('round trip: create returns it, GET and the list return it, the store holds it', async () => {
    const h = harness();
    const made = await create(h, { vocabulary_version: 2, attribute_overrides: ALL });
    expect(made.values.attribute_overrides).toEqual(ALL);
    const got = ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body);
    expect(got.values.attribute_overrides).toEqual(ALL);
    const list = ShelfEntryPageSchema.parse((await h.call('GET', '/shelf')).body);
    expect(list.items.map((i) => i.values.attribute_overrides)).toEqual([ALL]);
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).toContain('sumatra');
  });

  it('a version 1 request may carry process and roast level; a partial override is kept as given', async () => {
    const h = harness();
    const made = await create(h, { attribute_overrides: { roast_level: 'dark' } });
    expect(made.values.attribute_overrides).toEqual({ roast_level: 'dark' });
    const put = await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ attribute_overrides: { process: 'washed', roast_level: 'light' } }) });
    expect(put.status).toBe(200);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${made.shelf_entry_id}`)).body).values.attribute_overrides).toEqual({ process: 'washed', roast_level: 'light' });
  });

  it('a PUT without the field clears the override', async () => {
    const h = harness();
    const made = await create(h, { vocabulary_version: 2, attribute_overrides: ALL });
    const id = made.shelf_entry_id;
    const put = await h.call('PUT', `/shelf/${id}`, { json: shelfBody({ vocabulary_version: 2 }) });
    expect(put.status).toBe(200);
    expect(put.body as { values: Record<string, unknown> }).not.toHaveProperty('values.attribute_overrides');
    expect((await h.call('GET', `/shelf/${id}`)).body as { values: Record<string, unknown> }).not.toHaveProperty('values.attribute_overrides');
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).not.toContain('sumatra');
  });

  it('origin, species and variety need vocabulary version 2, on create and on PUT', async () => {
    const h = harness();
    const made = await create(h);
    const before = JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)));
    for (const attribute_overrides of [{ origin: 'ethiopia' }, { species: 'arabica' }, { variety: 'geisha' }, ALL]) {
      expect((await h.call('POST', '/shelf', { json: shelfBody({ vocabulary_version: 1, attribute_overrides }) })).status, JSON.stringify(attribute_overrides)).toBe(400);
      expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ vocabulary_version: 1, attribute_overrides }) })).status).toBe(400);
    }
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).toBe(before);
  });

  it.each([
    ['an unknown process id', { process: 'sun_dried' }],
    ['an unknown roast level', { roast_level: 'charcoal' }],
    ['an unknown origin', { origin: 'atlantis' }],
    ['an unknown variety', { variety: 'robusta' }],
    ['a label instead of an id', { process: 'Washed' }],
    ['an unknown key', { roaster: 'acme' }],
    ['a number', { roast_level: 3 }],
    ['null', null],
    ['a string instead of the group', 'dark'],
  ])('%s is 400 and writes nothing', async (_name, attribute_overrides) => {
    const h = harness();
    const made = await create(h, { vocabulary_version: 2 });
    const before = JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)));
    expect((await h.call('POST', '/shelf', { json: shelfBody({ vocabulary_version: 2, attribute_overrides }) })).status).toBe(400);
    expect((await h.call('PUT', `/shelf/${made.shelf_entry_id}`, { json: shelfBody({ vocabulary_version: 2, attribute_overrides }) })).status).toBe(400);
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(ALICE_SUB)))).toBe(before);
  });

  it("another user's entry is 404 on PUT and GET, and the override stays", async () => {
    const h = harness();
    const made = await create(h, { vocabulary_version: 2, attribute_overrides: ALL });
    const id = made.shelf_entry_id;
    const put = await h.call('PUT', `/shelf/${id}`, { sub: BOB_SUB, json: shelfBody({ vocabulary_version: 2, attribute_overrides: { origin: 'kenya' } }) });
    expect(put.status).toBe(404);
    expect((await h.call('GET', `/shelf/${id}`, { sub: BOB_SUB })).status).toBe(404);
    expect(((await h.call('GET', '/shelf', { sub: BOB_SUB })).body as { items: unknown[] }).items).toEqual([]);
    expect(ShelfEntrySchema.parse((await h.call('GET', `/shelf/${id}`)).body).values.attribute_overrides).toEqual(ALL);
  });

  it('a user id in the body is refused; the entry belongs to the token subject', async () => {
    const h = harness();
    expect((await h.call('POST', '/shelf', { json: { ...shelfBody({ vocabulary_version: 2, attribute_overrides: ALL }), sub: BOB_SUB } })).status).toBe(400);
    expect((await h.call('POST', '/shelf', { json: shelfBody({ vocabulary_version: 2, attribute_overrides: { ...ALL, user_id: BOB_SUB } }) })).status).toBe(400);
    await create(h, { vocabulary_version: 2, attribute_overrides: ALL });
    expect(JSON.stringify(h.store.snapshot(verifiedUserId(BOB_SUB)))).not.toContain('sumatra');
  });
});

describe('attribute_overrides in the export', () => {
  it('a filled override is in the five columns, an empty one leaves them empty (HTTP round trip)', async () => {
    const h = harness();
    const made = await create(h, { vocabulary_version: 2, attribute_overrides: ALL });
    const bare = await create(h, { vocabulary_version: 2 });
    await h.call('PUT', '/profile', { json: { locale: 'de', consent: { contribute_to_aggregates: false } } });
    const body = (await h.call('GET', '/export')).result.body ?? '';
    const rows = body.split('\r\n').filter((l) => l !== '').map((l) => l.slice(1, -1).split('","'));
    const header = rows[0] ?? [];
    expect(header).toEqual([...EXPORT_CSV_COLUMNS]);
    const cols = ['process', 'roast_level', 'origin', 'species', 'variety'].map((a) => header.indexOf(`attribute_overrides_${a}`));
    expect(cols.every((c) => c > 0)).toBe(true);
    const idCol = header.indexOf('shelf_entry_id');
    const row = (id: string): string[] => rows.find((r) => r[idCol] === id) ?? [];
    expect(cols.map((c) => row(made.shelf_entry_id)[c])).toEqual(['natural', 'medium', 'sumatra', 'arabica', 'heirloom']);
    expect(cols.map((c) => row(bare.shelf_entry_id)[c])).toEqual(['', '', '', '', '']);
    // Another user's export has none of it.
    expect((await h.call('GET', '/export', { sub: BOB_SUB })).result.body).not.toContain('sumatra');
  });

  it('a partial override fills only its columns', () => {
    const csv = exportCsv({
      shelfEntries: [{ shelf_entry_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0D1', values: { vocabulary_version: 2, bean_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF', purchase_date: '2026-11-01', attribute_overrides: { origin: 'kenya' } } }],
      brews: [],
      recipes: [],
      labelPhotos: [],
      feedback: [], coachRatings: [],
    });
    const [header, row] = csv.split('\r\n').map((l) => l.slice(1, -1).split('","'));
    const value = (a: string): string | undefined => row?.[(header ?? []).indexOf(`attribute_overrides_${a}`)];
    expect(['process', 'roast_level', 'origin', 'species', 'variety'].map(value)).toEqual(['', '', 'kenya', '', '']);
  });
});

describe('attribute_overrides never feed aggregates (invariant 4, ADR 0052)', () => {
  it('the rebuild output is identical with and without overrides on every entry', () => {
    const crowded = crowd(6, { perUser: 2 });
    const plain: RebuildInput = input({ ...crowded, beans: [] });
    const overridden: RebuildInput = {
      ...plain,
      shelfEntries: plain.shelfEntries.map((e, i) => ({
        ...e,
        entry: { ...e.entry, values: { ...e.entry.values, attribute_overrides: i % 2 === 0 ? { process: 'natural', roast_level: 'dark', origin: 'kenya', species: 'robusta', variety: 'geisha' } : { roast_level: 'light' } } },
      })),
    };
    const without = rebuild(plain);
    expect(without.aggregates.length).toBeGreaterThan(0);
    expect(rebuild(overridden)).toEqual(without);
  });
});
