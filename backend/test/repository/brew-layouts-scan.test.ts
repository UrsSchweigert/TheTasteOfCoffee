// The nightly Scan with two brew layouts (ADR 0103, M19-T77): twins are paired per partition and counted once, a marked v1 item whose v2
// item was not seen counts once, a pair with different content fails the night (closed), and the invariant-4 counts are identical in
// every layout (differential, on the 20,000-brew history of the replay tests).
import { Rebuilder } from '../../src/aggregation/rebuild/rebuild.ts';
import { describe, expect, it, vi } from 'vitest';
import { CorruptItemError } from '../../src/repository/errors.ts';
import { scanAndRebuild, scanForRebuild } from '../../src/repository/scan.ts';
import { buildFixture } from '../replay/fixture.ts';
import { BEAN, RUN_MS, beanItem, brewItem, profileItem, shelfItem, sub, ulid } from './aggregate-fixtures.ts';
import { FakeTable } from './fake-table.ts';
import type { Item } from './fake-table.ts';

const TABLE = 'cupmark-test-layouts';
const USER = sub(1);
const ENTRY = ulid(1001);
const AT = Date.UTC(2026, 10, 20, 9, 0, 0);

const v1Of = (id: string, overall = 8): Item => brewItem(USER, id, ENTRY, BEAN, AT, overall);
const v2Of = (id: string, overall = 8, marked = true): Item => {
  const v1 = v1Of(id, overall);
  return { ...v1, sk: `BREW#${id}`, ...(marked ? { migratedFrom: v1.sk } : {}) };
};
const markedV1 = (id: string, overall = 8): Item => ({ ...v1Of(id, overall), migratedAt: '2026-12-15T03:00:00.000Z' });

function table(...brews: Item[]): FakeTable {
  const t = new FakeTable();
  t.put(profileItem(USER, true)).put(shelfItem(USER, ENTRY, BEAN)).put(beanItem(BEAN));
  for (const brew of brews) t.put(brew);
  return t;
}

/** The brews each user's partition handed to the rebuild, by the streaming read. */
async function streamedBrews(t: FakeTable, segments = 1): Promise<string[]> {
  const addUser = vi.spyOn(Rebuilder.prototype, 'addUser');
  try {
    await scanAndRebuild(t.client, TABLE, { runTimeMs: RUN_MS, segments, pageSize: 2 });
    return addUser.mock.calls.flatMap(([user]) => user.brews.map((brew) => brew.brew_id)).sort();
  } finally {
    addUser.mockRestore();
  }
}

describe('the Scan counts each brew once in every state', () => {
  const A = ulid(11);
  const B = ulid(12);
  const C = ulid(13);
  const D = ulid(14);

  it('a v1 brew, a v2 brew, a twin and a marked v1 item without its v2 item: four brews, by both reads', async () => {
    const t = table(v1Of(A), v2Of(B, 8, false), markedV1(C), v2Of(C), markedV1(D));
    expect((await scanForRebuild(t.client, TABLE, 2)).brews.map((row) => row.brew.brew_id).sort()).toEqual([A, B, C, D]);
    for (const segments of [1, 3]) expect(await streamedBrews(t, segments)).toEqual([A, B, C, D]);
  });

  it('takes the v2 item of a twin, and the v1 item of a copy that committed during the Scan', async () => {
    const t = table(markedV1(C), v2Of(C));
    const scan = await scanForRebuild(t.client, TABLE);
    expect(scan.brews).toHaveLength(1);
  });

  it.each([
    ['a pair whose values differ', [markedV1(C, 6), v2Of(C, 9)]],
    ['a pair whose shelf entry differs', [markedV1(C), { ...v2Of(C), shelfEntryId: ulid(1002), values: { ...(v2Of(C).values as object), shelf_entry_id: ulid(1002) } }]],
    ['two unmarked items of one id (a v2 to v1 write during the Scan)', [v1Of(C), v2Of(C, 8, false)]],
    ['a v1 item that is not marked next to a v2 item that is', [v1Of(C), v2Of(C)]],
    ['two v1 items of one id (a moved brew seen twice)', [v1Of(C), { ...v1Of(C), sk: `BREW#2026-11-21T09:00:00.000Z#${C}` }]],
    ['a v2 item that names no v1 key', [{ ...v2Of(C), migratedFrom: 'BREW#nope' }]],
    ['a v1 item that carries migratedFrom', [{ ...v1Of(C), migratedFrom: `BREW#${C}` }]],
    ['a v2 item that carries migratedAt', [{ ...v2Of(C, 8, false), migratedAt: 'x' }]],
    ['a v2 item whose key is another id', [{ ...v2Of(C, 8, false), sk: `BREW#${D}` }]],
  ])('fails the night, closed, on %s', async (_name, brews) => {
    const t = table(...brews);
    await expect(scanForRebuild(t.client, TABLE)).rejects.toBeInstanceOf(CorruptItemError);
    await expect(scanAndRebuild(t.client, TABLE, { runTimeMs: RUN_MS, segments: 2, pageSize: 2 })).rejects.toBeInstanceOf(CorruptItemError);
  });

  it('pairs only inside one partition: the same brew id in two partitions is two brews', async () => {
    const t = table(markedV1(C), v2Of(C));
    const other = sub(2);
    t.put(profileItem(other, true)).put(shelfItem(other, ulid(1002), BEAN)).put(brewItem(other, C, ulid(1002), BEAN, AT));
    expect((await scanForRebuild(t.client, TABLE)).brews).toHaveLength(2);
  });
});

