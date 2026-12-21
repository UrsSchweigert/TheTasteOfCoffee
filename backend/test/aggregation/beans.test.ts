// The nightly rebuild and the community reads in beans (M2-T134, ADR 0057):
// golden numbers for ratings of the 1 to 10 scale (v5) and of the beans scale
// (v6), the items written before this change, the rater minimum across both
// versions, rankings and the top group, and that no stored brew is written.
import { describe, expect, it } from 'vitest';
import { MIN_RATERS, SCORE_UNITS_PER_BEAN, TOP_MIN_METHOD_RATERS } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import type { RebuildBrew, RebuildInput, RebuildShelfEntry } from '../../src/aggregation/rebuild/types.ts';
import { AggregateRepository, CorruptItemError, InvalidValuesError, aggregateAllKey, aggregateMethodKey } from '../../src/repository/index.ts';
import { aggItem, BEAN, BREWED_MS, brewItem, beanItem, profileItem, RUN_DAY, RUN_MS, runNight, shelfItem, storedAggregate, sub, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import type { Item } from '../repository/fake-table.ts';
import { ExistingAggregates } from '../../src/repository/existing-aggregates.ts';
import { genCrowd, genHistory, genTopCrowd } from './support/histories.ts';
import { oracle } from './support/oracle.ts';
import { Rng, seeds } from './support/rng.ts';
import { brew, entry, input, scores, T0 } from './rebuild-fixtures.ts';

/** A rating as stored: the brew's version and one value for all eight scores. */
type Stored = readonly [version: 5 | 6, score: number];

function repoOf(table: FakeTable): AggregateRepository {
  return new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve(), now: () => new Date(`${RUN_DAY}T12:00:00Z`) });
}

function ratedItem(user: number, [version, score]: Stored): Item {
  const item = brewItem(sub(user), ulid(2000 + user), ulid(1000 + user), BEAN, BREWED_MS);
  const values = item.values as { rating: { scores: Record<string, number> } };
  const all = Object.fromEntries(Object.keys(values.rating.scores).map((criterion) => [criterion, score]));
  return { ...item, values: { ...values, vocabulary_version: version, rating: { ...values.rating, scores: all } } };
}

/** One user per rating, each with consent, a shelf entry of BEAN and one brew. */
function tableOf(ratings: readonly Stored[]): FakeTable {
  const table = new FakeTable();
  ratings.forEach((rating, i) => {
    const user = i + 1;
    table.put(profileItem(sub(user), true));
    table.put(shelfItem(sub(user), ulid(1000 + user), BEAN));
    table.put(ratedItem(user, rating));
  });
  table.put(beanItem(BEAN));
  return table;
}

/** `[mean, spread]` in tenths of every criterion after one night, or the read's kind when nothing is served. */
async function served(ratings: readonly Stored[]): Promise<unknown> {
  const repo = repoOf(tableOf(ratings));
  await runNight(repo);
  const read = await repo.readAggregate(BEAN);
  if (read.kind !== 'served') return read.kind;
  const figures = Object.values(read.aggregate.criteria).map((c) => `${String(c.mean_tenths)}/${String(c.spread_tenths)}`);
  expect(new Set(figures).size).toBe(1);
  return [read.aggregate.criteria.overall.mean_tenths, read.aggregate.criteria.overall.spread_tenths];
}

const v5 = (...values: number[]): Stored[] => values.map((s) => [5, s]);
const v6 = (...values: number[]): Stored[] => values.map((s) => [6, s]);

