// The coach rating (ADR 0117): the one write of it. Part of the repository.
import { randomBytes } from 'node:crypto';
import type { UserId } from '../auth/user-id.ts';
import { CoachRatingRequestSchema } from '../generated/contract.ts';
import { InvalidValuesError, ItemExistsError } from './errors.ts';
import { coachRatingDailyKey, coachRatingIndexKey, coachRatingKey, utcOf } from './keys.ts';
import { epochSeconds, failedConditions, transactAs } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { COACH_RATING_RETENTION_MONTHS, ITEM_TYPE, LOOKUP_COUNTER_TTL_SECONDS } from './repository-types.ts';
import type { NewCoachRating } from './repository-types.ts';

/**
 * Stores one rating of the caller (`USER#<sub>` / `COACH_RATING#<random id>`)
 * and counts it against `dailyLimit` for the current UTC day, in one
 * transaction with the tombstone check: nothing is written when the limit is
 * used up ('limit'). The item holds the UTC day and no time of day, and its id
 * is random, so it holds none either.
 */
export async function createCoachRating(ctx: RepoContext, user: UserId, input: NewCoachRating, dailyLimit: number): Promise<'stored' | 'limit'> {
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 1) throw new InvalidValuesError('invalid coach rating limit');
  const parsed = CoachRatingRequestSchema.safeParse({
    vocabulary_version: input.vocabularyVersion,
    surface: input.surface,
    rating: input.rating,
    ...(input.method === undefined ? {} : { method: input.method }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
  if (!parsed.success) throw new InvalidValuesError('invalid coach rating');
  const day = utcOf(ctx.now()).slice(0, 10);
  const dayStart = new Date(`${day}T00:00:00.000Z`);
  const expires = new Date(dayStart.getTime());
  expires.setUTCMonth(expires.getUTCMonth() + COACH_RATING_RETENTION_MONTHS);
  const id = randomBytes(16).toString('hex');
  const { surface, rating, method, reason, vocabulary_version: vocabularyVersion } = parsed.data;
  const item = {
    ...coachRatingKey(user, id),
    // The operator's list reads the index; it is gone with the item.
    ...coachRatingIndexKey(day, id),
    type: ITEM_TYPE.coachRating,
    ratingId: id,
    day,
    vocabularyVersion,
    surface,
    rating,
    ...(method === undefined ? {} : { method }),
    ...(reason === undefined ? {} : { reason }),
    modelId: input.modelId,
    expires_at: epochSeconds(expires),
  };
  try {
    await transactAs(ctx, user, [
      {
        Update: {
          TableName: ctx.table,
          Key: coachRatingDailyKey(user, day),
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
          ExpressionAttributeNames: { '#type': 'type', '#count': 'ratings' },
          ExpressionAttributeValues: { ':type': ITEM_TYPE.coachRatingDaily, ':expires': epochSeconds(dayStart) + LOOKUP_COUNTER_TTL_SECONDS, ':one': 1, ':limit': dailyLimit },
        },
      },
      { Put: { TableName: ctx.table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } },
    ]);
    return 'stored';
  } catch (error) {
    const failed = failedConditions(error);
    if (failed?.includes(0)) return 'limit';
    if (failed?.length) throw new ItemExistsError('item exists');
    throw error;
  }
}
