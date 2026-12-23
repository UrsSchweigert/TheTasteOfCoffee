// Profile items: consent and locale, the creation time and the subscription record (M4-T8; ADR 0046). Part of the repository (M19-T36).
import type { UserId } from '../auth/user-id.ts';
import { ProfileInputSchema } from '../generated/contract.ts';
import type { Profile, ProfileInput } from '../generated/contract.ts';
import { InvalidValuesError, WriteConflictError } from './errors.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, isCoachReviewKey, profileKey, utcOf } from './keys.ts';
import { failedConditions, getItem, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { ProfileItem, ProfileRecordItem } from './repository-schemas.ts';
import type { ProfileRecord } from './repository-schemas.ts';
import { ITEM_TYPE, KEPT_CONSENT_FLAGS } from './repository-types.ts';
import { agreementDatesAfter } from './agreements.ts';

export async function getProfile(ctx: RepoContext, user: UserId): Promise<Profile | undefined> {
  const key = profileKey(user);
  const item = await getItem(ctx, key);
  return item === undefined ? undefined : storedItem(ProfileItem, item, key.pk, 'profile').values;
}

async function readStored(ctx: RepoContext, user: UserId): Promise<ReturnType<typeof ProfileRecordItem.parse> | undefined> {
  const key = profileKey(user);
  const item = await getItem(ctx, key);
  return item === undefined ? undefined : storedItem(ProfileRecordItem, item, key.pk, 'profile');
}

/**
 * The profile with its creation time and subscription record, for the
 * entitlement (M4-T8). A strongly consistent read, so a purchase or a first
 * profile write is seen by the next call.
 */
export async function getProfileRecord(ctx: RepoContext, user: UserId): Promise<ProfileRecord | undefined> {
  const stored = await readStored(ctx, user);
  if (stored === undefined) return undefined;
  return { values: stored.values, createdAt: stored.createdAt, subscription: stored.subscription, answeredAt: stored.answeredAt, aiTermsAt: stored.aiTermsAt };
}

/**
 * Creates or replaces consent and locale (PUT /profile). An update, not a put,
 * so other attributes of the profile item (`createdAt`, set once here and never
 * from a request; the subscription record, M4) are kept. The values are
 * ProfileInput: the entitlement is computed on read, never stored from a request (ADR 0046).
 *
 * The coach's consent flags (`ai_coach`, `coach_review`; ADR 0078 point 10 and its addendum of
 * 2026-12-09, section 7) are optional: a write that leaves one out keeps the stored value (for
 * older app builds), so the profile is read first and the write is conditional on the flags it
 * kept being unchanged; a write that raced is WriteConflictError, which the API retries.
 * Returns the stored values: the update sets exactly these.
 *
 * The answers of ADR 0112, 0113 and 0114: `contribute_shelf_statistics`, `contribute_roaster_talks` and `offers` are
 * full-replace, so a body that leaves one out stores false (withdrawal is the safe direction for an older build) and
 * `agreements_version` left out stores no version; `ai_terms_version` goes with `ai_coach` and is kept when left out.
 * The two dates are set here from `at` (default: the repository clock), never from a request: `answeredAt` when an
 * answer or the sharing text version changes, `aiTermsAt` when `ai_coach` or the AI-terms version changes
 * (`agreementDatesAfter`). A write that changes none leaves them alone, so a replayed PUT stores the same dates.
 */
export async function putProfile(ctx: RepoContext, user: UserId, profile: ProfileInput, at: Date = ctx.now()): Promise<ProfileInput> {
  const key = profileKey(user);
  const input = validValues(ProfileInputSchema, profile, 'profile');
  const kept = KEPT_CONSENT_FLAGS.filter((flag) => input.consent[flag] === undefined);
  const prior = await readStored(ctx, user);
  const stored = prior?.values.consent;
  // The shelf-statistics flag (ADR 0086 point 4) is stored as given; a body without it (an older build) stores false,
  // unlike the kept flags above: the safe direction here is withdrawal. The same holds for the roaster-talks and offers answers.
  const consent = {
    ...input.consent,
    contribute_shelf_statistics: input.consent.contribute_shelf_statistics ?? false,
    contribute_roaster_talks: input.consent.contribute_roaster_talks ?? false,
    offers: input.consent.offers ?? false,
  };
  if (consent.ai_terms_version === undefined && stored?.ai_terms_version !== undefined) consent.ai_terms_version = stored.ai_terms_version;
  const names: Record<string, string> = { '#type': 'type', '#values': 'values' };
  const conditionValues: Record<string, unknown> = {};
  const conditions: string[] = [];
  const dateValues: Record<string, unknown> = {};
  for (const flag of kept) {
    const value = stored?.[flag];
    names['#consent'] = 'consent';
    names[`#${flag}`] = flag;
    if (value === undefined) {
      conditions.push(`attribute_not_exists(#values.#consent.#${flag})`);
    } else {
      consent[flag] = value;
      conditions.push(`#values.#consent.#${flag} = :${flag}`);
      conditionValues[`:${flag}`] = value;
    }
  }
  const values = validValues(ProfileInputSchema, { ...input, consent }, 'profile');
  const now = utcOf(at);
  const dates = agreementDatesAfter(prior, values, now);
  // The dates move only with the answers: the update then also depends on the item not having changed since it was read.
  const datesMoved = dates.answeredAt !== prior?.answeredAt || dates.aiTermsAt !== prior?.aiTermsAt;
  let setDates = '';
  if (datesMoved) {
    if (dates.answeredAt !== undefined) {
      names['#answeredAt'] = 'answeredAt';
      dateValues[':answeredAt'] = dates.answeredAt;
      setDates += ', #answeredAt = :answeredAt';
    }
    if (dates.aiTermsAt !== undefined) {
      names['#aiTermsAt'] = 'aiTermsAt';
      dateValues[':aiTermsAt'] = dates.aiTermsAt;
      setDates += ', #aiTermsAt = :aiTermsAt';
    }
    names['#updatedAt'] = 'updatedAt';
    if (prior?.updatedAt === undefined) {
      conditions.push('attribute_not_exists(#updatedAt)');
    } else {
      conditions.push('#updatedAt = :priorUpdatedAt');
      dateValues[':priorUpdatedAt'] = prior.updatedAt;
    }
  }
  // The coach review key (M15-T19; ADR 0078 addendum section 7) is created when the review flag is first set, and kept
  // after that; only the review store replaces it (when the flag is turned off). Never in `values`, never served.
  const reviewKey: Record<string, unknown> = {};
  let setReviewKey = '';
  if (values.consent.coach_review === true) {
    const fresh = ctx.newReviewKey();
    if (!isCoachReviewKey(fresh)) throw new InvalidValuesError('a review key must be a random UUID');
    names['#reviewKey'] = COACH_REVIEW_KEY_ATTRIBUTE;
    reviewKey[':reviewKey'] = fresh;
    setReviewKey = ', #reviewKey = if_not_exists(#reviewKey, :reviewKey)';
  }
  try {
    await transactAs(ctx, user, [
      {
        Update: {
          TableName: ctx.table,
          Key: key,
          UpdateExpression: `SET #type = :type, #values = :values, updatedAt = :now, createdAt = if_not_exists(createdAt, :now)${setDates}${setReviewKey}`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: { ':type': ITEM_TYPE.profile, ':values': values, ':now': now, ...conditionValues, ...dateValues, ...reviewKey },
          ...(conditions.length === 0 ? {} : { ConditionExpression: conditions.join(' AND ') }),
        },
      },
    ]);
  } catch (error) {
    if (failedConditions(error)?.includes(0)) throw new WriteConflictError('a consent flag changed during the write', { cause: error });
    throw error;
  }
  return values;
}