describe('golden numbers on the 1 to 5 scale', () => {
  // Old figures (points, 1 to 10) halved: 8.4 / 0.8, 6.0 / 2.8 (sd 2.828), 9.0 / 0.0, 2.8 / 0.8.
  it.each<[number[], [number, number]]>([
    [[8, 8, 8, 8, 10], [42, 4]],
    [[2, 4, 6, 8, 10], [30, 14]],
    [[9, 9, 9, 9, 9], [45, 0]],
    [[2, 2, 2, 4, 4], [14, 5]],
  ])('only v5 ratings %j give the old mean and spread divided by 2', async (values, expected) => {
    // The figures of the old rebuild, worked out here in points, then halved.
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    expect(expected).toEqual([Math.round((mean / 2) * 10), Math.round((sd / 2) * 10)]);
    expect(await served(v5(...values))).toEqual(expected);
  });

  it('a mixed set of v5 and v6 matches the hand calculation', async () => {
    // v5 8, 7.5 and 1 are 16, 15 and 4 quarter beans (1 is one bean); v6 4 and 4.5 are 16 and 18.
    // Mean 69 / 5 = 13.8 units = 3.45 beans, half up 3.5. Squared deviations 4.84 + 1.44 + 96.04 + 4.84 + 17.64 = 124.8,
    // variance 24.96, sd 4.996 units = 1.249 beans: 1.2.
    expect(await served([...v5(8, 7.5, 1), ...v6(4, 4.5)])).toEqual([35, 12]);
  });

  it('a v5 score of 1 or 1.5 counts as 1 bean, the same as a v6 score of 1', async () => {
    expect(await served(v5(1, 1, 1, 1.5, 1.5))).toEqual([10, 0]);
    expect(await served([...v5(1, 1.5), ...v6(1, 1, 1)])).toEqual([10, 0]);
  });

  it('the highest v5 and v6 scores are 5 beans', async () => {
    expect(await served([...v5(10, 10), ...v6(5, 5, 5)])).toEqual([50, 0]);
  });

  it('stores integer quarter beans with the unit on AGG#ALL and AGG#METHOD#, and writes no brew', async () => {
    const table = tableOf([...v5(8, 7.5, 1), ...v6(4, 4.5)]);
    const brewsBefore = JSON.stringify([...table.items.values()].filter((i) => i.type === 'BREW'));
    await runNight(repoOf(table));
    for (const key of [aggregateAllKey(BEAN), aggregateMethodKey(BEAN, 'v60')]) {
      const item = table.get(key.pk, key.sk);
      expect(item?.score_units_per_bean).toBe(SCORE_UNITS_PER_BEAN);
      expect((item?.criteria as Record<string, unknown>).overall).toEqual({ weighted_count: 5 * 2520, sum: 2520 * 69, sum_of_squares: 2520 * (256 + 225 + 16 + 256 + 324) });
    }
    expect(JSON.stringify([...table.items.values()].filter((i) => i.type === 'BREW'))).toBe(brewsBefore);
    expect(table.writes.every((w) => w.sk.startsWith('AGG#') || w.pk.startsWith('RANK#'))).toBe(true);
  });
});

describe('the rater minimum counts users of both versions together', () => {
  /** `n` raters, the first one on the 1 to 10 scale and the rest on the beans scale, all at the same 4 beans. */
  const mixed = (n: number): Stored[] => [...v5(8), ...v6(...Array.from({ length: n - 1 }, () => 4))];

  it('one rater fewer than the minimum gives nothing, the minimum gives numbers', async () => {
    expect(await served(mixed(MIN_RATERS - 1))).toBe('not_enough_raters');
    expect(await served(mixed(MIN_RATERS))).toEqual([40, 0]);
    expect(await served([...v5(...Array.from({ length: MIN_RATERS - 1 }, () => 8)), ...v6(4)])).toEqual([40, 0]);
  });
});

describe('an item written before the sums were in quarter beans', () => {
  const unmarked = (raters = 9, method?: 'v60'): Item => {
    const item = storedAggregate(aggItem({ raters, ...(method === undefined ? {} : { method }) }));
    delete item.score_units_per_bean;
    return item;
  };

  it('is "not available", all methods and per method, never converted', async () => {
    const table = new FakeTable();
    table.put(unmarked(9));
    table.put(unmarked(9, 'v60'));
    const repo = repoOf(table);
    expect(await repo.readAggregate(BEAN)).toEqual({ kind: 'not_available' });
    expect(await repo.readAggregate(BEAN, 'v60')).toEqual({ kind: 'not_available' });
  });

  it('below the minimum it is "not enough raters", as every item is', async () => {
    const table = new FakeTable();
    table.put(unmarked(MIN_RATERS - 1));
    expect(await repoOf(table).readAggregate(BEAN)).toEqual({ kind: 'not_enough_raters' });
  });

  it('is left out of a ranking page', async () => {
    const table = new FakeTable();
    table.put(unmarked(9));
    table.put({ pk: 'RANK#ALL', sk: RUN_DAY, type: 'RANKING', bean_ids: [BEAN], run_day: RUN_DAY });
    expect(await repoOf(table).readRanking({ kind: 'all' }, { limit: 10 })).toEqual({ kind: 'served', items: [] });
  });

  it('with another unit is corrupt, not served', async () => {
    const table = new FakeTable();
    table.put({ ...storedAggregate(aggItem({ raters: 9 })), score_units_per_bean: 2 });
    await expect(repoOf(table).readAggregate(BEAN)).rejects.toThrow(CorruptItemError);
  });

  it('is accepted by the rebuild as existing and rewritten, even when every sum is the same; then a second run writes nothing', async () => {
    const table = tableOf(v5(8, 8, 8, 8, 8));
    const repo = repoOf(table);
    const first = await runNight(repo);
    // As the old rebuild wrote it: these v5 sums are the same numbers in half points, without the unit.
    for (const item of table.items.values()) if (String(item.sk).startsWith('AGG#')) delete item.score_units_per_bean;
    expect(await repo.readAggregate(BEAN)).toEqual({ kind: 'not_available' });
    const scan = await repo.scanForRebuild();
    expect(scan.existing.aggregateCount).toBe(first.result.aggregates.length);
    table.writes.length = 0;
    const second = await runNight(repo, RUN_MS + 60_000);
    expect(second.written).toBe(first.result.aggregates.length);
    expect(second.deleted).toBe(0);
    expect(table.writes.map((w) => w.op)).toEqual(first.result.aggregates.map(() => 'put'));
    expect((await repo.readAggregate(BEAN)).kind).toBe('served');
    expect((await runNight(repo, RUN_MS + 120_000)).written).toBe(0);
  });

  it('is never written: the writer refuses a new item without the unit', async () => {
    const table = new FakeTable();
    const item = Object.fromEntries(Object.entries(aggItem()).filter(([name]) => name !== 'score_units_per_bean')) as unknown as ReturnType<typeof aggItem>;
    await expect(repoOf(table).replaceAggregates({ aggregates: [item], rankings: [], tops: [] }, ExistingAggregates.empty(), RUN_DAY)).rejects.toThrow(InvalidValuesError);
    expect(table.batchCalls).toBe(0);
  });
});

