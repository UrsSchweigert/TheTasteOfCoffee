// Wheel step counts of the machine methods (ADR 0071 point 6, contracts/README.md,
// "Machine brews, recipe answers and aggregates"). There is no aggregation/v2:
// the two lists are closed and immutable per vocabulary version, so a step's
// bucket id is `<parameter>_<step id>` and its order is its place in the list
// (the vocabulary check keeps the lists ascending by `order`).
//
// Steps are counted next to the gram buckets in the `histograms` map of the
// stored item, under the parameter names `machine_strength` and
// `machine_amount`. They are never mixed with grams: a step bucket id is not in
// any gram set, and only a machine method carries them. The `AGG#ALL` item also
// holds the counts (it sums every cup) but nothing reads them there: steps are
// served only per method, from the top item (readTopAggregate).
import { HISTOGRAM_PARAMETER_IDS, type HistogramParameterId } from '../../generated/aggregation.ts';
import type { BrewParameters, Method } from '../../generated/contract.ts';
import { publishedVocabularies } from '../../generated/vocabulary.ts';
import { methodRulesFor } from '../../vocabulary/method-rules.ts';

/** The versions that define the wheels (7 and later) and the newest published version. */
const WHEEL_VERSIONS = Object.keys(publishedVocabularies).map(Number).filter((version) => version >= 7).sort((a, b) => a - b);
const NEWEST_VERSION = WHEEL_VERSIONS[WHEEL_VERSIONS.length - 1];

export const STEP_PARAMETER_IDS = ['machine_strength', 'machine_amount'] as const;
export type StepParameterId = (typeof STEP_PARAMETER_IDS)[number];

/** Every parameter an item can hold counts of: the gram parameters of aggregation v1, then the two wheels. */
export type AggregateParameterId = HistogramParameterId | StepParameterId;
export const AGGREGATE_PARAMETER_IDS: readonly AggregateParameterId[] = [...HISTOGRAM_PARAMETER_IDS, ...STEP_PARAMETER_IDS];

/**
 * The step ids of each wheel, smallest `order` first: the list of the newest
 * published vocabulary, whose generated lists keep the file's `order` (the
 * vocabulary check fails unless a wheel's `order` ascends). Ids of a step never
 * change, so the newest list holds every step an older version stored.
 */
export const STEP_ORDER: Readonly<Record<StepParameterId, readonly string[]>> = Object.fromEntries(
  STEP_PARAMETER_IDS.map((parameter) => {
    const list = NEWEST_VERSION === undefined ? undefined : publishedVocabularies[NEWEST_VERSION]?.lists[parameter];
    if (list === undefined || list.length === 0) throw new Error(`the vocabulary has no ${parameter} list`);
    return [parameter, list];
  }),
) as Record<StepParameterId, readonly string[]>;

export function isStepParameter(parameter: AggregateParameterId): parameter is StepParameterId {
  return (STEP_PARAMETER_IDS as readonly string[]).includes(parameter);
}

/** The stored bucket id of one step. */
export function stepBucketId(parameter: StepParameterId, step: string): string {
  return `${parameter}_${step}`;
}

/** Every bucket id of a wheel, in list order. */
export function stepBucketIds(parameter: StepParameterId): readonly string[] {
  return STEP_ORDER[parameter].map((step) => stepBucketId(parameter, step));
}

/** The methods that allow a wheel: the union over the field rules of every version from 7 on (no list is written here). */
const WHEEL_METHODS: ReadonlyMap<StepParameterId, ReadonlySet<Method>> = new Map(
  STEP_PARAMETER_IDS.map((parameter) => [
    parameter,
    new Set(WHEEL_VERSIONS.flatMap((version) => methodRulesFor(version).find((rule) => rule.field === parameter)?.allowedMethods ?? [])),
  ]),
);

/** True if `method` takes the wheel of `parameter` (a machine method). */
export function methodHasSteps(parameter: StepParameterId, method: Method): boolean {
  return WHEEL_METHODS.get(parameter)?.has(method) ?? false;
}

/** The bucket id of the step a cup chose, or undefined if the cup has no step or its method takes no wheel. */
export function stepBucketOf(parameter: StepParameterId, parameters: BrewParameters): string | undefined {
  const step = parameters[parameter];
  if (step === undefined || !methodHasSteps(parameter, parameters.method)) return undefined;
  return stepBucketId(parameter, step);
}

/**
 * The step with the largest count; a tie goes to the smaller `order` (a fixed
 * rule, so the answer never depends on the order of the cups). `counts` is keyed
 * by bucket id; a key that is no step of the wheel throws. undefined if empty.
 */
export function mostChosenStep(parameter: StepParameterId, counts: Readonly<Record<string, number>>): string | undefined {
  const known = new Set(stepBucketIds(parameter));
  for (const id of Object.keys(counts)) if (!known.has(id)) throw new Error('a step bucket of another wheel');
  let best: string | undefined;
  let bestCount = 0;
  for (const step of STEP_ORDER[parameter]) {
    const count = counts[stepBucketId(parameter, step)] ?? 0;
    if (count > bestCount) {
      best = step;
      bestCount = count;
    }
  }
  return best;
}
