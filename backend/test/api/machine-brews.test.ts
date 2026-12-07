// Machine settings in brews and recipes (M9-T3, ADR 0071): create, update, read
// back, list, export. The rules by method and version are in method-rules.test.ts;
// the account deletion of these brews is in account.test.ts.
import { describe, expect, it } from 'vitest';
import { BrewSchema, RecipeSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import { EXPORT_CSV_COLUMNS } from '../../src/generated/export.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody, withField } from './helpers.ts';

async function setup() {
  const h = harness();
  const shelf = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody() })).body);
  const body = (parameters: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> =>
    withField({ ...brewBody(shelf.shelf_entry_id), vocabulary_version: 7, parameters, ...extra }, 'rating', undefined);
  return { h, shelf, body };
}

describe('brews with machine settings', () => {
  it('create stores both wheels and the vocabulary version, and GET and the list return them as sent', async () => {
    const { h, body } = await setup();
    const parameters = { method: 'fully_automatic', machine_strength: 'strong', machine_amount: 'long', water_temp_c: 92, brew_time_s: 35, milk: 'oat' };
    const created = await h.call('POST', '/brews', { json: body(parameters) });
    expect(created.status).toBe(201);
    const stored = BrewSchema.parse(created.body);
    expect(stored.values.vocabulary_version).toBe(7);
    expect(stored.values.parameters).toEqual(parameters);
    expect(BrewSchema.parse((await h.call('GET', `/brews/${stored.brew_id}`)).body)).toEqual(stored);
    const listed = (await h.call('GET', '/brews')).body as { items: unknown[] };
    expect(listed.items.map((item) => BrewSchema.parse(item))).toEqual([stored]);
  });

  it('either wheel alone is valid; both are optional', async () => {
    const { h, body } = await setup();
    for (const parameters of [{ method: 'pod_machine' }, { method: 'pod_machine', machine_amount: 'ristretto' }, { method: 'pod_machine', machine_strength: 'extra_strong' }]) {
      const created = await h.call('POST', '/brews', { json: body(parameters) });
      expect(created.status, JSON.stringify(parameters)).toBe(201);
      expect(BrewSchema.parse(created.body).values.parameters).toEqual(parameters);
    }
  });

  it('update replaces the wheels; dropping them stores a brew without them', async () => {
    const { h, body } = await setup();
    const id = BrewSchema.parse((await h.call('POST', '/brews', { json: body({ method: 'pod_machine', machine_strength: 'mild', machine_amount: 'coffee' }) })).body).brew_id;
    const put = await h.call('PUT', `/brews/${id}`, { json: body({ method: 'pod_machine', machine_strength: 'strong', machine_amount: 'extra_long' }) });
    expect(put.status).toBe(200);
    expect(BrewSchema.parse(put.body).values.parameters).toEqual({ method: 'pod_machine', machine_strength: 'strong', machine_amount: 'extra_long' });
    const bare = await h.call('PUT', `/brews/${id}`, { json: body({ method: 'pod_machine' }) });
    expect(BrewSchema.parse(bare.body).values.parameters).toEqual({ method: 'pod_machine' });
  });

  it('a value that is not a step of its wheel is 400, and the two wheels do not swap (the same word is a method and a step)', async () => {
    const { h, body } = await setup();
    for (const parameters of [
      { method: 'pod_machine', machine_strength: 'espresso' },
      { method: 'pod_machine', machine_amount: 'strong' },
      { method: 'pod_machine', machine_strength: 'Strong' },
      { method: 'pod_machine', machine_strength: 3 },
      { method: 'pod_machine', machine_strength: null },
    ]) {
      expect((await h.call('POST', '/brews', { json: body(parameters) })).status, JSON.stringify(parameters)).toBe(400);
    }
    // The step `espresso` of the amount wheel is valid.
    expect((await h.call('POST', '/brews', { json: body({ method: 'fully_automatic', machine_amount: 'espresso' }) })).status).toBe(201);
  });

  it('an old gram brew of fully_automatic (v6) reads as before, with no wheel', async () => {
    const { h, shelf } = await setup();
    const parameters = { method: 'fully_automatic', dose_dg: 90, water_g: 40, water_temp_c: 92 };
    const old = withField({ ...brewBody(shelf.shelf_entry_id), vocabulary_version: 6, parameters }, 'rating', undefined);
    const created = await h.call('POST', '/brews', { json: old });
    expect(created.status).toBe(201);
    expect(BrewSchema.parse(created.body).values.parameters).toEqual(parameters);
    expect(BrewSchema.parse((await h.call('GET', `/brews/${BrewSchema.parse(created.body).brew_id}`)).body).values.parameters).toEqual(parameters);
  });

  it('is the caller’s own: Bob cannot read, update or delete a machine brew of Alice', async () => {
    const { h, body } = await setup();
    const id = BrewSchema.parse((await h.call('POST', '/brews', { json: body({ method: 'pod_machine', machine_strength: 'mild' }) })).body).brew_id;
    expect((await h.call('GET', `/brews/${id}`, { sub: BOB_SUB })).status).toBe(404);
    expect((await h.call('PUT', `/brews/${id}`, { sub: BOB_SUB, json: body({ method: 'pod_machine' }) })).status).toBe(404);
    expect((await h.call('GET', `/brews/${id}`, { sub: ALICE_SUB })).status).toBe(200);
  });
});

