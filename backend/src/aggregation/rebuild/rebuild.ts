// The rebuild core (ADR 0035, M3-T5): pure. It turns the scanned data into the
// complete desired set of aggregate and ranking items plus the run's counts.
// No I/O, no clock (the run time is a parameter), no randomness, no reading of
// contracts/reference (ADR 0034). Same input in any order gives the same output.
//
// Steps: decode at one boundary (timestamps, scores converted to quarter beans, bag grams), judge
// every brew (M3-T4), weigh the counted cups (L / n per group, exact integers),
// add them to the bean and bean-and-method items, then rank.
import { REASON_IDS, type ReasonId } from '../../generated/aggregation.ts';
import { ORIGIN_COUNTRY, BAG_SIZE_GRAMS } from '../../generated/vocabulary-facts.ts';
import { OriginSchema, TimestampSchema } from '../../generated/contract.ts';
import type { Bean, Brew, Method, PriceBand, ShelfEntry } from '../../generated/contract.ts';
import { utcDay } from '../age.ts';
import { MIN_RATERS, TOP_MIN_METHOD_RATERS } from '../config.ts';
import { weightOf } from '../arithmetic.ts';
import { scoreUnitsOf, type ScoreUnits } from '../score.ts';
import { judgeBrews } from '../plausibility/judge.ts';
import type { PlausibilityBrew, PlausibilityShelfEntry } from '../plausibility/types.ts';
import { bucketsOf } from './buckets.ts';
import { INTENSITY_DIMENSIONS, ItemBuilder, type CountedCup } from './item-builder.ts';
import { topGroupOf, type WeightedCup } from './top.ts';
import { RebuildInputError, type AggregateItem, type RankFacet, type RankingItem, type RebuildInput, type RebuildResult, type TopItem } from './types.ts';

const SEPARATOR = '\u0000';
const key = (...parts: readonly string[]): string => parts.join(SEPARATOR);

/** Attribute ids that name no value: they get no ranking (ADR 0035 point 14). The catch-all ids of NON_PARENT_IDS in contracts/lib/vocabulary.mjs (a .mjs the typed backend does not import); a test pins that they agree. Origins that name no place are already left out of ORIGIN_COUNTRY. */
const UNRANKED_ATTRIBUTES: ReadonlySet<string> = new Set(['other', 'unknown']);

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// ---- boundary: decode once ----

/** `brewed_at` as epoch milliseconds, decoded through the contract schema. A value that does not decode fails the run. */
function decodeTimestamp(value: string): number {
  const parsed = TimestampSchema.safeParse(value);
  const ms = parsed.success ? Date.parse(parsed.data) : Number.NaN;
  if (!Number.isFinite(ms)) throw new RebuildInputError('a brew has a timestamp that does not decode');
  return ms;
}

/** The bag size in grams from the shelf entry's own vocabulary version; unknown means not judged by rule 6. */
function bagGramsOf(entry: ShelfEntry): number | undefined {
  const { vocabulary_version: version, bag_size: size } = entry.values;
  return size === undefined ? undefined : BAG_SIZE_GRAMS[version]?.[size];
}

interface Decoded {
  readonly userId: string;
  readonly brew: Brew;
  readonly brewedAtMs: number;
  /** The scores converted to quarter beans: what the rules judge and the sums add. The stored brew keeps its own. */
  readonly units: ScoreUnits | undefined;
}

// ---- ranking ----

interface Candidate {
  readonly beanId: string;
  readonly sum: number;
  readonly weightedCount: number;
}

/** Higher mean of `overall` first, compared exactly by cross-multiplication in BigInt; ties by bean id. */
function compareCandidates(a: Candidate, b: Candidate): number {
  const left = BigInt(a.sum) * BigInt(b.weightedCount);
  const right = BigInt(b.sum) * BigInt(a.weightedCount);
  if (left !== right) return left > right ? -1 : 1;
  return compareText(a.beanId, b.beanId);
}

const facetKey = (facet: RankFacet): string => ('value' in facet ? `${facet.kind}/${facet.value}` : facet.kind);

