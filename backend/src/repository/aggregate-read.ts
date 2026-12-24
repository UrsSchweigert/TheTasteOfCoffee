// `readAggregate`: the one function that returns aggregate data (ADR 0035
// point 10, CLAUDE.md invariant 4). A structural test pins that nothing else
// reads aggregate keys.
//
// What it does, in this order:
// 1. reads the one item (`AGG#ALL` or `AGG#METHOD#<method>` of the bean);
// 2. no item, or fewer than MIN_RATERS distinct raters: "not enough raters", and
//    nothing else (no count, no sum, no run day). An absent bean and a bean
//    below the threshold look the same;
// 3. an item older than MAX_AGE_DAYS by the rule of age.ts, or one without
//    `score_units_per_bean` (written before the sums were in quarter beans,
//    M2-T134; never converted by guess): "not available";
// 4. otherwise only derived figures: rounded mean and spread per criterion and
//    shares in whole percent. Never a raw sum, a sum of squares or a weighted
//    count. Each optional part whose own distinct-rater count is below
//    MIN_RATERS is left out and the rest is returned.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { isServable, utcDay } from '../aggregation/age.ts';
import { meanBeanTenths, spreadBeanTenths } from '../aggregation/arithmetic.ts';
import { MIN_RATERS, SCORE_UNITS_PER_BEAN, WEIGHT_DENOMINATOR } from '../aggregation/config.ts';
import { CRITERIA, INTENSITY_DIMENSIONS } from '../aggregation/rebuild/item-builder.ts';
import { STEP_PARAMETER_IDS, methodHasSteps, mostChosenStep, type StepParameterId } from '../aggregation/rebuild/steps.ts';
import type { Criterion, FoundAggregateItem, IntensityDimension } from '../aggregation/rebuild/types.ts';
import type { HistogramParameterId } from '../generated/aggregation.ts';
import { HISTOGRAM_PARAMETER_IDS, HISTOGRAM_PARAMETERS } from '../generated/aggregation.ts';
import type { FlavourNote, IntensityLevel, Method } from '../generated/contract.ts';
import { decodeStoredAggregate, decodeStoredBeanStatus, decodeStoredTop } from './aggregate-schemas.ts';
import { batchGetItems } from './batch-get.ts';
import { moderatedAmong } from './moderation-read.ts';
import { CorruptItemError } from './errors.ts';
import { aggregateAllKey, aggregateMethodKey, aggregateTopKey, beanMetaKey, parseAggregateSortKey, parseBeanPk } from './keys.ts';
import type { Key } from './keys.ts';
import { AggregationArithmeticError } from '../aggregation/arithmetic.ts';

/** Mean and spread of one criterion on the 1 to 5 scale (beans), in tenths of a bean (`38` is 3.8). */
export interface CriterionFigures {
  readonly mean_tenths: number;
  readonly spread_tenths: number;
}

/** Everything a paid route may show of one item. Whole percents are rounded half up and need not add up to 100. */
export interface ServedAggregate {
  /** UTC day of the run the numbers come from (they are up to a day old; the app says so). */
  readonly run_day: string;
  /** Distinct raters, at least MIN_RATERS. */
  readonly raters: number;
  readonly criteria: Readonly<Record<Criterion, CriterionFigures>>;
  /** Share of cups that carry buy-again and said yes. Left out below MIN_RATERS raters of this part. */
  readonly buy_again_yes_percent?: number;
  /** Per dimension (only those with enough raters of their own): share of cups at each level. */
  readonly intensities?: Readonly<Partial<Record<IntensityDimension, Readonly<Partial<Record<IntensityLevel, number>>>>>>;
  /** Share of all counted cups that carry the note. Left out below MIN_RATERS raters of notes. */
  readonly notes?: Readonly<Partial<Record<FlavourNote, number>>>;
  /** Per parameter (only those with enough raters of their own): share of cups in each bucket. */
  readonly histograms?: Readonly<Partial<Record<HistogramParameterId, Readonly<Record<string, number>>>>>;
}

export type AggregateRead =
  /** No item, or fewer than MIN_RATERS distinct raters. Carries nothing. */
  | { readonly kind: 'not_enough_raters' }
  /** The item is older than MAX_AGE_DAYS (or stamped in the future), or has no score unit. Carries nothing. */
  | { readonly kind: 'not_available' }
  | { readonly kind: 'served'; readonly aggregate: ServedAggregate };

