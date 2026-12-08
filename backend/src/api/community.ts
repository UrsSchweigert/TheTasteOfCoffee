// GET /beans/{bean_id}/community (task M4-T11; docs/04 F4, bean page and
// give-to-get; ADR 0046 points 3 to 6; ADR 0035 point 10; CLAUDE.md
// invariant 4). The answer is the contract's `Community`.
//
// Order, first answer wins:
// 1. The bean: unknown or rejected is 404 with no body, as GET /beans/{bean_id}.
//    The existence of a bean is already public, so this comes before the
//    entitlement (contract 0.11.0).
// 2. The entitlement (the shared check of paid.ts, from the profile item):
//    trial or subscribed reads the full view. Anyone else reads the overall
//    and the rater count only if they have a rated brew of the bean in their
//    own log (give-to-get, derived here from the caller's own items, never a
//    client claim; consent is not read); otherwise 403 with no body, before
//    any aggregate is read, so the 403 says nothing about the bean's data.
// 3. The numbers, only through `readAggregate` of the aggregate store (no key,
//    no table client here): below MIN_RATERS raters `not_enough_ratings`, older than
//    MAX_AGE_DAYS `not_available`, each with no other field. The method
//    breakdown reads one item per method, only for the full view, and leaves
//    out each method that is not served.
//
// Served are rounded means and spreads (one decimal), shares (whole percent,
// as a fraction) and note ids. Never a sum, a sum of squares, a weighted count
// or a number of cups; the one count is `raters`, at least MIN_RATERS. Every body is
// built field by field per status and checked against the contract schema
// before it leaves; a body that does not fit is a CorruptItemError (500).
import type { UserId } from '../auth/user-id.ts';
import { CommunityCriteriaSchema, CommunityIntensitiesSchema, CommunitySchema, FlavourNoteSchema, IntensityLevelSchema, MethodSchema } from '../generated/contract.ts';
import type { Community, CommunityCriteria, CommunityIntensities, FlavourNote, IntensityShares, Method, MethodOverall } from '../generated/contract.ts';
import { publishedVocabularies } from '../generated/vocabulary.ts';
import { CorruptItemError } from '../repository/index.ts';
import type { AggregateRead, ServedAggregate } from '../repository/index.ts';
import { getBean } from './catalogue.ts';
import type { CatalogueStore } from './catalogue.ts';
import { empty, json } from './http.ts';
import type { ApiResult } from './http.ts';
import { requirePaid } from './paid.ts';
import type { ApiStore } from './resources.ts';

/** The one read path of aggregate data (AggregateRepository.readAggregate). Unit tests pass the real class on a fake table. */
export interface CommunityReader {
  readAggregate(beanId: string, method?: Method): Promise<AggregateRead>;
}

/** What the route needs from the store: the bean, the profile (entitlement) and the caller's own brews (give-to-get). */
export type CommunityStore = Pick<ApiStore, 'getProfileRecord' | 'hasRatedBrewOfBean'> & Pick<CatalogueStore, 'getBean'>;

/** The route's answer and, for a refused call, the fixed error code for the log. */
export interface CommunityOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

const LATEST_VOCABULARY = Math.max(...Object.keys(publishedVocabularies).map(Number));

/** At most this many notes: `flavour_notes.max_picks` of the latest vocabulary (5 in v4), never more than the contract allows. */
export const MAX_NOTES = Math.min(publishedVocabularies[LATEST_VOCABULARY]?.values['flavour_notes.max_picks'] ?? 0, 5);

const NOTE_ORDER = FlavourNoteSchema.options;
const CRITERIA = CommunityCriteriaSchema.keyof().options;
const DIMENSIONS = CommunityIntensitiesSchema.keyof().options;
const METHOD_ORDER = MethodSchema.options;

const tenths = (value: number): number => value / 10;
const share = (percent: number): number => percent / 100;

