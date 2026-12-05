// Stored ratings keep their own scale (M2-T133, ADR 0057 addendum point 4):
// the export holds the stored scores with the row's own vocabulary_version, and
// no route that returns a brew converts or rewrites its rating.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKEND_DIR } from '../../scripts/codegen/paths.ts';
import { BrewSchema, ShelfEntrySchema } from '../../src/generated/contract.ts';
import type { Brew } from '../../src/generated/contract.ts';
import { brewBody, harness, shelfBody } from './helpers.ts';

const CRITERIA = ['aroma', 'flavour', 'aftertaste', 'acidity', 'body', 'sweetness', 'balance', 'overall'] as const;
const eight = (values: readonly number[]): Record<string, number> => Object.fromEntries(CRITERIA.map((c, i) => [c, values[i] ?? 1]));

/** Values that the conversion would change: v5 below 2 and with quarter results, v6 in beans. */
const V5 = eight([1, 1.5, 2.5, 7.5, 8, 9.5, 10, 4]);
const V6 = eight([1, 1.5, 2, 2.5, 3.5, 4, 4.5, 5]);
const V6_EDITED = eight([5, 4.5, 4, 3.5, 2.5, 2, 1.5, 1]);

async function logged(): Promise<{ h: ReturnType<typeof harness>; v5: Brew; v6: Brew; body: (version: number, values: Record<string, number>) => unknown }> {
  const h = harness();
  const shelf = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody() })).body);
  const body = (version: number, values: Record<string, number>): unknown => ({ ...brewBody(shelf.shelf_entry_id), vocabulary_version: version, rating: { scores: values } });
  const create = async (version: number, values: Record<string, number>): Promise<Brew> => {
    const response = await h.call('POST', '/brews', { json: body(version, values) });
    expect(response.status).toBe(201);
    return BrewSchema.parse(response.body);
  };
  return { h, v5: await create(5, V5), v6: await create(6, V6), body };
}

const stored = (brew: Brew): unknown => [brew.values.vocabulary_version, brew.values.rating?.scores];

describe('brew routes return the stored rating', () => {
  it('POST, GET one, GET list and PUT give the scores and vocabulary_version as sent', async () => {
    const { h, v5, v6, body } = await logged();
    expect(stored(v5)).toEqual([5, V5]);
    expect(stored(v6)).toEqual([6, V6]);
    for (const brew of [v5, v6]) expect(BrewSchema.parse((await h.call('GET', `/brews/${brew.brew_id}`)).body)).toEqual(brew);
    const list = (await h.call('GET', '/brews')).body as { items: Brew[] };
    expect(new Map(list.items.map((b) => [b.brew_id, stored(b)]))).toEqual(new Map([[v5.brew_id, [5, V5]], [v6.brew_id, [6, V6]]]));
    const edited = await h.call('PUT', `/brews/${v6.brew_id}`, { json: body(6, V6_EDITED) });
    expect(edited.status).toBe(200);
    expect(stored(BrewSchema.parse(edited.body))).toEqual([6, V6_EDITED]);
  });

  it('the export holds the stored scores with the row’s own vocabulary_version', async () => {
    const { h, v5, v6 } = await logged();
    const response = await h.call('GET', '/export');
    expect(response.status).toBe(200);
    const lines = (response.result.body ?? '').trimEnd().split('\r\n').map((line) => line.slice(1, -1).split('","'));
    const header = lines[0] ?? [];
    const rows = new Map(lines.slice(1).map((line) => [line[header.indexOf('brew_id')], Object.fromEntries(header.map((name, i) => [name, line[i] ?? '']))]));
    for (const [brew, version, values] of [[v5, '5', V5], [v6, '6', V6]] as const) {
      const row = rows.get(brew.brew_id) ?? {};
      expect(row.vocabulary_version).toBe(version);
      expect(Object.fromEntries(CRITERIA.map((c) => [c, row[`scores_${c}`]]))).toEqual(Object.fromEntries(CRITERIA.map((c) => [c, String(values[c])])));
    }
  });

  it('nothing under src/api or src/repository uses the conversion', () => {
    for (const dir of ['api', 'repository']) {
      const root = join(BACKEND_DIR, 'src', dir);
      for (const name of readdirSync(root).filter((n) => n.endsWith('.ts'))) {
        expect(readFileSync(join(root, name), 'utf8'), `${dir}/${name}`).not.toMatch(/aggregation\/score|toScoreUnits|scoreUnitsOf|SCORE_SCALES/);
      }
    }
  });
});
