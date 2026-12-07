// The wheel steps of the machine methods in the nightly rebuild (M9-T3, ADR 0071
// point 6): counts keyed `machine_strength_<id>` and `machine_amount_<id>` next
// to the gram buckets of aggregation v1, which do not change.
import { describe, expect, it } from 'vitest';
import { WEIGHT_DENOMINATOR } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import { BUCKET_IDS, bucketsOf } from '../../src/aggregation/rebuild/buckets.ts';
import { mostChosenStep, stepBucketId, stepBucketIds } from '../../src/aggregation/rebuild/steps.ts';
import type { AggregateItem, TopItem } from '../../src/aggregation/rebuild/types.ts';
import type { BrewParameters, MachineStrength, Method } from '../../src/generated/contract.ts';
import { brew, crowd, entry, input, scores as scoreSet, T0 } from './rebuild-fixtures.ts';
import type { Rating } from '../../src/generated/contract.ts';

const L = WEIGHT_DENOMINATOR;

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

/** `n` users, one fully_automatic or pod_machine v7 brew each on bean1; `wheels(u)` gives the parameters of user u. */
function machineCrowd(n: number, method: Method, wheels: (u: number) => Partial<BrewParameters>, overall: (u: number) => number = () => 4) {
  return input(crowd(n, { method, overall, extra: (u) => ({ version: 7, rating: beans(overall(u)), parameters: { method, ...wheels(u) } }) }));
}

/** A rating on the 1 to 5 bean scale of v6 and v7: whole beans, not straight-lined. */
const beans = (overall: number): Rating => ({ scores: scoreSet(overall - 1 || 1, overall, overall, overall - 1 || 1, overall, overall, overall, overall) });

const method = (items: readonly AggregateItem[], id: Method): AggregateItem => must(items.find((i) => i.method === id));

describe('the step buckets of a cup', () => {
  it('lists the step ids of each wheel in the order of the vocabulary list', () => {
    expect(stepBucketIds('machine_strength')).toEqual(['mild', 'medium_mild', 'medium', 'strong', 'extra_strong'].map((s) => `machine_strength_${s}`));
    expect(stepBucketIds('machine_amount')).toEqual(['ristretto', 'espresso', 'coffee', 'long', 'extra_long'].map((s) => `machine_amount_${s}`));
    expect(BUCKET_IDS.machine_strength).toEqual(stepBucketIds('machine_strength'));
  });

  it('a machine cup with both wheels adds to both, after the gram buckets; a pod machine has no gram bucket at all', () => {
    expect(bucketsOf({ method: 'pod_machine', machine_strength: 'strong', machine_amount: 'long' })).toEqual([
      ['machine_strength', 'machine_strength_strong'],
      ['machine_amount', 'machine_amount_long'],
    ]);
  });

  it('a method that takes no wheel never counts one, even if a brew carries the field', () => {
    expect(bucketsOf({ method: 'v60', machine_strength: 'strong' })).toEqual([]);
    expect(bucketsOf({ method: 'espresso', machine_amount: 'coffee' })).toEqual([]);
  });

  it('an old gram brew of fully_automatic keeps its gram buckets and has no step', () => {
    const buckets = bucketsOf({ method: 'fully_automatic', dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 30 });
    expect(buckets.map(([parameter]) => parameter)).toEqual(['ratio', 'water_temp_c', 'brew_time_s']);
  });

  it('a new fully_automatic brew with a temperature adds to the temperature bucket and to the steps (ADR 0071 point 6.1)', () => {
    const buckets = bucketsOf({ method: 'fully_automatic', water_temp_c: 93, machine_strength: 'mild' });
    expect(buckets.map(([parameter]) => parameter)).toEqual(['water_temp_c', 'machine_strength']);
  });
});

