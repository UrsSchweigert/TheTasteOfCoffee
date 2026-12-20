// GET /shelf_community (ADR 0098; docs/design/community-on-your-bags.md sections 4 and 5; ADR 0046 points 3 to 6;
// ADR 0079; CLAUDE.md invariants 3 and 4). The answer is the contract's `ShelfCommunity`.
//
// The beans are the caller's own: the user id is the token's subject and the route takes no parameter, so no request can name
// another person or a bean the caller has no bag of. Never 403. Order of the work:
// 1. The entitlement (the shared check of paid.ts, from the profile item): trial or subscribed is paid, anyone else is not.
// 2. The caller's current beans in shelf order, at most 50 (the store). Only for a caller who is not paid, also the beans with a
//    rated brew of their own (give-to-get, derived from the caller's own items, never a client claim).
// 3. A bean that is not paid and has no rated brew is `locked`, whatever it holds, and its aggregate is NOT read.
// 4. The rest is read in one batch through the aggregate store only (`readAggregates`: the 3-rater rule, the age limit and each
//    part's own minimum live there). A bean that is not in the catalogue is left out.
//
// Every item is built field by field per status: `locked`, `not_enough_ratings` and `not_available` hold `bean_id` and `status`
// and nothing else; `overall`, `raters` and `verified` only with `ok` or `overall_only`; `buy_again_share` and `flavour_notes`
// (at most 3, most picked first) only with `ok`. The body is checked against the contract schema before it leaves, and is
// `Cache-Control: private, no-store` (per person and per entitlement).
import type { UserId } from '../auth/user-id.ts';
import { ShelfCommunitySchema } from '../generated/contract.ts';
import type { ShelfCommunityItem } from '../generated/contract.ts';
import { CorruptItemError } from '../repository/index.ts';
import type { BeanAggregateRead } from '../repository/index.ts';
import { notesOf, share, tenths } from './community.ts';
import type { CommunityOutcome } from './community.ts';
import { privateJson } from './http.ts';
import { requirePaid } from './paid.ts';
import type { ApiStore } from './resources.ts';

/** The one read path of aggregate data for a batch of beans (AggregateRepository.readAggregates). */
export interface ShelfCommunityReader {
  readAggregates(beanIds: readonly string[]): Promise<ReadonlyMap<string, BeanAggregateRead>>;
}

/** The most notes on an item (the contract's maxItems). */
const MAX_SHELF_NOTES = 3;

function itemOf(beanId: string, read: BeanAggregateRead | undefined, paid: boolean): ShelfCommunityItem | undefined {
  // No answer for the bean, or a bean no longer in the catalogue: left out.
  if (read === undefined || read.kind === 'no_bean') return undefined;
  if (read.kind !== 'served') return { bean_id: beanId, status: read.kind === 'not_available' ? 'not_available' : 'not_enough_ratings' };
  const { aggregate, verified } = read;
  const head = { bean_id: beanId, verified, overall: tenths(aggregate.criteria.overall.mean_tenths), raters: aggregate.raters };
  if (!paid) return { ...head, status: 'overall_only' };
  const notes = notesOf(aggregate, MAX_SHELF_NOTES);
  return {
    ...head,
    status: 'ok',
    ...(aggregate.buy_again_yes_percent === undefined ? {} : { buy_again_share: share(aggregate.buy_again_yes_percent) }),
    ...(notes === undefined ? {} : { flavour_notes: notes }),
  };
}

/** GET /shelf_community for `user` (the token's subject). Store and reader errors propagate (the router answers 500). */
export async function getShelfCommunity(
  store: Pick<ApiStore, 'getProfileRecord' | 'shelfCommunityScope'>,
  reader: ShelfCommunityReader,
  user: UserId,
  now: Date,
): Promise<CommunityOutcome> {
  const paid = (await requirePaid(store, user, now)) === undefined;
  const scope = await store.shelfCommunityScope(user, { withRated: !paid });
  const readable = paid ? scope.beanIds : scope.beanIds.filter((beanId) => scope.ratedBeanIds?.has(beanId) === true);
  const reads = readable.length === 0 ? new Map<string, BeanAggregateRead>() : await reader.readAggregates(readable);
  const allowed = new Set(readable);
  const items: ShelfCommunityItem[] = [];
  for (const beanId of scope.beanIds) {
    const item = allowed.has(beanId) ? itemOf(beanId, reads.get(beanId), paid) : { bean_id: beanId, status: 'locked' as const };
    if (item !== undefined) items.push(item);
  }
  const checked = ShelfCommunitySchema.safeParse({ items });
  if (!checked.success) throw new CorruptItemError('a served shelf community does not fit the contract');
  return { result: privateJson(200, checked.data) };
}