class Rankings {
  readonly #lists = new Map<string, { facet: RankFacet; candidates: Candidate[] }>();

  /** A bean takes part in a facet only with at least the minimum distinct raters in that facet's own count. */
  offer(facet: RankFacet, beanId: string, builder: ItemBuilder): void {
    if (builder.raters < MIN_RATERS) return;
    const { sum, weightedCount } = builder.totals('overall');
    const id = facetKey(facet);
    let list = this.#lists.get(id);
    if (!list) {
      list = { facet, candidates: [] };
      this.#lists.set(id, list);
    }
    list.candidates.push({ beanId, sum, weightedCount });
  }

  items(runDay: string): RankingItem[] {
    return [...this.#lists.entries()]
      .sort(([a], [b]) => compareText(a, b))
      .map(([, { facet, candidates }]) => ({ facet, run_day: runDay, bean_ids: candidates.sort(compareCandidates).map((c) => c.beanId) }));
  }
}

/** Verified beans only: the operator's attributes place a bean in the process, roast level and origin lists. */
function attributeFacets(bean: Bean | undefined): RankFacet[] {
  if (!bean?.verified) return [];
  const { process, roast_level: roast, origin } = bean.operator_attributes;
  const facets: RankFacet[] = [];
  if (process !== undefined && !UNRANKED_ATTRIBUTES.has(process)) facets.push({ kind: 'process', value: process });
  if (roast !== undefined && !UNRANKED_ATTRIBUTES.has(roast)) facets.push({ kind: 'roast_level', value: roast });
  if (origin !== undefined) {
    const country = ORIGIN_COUNTRY[bean.vocabulary_version]?.[origin];
    if (country !== undefined) facets.push({ kind: 'origin', value: OriginSchema.parse(country) });
  }
  return facets;
}

// ---- the rebuild ----

/** Everything of one user the rebuild needs: the user's own brews and shelf entries, and the consent from the profile (absent: no profile, no consent). */
export interface RebuildUser {
  readonly userId: string;
  readonly brews: readonly Brew[];
  readonly shelfEntries: readonly ShelfEntry[];
  readonly consent: boolean | undefined;
}

interface MethodBuilder {
  readonly beanId: string;
  readonly method: Method;
  readonly builder: ItemBuilder;
  /** One small record per counted cup, kept only for the top group, which needs every cup of the method at once. */
  readonly cups: WeightedCup[];
}

/**
 * The rebuild as an accumulator (M19-T23): every rule, weight and group size
 * depends on one user's brews only, so a user is judged and weighed as soon as
 * their partition has been read, and only the per-bean builders stay in memory.
 * `rebuild` below is the same thing on a complete input. The result does not
 * depend on the order in which users are added.
 */
export class Rebuilder {
  readonly #runTimeMs: number;
  readonly #runDay: string;
  readonly #allBuilders = new Map<string, ItemBuilder>();
  readonly #methodBuilders = new Map<string, MethodBuilder>();
  readonly #bandBuilders = new Map<string, { beanId: string; band: PriceBand; builder: ItemBuilder }>();
  readonly #users = new Set<string>();
  readonly #added = new Set<string>();
  readonly #reasons = Object.fromEntries(REASON_IDS.map((id) => [id, 0])) as Record<ReasonId, number>;
  #brewsSeen = 0;
  #brewsCounted = 0;
  #brewsOrphaned = 0;

  public constructor(runTimeMs: number) {
    if (!Number.isFinite(runTimeMs)) throw new RebuildInputError('the run time is not a number');
    this.#runTimeMs = runTimeMs;
    this.#runDay = utcDay(runTimeMs);
  }

