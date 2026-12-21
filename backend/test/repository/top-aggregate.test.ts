// The top item (ADR 0047, M4-T13) in the repository: the write rules of the
// rebuild (changed-only, stamp refresh, deletion, idempotence) and the read
// with its minimum of MIN_RATERS raters per part, its age limit and its ranges.
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import { HISTOGRAM_PARAMETERS } from '../../src/generated/aggregation.ts';
import type { TopItem } from '../../src/aggregation/rebuild/types.ts';
import { AggregateRepository, CorruptItemError, InvalidValuesError, aggregateTopKey } from '../../src/repository/index.ts';
import { ExistingAggregates } from '../../src/repository/existing-aggregates.ts';
import { FakeTable } from './fake-table.ts';
import { BEAN, DAY, OTHER_BEAN, RUN_DAY, RUN_MS, aggItem, runNight, seedCrowd, storedAggregate, storedTop } from './aggregate-fixtures.ts';

const L = 2520;

function repoOf(table: FakeTable, now: () => Date = () => new Date(`${RUN_DAY}T12:00:00Z`)): AggregateRepository {
  return new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve(), now });
}

/** `votes` in whole votes (x L) per bucket id. */
const counts = (votes: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(votes).map(([id, n]) => [id, n * L]));

function topItem(o: { bean?: string; method?: TopItem['method']; raters?: number; runDay?: string; over?: Partial<TopItem> } = {}): TopItem {
  return {
    bean_id: o.bean ?? BEAN,
    method: o.method ?? 'v60',
    run_day: o.runDay ?? RUN_DAY,
    weight_denominator: L,
    raters: o.raters ?? 5,
    histograms: {},
    raters_by_part: { histograms: {} },
    cut_overall: 16,
    ...o.over,
  };
}

function withTop(item: TopItem, now?: () => Date): { repo: AggregateRepository; table: FakeTable } {
  const table = new FakeTable();
  table.put(storedTop(item));
  return { repo: repoOf(table, now), table };
}

/** The filter set of the ratio file (v60): 0-60, 60-80, ..., 250-3001. */
const R = Object.fromEntries(HISTOGRAM_PARAMETERS.ratio.sets.find((s) => s.id === 'filter')?.buckets.map((b) => [b.from, b.id]) ?? []) as Record<number, string>;