/** `100 x part / whole` in whole percent, rounded half up, in BigInt so no product can lose precision. */
function percent(part: number, whole: number): number {
  if (whole <= 0) throw new CorruptItemError('a stored aggregate has an empty denominator');
  return Number((200n * BigInt(part) + BigInt(whole)) / (2n * BigInt(whole)));
}

function sumOf(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Derives what may be served from a decoded item. Pure. */
function serveFrom(item: FoundAggregateItem): ServedAggregate {
  if (item.weight_denominator !== WEIGHT_DENOMINATOR) throw new CorruptItemError('a stored aggregate has another weight denominator');
  if (item.score_units_per_bean !== SCORE_UNITS_PER_BEAN) throw new CorruptItemError('a stored aggregate has another score unit');
  const criteria = {} as Record<Criterion, CriterionFigures>;
  for (const criterion of CRITERIA) {
    const totals = item.criteria[criterion];
    const asTotals = { weightedCount: totals.weighted_count, sum: totals.sum, sumOfSquares: totals.sum_of_squares };
    try {
      criteria[criterion] = { mean_tenths: meanBeanTenths(asTotals), spread_tenths: spreadBeanTenths(asTotals) };
    } catch (error) {
      if (error instanceof AggregationArithmeticError) throw new CorruptItemError('a stored aggregate has inconsistent totals', { cause: error });
      throw error;
    }
  }
  const everyCup = item.criteria.overall.weighted_count;
  const parts = item.raters_by_part;

  let buyAgain: number | undefined;
  const asked = item.buy_again.yes + item.buy_again.no;
  if (parts.buy_again >= MIN_RATERS && asked > 0) buyAgain = percent(item.buy_again.yes, asked);

  const intensities: Partial<Record<IntensityDimension, Partial<Record<IntensityLevel, number>>>> = {};
  for (const dimension of INTENSITY_DIMENSIONS) {
    const levels = item.intensities[dimension];
    if ((parts.intensities[dimension] ?? 0) < MIN_RATERS || levels === undefined) continue;
    const whole = sumOf(Object.values(levels));
    if (whole === 0) continue;
    intensities[dimension] = Object.fromEntries(Object.entries(levels).map(([level, count]) => [level, percent(count, whole)]));
  }

  let notes: Partial<Record<FlavourNote, number>> | undefined;
  if (parts.notes >= MIN_RATERS) {
    notes = Object.fromEntries(Object.entries(item.notes).map(([note, count]) => [note, percent(count, everyCup)]));
  }

  const histograms: Partial<Record<HistogramParameterId, Record<string, number>>> = {};
  for (const parameter of HISTOGRAM_PARAMETER_IDS) {
    const buckets = item.histograms[parameter];
    if ((parts.histograms[parameter] ?? 0) < MIN_RATERS || buckets === undefined) continue;
    const whole = sumOf(Object.values(buckets));
    if (whole === 0) continue;
    histograms[parameter] = Object.fromEntries(Object.entries(buckets).map(([bucket, count]) => [bucket, percent(count, whole)]));
  }

  return {
    run_day: item.run_day,
    raters: item.raters,
    criteria,
    ...(buyAgain === undefined ? {} : { buy_again_yes_percent: buyAgain }),
    ...(Object.keys(intensities).length === 0 ? {} : { intensities }),
    ...(notes === undefined || Object.keys(notes).length === 0 ? {} : { notes }),
    ...(Object.keys(histograms).length === 0 ? {} : { histograms }),
  };
}

/** Decodes a stored aggregate item under `key` and applies the threshold and age rules (steps 2 and 3 of the header). One place for both read shapes. */
function readFromItem(stored: unknown, key: Key, now: Date): AggregateRead {
  if (stored === undefined) return { kind: 'not_enough_raters' };
  const decoded = decodeStoredAggregate(stored);
  const kind = parseAggregateSortKey(key.sk);
  if (
    decoded === undefined ||
    kind === undefined ||
    decoded.pk !== key.pk ||
    decoded.sk !== key.sk ||
    parseBeanPk(key.pk) !== decoded.body.bean_id ||
    decoded.body.kind !== kind.kind ||
    decoded.body.method !== (kind.kind === 'method' ? kind.method : undefined)
  ) {
    throw new CorruptItemError('a stored aggregate does not match its schema or its key');
  }
  const item = decoded.body;
  // The threshold comes first: below it the answer carries nothing, not even the age.
  if (item.raters < MIN_RATERS) return { kind: 'not_enough_raters' };
  if (item.score_units_per_bean === undefined || !isServable(item.run_day, utcDay(now.getTime()))) return { kind: 'not_available' };
  return { kind: 'served', aggregate: serveFrom(item) };
}

/**
 * The aggregate of one bean (all methods) or of one bean and method, behind the
 * MIN_RATERS threshold. `now` is the read time (injected for tests).
 */
export async function readAggregate(client: DynamoDBDocumentClient, table: string, now: Date, beanId: string, method?: Method): Promise<AggregateRead> {
  const key = method === undefined ? aggregateAllKey(beanId) : aggregateMethodKey(beanId, method);
  const result = await client.send(new GetCommand({ TableName: table, Key: key }));
  return readFromItem(result.Item, key, now);
}

/** What `readAggregates` answers for one bean: `no_bean` (not in the catalogue, or rejected, or only a draft), or the answer of `readAggregate`, with the bean's `verified` when it is served. */
export type BeanAggregateRead =
  | { readonly kind: 'no_bean' }
  | { readonly kind: 'not_enough_raters' }
  | { readonly kind: 'not_available' }
  | { readonly kind: 'served'; readonly aggregate: ServedAggregate; readonly verified: boolean };

/** Beans per call: two keys each (the bean item and its all-methods aggregate), so one BatchGetItem of at most 100 keys. */
export const BEANS_PER_BATCH = 50;

/**
 * The batch variant of `readAggregate` for the title screen (ADR 0098): for at most BEANS_PER_BATCH distinct beans, the
 * bean item and its all-methods aggregate in one BatchGetItem (unprocessed keys retried, then an error), and the same rules per
 * bean as `readAggregate`: below MIN_RATERS or no item is `not_enough_raters`, too old or without a score unit is `not_available`,
 * each optional part with its own MIN_RATERS. A bean that is missing, rejected or only a draft is `no_bean` (the caller leaves it out,
 * as GET /beans/{bean_id} answers 404). `served` beans are then checked against the operator's hidden or blocked beans in one more
 * batch, and one that is moderated is `not_available`, as in AggregateRepository.readAggregate. Nothing here reads a user's items.
 */
export async function readAggregates(
  client: DynamoDBDocumentClient,
  table: string,
  now: Date,
  sleep: (ms: number) => Promise<void>,
  beanIds: readonly string[],
): Promise<ReadonlyMap<string, BeanAggregateRead>> {
  const distinct = [...new Set(beanIds)];
  if (distinct.length > BEANS_PER_BATCH) throw new RangeError('a batch read takes at most 50 beans');
  const answers = new Map<string, BeanAggregateRead>();
  if (distinct.length === 0) return answers;
  const beanKeys = new Map(distinct.map((beanId) => [beanId, beanMetaKey(beanId)] as const));
  const aggregateKeys = new Map(distinct.map((beanId) => [beanId, aggregateAllKey(beanId)] as const));
  const found = new Map<string, Record<string, unknown>>();
  for (const item of await batchGetItems({ client, table, sleep }, [...beanKeys.values(), ...aggregateKeys.values()])) {
    found.set(`${String(item.pk)}\u0000${String(item.sk)}`, item);
  }
  const at = (key: Key): Record<string, unknown> | undefined => found.get(`${key.pk}\u0000${key.sk}`);
  const served: string[] = [];
  for (const beanId of distinct) {
    const beanKey = beanKeys.get(beanId);
    const aggregateKey = aggregateKeys.get(beanId);
    if (beanKey === undefined || aggregateKey === undefined) continue;
    const bean = at(beanKey);
    if (bean === undefined) {
      answers.set(beanId, { kind: 'no_bean' });
      continue;
    }
    const status = decodeStoredBeanStatus(bean);
    if (status?.pk !== beanKey.pk || status.sk !== beanKey.sk) throw new CorruptItemError('a stored bean does not match its schema or its key');
    if (status.status === 'rejected' || status.status === 'draft') {
      answers.set(beanId, { kind: 'no_bean' });
      continue;
    }
    const read = readFromItem(at(aggregateKey), aggregateKey, now);
    if (read.kind === 'served') {
      answers.set(beanId, { kind: 'served', aggregate: read.aggregate, verified: status.status === 'verified' });
      served.push(beanId);
    } else {
      answers.set(beanId, read);
    }
  }
  for (const beanId of await moderatedAmong({ client, table, sleep }, served)) answers.set(beanId, { kind: 'not_available' });
  return answers;
}

/** Brews and testers of one bean for the operator's coffee list (ADR 0118 points 2 and 4), with the day of the run. */
export interface RaterCounts {
  readonly testers: number;
  readonly brews: number;
  readonly day: string;
}

/**
 * The counts of the all-methods items of at most BEANS_PER_BATCH beans, for the operator only. A bean has no entry below
 * MIN_RATERS distinct raters (invariant 4), without the item, while the item has no `brews` yet, or when it is too old or
 * has no score unit (the rules of `readAggregate`). Moderation is not applied: the operator also sees a hidden coffee.
 */
export async function readRaterCounts(
  client: DynamoDBDocumentClient,
  table: string,
  now: Date,
  sleep: (ms: number) => Promise<void>,
  beanIds: readonly string[],
): Promise<ReadonlyMap<string, RaterCounts>> {
  const distinct = [...new Set(beanIds)];
  if (distinct.length > BEANS_PER_BATCH) throw new RangeError('a batch read takes at most 50 beans');
  const counts = new Map<string, RaterCounts>();
  if (distinct.length === 0) return counts;
  for (const stored of await batchGetItems({ client, table, sleep }, distinct.map((beanId) => aggregateAllKey(beanId)))) {
    const decoded = decodeStoredAggregate(stored);
    if (decoded?.body.kind !== 'all' || decoded.pk !== aggregateAllKey(decoded.body.bean_id).pk || decoded.sk !== aggregateAllKey(decoded.body.bean_id).sk) {
      throw new CorruptItemError('a stored aggregate does not match its schema or its key');
    }
    const item = decoded.body;
    if (item.raters < MIN_RATERS || item.brews === undefined || item.score_units_per_bean === undefined || !isServable(item.run_day, utcDay(now.getTime()))) continue;
    counts.set(item.bean_id, { testers: item.raters, brews: item.brews, day: item.run_day });
  }
  return counts;
}

/** A range of one parameter in the scaled integer unit of the bucket file. A side that would be an outer edge of the set is absent. */
export interface ServedRange {
  readonly low?: number;
  readonly high?: number;
}

export type TopRead =
  /** No item, fewer than MIN_RATERS raters of the group, or every part withheld. Carries nothing. */
  | { readonly kind: 'not_enough_raters' }
  /** The item is older than MAX_AGE_DAYS. Carries nothing. */
  | { readonly kind: 'not_available' }
  /** At least one part with a range; each part has its own MIN_RATERS. Never a count, a cut score or a bucket id. */
  | {
      readonly kind: 'served';
      readonly ranges: Readonly<Partial<Record<HistogramParameterId, ServedRange>>>;
      /** The most chosen step of a wheel (a machine method only), each with its own MIN_RATERS. */
      readonly steps?: Readonly<Partial<Record<StepParameterId, string>>>;
    };

/**
 * The middle half of one parameter's weighted bucket counts (ADR 0047 point 7):
 * `low` is the `from` edge of the first bucket where the running weight reaches
 * a quarter of the total, `high` the `to` edge of the first where it reaches
 * three quarters; compared as `4 x running >= total` in BigInt. An outer edge of
 * the set is not a value and is left out; no side left means no range.
 */
function middleHalf(parameter: HistogramParameterId, method: Method, counts: Readonly<Record<string, number>>): ServedRange | undefined {
  const set = HISTOGRAM_PARAMETERS[parameter].sets.find((candidate) => candidate.methods.includes(method));
  if (set === undefined) throw new CorruptItemError('a stored top item has a parameter that its method has no buckets for');
  const known = new Set(set.buckets.map((bucket) => bucket.id));
  for (const id of Object.keys(counts)) if (!known.has(id)) throw new CorruptItemError('a stored top item has a bucket of another set');
  const total = BigInt(sumOf(Object.values(counts)));
  if (total === 0n) return undefined;
  const first = set.buckets[0];
  const last = set.buckets[set.buckets.length - 1];
  if (first === undefined || last === undefined) throw new CorruptItemError('a bucket set is empty');
  let running = 0n;
  let low: number | undefined;
  let high: number | undefined;
  for (const bucket of set.buckets) {
    running += BigInt(counts[bucket.id] ?? 0);
    if (low === undefined && 4n * running >= total) low = bucket.from;
    if (high === undefined && 4n * running >= 3n * total) high = bucket.to;
  }
  if (low === undefined || high === undefined) throw new CorruptItemError('a stored top item has an inconsistent total');
  const range: ServedRange = { ...(low === first.from ? {} : { low }), ...(high === last.to ? {} : { high }) };
  return Object.keys(range).length === 0 ? undefined : range;
}

/**
 * The top-scoring quarter of one bean and method (ADR 0047), the second kind of
 * `readAggregate`: it stays in this file with the same threshold and age rules.
 * 1. no item, fewer than MIN_RATERS distinct raters of the group: "not enough
 *    raters" (a tie that swallowed the quarter wrote no item: the same answer);
 * 2. an item older than MAX_AGE_DAYS: "not available";
 * 3. each parameter whose own rater count is at least MIN_RATERS yields a range
 *    from the bucket edges; the others are left out, and with none left the
 *    answer is "not enough raters". Never a count, a rater number or the cut score.
 */
export async function readTopAggregate(client: DynamoDBDocumentClient, table: string, now: Date, beanId: string, method: Method): Promise<TopRead> {
  const key = aggregateTopKey(beanId, method);
  const result = await client.send(new GetCommand({ TableName: table, Key: key }));
  if (result.Item === undefined) return { kind: 'not_enough_raters' };
  const decoded = decodeStoredTop(result.Item);
  const sort = parseAggregateSortKey(key.sk);
  if (decoded === undefined || sort?.kind !== 'top' || sort.method !== method || decoded.pk !== key.pk || decoded.sk !== key.sk || parseBeanPk(key.pk) === undefined) {
    throw new CorruptItemError('a stored top item does not match its schema or its key');
  }
  const item = decoded.body;
  if (item.raters < MIN_RATERS) return { kind: 'not_enough_raters' };
  if (!isServable(item.run_day, utcDay(now.getTime()))) return { kind: 'not_available' };
  if (item.weight_denominator !== WEIGHT_DENOMINATOR) throw new CorruptItemError('a stored top item has another weight denominator');
  const ranges: Partial<Record<HistogramParameterId, ServedRange>> = {};
  for (const parameter of HISTOGRAM_PARAMETER_IDS) {
    const counts = item.histograms[parameter];
    if ((item.raters_by_part.histograms[parameter] ?? 0) < MIN_RATERS || counts === undefined) continue;
    const range = middleHalf(parameter, method, counts);
    if (range !== undefined) ranges[parameter] = range;
  }
  // A wheel's most chosen step (ADR 0071 point 6.3): only a machine method has one, each wheel with its own raters.
  const steps: Partial<Record<StepParameterId, string>> = {};
  for (const parameter of STEP_PARAMETER_IDS) {
    const counts = item.histograms[parameter];
    if (counts === undefined) continue;
    if (!methodHasSteps(parameter, method)) throw new CorruptItemError('a stored top item has a wheel that its method does not take');
    if ((item.raters_by_part.histograms[parameter] ?? 0) < MIN_RATERS) continue;
    let step: string | undefined;
    try {
      step = mostChosenStep(parameter, counts);
    } catch {
      throw new CorruptItemError('a stored top item has a step of another wheel');
    }
    if (step !== undefined) steps[parameter] = step;
  }
  return Object.keys(ranges).length === 0 && Object.keys(steps).length === 0 ? { kind: 'not_enough_raters' } : { kind: 'served', ranges, ...(Object.keys(steps).length === 0 ? {} : { steps }) };
}