  /** Judges, weighs and adds one user. A user must be added once, with every item of the partition. */
  public addUser(user: RebuildUser): void {
    const { userId } = user;
    // One user is one partition: added twice, the halves would each be judged alone.
    if (this.#added.has(userId)) throw new RebuildInputError('a user was added twice');
    this.#added.add(userId);
    const decoded: Decoded[] = user.brews.map((brew) => ({
      userId,
      brew,
      brewedAtMs: decodeTimestamp(brew.values.brewed_at),
      // Converting first checks every score against the scale of the brew's own version.
      units: brew.values.rating === undefined ? undefined : scoreUnitsOf(brew.values.rating.scores, brew.values.vocabulary_version),
    }));
    if (decoded.length > 0) this.#users.add(userId);

    const shelfById = new Map<string, ShelfEntry>();
    const plausibilityEntries: PlausibilityShelfEntry[] = user.shelfEntries.map((entry) => {
      shelfById.set(entry.shelf_entry_id, entry);
      return {
        userId,
        shelfEntryId: entry.shelf_entry_id,
        beanId: entry.values.bean_id,
        roastDate: entry.values.roast_date,
        bagGrams: bagGramsOf(entry),
      };
    });
    const plausibilityBrews: PlausibilityBrew[] = decoded.map(({ brew, brewedAtMs, units }) => ({
      userId,
      brewId: brew.brew_id,
      shelfEntryId: brew.values.shelf_entry_id,
      brewedAtMs,
      doseDg: brew.values.parameters.dose_dg,
      scores: units,
    }));

    const consentByUser = new Map<string, boolean>(user.consent === undefined ? [] : [[userId, user.consent]]);
    const { verdicts, orphanBrews } = judgeBrews(plausibilityBrews, plausibilityEntries, consentByUser, this.#runTimeMs);

    const verdictOf = new Map<string, string>();
    for (const { brewId, verdict } of verdicts) {
      verdictOf.set(brewId, verdict);
      if (verdict !== 'counted') this.#reasons[verdict] += 1;
    }

    const cups: CountedCup[] = [];
    for (const item of decoded) {
      if (verdictOf.get(item.brew.brew_id) !== 'counted') continue;
      const entry = shelfById.get(item.brew.values.shelf_entry_id);
      const { units } = item;
      if (!entry || !units) throw new RebuildInputError('a counted brew has no shelf entry or no scores');
      const { rating, parameters } = item.brew.values;
      cups.push({
        userId,
        beanId: entry.values.bean_id,
        method: parameters.method,
        day: utcDay(item.brewedAtMs),
        priceBand: entry.values.price_band,
        units,
        intensities: Object.fromEntries(INTENSITY_DIMENSIONS.flatMap((d) => (rating?.intensities?.[d] === undefined ? [] : [[d, rating.intensities[d]]]))),
        notes: rating?.flavour_notes ?? [],
        buyAgain: rating?.buy_again,
        buckets: bucketsOf(parameters),
      });
    }

    // Group sizes. The cap (rule 8) is already applied, so n is at most the cap and weightOf accepts it.
    const sizes = new Map<string, number>();
    const count = (k: string): void => void sizes.set(k, (sizes.get(k) ?? 0) + 1);
    const allKey = (c: CountedCup): string => key('all', c.userId, c.beanId, c.day);
    const methodKey = (c: CountedCup): string => key('method', c.userId, c.beanId, c.method, c.day);
    const bandKey = (c: CountedCup): string => key('band', c.userId, c.beanId, c.priceBand ?? '', c.day);
    for (const cup of cups) {
      count(allKey(cup));
      count(methodKey(cup));
      if (cup.priceBand !== undefined) count(bandKey(cup));
    }
    const weight = (k: string): number => weightOf(sizes.get(k) ?? 0);

    const builderFor = <T>(map: Map<string, T>, k: string, make: () => T): T => {
      let found = map.get(k);
      if (!found) {
        found = make();
        map.set(k, found);
      }
      return found;
    };
    for (const cup of cups) {
      builderFor(this.#allBuilders, cup.beanId, () => new ItemBuilder()).add(cup, weight(allKey(cup)));
      const methodWeight = weight(methodKey(cup));
      const methodEntry = builderFor(this.#methodBuilders, key(cup.beanId, cup.method), () => ({ beanId: cup.beanId, method: cup.method, builder: new ItemBuilder(), cups: [] as WeightedCup[] }));
      methodEntry.builder.add(cup, methodWeight);
      methodEntry.cups.push({ cup: { userId: cup.userId, units: { overall: cup.units.overall }, buckets: cup.buckets }, weight: methodWeight });
      if (cup.priceBand !== undefined) {
        const band = cup.priceBand;
        builderFor(this.#bandBuilders, key(cup.beanId, band), () => ({ beanId: cup.beanId, band, builder: new ItemBuilder() })).builder.add(cup, weight(bandKey(cup)));
      }
    }

    this.#brewsSeen += decoded.length;
    this.#brewsCounted += cups.length;
    this.#brewsOrphaned += orphanBrews;
  }

  /** The complete desired set. `beans` are the bean `META` items (a repeated bean fails the run). */
  public finish(beanItems: readonly Bean[]): RebuildResult {
    const runDay = this.#runDay;
    const beans = new Map<string, Bean>();
    for (const bean of beanItems) {
      if (beans.has(bean.bean_id)) throw new RebuildInputError('a bean appears twice');
      beans.set(bean.bean_id, bean);
    }

    const aggregates: AggregateItem[] = [
      ...[...this.#allBuilders.entries()].map(([beanId, builder]) => builder.toItem(beanId, undefined, runDay)),
      ...[...this.#methodBuilders.values()].map(({ beanId, method, builder }) => builder.toItem(beanId, method, runDay)),
    ].sort((a, b) => compareText(a.bean_id, b.bean_id) || compareText(a.method ?? '', b.method ?? ''));

    // The top group of every method with enough raters (ADR 0047), from the same cups and weights as the method item.
    const tops: TopItem[] = [];
    let topSkippedTie = 0;
    for (const { beanId, method, builder, cups: methodCups } of this.#methodBuilders.values()) {
      if (builder.raters < TOP_MIN_METHOD_RATERS) continue;
      const top = topGroupOf(beanId, method, methodCups, runDay);
      if (top.kind === 'tie') topSkippedTie += 1;
      else tops.push(top.item);
    }
    tops.sort((a, b) => compareText(a.bean_id, b.bean_id) || compareText(a.method, b.method));

    const rankings = new Rankings();
    for (const [beanId, builder] of this.#allBuilders) {
      rankings.offer({ kind: 'all' }, beanId, builder);
      for (const facet of attributeFacets(beans.get(beanId))) rankings.offer(facet, beanId, builder);
    }
    for (const { beanId, method, builder } of this.#methodBuilders.values()) rankings.offer({ kind: 'method', value: method }, beanId, builder);
    for (const { beanId, band, builder } of this.#bandBuilders.values()) rankings.offer({ kind: 'price_band', value: band }, beanId, builder);
    const rankingItems = rankings.items(runDay);

    return {
      aggregates,
      rankings: rankingItems,
      tops,
      counts: {
        users_seen: this.#users.size,
        brews_seen: this.#brewsSeen,
        brews_counted: this.#brewsCounted,
        brews_orphaned: this.#brewsOrphaned,
        reasons: { ...this.#reasons },
        beans_with_aggregates: this.#allBuilders.size,
        beans_ranked: new Set(rankingItems.flatMap((r) => r.bean_ids)).size,
        top_items: tops.length,
        top_skipped_tie: topSkippedTie,
      },
    };
  }
}

/** The rebuild of a complete input: the users are grouped and added to a `Rebuilder`. */
export function rebuild(input: RebuildInput): RebuildResult {
  const rebuilder = new Rebuilder(input.runTimeMs);
  const brews = new Map<string, Brew[]>();
  const entries = new Map<string, ShelfEntry[]>();
  const push = <T>(map: Map<string, T[]>, userId: string, item: T): void => void map.set(userId, [...(map.get(userId) ?? []), item]);
  for (const { userId, brew } of input.brews) push(brews, userId, brew);
  for (const { userId, entry } of input.shelfEntries) push(entries, userId, entry);
  for (const userId of new Set([...brews.keys(), ...entries.keys()])) {
    rebuilder.addUser({ userId, brews: brews.get(userId) ?? [], shelfEntries: entries.get(userId) ?? [], consent: input.consentByUser.get(userId) });
  }
  return rebuilder.finish(input.beans);
}