describe('rankings and the top group order by the converted overall', () => {
  /** One brew per user of `bean`, each with the stored rating given for it. */
  function history(beans: Readonly<Record<string, readonly Stored[]>>): RebuildInput {
    const brews: RebuildBrew[] = [];
    const shelfEntries: RebuildShelfEntry[] = [];
    for (const [beanId, ratings] of Object.entries(beans)) {
      ratings.forEach(([version, value], i) => {
        const user = `u${String(i + 1)}`;
        const id = `${beanId}-${user}`;
        shelfEntries.push(entry({ user, id, bean: beanId }));
        const minutes = (brews.length % 1000) * 10;
        brews.push(brew({ user, id, entry: id, version, at: T0 + minutes * 60_000, rating: { scores: scores(2, 2, 2, 2, 2, 2, 2, value) } }));
      });
    }
    return input({ brews, shelfEntries });
  }
  const five = (version: 5 | 6, value: number): Stored[] => Array.from({ length: 5 }, () => [version, value]);

  it('a list of mixed versions: converted order, ties by bean id, not by the stored numbers', () => {
    const result = rebuild(history({ beanA: five(5, 8), beanB: five(6, 4.5), beanC: five(6, 4), beanD: five(5, 9.5) }));
    // D 4.75, B 4.5, then A (8 of 10) and C (4 of 5) are both 4 beans. By the stored numbers it would be D, A, B, C.
    expect(result.rankings.find((r) => r.facet.kind === 'all')?.bean_ids).toEqual(['beanD', 'beanB', 'beanA', 'beanC']);
    expect(result.rankings.find((r) => r.facet.kind === 'method')?.bean_ids).toEqual(['beanD', 'beanB', 'beanA', 'beanC']);
  });

  it('the top group does not split a tie between a v5 and a v6 score', () => {
    const ratings: Stored[] = [...v6(5, 5, 5), ...v5(9, 9), ...v6(4.5, 4.5), ...v5(...Array.from({ length: TOP_MIN_METHOD_RATERS - 7 }, () => 6))];
    const [top] = rebuild(history({ beanA: ratings })).tops;
    // 20 votes, a quarter is 5: three at 20 units are not enough, so the cut is 18 units, which v5 9 and v6 4.5 share: 7 users.
    expect(top).toMatchObject({ cut_overall: 18, raters: 7 });
  });
});

describe('mixed histories agree with the independent oracle', () => {
  /** About half of the brews become v6, each score the v6 half step nearest its half (at least 1), so patterns survive. */
  function mixed(rng: Rng, history: RebuildInput): RebuildInput {
    const beans = (value: number): number => Math.max(1, Math.round(value) / 2);
    return {
      ...history,
      brews: history.brews.map(({ userId, brew: old }) => {
        const { rating } = old.values;
        if (!rng.chance(0.5)) return { userId, brew: old };
        const converted = rating === undefined ? {} : { rating: { ...rating, scores: Object.fromEntries(Object.entries(rating.scores).map(([c, s]) => [c, beans(s)])) as typeof rating.scores } };
        return { userId, brew: { ...old, values: { ...old.values, vocabulary_version: 6, ...converted } } };
      }),
    };
  }

  it.each([
    ['wild', genHistory, 300],
    ['crowd', genCrowd, 100],
    ['top', genTopCrowd, 100],
  ] as const)('%s histories', (_name, generate, count) => {
    for (const seed of seeds(count)) {
      const rng = new Rng(seed);
      const history = mixed(rng, generate(rng));
      expect(rebuild(history), `seed ${String(seed)}`).toEqual(oracle(history));
    }
  });
});
