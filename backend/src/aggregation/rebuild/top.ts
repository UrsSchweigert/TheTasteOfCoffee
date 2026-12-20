// The top group of a bean and method (ADR 0047, M4-T13): pure. The cups of one
// method item, each with the weight it has there, are sorted by `overall`; the
// cut score is the highest value whose cups at or above it weigh at least a
// quarter of the method's weight; the cups at or above it (ties are never split)
// are bucketed with the same buckets as the method item. Every comparison is on
// exact integers (BigInt, so no product can lose precision); every addition goes
// through the checked arithmetic, so an unsafe integer fails the run.
import type { Method } from '../../generated/contract.ts';
import { addWeight, safeAdd } from '../arithmetic.ts';
import { PERCENT_DENOMINATOR, TOP_MAX_SHARE_PERCENT, TOP_QUARTER_PERCENT, WEIGHT_DENOMINATOR } from '../config.ts';
import { BUCKET_IDS } from './buckets.ts';
import { AGGREGATE_PARAMETER_IDS, type AggregateParameterId } from './steps.ts';
import type { CountedCup } from './item-builder.ts';
import type { TopItem } from './types.ts';

/** What the top group reads of a cup: the user, the overall score and the buckets. */
export type TopCup = Pick<CountedCup, 'userId' | 'buckets'> & { readonly units: { readonly overall: number } };

export interface WeightedCup {
  readonly cup: TopCup;
  /** The weight the cup has in the method item (`L / n`). */
  readonly weight: number;
}

export type TopResult =
  | { readonly kind: 'item'; readonly item: TopItem }
  /** The group weighs more than TOP_MAX_SHARE_PERCENT of the method: nothing separates a top group. */
  | { readonly kind: 'tie' };

/** `part x 100 >= whole x percent`, exact. */
function atLeastPercent(part: bigint, whole: bigint, percent: number): boolean {
  return part * BigInt(PERCENT_DENOMINATOR) >= whole * BigInt(percent);
}

/** The top group of `cups` (every counted cup of one bean and method, in any order), or a tie. `cups` is not empty. */
export function topGroupOf(beanId: string, method: Method, cups: readonly WeightedCup[], runDay: string): TopResult {
  if (cups.length === 0) throw new Error('a method item has no cups');
  let whole = 0;
  const byScore = new Map<number, number>();
  for (const { cup, weight } of cups) {
    whole = addWeight(whole, weight);
    byScore.set(cup.units.overall, addWeight(byScore.get(cup.units.overall) ?? 0, weight));
  }
  // The highest score whose cups at or above it reach a quarter. The lowest score always does (it holds everything).
  let cut = Number.NaN;
  let group = 0;
  for (const score of [...byScore.keys()].sort((a, b) => b - a)) {
    group = safeAdd(group, byScore.get(score) ?? 0, 'top group weight');
    cut = score;
    if (atLeastPercent(BigInt(group), BigInt(whole), TOP_QUARTER_PERCENT)) break;
  }
  if (group > whole || !Number.isInteger(cut)) throw new Error('the top group is not a part of the method');
  // A tie swallowed the quarter when the group weighs more than the allowed share.
  if (BigInt(group) * BigInt(PERCENT_DENOMINATOR) > BigInt(whole) * BigInt(TOP_MAX_SHARE_PERCENT)) return { kind: 'tie' };

  // One user is one vote in the group (ADR 0047 addendum): a user's cups in the group weigh at most L in all. A user whose
  // weights add up to more than L (several days) has each cup scaled by L / total, rounded down per cup, so the total never
  // passes L and the result does not depend on the order of the cups.
  const totalOf = new Map<string, number>();
  for (const { cup, weight } of cups) {
    if (cup.units.overall >= cut) totalOf.set(cup.userId, safeAdd(totalOf.get(cup.userId) ?? 0, weight, 'user weight in the top group'));
  }
  const counts = new Map<string, number>();
  const raters = new Set<string>();
  const ratersByParameter = new Map<AggregateParameterId, Set<string>>();
  for (const { cup, weight } of cups) {
    if (cup.units.overall < cut) continue;
    const total = totalOf.get(cup.userId) ?? 0;
    const capped = total <= WEIGHT_DENOMINATOR ? weight : Number((BigInt(weight) * BigInt(WEIGHT_DENOMINATOR)) / BigInt(total));
    raters.add(cup.userId);
    for (const [parameter, bucket] of cup.buckets) {
      counts.set(bucket, safeAdd(counts.get(bucket) ?? 0, capped, 'top bucket weight'));
      let users = ratersByParameter.get(parameter);
      if (!users) {
        users = new Set();
        ratersByParameter.set(parameter, users);
      }
      users.add(cup.userId);
    }
  }
  const histograms: Partial<Record<AggregateParameterId, Record<string, number>>> = {};
  const histogramRaters: Partial<Record<AggregateParameterId, number>> = {};
  for (const parameter of AGGREGATE_PARAMETER_IDS) {
    const buckets: Record<string, number> = {};
    for (const id of BUCKET_IDS[parameter]) {
      const count = counts.get(id);
      if (count !== undefined) buckets[id] = count;
    }
    if (Object.keys(buckets).length > 0) {
      histograms[parameter] = buckets;
      histogramRaters[parameter] = ratersByParameter.get(parameter)?.size ?? 0;
    }
  }
  return {
    kind: 'item',
    item: {
      bean_id: beanId,
      method,
      run_day: runDay,
      weight_denominator: WEIGHT_DENOMINATOR,
      raters: raters.size,
      histograms,
      raters_by_part: { histograms: histogramRaters },
      cut_overall: cut,
    },
  };
}
