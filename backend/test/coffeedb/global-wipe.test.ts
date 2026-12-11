// The dev wipe of the phones' good flags (M7-T153; ADR 0095 addendum): an invoke event of exactly
// {"wipe_phone_good": true} deletes only the flags a phone set as good, on dev only; prod and an
// unknown table are ignored, any other shape deletes nothing, and the count is logged. Over the real
// store on the in-memory condition table. No test reaches AWS.
import { describe, expect, it } from 'vitest';
import { isWipeEvent, runHighlightDaily } from '../../src/handlers/highlight-daily.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, slugOf, uuidOf } from './daily-world.ts';

const DEV_TABLE = 'cupmark-dev-main';
const PROD_TABLE = 'cupmark-prod-main';
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const NOW = new Date(T0);

function build() {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: DEV_TABLE, now: () => NOW });
  return { table, store };
}

/** Four flags: operator good (1), phones good (2), phones poor (3), operator poor (4). */
async function fourFlags(s: ReturnType<typeof build>): Promise<void> {
  const source = (n: number) => ({ coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'fr' });
  await s.store.setHighlightQuality(idOf(1), 'good', source(1), NOW, 'operator');
  await s.store.setHighlightQuality(idOf(2), 'good', source(2), NOW, 'phones');
  await s.store.setHighlightQuality(idOf(3), 'poor', source(3), NOW, 'phones');
  await s.store.setHighlightQuality(idOf(4), 'poor', source(4), NOW, 'operator');
}

const wipe = (s: ReturnType<typeof build>, event: unknown, tableName: string, log: object[] = []) =>
  runHighlightDaily({ event, tableName, store: s.store, now: NOW, log: (line) => log.push(line) });
const flagIds = async (s: ReturnType<typeof build>): Promise<string[]> => (await s.store.listHighlightFlags()).map((f) => f.catalogueCoffeeId).sort();
const ALL = [idOf(1), idOf(2), idOf(3), idOf(4)].sort();

describe('the dev wipe of the phones\' good flags (M7-T153)', () => {
  it('deletes only the phones\' good flags on dev, logs the count, and does not run the job', async () => {
    const s = build();
    await fourFlags(s);
    const log: object[] = [];
    const line = await wipe(s, { wipe_phone_good: true }, DEV_TABLE, log);
    expect(line).toStrictEqual({ operation: 'highlight-daily', outcome: 'done', wiped: 1 });
    expect(log).toStrictEqual([line]);
    expect(await flagIds(s)).toStrictEqual([idOf(1), idOf(3), idOf(4)].sort());
    expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
    expect(JSON.stringify(log)).not.toContain(uuidOf(2));
  });

  it('on prod, or an unknown table, it is ignored and logged as wipe-ignored; nothing is deleted or written', async () => {
    for (const table of [PROD_TABLE, 'cupmark-staging-main']) {
      const s = build();
      await fourFlags(s);
      const log: object[] = [];
      const line = await wipe(s, { wipe_phone_good: true }, table, log);
      expect(line).toMatchObject({ wiped: 0 });
      expect(log).toStrictEqual([{ operation: 'highlight-daily', outcome: 'wipe-ignored', stage: table === PROD_TABLE ? 'prod' : 'unknown' }]);
      expect(await flagIds(s)).toStrictEqual(ALL);
      expect(s.table.keys('CDB#HIGHLIGHTLIST')).toStrictEqual([]);
    }
  });

  it('the event must be exactly {"wipe_phone_good": true}; any other shape deletes nothing', async () => {
    const payloads: unknown[] = [{ wipe_phone_good: 'true' }, { wipe_phone_good: 1 }, { wipe_phone_good: false }, { wipe_phone_good: true, replace: true }, { Wipe_phone_good: true }, [], 'wipe_phone_good', null];
    for (const event of payloads) {
      expect(isWipeEvent(event), JSON.stringify(event)).toBe(false);
      const s = build();
      await fourFlags(s);
      await wipe(s, event, DEV_TABLE, []);
      expect(await flagIds(s), JSON.stringify(event)).toStrictEqual(ALL);
    }
    expect(isWipeEvent({ wipe_phone_good: true })).toBe(true);
  });

  it('a second wipe finds nothing to delete and says so by count', async () => {
    const s = build();
    await fourFlags(s);
    expect(await wipe(s, { wipe_phone_good: true }, DEV_TABLE)).toMatchObject({ wiped: 1 });
    expect(await wipe(s, { wipe_phone_good: true }, DEV_TABLE)).toMatchObject({ wiped: 0 });
  });
});