function criteriaOf(served: ServedAggregate): CommunityCriteria {
  return Object.fromEntries(
    CRITERIA.map((criterion) => {
      const figures = served.criteria[criterion];
      return [criterion, { mean: tenths(figures.mean_tenths), spread: tenths(figures.spread_tenths) }];
    }),
  ) as unknown as CommunityCriteria;
}

/** Each dimension readAggregate served (it withholds those below MIN_RATERS raters), as three shares; a level with no votes is 0. */
function intensitiesOf(served: ServedAggregate): CommunityIntensities | undefined {
  const source = served.intensities;
  if (source === undefined) return undefined;
  const out: CommunityIntensities = {};
  for (const dimension of DIMENSIONS) {
    const levels = source[dimension];
    if (levels === undefined) continue;
    const shares = Object.fromEntries(IntensityLevelSchema.options.map((level) => [level, share(levels[level] ?? 0)])) as unknown as IntensityShares;
    out[dimension] = shares;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The most-picked notes, most picked first (ties in vocabulary order), at most MAX_NOTES. */
function notesOf(served: ServedAggregate): FlavourNote[] | undefined {
  const source = served.notes;
  if (source === undefined) return undefined;
  const ranked = (Object.entries(source) as [FlavourNote, number][])
    .sort(([a, x], [b, y]) => y - x || NOTE_ORDER.indexOf(a) - NOTE_ORDER.indexOf(b))
    .slice(0, MAX_NOTES)
    .map(([note]) => note);
  return ranked.length === 0 ? undefined : ranked;
}

/** The overall mean per method, best first (ties in vocabulary order); a method that is not served is left out. */
async function methodsOf(reader: CommunityReader, beanId: string): Promise<MethodOverall[] | undefined> {
  const reads = await Promise.all(METHOD_ORDER.map(async (method) => ({ method, read: await reader.readAggregate(beanId, method) })));
  const methods: MethodOverall[] = [];
  for (const { method, read } of reads) {
    if (read.kind === 'served') methods.push({ method, overall: tenths(read.aggregate.criteria.overall.mean_tenths) });
  }
  methods.sort((a, b) => b.overall - a.overall || METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method));
  return methods.length === 0 ? undefined : methods;
}

/** The body, checked against the contract; a stored item that yields an out-of-contract number is corrupt (500, no body). */
function answer(body: Community): ApiResult {
  const checked = CommunitySchema.safeParse(body);
  if (!checked.success) throw new CorruptItemError('a served aggregate does not fit the contract');
  return json(200, checked.data);
}

/** GET /beans/{bean_id}/community for `user` (the token's subject) at `now`. Store and reader errors propagate (the router answers 500). */
export async function getBeanCommunity(store: CommunityStore, reader: CommunityReader, user: UserId, beanId: string, now: Date): Promise<CommunityOutcome> {
  const bean = await getBean(store, beanId);
  if (bean === undefined) return { result: empty(404) };

  const denied = await requirePaid(store, user, now);
  if (denied !== undefined && !(await store.hasRatedBrewOfBean(user, beanId))) return denied;
  const full = denied === undefined;

  const all = await reader.readAggregate(beanId);
  if (all.kind === 'not_enough_raters') return { result: answer({ status: 'not_enough_ratings' }) };
  if (all.kind === 'not_available') return { result: answer({ status: 'not_available' }) };

  const served = all.aggregate;
  const overall = tenths(served.criteria.overall.mean_tenths);
  if (!full) return { result: answer({ status: 'overall_only', verified: bean.verified, overall, raters: served.raters }) };

  const intensities = intensitiesOf(served);
  const notes = notesOf(served);
  const methods = await methodsOf(reader, beanId);
  return {
    result: answer({
      status: 'ok',
      verified: bean.verified,
      overall,
      raters: served.raters,
      criteria: criteriaOf(served),
      ...(served.buy_again_yes_percent === undefined ? {} : { buy_again_share: share(served.buy_again_yes_percent) }),
      ...(intensities === undefined ? {} : { intensities }),
      ...(notes === undefined ? {} : { flavour_notes: notes }),
      ...(methods === undefined ? {} : { methods }),
    }),
  };
}