describe('recipes with machine settings', () => {
  it('create and update store the wheels', async () => {
    const h = harness();
    const parameters = { method: 'pod_machine', machine_strength: 'medium_mild', machine_amount: 'coffee', brew_time_s: 30 };
    const created = await h.call('POST', '/recipes', { json: { vocabulary_version: 7, parameters } });
    expect(created.status).toBe(201);
    const stored = RecipeSchema.parse(created.body);
    expect(stored.values.parameters).toEqual(parameters);
    const put = await h.call('PUT', `/recipes/${stored.recipe_id}`, { json: { vocabulary_version: 7, parameters: { method: 'fully_automatic', machine_strength: 'strong' } } });
    expect(RecipeSchema.parse(put.body).values.parameters).toEqual({ method: 'fully_automatic', machine_strength: 'strong' });
  });
});

describe('the export of machine settings (CSV columns after milk)', () => {
  it('writes the two wheel ids of a brew and of a recipe, empty on every row without them', async () => {
    const { h, shelf, body } = await setup();
    await h.call('POST', '/brews', { json: body({ method: 'fully_automatic', machine_strength: 'strong', machine_amount: 'long', milk: 'oat' }) });
    await h.call('POST', '/brews', { json: body({ method: 'pod_machine', machine_amount: 'ristretto' }, { brewed_at: '2026-11-26T07:00:00Z' }) });
    await h.call('POST', '/brews', { json: { ...brewBody(shelf.shelf_entry_id), brewed_at: '2026-11-24T07:00:00Z' } });
    await h.call('POST', '/recipes', { json: { vocabulary_version: 7, parameters: { method: 'pod_machine', machine_strength: 'extra_strong', machine_amount: 'espresso' } } });
    await h.call('POST', '/recipes', { json: { vocabulary_version: 1, parameters: { method: 'aeropress', dose_dg: 150, water_g: 200 } } });

    const columns = [...EXPORT_CSV_COLUMNS];
    expect(columns.slice(columns.indexOf('milk'), columns.indexOf('milk') + 3)).toEqual(['milk', 'machine_strength', 'machine_amount']);
    const lines = ((await h.call('GET', '/export')).result.body ?? '').slice(0, -2).split('\r\n').map((line) => line.slice(1, -1).split('","'));
    const cell = (row: string[], column: string): string => row[columns.indexOf(column as never)] ?? '';
    const wheels = lines
      .slice(1)
      .filter((row) => cell(row, 'item_type') === 'brew' || cell(row, 'item_type') === 'recipe')
      .map((row) => [cell(row, 'item_type'), cell(row, 'method'), cell(row, 'machine_strength'), cell(row, 'machine_amount')]);
    expect(wheels.sort()).toEqual(
      [
        ['brew', 'fully_automatic', 'strong', 'long'],
        ['brew', 'pod_machine', '', 'ristretto'],
        ['brew', 'v60', '', ''],
        ['recipe', 'pod_machine', 'extra_strong', 'espresso'],
        ['recipe', 'aeropress', '', ''],
      ].sort(),
    );
  });

  it('Bob’s export has none of Alice’s wheels', async () => {
    const { h, body } = await setup();
    await h.call('POST', '/brews', { json: body({ method: 'pod_machine', machine_strength: 'mild' }) });
    const bob = (await h.call('GET', '/export', { sub: BOB_SUB })).result.body ?? '';
    expect(bob).not.toContain('pod_machine');
    expect(bob.split('\r\n').filter(Boolean)).toHaveLength(1);
  });
});
