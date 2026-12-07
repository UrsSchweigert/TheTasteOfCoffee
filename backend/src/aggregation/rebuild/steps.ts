// Wheel step counts of the machine methods (ADR 0071 point 6, contracts/README.md,
// "Machine brews, recipe answers and aggregates"). There is no aggregation/v2:
// the two lists are closed and immutable per vocabulary version, so a step's
// bucket id is `<parameter>_<step id>` and its order is its place in the list
// (the vocabulary check keeps the lists ascending by `order`).
//
// Steps are counted next to the gram buckets in the `histograms` map of the
// stored item, under the parameter names `machine_strength` and
// `machine_amount`. They are never mixed with grams: a step bucket id is not in
// any gram set, and only a machine method carries them.
import { HISTOGRAM_PARAMETER_IDS, type HistogramParameterId } from '../../generated/aggregation.ts';
import { MachineAmountSchema, MachineStrengthSchema } from '../../generated/contract.ts';
import type { BrewParameters, Method } from '../../generated/contract.ts';
import { methodRulesFor } from '../../vocabulary/method-rules.ts';

export const STEP_PARAMETER_IDS = ['machine_strength', 'machine_amount'] as const;
export type StepParameterId = (typeof STEP_PARAMETER_IDS)[number];

/** Every parameter an item can hold counts of: the gram parameters of aggregation v1, then the two wheels. */
export type AggregateParameterId = HistogramParameterId | StepParameterId;
export const AGGREGATE_PARAMETER_IDS: readonly AggregateParameterId[] = [...HISTOGRAM_PARAMETER_IDS, ...STEP_PARAMETER_IDS];

/** The step ids of each wheel, smallest `order` first. */
export const STEP_ORDER: Readonly<Record<StepParameterId, readonly string[]>> = {
  machine_strength: MachineStrengthSchema.options,
  machine_amount: MachineAmountSchema.options,
};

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

/** The methods that allow a wheel, from the field rules of the vocabulary that defines it (v7 and later; no list is written here). */
const WHEEL_METHODS: ReadonlyMap<StepParameterId, ReadonlySet<Method>> = new Map(
  STEP_PARAMETER_IDS.map((parameter) => [parameter, new Set(methodRulesFor(7).find((rule) => rule.field === parameter)?.allowedMethods ?? [])]),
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
