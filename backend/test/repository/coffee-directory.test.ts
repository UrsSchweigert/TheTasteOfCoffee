// The coffee directory and the brew count of the nightly job (ADR 0118 points 4 and 5; M8-T31). DynamoDB Local runs the
// directory again in test/integration/coffee-directory.test.ts.
import { describe, expect, it } from 'vitest';
import { createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import { AggregateRepository, aggregateAllKey } from '../../src/repository/index.ts';
import { decodeStoredAggregate } from '../../src/repository/aggregate-schemas.ts';
import { FakeTable } from './fake-table.ts';
import { BEAN, OTHER_BEAN, RUN_DAY, RUN_MS, aggItem, beanItem, seedCrowd, storedAggregate } from './aggregate-fixtures.ts';

const UNBREWED = '01J0000000000000000000000Z';
const repoOf = (table: FakeTable): AggregateRepository => new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve(), now: () => new Date(RUN_MS), scanPageSize: 7 });
const night = (table: FakeTable, event: unknown = {}, lines: string[] = []): Promise<void> =>
  createNightlyHandler({ store: repoOf(table), now: () => RUN_MS, log: (line) => lines.push(line) })(event, { getRemainingTimeInMillis: () => 100_000 });
const rows = (table: FakeTable): unknown[] => [...table.items.values()].filter((item) => item.pk === 'ADMIN_COFFEES').sort((a, b) => String(a.sk).localeCompare(String(b.sk)));

function world(): FakeTable {
  const table = new FakeTable();
  seedCrowd(table, 6, { brewsEach: 2 });
  seedCrowd(table, 2, { beanId: OTHER_BEAN, first: 7 });
  table.put(beanItem(UNBREWED));
  return table;
}

describe('the coffee directory', () => {
  it('gets one row for each bean that has none, holding the key and nothing else', async () => {
    const table = world();
    const lines: string[] = [];
    await night(table, {}, lines);
    expect(rows(table)).toEqual([BEAN, OTHER_BEAN, UNBREWED].sort().map((sk) => ({ pk: 'ADMIN_COFFEES', sk })));
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ directory_added: 3 });
  });

  it('writes nothing when all rows exist, and only the missing one otherwise', async () => {
    const table = world();
    await night(table);
    table.writes.length = 0;
    await night(table);
    expect(table.writes.filter((write) => write.pk === 'ADMIN_COFFEES')).toEqual([]);
    table.remove('ADMIN_COFFEES', OTHER_BEAN);
    await night(table);
    expect(table.writes.filter((write) => write.pk === 'ADMIN_COFFEES')).toEqual([{ op: 'put', pk: 'ADMIN_COFFEES', sk: OTHER_BEAN }]);
  });

  it('is not written by a dry run or a run whose scan fails', async () => {
    const table = world();
    await night(table, { dry_run: true });
    table.failScanOnCall = table.scanCalls + 1;
    await expect(night(table)).rejects.toThrow('injected scan failure');
    expect(rows(table)).toEqual([]);
  });
});

describe('brews on AGG#ALL', () => {
  const all = (table: FakeTable): Record<string, unknown> => table.get(aggregateAllKey(BEAN).pk, 'AGG#ALL') ?? {};

  it('is the number of counted brews, on the all-methods item only', async () => {
    const table = world();
    await night(table);
    expect(all(table)).toMatchObject({ raters: 6, brews: 12 });
    const methods = [...table.items.values()].filter((item) => String(item.sk).startsWith('AGG#METHOD#'));
    expect(methods.length).toBeGreaterThan(0);
    for (const item of methods) expect(item).not.toHaveProperty('brews');
  });

  it('may be missing on a stored item, which the next run rewrites', async () => {
    expect(decodeStoredAggregate(storedAggregate(aggItem()))?.body).not.toHaveProperty('brews');
    const table = world();
    await night(table);
    const old = all(table);
    delete old.brews;
    table.put(old);
    await night(table);
    expect(all(table).brews).toBe(12);
  });

  it('is refused on a method item', () => {
    expect(decodeStoredAggregate(storedAggregate(aggItem({ method: 'v60', over: { brews: 9 } })))).toBeUndefined();
  });

  it('changes no community, ranking or top-recipe answer', async () => {
    const table = new FakeTable();
    seedCrowd(table, 25, { brewsEach: 2 });
    await night(table);
    const repo = repoOf(table);
    const answers = async (): Promise<unknown[]> => [await repo.readAggregate(BEAN), await repo.readTopRecipes(BEAN, 'v60'), await repo.readRanking({ kind: 'all' }, { limit: 10 })];
    const withBrews = await answers();
    expect(JSON.stringify(withBrews)).not.toContain('brews');
    expect(withBrews[0]).toMatchObject({ kind: 'served', aggregate: { run_day: RUN_DAY, raters: 25 } });
    const stored = all(table);
    delete stored.brews;
    table.put(stored);
    expect(await answers()).toEqual(withBrews);
  });
});
