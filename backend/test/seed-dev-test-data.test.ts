// The made-up raters of scripts/seed-dev-test-data.mjs must be readable by the backend's own
// decoders and fully counted by the nightly rebuild (so the tester sees numbers after a run).
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rebuild } from '../src/aggregation/rebuild/rebuild.ts';
import type { RebuildBrew, RebuildShelfEntry } from '../src/aggregation/rebuild/types.ts';
import { BrewItem, ProfileItem, ShelfItem } from '../src/repository/repository.ts';

interface SeedModule {
  readonly buildItems: (input: { beans: string[]; machineBeans: string[]; raters: number; now: Date }) => { pk: string; type: string }[];
}
const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'seed-dev-test-data.mjs');
const { buildItems } = (await import(pathToFileURL(script).href)) as SeedModule;

const BEANS = ['01J22222222222222222222222', '01J00000000000000000000000'];
const MACHINE = ['01J11111111111111111111111'];
const now = new Date('2026-12-09T12:00:00Z');

function run(raters: number) {
  const items = buildItems({ beans: BEANS, machineBeans: MACHINE, raters, now });
  const brews: RebuildBrew[] = [];
  const shelfEntries: RebuildShelfEntry[] = [];
  const consentByUser = new Map<string, boolean>();
  for (const item of items) {
    const userId = item.pk.slice('USER#'.length);
    if (item.type === 'PROFILE') consentByUser.set(userId, ProfileItem.parse(item).values.consent.contribute_to_aggregates);
    else if (item.type === 'SHELF') {
      const stored = ShelfItem.parse(item);
      shelfEntries.push({ userId, entry: { shelf_entry_id: stored.shelfEntryId, values: stored.values } });
    } else if (item.type === 'BREW') {
      const stored = BrewItem.parse(item);
      brews.push({ userId, brew: { brew_id: stored.brewId, values: stored.values } });
    }
  }
  return rebuild({ brews, shelfEntries, beans: [], consentByUser, runTimeMs: now.getTime() });
}

describe('seeded raters through the rebuild', () => {
  it('3 raters: every cup counts and each coffee gets aggregates with 3 raters, no top item', () => {
    const result = run(3);
    expect(result.counts.brews_seen).toBe(3 * 3 * 3);
    expect(result.counts.brews_counted).toBe(result.counts.brews_seen);
    expect(Object.values(result.counts.reasons).every((n) => n === 0)).toBe(true);
    expect(result.aggregates.filter((a) => a.kind === 'all').map((a) => a.raters)).toEqual([3, 3, 3]);
    expect(result.tops).toHaveLength(0);
  });

  it('20 raters: every cup counts and each coffee, the machine one included, gets a top item', () => {
    const result = run(20);
    expect(result.counts.brews_counted).toBe(result.counts.brews_seen);
    expect(result.tops).toHaveLength(3);
    expect(result.aggregates.some((a) => a.method === 'fully_automatic' || a.method === 'pod_machine')).toBe(true);
  });
});