describe('readTopRecipes: the minimum of raters', () => {
  const ratio = { ratio: counts({ [R[140] ?? '']: 5, [R[150] ?? '']: 10, [R[160] ?? '']: 5 }) };

  it('one rater short in the group gives nothing, even though the item holds counts', async () => {
    const { repo } = withTop(topItem({ raters: MIN_RATERS - 1, over: { histograms: ratio, raters_by_part: { histograms: { ratio: MIN_RATERS } } } }));
    const read = await repo.readTopRecipes(BEAN, 'v60');
    expect(read).toEqual({ kind: 'not_enough_raters' });
    expect(JSON.stringify(read)).toBe('{"kind":"not_enough_raters"}');
  });

  it.each([MIN_RATERS, MIN_RATERS + 1])('%i raters of the group and of the part give the range', async (raters) => {
    const { repo } = withTop(topItem({ raters, over: { histograms: ratio, raters_by_part: { histograms: { ratio: raters } } } }));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'served', ranges: { ratio: { low: 140, high: 160 } } });
  });

  it('a part one rater short is withheld and the others stay; a part at the minimum is served', async () => {
    const temp = { water_temp_c: counts({ water_temp_c_hot_from_92: 8 }) };
    const { repo } = withTop(topItem({ raters: 9, over: { histograms: { ...ratio, ...temp }, raters_by_part: { histograms: { ratio: MIN_RATERS - 1, water_temp_c: MIN_RATERS } } } }));
    const read = await repo.readTopRecipes(BEAN, 'v60');
    expect(read).toEqual({ kind: 'served', ranges: { water_temp_c: { low: 92, high: 94 } } });
  });

  it('a part with no entry in raters_by_part is withheld', async () => {
    const { repo } = withTop(topItem({ raters: 9, over: { histograms: ratio, raters_by_part: { histograms: {} } } }));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('every part withheld is "not enough raters", with no number', async () => {
    const { repo } = withTop(topItem({ raters: 30, over: { histograms: ratio, raters_by_part: { histograms: { ratio: MIN_RATERS - 1 } } } }));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('no item (never written, or a tie swallowed the quarter) is "not enough raters"', async () => {
    expect(await repoOf(new FakeTable()).readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('reads the item of the asked method and bean only', async () => {
    const { repo } = withTop(topItem({ raters: 9, method: 'v60', over: { histograms: ratio, raters_by_part: { histograms: { ratio: 9 } } } }));
    expect(await repo.readTopRecipes(BEAN, 'chemex')).toEqual({ kind: 'not_enough_raters' });
    expect(await repo.readTopRecipes(OTHER_BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('the answer holds only ranges: no count, cut score or rater number, whatever the item holds', async () => {
    const { repo } = withTop(topItem({ raters: 9, over: { histograms: ratio, raters_by_part: { histograms: { ratio: 9 } }, cut_overall: 18 } }));
    const text = JSON.stringify(await repo.readTopRecipes(BEAN, 'v60'));
    expect(text).toBe('{"kind":"served","ranges":{"ratio":{"low":140,"high":160}}}');
  });
});

describe('readTopRecipes: ranges from bucket edges (hand computed)', () => {
  const serve = async (parameter: 'ratio' | 'water_temp_c' | 'grind_normalised' | 'brew_time_s', votes: Record<string, number>): Promise<unknown> => {
    const { repo } = withTop(topItem({ raters: 9, over: { histograms: { [parameter]: counts(votes) }, raters_by_part: { histograms: { [parameter]: 9 } } } }));
    const read = await repo.readTopRecipes(BEAN, 'v60');
    return read.kind === 'served' ? read.ranges : 'withheld';
  };

  it('low is the from edge of the first bucket whose running weight reaches a quarter, high the to edge of the first that reaches three quarters', async () => {
    // 2 + 4 + 8 + 4 + 2 = 20 votes: a quarter is 5 (running 2, 6: bucket 140), three quarters is 15 (14, 18: bucket 160).
    expect(await serve('ratio', { [R[120] ?? '']: 2, [R[140] ?? '']: 4, [R[150] ?? '']: 8, [R[160] ?? '']: 4, [R[170] ?? '']: 2 })).toEqual({ ratio: { low: 140, high: 170 } });
  });

  it('is exact at a quarter: running 5 of 20 reaches it in that bucket (4 x 5 = 20), 4 of 20 does not', async () => {
    expect(await serve('ratio', { [R[140] ?? '']: 5, [R[150] ?? '']: 15 })).toEqual({ ratio: { low: 140, high: 160 } });
    expect(await serve('ratio', { [R[140] ?? '']: 4, [R[150] ?? '']: 16 })).toEqual({ ratio: { low: 150, high: 160 } });
  });

  it('is exact at three quarters: running 15 of 20 reaches it in that bucket, 14 of 20 does not', async () => {
    expect(await serve('ratio', { [R[140] ?? '']: 15, [R[150] ?? '']: 5 })).toEqual({ ratio: { low: 140, high: 150 } });
    expect(await serve('ratio', { [R[140] ?? '']: 14, [R[150] ?? '']: 6 })).toEqual({ ratio: { low: 140, high: 160 } });
  });

  it('weights are not counted as cups: the totals are weighted sums, so L/2 and L/3 weights add exactly', async () => {
    const { repo } = withTop(
      topItem({ raters: 9, over: { histograms: { ratio: { [R[140] ?? '']: L / 2 + L / 3 + L / 6, [R[150] ?? '']: 3 * L } }, raters_by_part: { histograms: { ratio: 9 } } } }),
    );
    // 140: 1 vote, 150: 3 votes, total 4: a quarter is 1 vote (reached in bucket 140), three quarters is 3 (reached in 150).
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'served', ranges: { ratio: { low: 140, high: 160 } } });
  });

  it('leaves out a side that is an outer edge of the set: the lowest ratio bucket has no low, the highest no high', async () => {
    expect(await serve('ratio', { [R[0] ?? '']: 20 })).toEqual({ ratio: { high: 60 } });
    expect(await serve('ratio', { [R[250] ?? '']: 20 })).toEqual({ ratio: { low: 250 } });
  });

  it('omits the part when both sides are outer edges', async () => {
    // 10 votes in the lowest bucket and 10 in the highest: low is the outer 0 and high is the outer 3001, so nothing is left to serve.
    expect(await serve('ratio', { [R[0] ?? '']: 10, [R[250] ?? '']: 10 })).toBe('withheld');
  });

  it('serves each of the four parameters in the unit of the bucket file', async () => {
    const { repo } = withTop(
      topItem({
        raters: 9,
        over: {
          histograms: {
            ratio: counts({ [R[150] ?? '']: 10 }),
            water_temp_c: counts({ water_temp_c_hot_from_92: 10 }),
            grind_normalised: counts({ grind_normalised_all_from_10: 10 }),
            brew_time_s: counts({ brew_time_s_filter_from_150: 10 }),
          },
          raters_by_part: { histograms: { ratio: 9, water_temp_c: 9, grind_normalised: 9, brew_time_s: 9 } },
        },
      }),
    );
    const read = await repo.readTopRecipes(BEAN, 'v60');
    expect(read).toEqual({ kind: 'served', ranges: { ratio: { low: 150, high: 160 }, water_temp_c: { low: 92, high: 94 }, grind_normalised: { low: 10, high: 12 }, brew_time_s: { low: 150, high: 180 } } });
  });
});

describe('readTopRecipes: the outer edge of every set is never served (ADR 0047 point 7)', () => {
  // The outer edges of the bucket file, which are also the schema bounds of low and high.
  const OUTER = { ratio: [0, 3001], grind_normalised: [2, 21], water_temp_c: [80, 101], brew_time_s: [1, 172_801] } as const;

  const sets = (['ratio', 'grind_normalised', 'water_temp_c', 'brew_time_s'] as const).flatMap((parameter) =>
    HISTOGRAM_PARAMETERS[parameter].sets.map((set) => ({ parameter, set })),
  );

  it('every parameter has the outer edges the contract names, in every one of its sets', () => {
    expect(sets.length).toBe(9);
    for (const { parameter, set } of sets) {
      expect(set.buckets[0]?.from, `${parameter} ${set.id}`).toBe(OUTER[parameter][0]);
      expect(set.buckets[set.buckets.length - 1]?.to, `${parameter} ${set.id}`).toBe(OUTER[parameter][1]);
    }
  });

  const serve = async (parameter: (typeof sets)[number]['parameter'], method: TopItem['method'], votes: Record<string, number>) => {
    const { repo } = withTop(topItem({ method, raters: 9, over: { histograms: { [parameter]: counts(votes) }, raters_by_part: { histograms: { [parameter]: 9 } } } }));
    const read = await repo.readTopRecipes(BEAN, method);
    return read.kind === 'served' ? read.ranges : 'withheld';
  };

  it.each(sets.map(({ parameter, set }) => [`${parameter} ${set.id}`, parameter, set] as const))('%s: all weight in the first bucket has no low, all in the last has no high, both ends is withheld', async (_name, parameter, set) => {
    const first = set.buckets[0];
    const last = set.buckets[set.buckets.length - 1];
    const method = set.methods[0];
    if (first === undefined || last === undefined || method === undefined) throw new Error('empty set');
    expect(await serve(parameter, method, { [first.id]: 20 })).toEqual({ [parameter]: { high: first.to } });
    expect(await serve(parameter, method, { [last.id]: 20 })).toEqual({ [parameter]: { low: last.from } });
    expect(await serve(parameter, method, { [first.id]: 10, [last.id]: 10 })).toBe('withheld');
    // Served edges are never the outer ones, whatever the counts.
    const middle = set.buckets[1];
    if (middle !== undefined) {
      const range = await serve(parameter, method, { [first.id]: 3, [middle.id]: 14, [last.id]: 3 });
      expect(range).toEqual({ [parameter]: { low: middle.from, high: middle.to } });
    }
  });
});

describe('readTopRecipes: age and corrupt items', () => {
  const item = (runDay: string): TopItem => topItem({ runDay, raters: 9, over: { histograms: { ratio: counts({ [R[150] ?? '']: 10 }) }, raters_by_part: { histograms: { ratio: 9 } } } });
  const at = (day: string, time = '12:00:00Z') => () => new Date(`${day}T${time}`);

  it('serves on stamp day D to D+3 and gives "not available" from D+4', async () => {
    for (let age = 0; age <= MAX_AGE_DAYS; age += 1) {
      const { repo } = withTop(item(RUN_DAY), at(new Date(RUN_MS + age * DAY).toISOString().slice(0, 10)));
      expect((await repo.readTopRecipes(BEAN, 'v60')).kind, `age ${String(age)}`).toBe('served');
    }
    const { repo } = withTop(item(RUN_DAY), at(new Date(RUN_MS + (MAX_AGE_DAYS + 1) * DAY).toISOString().slice(0, 10)));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_available' });
  });

  it('a stale item below MIN_RATERS raters is "not enough raters": the threshold comes first', async () => {
    const { repo } = withTop(topItem({ runDay: RUN_DAY, raters: MIN_RATERS - 1 }), at('2026-12-31'));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('a stamp from the future is not available', async () => {
    const { repo } = withTop(item('2026-11-28'), at(RUN_DAY));
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_available' });
  });

  it('a bucket of another set is corrupt (500), not a guess', async () => {
    const { repo } = withTop(topItem({ raters: 9, over: { histograms: { ratio: counts({ [HISTOGRAM_PARAMETERS.ratio.sets[0]?.buckets[1]?.id ?? '']: 10 }) }, raters_by_part: { histograms: { ratio: 9 } } } }));
    await expect(repo.readTopRecipes(BEAN, 'v60')).rejects.toThrow(CorruptItemError);
  });

  it('a parameter the method has no set for is corrupt', async () => {
    const { repo } = withTop(topItem({ method: 'cold_brew', raters: 9, over: { histograms: { water_temp_c: counts({ water_temp_c_hot_from_92: 10 }) }, raters_by_part: { histograms: { water_temp_c: 9 } } } }));
    await expect(repo.readTopRecipes(BEAN, 'cold_brew')).rejects.toThrow(CorruptItemError);
  });

  it('another weight denominator, an item that does not decode and an unknown attribute are corrupt', async () => {
    await expect(withTop(topItem({ raters: 9, over: { weight_denominator: 100 } })).repo.readTopRecipes(BEAN, 'v60')).rejects.toThrow(CorruptItemError);
    const table = new FakeTable();
    table.put({ ...aggregateTopKey(BEAN, 'v60'), type: 'AGGREGATE', raters: 9 });
    await expect(repoOf(table).readTopRecipes(BEAN, 'v60')).rejects.toThrow(CorruptItemError);
    table.put({ ...storedTop(topItem({ raters: 9 })), user_id: 'x' });
    await expect(repoOf(table).readTopRecipes(BEAN, 'v60')).rejects.toThrow(CorruptItemError);
  });

  it('refuses a bad bean id or method before any request', async () => {
    const table = new FakeTable();
    await expect(repoOf(table).readTopRecipes('nope', 'v60')).rejects.toThrow();
    expect(table.getCalls).toBe(0);
  });
});

describe('the nightly write of top items', () => {
  const next = (tops: readonly TopItem[]) => ({ aggregates: [], rankings: [], tops });
  const full = (over: Partial<TopItem> = {}): TopItem => topItem({ raters: 9, over: { histograms: { ratio: counts({ [R[150] ?? '']: 10 }) }, raters_by_part: { histograms: { ratio: 9 }, }, ...over } });

  it('puts a new top item under AGG#TOP#<method> and nothing else of it is a key', async () => {
    const table = new FakeTable();
    const report = await repoOf(table).replaceAggregates(next([full()]), ExistingAggregates.empty(), RUN_DAY);
    expect(report.written).toBe(1);
    expect(table.keys('BEAN#')).toEqual([`BEAN#${BEAN} | AGG#TOP#v60`]);
    const stored = table.items.get(`BEAN#${BEAN}\u0000AGG#TOP#v60`);
    expect(Object.keys(stored ?? {}).sort()).toEqual(['cut_overall', 'histograms', 'pk', 'raters', 'raters_by_part', 'run_day', 'sk', 'type', 'weight_denominator']);
  });

  it('an unchanged item is not written again, a changed one is, and a stamp 2 days behind is refreshed', async () => {
    const table = new FakeTable();
    const repo = repoOf(table);
    await repo.replaceAggregates(next([full()]), ExistingAggregates.empty(), RUN_DAY);
    const again = async (item: TopItem): Promise<number> => (await repo.replaceAggregates(next([item]), (await repo.scanForRebuild()).existing, item.run_day)).written;
    expect(await again(full())).toBe(0);
    // One and two days later with the same numbers: not rewritten at 1 day behind, rewritten at 2 (the stamp refresh).
    expect(await again(full({ run_day: '2026-11-28' }))).toBe(0);
    expect(await again(full({ run_day: '2026-11-29' }))).toBe(1);
    expect(await again(full({ run_day: '2026-11-29' }))).toBe(0);
    // Other numbers on the same day: rewritten.
    expect(await again(full({ run_day: '2026-11-29', raters: 10 }))).toBe(1);
  });

  it('deletes a top item the new set no longer has, and nothing else', async () => {
    const table = new FakeTable();
    seedCrowd(table, MIN_RATERS - 1);
    table.put(storedTop(full()));
    table.put(storedAggregate(aggItem()));
    const repo = repoOf(table);
    const report = await repo.replaceAggregates({ aggregates: [aggItem()], rankings: [], tops: [] }, (await repo.scanForRebuild()).existing, RUN_DAY);
    expect(report.deleted).toBe(1);
    expect(table.keys('BEAN#').some((k) => k.includes('AGG#TOP#'))).toBe(false);
    expect(table.keys('BEAN#').some((k) => k.includes('AGG#ALL'))).toBe(true);
    expect(table.keys('BEAN#').some((k) => k.includes('META'))).toBe(true);
  });

  it('a stored top item that does not decode is found, rewritten when the new set has it and deleted when not', async () => {
    const table = new FakeTable();
    table.put({ ...aggregateTopKey(BEAN, 'v60'), type: 'AGGREGATE', junk: true });
    const repo = repoOf(table);
    const scan = await repo.scanForRebuild();
    expect(scan.existing.topCount).toBe(1);
    expect(scan.existing.aggregateCount).toBe(0);
    expect((await repo.replaceAggregates(next([full()]), scan.existing, RUN_DAY)).written).toBe(1);
    const scan2 = await repo.scanForRebuild();
    expect((await repo.replaceAggregates(next([]), scan2.existing, RUN_DAY)).deleted).toBe(1);
  });

  it('refuses an item with another run day, a repeated item or an item off the schema before any write', async () => {
    const table = new FakeTable();
    const repo = repoOf(table);
    await expect(repo.replaceAggregates(next([full({ run_day: '2026-11-01' })]), ExistingAggregates.empty(), RUN_DAY)).rejects.toThrow(InvalidValuesError);
    await expect(repo.replaceAggregates(next([full(), full()]), ExistingAggregates.empty(), RUN_DAY)).rejects.toThrow(InvalidValuesError);
    await expect(repo.replaceAggregates(next([full({ histograms: { ratio: { ratio_filter_x: 1 } } })]), ExistingAggregates.empty(), RUN_DAY)).rejects.toThrow(InvalidValuesError);
    expect(table.batchCalls).toBe(0);
  });
});

describe('end to end: scan, rebuild, write, read', () => {
  const crowd = (table: FakeTable, users = 24): void => { seedCrowd(table, users, { overall: (n) => 2 + (n % 9) }); };

  it('24 raters: one top item is written, the second run on the same day writes nothing, and the read serves ranges', async () => {
    const table = new FakeTable();
    crowd(table);
    const repo = repoOf(table);
    const first = await runNight(repo);
    expect(first.result.tops).toHaveLength(1);
    expect(table.keys('BEAN#').filter((k) => k.includes('AGG#TOP#'))).toEqual([`BEAN#${BEAN} | AGG#TOP#v60`]);
    const snapshot = JSON.stringify([...table.items.entries()].sort());
    const writes = table.writes.length;
    const second = await runNight(repo, RUN_MS + 3_600_000);
    expect(second).toMatchObject({ written: 0, deleted: 0 });
    expect(table.writes.length).toBe(writes);
    expect(JSON.stringify([...table.items.entries()].sort())).toBe(snapshot);
    const read = await repo.readTopRecipes(BEAN, 'v60');
    expect(read.kind).toBe('served');
  });

  it('19 raters: no top item, and the read gives "not enough raters"', async () => {
    const table = new FakeTable();
    crowd(table, 19);
    const repo = repoOf(table);
    await runNight(repo);
    expect(table.keys('BEAN#').some((k) => k.includes('AGG#TOP#'))).toBe(false);
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });

  it('a method that falls below 20 raters loses its item at the next successful run', async () => {
    const table = new FakeTable();
    crowd(table, 20);
    const repo = repoOf(table);
    await runNight(repo);
    expect(table.keys('BEAN#').some((k) => k.includes('AGG#TOP#'))).toBe(true);
    const profile = [...table.items.values()].find((i) => i.sk === 'PROFILE');
    if (profile === undefined) throw new Error('no profile');
    table.put({ ...profile, values: { locale: 'en', consent: { contribute_to_aggregates: false } } });
    const night = await runNight(repo);
    expect(night.deleted).toBeGreaterThan(0);
    expect(table.keys('BEAN#').some((k) => k.includes('AGG#TOP#'))).toBe(false);
  });

  it('a failed scan writes nothing', async () => {
    const table = new FakeTable();
    crowd(table);
    const repo = repoOf(table);
    await runNight(repo);
    const writes = table.writes.length;
    table.failScanOnCall = table.scanCalls + 1;
    await expect(runNight(repo, RUN_MS + DAY)).rejects.toThrow();
    expect(table.writes.length).toBe(writes);
  });
});

describe('readTopRecipes: the wheel steps of a machine method (M9-T3, ADR 0071 point 6.3)', () => {
  const strength = counts({ machine_strength_mild: 2, machine_strength_strong: 2, machine_strength_extra_strong: 1 });
  const amount = counts({ machine_amount_ristretto: 1, machine_amount_long: 4 });
  const item = (raters: number, parts: { strength?: number; amount?: number }, method: TopItem['method'] = 'pod_machine'): TopItem =>
    topItem({
      method,
      raters,
      over: {
        histograms: { machine_strength: strength, machine_amount: amount },
        raters_by_part: { histograms: { ...(parts.strength === undefined ? {} : { machine_strength: parts.strength }), ...(parts.amount === undefined ? {} : { machine_amount: parts.amount }) } },
      },
    });

  it('0 raters (no item) give nothing', async () => {
    expect(await repoOf(new FakeTable()).readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'not_enough_raters' });
  });

  it('one rater short in the group gives nothing, even though both wheels claim the minimum', async () => {
    const { repo } = withTop(item(MIN_RATERS - 1, { strength: MIN_RATERS, amount: MIN_RATERS }));
    expect(await repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'not_enough_raters' });
  });

  it.each([MIN_RATERS, MIN_RATERS + 1])('%i raters of each wheel give the most chosen step of each; a tie goes to the smaller order (mild before strong)', async (raters) => {
    const { repo } = withTop(item(raters, { strength: raters, amount: raters }));
    expect(await repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'served', ranges: {}, steps: { machine_strength: 'mild', machine_amount: 'long' } });
  });

  it('a wheel one rater short is absent and the other stays; both below the minimum is not enough raters', async () => {
    expect(await withTop(item(9, { strength: MIN_RATERS - 1, amount: MIN_RATERS })).repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'served', ranges: {}, steps: { machine_amount: 'long' } });
    expect(await withTop(item(9, { strength: MIN_RATERS, amount: MIN_RATERS - 1 })).repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'served', ranges: {}, steps: { machine_strength: 'mild' } });
    expect(await withTop(item(9, { strength: MIN_RATERS - 1, amount: MIN_RATERS - 1 })).repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'not_enough_raters' });
    expect(await withTop(item(9, {})).repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'not_enough_raters' });
  });

  it('a fully_automatic item with old gram cups answers its gram parts next to the steps', async () => {
    const table = new FakeTable();
    table.put(
      storedTop(
        topItem({
          method: 'fully_automatic',
          raters: 9,
          over: {
            histograms: { water_temp_c: counts({ water_temp_c_hot_from_92: 8 }), machine_strength: strength },
            raters_by_part: { histograms: { water_temp_c: MIN_RATERS, machine_strength: MIN_RATERS } },
          },
        }),
      ),
    );
    expect(await repoOf(table).readTopRecipes(BEAN, 'fully_automatic')).toEqual({ kind: 'served', ranges: { water_temp_c: { low: 92, high: 94 } }, steps: { machine_strength: 'mild' } });
  });

  it('a method that is not a machine method never carries a step: an item that has one is corrupt, nothing is served', async () => {
    const { repo } = withTop(item(9, { strength: 9, amount: 9 }, 'v60'));
    await expect(repo.readTopRecipes(BEAN, 'v60')).rejects.toBeInstanceOf(CorruptItemError);
  });

  it('a step of the other wheel under a wheel is corrupt', async () => {
    const wrong = topItem({ method: 'pod_machine', raters: 9, over: { histograms: { machine_strength: counts({ machine_amount_long: 5 }) }, raters_by_part: { histograms: { machine_strength: 5 } } } });
    await expect(withTop(wrong).repo.readTopRecipes(BEAN, 'pod_machine')).rejects.toBeInstanceOf(CorruptItemError);
  });
});