describe('mostChosenStep', () => {
  it('is the step with the largest count; a tie goes to the smaller order, whatever the order of the keys', () => {
    const a = stepBucketId('machine_strength', 'strong');
    const b = stepBucketId('machine_strength', 'mild');
    expect(mostChosenStep('machine_strength', { [a]: 3 * L, [b]: 3 * L })).toBe('mild');
    expect(mostChosenStep('machine_strength', { [b]: 3 * L, [a]: 3 * L })).toBe('mild');
    expect(mostChosenStep('machine_strength', { [a]: 3 * L + 1, [b]: 3 * L })).toBe('strong');
  });

  it('is undefined with no count and throws on a bucket of another wheel', () => {
    expect(mostChosenStep('machine_amount', {})).toBeUndefined();
    expect(() => mostChosenStep('machine_amount', { [stepBucketId('machine_strength', 'mild')]: 1 })).toThrow();
  });
});

describe('the nightly rebuild counts the steps', () => {
  it('per bean and method: weighted counts keyed machine_strength_<id> and machine_amount_<id>, and a rater count per wheel (hand computed)', () => {
    const strengths: MachineStrength[] = ['mild', 'mild', 'strong', 'strong', 'strong', 'extra_strong'];
    const result = rebuild(machineCrowd(6, 'fully_automatic', (u) => ({ machine_strength: must(strengths[u - 1]), ...(u <= 4 ? { machine_amount: 'coffee' } : {}) })));
    const item = method(result.aggregates, 'fully_automatic');
    expect(item.histograms.machine_strength).toEqual({ machine_strength_mild: 2 * L, machine_strength_strong: 3 * L, machine_strength_extra_strong: L });
    expect(item.histograms.machine_amount).toEqual({ machine_amount_coffee: 4 * L });
    expect(item.raters_by_part.histograms).toEqual({ machine_strength: 6, machine_amount: 4 });
    // The all-methods item of the bean carries the same counts (the only method).
    expect(must(result.aggregates.find((i) => i.kind === 'all')).histograms.machine_strength).toEqual(item.histograms.machine_strength);
    // No gram bucket: new machine brews carry no grams.
    expect(item.histograms.ratio).toBeUndefined();
  });

  it('steps of two methods stay in their own method item; the pod machine and the fully automatic do not mix', () => {
    const a = crowd(5, { method: 'pod_machine', extra: () => ({ version: 7, rating: beans(4), parameters: { method: 'pod_machine', machine_strength: 'mild' } }) });
    const b = crowd(5, { method: 'fully_automatic', extra: () => ({ version: 7, rating: beans(4), parameters: { method: 'fully_automatic', machine_strength: 'strong' } }) });
    const renamed = { brews: b.brews.map((x) => ({ ...x, userId: `x${x.userId}` })), shelfEntries: b.shelfEntries.map((x) => ({ ...x, userId: `x${x.userId}` })) };
    const result = rebuild(input({ brews: [...a.brews, ...renamed.brews], shelfEntries: [...a.shelfEntries, ...renamed.shelfEntries] }));
    expect(method(result.aggregates, 'pod_machine').histograms.machine_strength).toEqual({ machine_strength_mild: 5 * L });
    expect(method(result.aggregates, 'fully_automatic').histograms.machine_strength).toEqual({ machine_strength_strong: 5 * L });
    expect(must(result.aggregates.find((i) => i.kind === 'all')).histograms.machine_strength).toEqual({ machine_strength_mild: 5 * L, machine_strength_strong: 5 * L });
  });

  it('old brews are unchanged: fully_automatic gram brews of v6 count in the v1 gram buckets and add no step', () => {
    const result = rebuild(
      input(crowd(5, { method: 'fully_automatic', extra: () => ({ version: 6, rating: beans(4), parameters: { method: 'fully_automatic', dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 30 } }) })),
    );
    const item = method(result.aggregates, 'fully_automatic');
    expect(item.histograms.ratio).toEqual({ ratio_espresso_from_20: 5 * L });
    expect(Object.keys(item.histograms).sort()).toEqual(['brew_time_s', 'ratio', 'water_temp_c']);
    expect(item.raters_by_part.histograms.machine_strength).toBeUndefined();
  });

  it('old gram brews and new wheel brews of one bean count side by side, never mixed', () => {
    const grams = crowd(2, { method: 'fully_automatic', extra: () => ({ version: 6, rating: beans(4), parameters: { method: 'fully_automatic', dose_dg: 180, water_g: 36 } }) });
    const wheels = crowd(3, { method: 'fully_automatic', extra: () => ({ version: 7, rating: beans(4), parameters: { method: 'fully_automatic', machine_strength: 'medium' } }) });
    const moved = { brews: wheels.brews.map((x) => ({ ...x, userId: `w${x.userId}` })), shelfEntries: wheels.shelfEntries.map((x) => ({ ...x, userId: `w${x.userId}` })) };
    const item = method(rebuild(input({ brews: [...grams.brews, ...moved.brews], shelfEntries: [...grams.shelfEntries, ...moved.shelfEntries] })).aggregates, 'fully_automatic');
    expect(item.histograms.ratio).toEqual({ ratio_espresso_from_20: 2 * L });
    expect(item.raters_by_part.histograms).toEqual({ ratio: 2, machine_strength: 3 });
    expect(item.histograms.machine_strength).toEqual({ machine_strength_medium: 3 * L });
  });

  it('a user with several cups on one day weighs one vote in the steps, like the grams', () => {
    const base = crowd(1, { method: 'pod_machine', perUser: 2, extra: (_, i) => ({ version: 7, rating: beans(4), at: T0 + i * 60_000, parameters: { method: 'pod_machine', machine_amount: i === 0 ? 'ristretto' : 'long' } }) });
    const item = method(rebuild(input(base)).aggregates, 'pod_machine');
    expect(item.histograms.machine_amount).toEqual({ machine_amount_ristretto: L / 2, machine_amount_long: L / 2 });
    expect(item.raters_by_part.histograms.machine_amount).toBe(1);
  });

  it('stores no user id in the counts, and is idempotent and independent of the input order', () => {
    const history = machineCrowd(8, 'pod_machine', (u) => ({ machine_strength: u % 2 === 0 ? 'mild' : 'strong', machine_amount: 'coffee' }));
    const first = rebuild(history);
    const second = rebuild({ ...history, brews: [...history.brews].reverse(), shelfEntries: [...history.shelfEntries].reverse() });
    expect(second).toEqual(first);
    expect(JSON.stringify(first.aggregates)).not.toMatch(/"u\d/);
  });

  it('a shelf entry with no wheel brews leaves the item without step keys', () => {
    const item = must(rebuild(input({ shelfEntries: [entry()], brews: [brew({ id: 'a', at: T0, method: 'fully_automatic', version: 7, rating: beans(4), parameters: { method: 'fully_automatic', brew_time_s: 30 } })] })).aggregates.find((i) => i.kind === 'method'));
    expect(Object.keys(item.histograms)).toEqual(['brew_time_s']);
  });
});

describe('the top group counts the steps (ADR 0047, ADR 0071 point 6.3)', () => {
  // Twenty users: six at overall 5 beans (the top group), fourteen at 2. The steps of the other fourteen are not in the group.
  const scores = (u: number): number => (u <= 6 ? 5 : 2);
  const top = (wheels: (u: number) => Partial<BrewParameters>, m: Method = 'fully_automatic'): TopItem => must(rebuild(machineCrowd(20, m, wheels, scores)).tops[0]);

  it('counts only the cups of the group, with a rater count per wheel', () => {
    const item = top((u) => ({ machine_strength: u <= 3 ? 'strong' : u <= 6 ? 'mild' : 'extra_strong', ...(u <= 4 ? { machine_amount: 'long' } : {}) }));
    expect(item.raters).toBe(6);
    expect(item.histograms.machine_strength).toEqual({ machine_strength_mild: 3 * L, machine_strength_strong: 3 * L });
    expect(item.histograms.machine_amount).toEqual({ machine_amount_long: 4 * L });
    expect(item.raters_by_part.histograms).toEqual({ machine_strength: 6, machine_amount: 4 });
  });

  it('a pod machine top item holds steps only', () => {
    const item = top(() => ({ machine_strength: 'medium', machine_amount: 'espresso' }), 'pod_machine');
    expect(Object.keys(item.histograms).sort()).toEqual(['machine_amount', 'machine_strength']);
  });
});