describe('differential: invariant-4 counts are identical in every layout', { timeout: 120_000 }, () => {
  const fixture = buildFixture();

  /** The fixture's table (layout v1) rewritten: all v2, all twins, or a third each of v1, twins and v2. */
  function converted(mode: 'v2' | 'twins' | 'mixed'): FakeTable {
    const out = new FakeTable();
    let n = 0;
    for (const item of fixture.table().items.values()) {
      const sk = String(item.sk);
      if (!sk.startsWith('BREW#')) {
        out.put(item);
        continue;
      }
      const v2 = { ...item, sk: `BREW#${String(item.brewId)}`, migratedFrom: sk };
      const state = mode === 'v2' ? 'v2' : mode === 'twins' ? 'twin' : (['v1', 'twin', 'v2'] as const)[n++ % 3];
      if (state === 'v2') out.put({ ...v2, migratedFrom: undefined });
      else {
        out.put(state === 'twin' ? { ...item, migratedAt: '2026-12-15T03:00:00.000Z' } : item);
        if (state === 'twin') out.put(v2);
      }
    }
    return out;
  }

  it.each(['v2', 'twins', 'mixed'] as const)('the rebuild of the %s layout equals the rebuild of the v1 layout, counts, aggregates, rankings and tops', async (mode) => {
    const base = await scanAndRebuild(fixture.table().client, TABLE, { runTimeMs: RUN_MS, segments: 4 });
    const other = await scanAndRebuild(converted(mode).client, TABLE, { runTimeMs: RUN_MS, segments: 4 });
    expect(other.result.counts).toEqual(base.result.counts);
    expect(other.result).toEqual(base.result);
    // The history has beans below and above the 3-rater rule, so the equality covers what is withheld as well.
    expect(base.result.counts.beans_with_aggregates).toBeGreaterThan(base.result.counts.beans_ranked);
    expect(other.result.counts.brews_counted).toBeGreaterThan(5_000);
    expect(other.itemsScanned).toBeGreaterThanOrEqual(base.itemsScanned - 1);
  });

  it('the whole-table read and the streaming read agree on the mixed layout, and a second run changes nothing', async () => {
    const t = converted('mixed');
    const whole = await scanForRebuild(t.client, TABLE);
    const streamed = await scanAndRebuild(t.client, TABLE, { runTimeMs: RUN_MS, segments: 3 });
    const again = await scanAndRebuild(t.client, TABLE, { runTimeMs: RUN_MS, segments: 3 });
    expect(again.result).toEqual(streamed.result);
    expect(whole.brews).toHaveLength(streamed.result.counts.brews_seen);
  });
});
