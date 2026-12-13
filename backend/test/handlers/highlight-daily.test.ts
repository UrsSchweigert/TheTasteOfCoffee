// The Highlight job's invoke event (M7-T151; ADR 0095 addendum): the scheduled event keeps the
// write-once rule; `{"replace": true}` overwrites today's lists on dev only; prod ignores it and
// logs that it did; any other payload shape is ignored. Real store over the in-memory condition
// table; every id and name is made up.
import { describe, expect, it } from 'vitest';
import { pickHighlights } from '../../src/coffeedb/highlight.ts';
import { catalogueCoffeeId, countryId } from '../../src/coffeedb/ids.ts';
import { isReplaceEvent, runHighlightDaily, stageOfTableName } from '../../src/handlers/highlight-daily.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, slugOf, uuidOf } from '../coffeedb/daily-world.ts';

const DEV = 'cupmark-dev-main';
const PROD = 'cupmark-prod-main';
const DATE = '2026-12-07';
const NOW = new Date(T0);
const idOf = (n: number): string => catalogueCoffeeId(uuidOf(n));
const stale = [{ catalogueCoffeeId: idOf(99), coffeeId: uuidOf(99), roasterSlug: slugOf(99) }];

function setup() {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: DEV, now: () => NOW });
  const flag = (n: number): Promise<unknown> => store.setHighlightQuality(idOf(n), 'good', { coffeeId: uuidOf(n), roasterSlug: slugOf(n), countryCode: 'de' }, NOW);
  return { table, store, flag };
}

const goodPool = Array.from({ length: 5 }, (_, i) => ({ catalogueCoffeeId: idOf(i + 1), roasterSlug: slugOf(i + 1) }));

describe('isReplaceEvent', () => {
  it('is true only for exactly {"replace": true}', () => {
    expect(isReplaceEvent({ replace: true })).toBe(true);
  });

  it('is false for the scheduled event, nothing, and every other shape', () => {
    for (const event of [undefined, null, {}, [], 'replace', 1, { replace: false }, { replace: 'true' }, { replace: 1 }, { replace: true, extra: 1 }, { Replace: true }, { replace: [true] }]) {
      expect(isReplaceEvent(event)).toBe(false);
    }
  });
});

describe('stageOfTableName', () => {
  it('reads dev and prod from cupmark-<stage>-main only', () => {
    expect(stageOfTableName(DEV)).toBe('dev');
    expect(stageOfTableName(PROD)).toBe('prod');
    for (const name of ['', 'cupmark-staging-main', 'cupmark-dev-main-x', 'other-dev-main', 'cupmark-dev-main ', 'cupmark-dev-main\n']) {
      expect(stageOfTableName(name)).toBeUndefined();
    }
  });
});

describe('the scheduled run keeps the write-once rule', () => {
  it('writes a missing list once, and a second run on the same day changes nothing', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    const log: object[] = [];
    const first = await runHighlightDaily({ event: {}, tableName: DEV, store: s.store, now: NOW, log: (line) => log.push(line) });
    // The country list and the global list (M7-T153) are both written once.
    expect(first).toMatchObject({ countries: 1, global: 1, written: 2, existing: 0, replaced: 0 });
    const before = JSON.stringify([...s.table.items.entries()]);
    const again = await runHighlightDaily({ event: undefined, tableName: DEV, store: s.store, now: NOW, log: (line) => log.push(line) });
    expect(again).toMatchObject({ written: 0, existing: 2, replaced: 0 });
    expect(JSON.stringify([...s.table.items.entries()])).toBe(before);
    expect(log.some((line) => JSON.stringify(line).includes('replace-ignored'))).toBe(false);
  });

  it('keeps an existing list of the day rather than overwriting it', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    expect(await s.store.writePreparedList('de', DATE, stale, NOW)).toBe('written');
    const line = await runHighlightDaily({ event: {}, tableName: DEV, store: s.store, now: NOW, log: () => undefined });
    expect(line).toMatchObject({ written: 1, existing: 1 });
    expect(await s.store.readPreparedList('de', DATE)).toStrictEqual(stale);
  });
});

