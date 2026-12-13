// GET /beans/{bean_id}/recipes/top?method=<id> (task M4-T13; docs/04 F4, top
// recipes; ADR 0047 point 7 and the addendum; ADR 0046; CLAUDE.md invariant 4).
// The answer is the contract's `TopRecipes`.
//
// Order, first answer wins:
// 1. The query: `method` is required and a vocabulary id, nothing else is
//    accepted. Anything else is 400 with no body (the router checks the bean id).
// 2. The bean: unknown or rejected is 404 with no body, before the entitlement
//    (the existence of a bean is public, as in GET /beans/{bean_id}/community).
// 3. The entitlement (the shared check of paid.ts, from the profile item): only
//    trial or subscribed. There is no give-to-get here: anyone else gets 403
//    with no body, before any aggregate is read.
// 4. The numbers, only through the aggregate store's read path
//    (`readTopRecipes`): each part has its own minimum of MIN_RATERS distinct raters,
//    so a part below it is left out and the answer does not say which or why;
//    with none left the status is `not_enough_ratings`, an item older than
//    MAX_AGE_DAYS is `not_available`, each with no other field.
//
// For a machine method a part may also be the most chosen wheel step (`machine_strength`,
// `machine_amount`; ADR 0071 point 6.3): the step id only, never a count.
// Served are `low` and `high` bucket edges in the scaled unit of the bucket
// file, never a count, a rater number, a cut score or a bucket id. The body is
// built field by field and checked against the contract schema; a body that
// does not fit is a CorruptItemError (500).
import type { UserId } from '../auth/user-id.ts';
import { TopRecipesSchema } from '../generated/contract.ts';
import type { Method, TopRecipes } from '../generated/contract.ts';
import { MachineAmountSchema, MachineStrengthSchema, MethodSchema } from '../generated/contract.ts';
import { CorruptItemError } from '../repository/index.ts';
import type { TopRead } from '../repository/index.ts';
import { getBean } from './catalogue.ts';
import type { CatalogueStore } from './catalogue.ts';
import type { CommunityOutcome } from './community.ts';
import { empty, json } from './http.ts';
import { requirePaid } from './paid.ts';
import type { ApiStore } from './resources.ts';

/** The one read path of the top item (AggregateRepository.readTopRecipes). */
export interface TopRecipesReader {
  readTopRecipes(beanId: string, method: Method): Promise<TopRead>;
}

/** What the route needs from the store: the bean and the profile (entitlement). */
export type TopRecipesStore = Pick<ApiStore, 'getProfileRecord'> & Pick<CatalogueStore, 'getBean'>;

/** The query names this route accepts. */
export const TOP_RECIPES_QUERY = ['method'] as const;

function answer(body: TopRecipes): CommunityOutcome {
  const checked = TopRecipesSchema.safeParse(body);
  if (!checked.success) throw new CorruptItemError('a served top recipe does not fit the contract');
  return { result: json(200, checked.data) };
}

/** GET /beans/{bean_id}/recipes/top for `user` (the token's subject) at `now`. Store and reader errors propagate (the router answers 500). */
export async function getBeanTopRecipes(
  store: TopRecipesStore,
  reader: TopRecipesReader,
  user: UserId,
  beanId: string,
  query: ReadonlyMap<string, string>,
  now: Date,
): Promise<CommunityOutcome> {
  const method = MethodSchema.safeParse(query.get('method'));
  if (!method.success) return { result: empty(400) };

  const bean = await getBean(store, beanId);
  if (bean === undefined) return { result: empty(404) };

  const denied = await requirePaid(store, user, now);
  if (denied !== undefined) return denied;

  const read = await reader.readTopRecipes(beanId, method.data);
  if (read.kind === 'not_enough_raters') return answer({ status: 'not_enough_ratings' });
  if (read.kind === 'not_available') return answer({ status: 'not_available' });
  const { ratio, water_temp_c: waterTemp, grind_normalised: grind, brew_time_s: brewTime } = read.ranges;
  const { machine_strength: strength, machine_amount: amount } = read.steps ?? {};
  return answer({
    status: 'ok',
    ...(ratio === undefined ? {} : { ratio }),
    ...(waterTemp === undefined ? {} : { water_temp_c: waterTemp }),
    ...(grind === undefined ? {} : { grind_normalised: grind }),
    ...(brewTime === undefined ? {} : { brew_time_s: brewTime }),
    ...(strength === undefined ? {} : { machine_strength: MachineStrengthSchema.parse(strength) }),
    ...(amount === undefined ? {} : { machine_amount: MachineAmountSchema.parse(amount) }),
  });
}