describe('replace on dev overwrites today\'s lists', () => {
  it('replaces the stale list of each country with the day\'s rule and counts replaced', async () => {
    const s = setup();
    for (let n = 1; n <= goodPool.length; n += 1) await s.flag(n);
    await s.store.writePreparedList('de', DATE, stale, NOW);
    await s.store.writePreparedList('fr', DATE, stale, NOW);
    const log: object[] = [];
    const line = await runHighlightDaily({ event: { replace: true }, tableName: DEV, store: s.store, now: NOW, log: (entry) => log.push(entry) });
    expect(line).toMatchObject({ countries: 1, global: 1, written: 0, existing: 0, replaced: 2 });
    expect(log).toStrictEqual([line]);
    const expected = pickHighlights(goodPool, countryId('de'), DATE).map((p) => p.catalogueCoffeeId);
    expect((await s.store.readPreparedList('de', DATE))?.map((e) => e.catalogueCoffeeId)).toStrictEqual(expected);
    // The global list is replaced too, from the same good coffees (M7-T153).
    expect((await s.store.readPreparedList('global', DATE))?.map((e) => e.catalogueCoffeeId)).toStrictEqual(pickHighlights(goodPool, 'global', DATE).map((p) => p.catalogueCoffeeId));
    expect(await s.store.readPreparedList('fr', DATE)).toStrictEqual(stale);
    expect(JSON.stringify(log)).not.toContain(uuidOf(1));
  });

  it('a replace with the same input writes the same list again and is not a no-op count', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    await runHighlightDaily({ event: {}, tableName: DEV, store: s.store, now: NOW, log: () => undefined });
    const line = await runHighlightDaily({ event: { replace: true }, tableName: DEV, store: s.store, now: NOW, log: () => undefined });
    expect(line).toMatchObject({ written: 0, existing: 0, replaced: 2 });
  });
});

describe('replace on prod is ignored', () => {
  it('keeps the write-once rule, logs that replace was ignored, and changes nothing', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    await s.store.writePreparedList('de', DATE, stale, NOW);
    const log: object[] = [];
    const line = await runHighlightDaily({ event: { replace: true }, tableName: PROD, store: s.store, now: NOW, log: (entry) => log.push(entry) });
    expect(line).toMatchObject({ written: 1, existing: 1, replaced: 0 });
    expect(log).toStrictEqual([{ operation: 'highlight-daily', outcome: 'replace-ignored', stage: 'prod' }, line]);
    expect(await s.store.readPreparedList('de', DATE)).toStrictEqual(stale);
  });

  it('writes a missing list on prod as the scheduled run does, and never a replaced count', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    const line = await runHighlightDaily({ event: { replace: true }, tableName: PROD, store: s.store, now: NOW, log: () => undefined });
    expect(line).toMatchObject({ written: 2, existing: 0, replaced: 0 });
  });

  it('a table name that is not a known stage gets no replace either', async () => {
    const s = setup();
    for (let n = 1; n <= 4; n += 1) await s.flag(n);
    await s.store.writePreparedList('de', DATE, stale, NOW);
    const line = await runHighlightDaily({ event: { replace: true }, tableName: 'cupmark-staging-main', store: s.store, now: NOW, log: () => undefined });
    expect(line).toMatchObject({ existing: 1, replaced: 0 });
    expect(await s.store.readPreparedList('de', DATE)).toStrictEqual(stale);
  });
});

describe('unknown payload shapes are ignored', () => {
  it('each of them runs the write-once job on dev and writes nothing over a list', async () => {
    const payloads: unknown[] = [{ replace: 'true' }, { replace: 1 }, { replace: false }, { replace: true, force: true }, { Replace: true }, [], 'replace', null, 42];
    for (const event of payloads) {
      const s = setup();
      for (let n = 1; n <= 4; n += 1) await s.flag(n);
      await s.store.writePreparedList('de', DATE, stale, NOW);
      const line = await runHighlightDaily({ event, tableName: DEV, store: s.store, now: NOW, log: () => undefined });
      expect(line, JSON.stringify(event)).toMatchObject({ written: 1, existing: 1, replaced: 0 });
      expect(await s.store.readPreparedList('de', DATE), JSON.stringify(event)).toStrictEqual(stale);
    }
  });
});

describe('the store\'s replace write', () => {
  it('overwrites the item of the day and refuses an empty list', async () => {
    const s = setup();
    await s.store.writePreparedList('de', DATE, stale, NOW);
    await s.store.replacePreparedList('de', DATE, [{ catalogueCoffeeId: idOf(1), coffeeId: uuidOf(1), roasterSlug: slugOf(1) }], NOW);
    expect((await s.store.readPreparedList('de', DATE))?.map((e) => e.catalogueCoffeeId)).toStrictEqual([idOf(1)]);
    await expect(s.store.replacePreparedList('de', DATE, [], NOW)).rejects.toThrow();
  });
});
