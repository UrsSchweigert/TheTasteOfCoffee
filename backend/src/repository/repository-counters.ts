// The per-minute write rate, feedback messages and placement counters (M19-T28, M4-T14, M4-T16). Part of the repository (M19-T36).
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { UserId } from '../auth/user-id.ts';
import { FeedbackRequestSchema, PlacementEventSchema } from '../generated/contract.ts';
import type { PlacementEvent } from '../generated/contract.ts';
import { CorruptItemError, InvalidValuesError, ItemExistsError, WriteConflictError } from './errors.ts';
import { feedbackDailyKey, feedbackIndexKey, feedbackKey, placementCapKey, placementCounterKey, placementRegistryKey, utcOf, writeRateKey } from './keys.ts';
import { epochSeconds, failedConditions, getItem, transactAs } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import { PlacementRegistryItem } from './repository-schemas.ts';
import { FEEDBACK_RETENTION_MONTHS, ITEM_TYPE, LOOKUP_COUNTER_TTL_SECONDS, PLACEMENT_COUNTER_RETENTION_MONTHS, PLACEMENT_WRITE_ATTEMPTS, WRITE_RATE_TTL_SECONDS } from './repository-types.ts';
import type { NewFeedback } from './repository-types.ts';

/** Transactions tried in total for one write rate count that meets a concurrent one on the same counter (M19-T28). */
const WRITE_RATE_ATTEMPTS = 4;

/**
 * Counts one write request of the caller against `limit` for the current UTC minute
 * (`USER#<sub>` / `WRITE_RATE#<YYYY-MM-DDTHH:MM>`, attribute `writes`): one atomic `ADD writes 1` on the
 * condition that it is below the limit, so parallel requests cannot overshoot. True if counted, false if
 * the minute's limit is used up (nothing is written then). The write is its own transaction, never part
 * of a business write, so the repository's repeats of a raced business write do not count again. It
 * carries the tombstone check, so a deleted account cannot get a counter back (AccountDeletedError; the
 * route then refuses the request itself). `expires_at` is the start of the minute plus
 * WRITE_RATE_TTL_SECONDS. Never read back: no method lists or exports it.
 */
export async function countWrite(ctx: RepoContext, user: UserId, limit: number): Promise<boolean> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new InvalidValuesError('invalid write rate limit');
  const minute = utcOf(ctx.now()).slice(0, 16);
  const expiresAt = epochSeconds(new Date(`${minute}:00.000Z`)) + WRITE_RATE_TTL_SECONDS;
  const items: TransactItems = [
    {
      Update: {
        TableName: ctx.table,
        Key: writeRateKey(user, minute),
        UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: { '#type': 'type', '#count': 'writes' },
        ExpressionAttributeValues: { ':type': ITEM_TYPE.writeRate, ':expires': expiresAt, ':one': 1, ':limit': limit },
      },
    },
  ];
  // Parallel requests of one user can cancel each other's transaction on the same counter (nothing written):
  // repeat a few times with a short jittered wait, then let the caller see the conflict (the route fails open).
  for (let attempt = 1; ; attempt += 1) {
    try {
      await transactAs(ctx, user, items);
      return true;
    } catch (error) {
      try {
        if (failedConditions(error)?.includes(0)) return false;
      } catch (conflict) {
        if (conflict instanceof WriteConflictError && attempt < WRITE_RATE_ATTEMPTS) {
          await ctx.sleep(5 * attempt * (0.5 + Math.random() / 2));
          continue;
        }
        throw conflict;
      }
      throw error;
    }
  }
}

/**
 * Stores one feedback message of the caller (`USER#<sub>` / `FEEDBACK#<id>`:
 * the topic, the optional satisfaction, the app version, the message, a server
 * timestamp and `expires_at` FEEDBACK_RETENTION_MONTHS ahead; no device id) and
 * counts it against `dailyLimit` for the current UTC day
 * (`FEEDBACK_DAILY#<day>`), in one transaction: the counter update is
 * conditional on being below the limit, so two parallel calls cannot both pass
 * it, and nothing is written when the limit is used up. Returns 'limit' then.
 * Write-only: no method of this class reads a feedback item.
 */
export async function createFeedback(ctx: RepoContext, user: UserId, feedback: NewFeedback, dailyLimit: number): Promise<'stored' | 'limit'> {
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new InvalidValuesError('invalid feedback limit');
  const parsed = FeedbackRequestSchema.safeParse({
    vocabulary_version: feedback.vocabularyVersion,
    topic: feedback.topic,
    ...(feedback.satisfaction === undefined ? {} : { satisfaction: feedback.satisfaction }),
    app_version: feedback.appVersion,
    message: feedback.message,
  });
  if (!parsed.success) throw new InvalidValuesError('invalid feedback');
  if (dailyLimit === 0) return 'limit';
  const now = ctx.now();
  const day = utcOf(now).slice(0, 10);
  const feedbackId = ctx.newId(now);
  const expires = new Date(now.getTime());
  expires.setUTCMonth(expires.getUTCMonth() + FEEDBACK_RETENTION_MONTHS);
  const item = {
    ...feedbackKey(user, feedbackId),
    // The operator's newest-first list (M4-T36) reads the index; it is gone with the item.
    ...feedbackIndexKey(utcOf(now), feedbackId),
    type: ITEM_TYPE.feedback,
    feedbackId,
    topic: parsed.data.topic,
    ...(parsed.data.satisfaction === undefined ? {} : { satisfaction: parsed.data.satisfaction }),
    appVersion: parsed.data.app_version,
    vocabularyVersion: parsed.data.vocabulary_version,
    message: parsed.data.message,
    createdAt: utcOf(now),
    expires_at: epochSeconds(expires),
  };
  const counterExpires = epochSeconds(new Date(`${day}T00:00:00.000Z`)) + LOOKUP_COUNTER_TTL_SECONDS;
  try {
    await transactAs(ctx, user, [
      {
        Update: {
          TableName: ctx.table,
          Key: feedbackDailyKey(user, day),
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
          ExpressionAttributeNames: { '#type': 'type', '#count': 'messages' },
          ExpressionAttributeValues: { ':type': ITEM_TYPE.feedbackDaily, ':expires': counterExpires, ':one': 1, ':limit': dailyLimit },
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

/**
 * The placement ids the operator has registered, from the one configuration
 * item (`CONFIG#PLACEMENTS` / `META`, attribute `placementIds`). Empty if the
 * item does not exist. An item that does not parse is CorruptItemError.
 */
export async function registeredPlacementIds(ctx: RepoContext): Promise<ReadonlySet<string>> {
  const item = await getItem(ctx, placementRegistryKey());
  if (item === undefined) return new Set();
  const parsed = PlacementRegistryItem.safeParse(item);
  if (!parsed.success) throw new CorruptItemError('stored placement registry is invalid');
  return new Set(parsed.data.placementIds);
}

/**
 * Counts one redirect of a placement in the anonymous counter of the current
 * UTC day (`opened_in_store`, the item of `addPlacementEvents`): one atomic
 * `ADD`, on the condition that the count is below `dailyCap`. No user id is
 * part of it. At the cap nothing is written.
 */
export async function countRedirect(ctx: RepoContext, placementId: string, dailyCap: number): Promise<void> {
  if (!Number.isSafeInteger(dailyCap) || dailyCap < 0) throw new InvalidValuesError('invalid redirect cap');
  if (dailyCap === 0) return;
  const day = utcOf(ctx.now()).slice(0, 10);
  try {
    await ctx.client.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: placementCounterKey(placementId, day),
        UpdateExpression: 'SET #type = :type, #placement = :placement, #day = :day, expires_at = :expires ADD #opened :one',
        ConditionExpression: 'attribute_not_exists(#opened) OR #opened < :cap',
        ExpressionAttributeNames: { '#type': 'type', '#placement': 'placementId', '#day': 'day', '#opened': 'opened_in_store' },
        ExpressionAttributeValues: { ':type': ITEM_TYPE.placementCounter, ':placement': placementId, ':day': day, ':expires': placementCounterExpiry(day), ':one': 1, ':cap': dailyCap },
      }),
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return;
    throw error;
  }
}

/** The end of the day plus PLACEMENT_COUNTER_RETENTION_MONTHS, in epoch seconds. */
function placementCounterExpiry(day: string): number {
  const expires = new Date(new Date(`${day}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
  expires.setUTCMonth(expires.getUTCMonth() + PLACEMENT_COUNTER_RETENTION_MONTHS);
  return epochSeconds(expires);
}

/**
 * Adds a batch of already registered placement events (counts per placement
 * and event) to the anonymous counters of the current UTC day, and counts
 * their total against the caller's daily cap, in one transaction: the cap
 * item is `USER#<sub>` / `PLACEMENT_CAP#<day>` (TTL), updated on the
 * condition that the new total stays within `dailyCap`; each counter item
 * `PLACEMENT#<id>` / `DAY#<day>` gets an atomic `ADD` per event id and holds
 * only the placement id, the day, the counters, the type and `expires_at`
 * (the end of the day plus PLACEMENT_COUNTER_RETENTION_MONTHS). Returns
 * 'cap' and writes nothing if the cap would be exceeded.
 */
export async function addPlacementEvents(ctx: RepoContext, user: UserId, counts: ReadonlyMap<string, Readonly<Partial<Record<PlacementEvent, number>>>>, dailyCap: number): Promise<'stored' | 'cap'> {
  if (!Number.isSafeInteger(dailyCap) || dailyCap < 0) throw new InvalidValuesError('invalid placement cap');
  let total = 0;
  const updates: TransactItems = [];
  const now = ctx.now();
  const day = utcOf(now).slice(0, 10);
  const dayStart = new Date(`${day}T00:00:00.000Z`);
  const expires = placementCounterExpiry(day);
  for (const [placementId, events] of counts) {
    const names: Record<string, string> = { '#type': 'type', '#placement': 'placementId', '#day': 'day' };
    const values: Record<string, unknown> = { ':type': ITEM_TYPE.placementCounter, ':placement': placementId, ':day': day, ':expires': expires };
    const adds: string[] = [];
    for (const [index, event] of PlacementEventSchema.options.entries()) {
      const count = events[event];
      if (count === undefined || count === 0) continue;
      if (!Number.isSafeInteger(count) || count < 0) throw new InvalidValuesError('invalid placement event count');
      total += count;
      names[`#e${String(index)}`] = event;
      values[`:n${String(index)}`] = count;
      adds.push(`#e${String(index)} :n${String(index)}`);
    }
    if (adds.length === 0) continue;
    updates.push({
      Update: {
        TableName: ctx.table,
        Key: placementCounterKey(placementId, day),
        UpdateExpression: `SET #type = :type, #placement = :placement, #day = :day, expires_at = :expires ADD ${adds.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      },
    });
  }
  if (total === 0) return 'stored';
  if (total > dailyCap) return 'cap';
  const capExpires = epochSeconds(dayStart) + LOOKUP_COUNTER_TTL_SECONDS;
  const items: TransactItems = [
    {
      Update: {
        TableName: ctx.table,
        Key: placementCapKey(user, day),
        UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :n',
        ConditionExpression: 'attribute_not_exists(#count) OR #count <= :room',
        ExpressionAttributeNames: { '#type': 'type', '#count': 'events' },
        ExpressionAttributeValues: { ':type': ITEM_TYPE.placementCap, ':expires': capExpires, ':n': total, ':room': dailyCap - total },
      },
    },
    ...updates,
  ];
  // M19-T24: the counters are atomic ADDs, so a transaction cancelled only because another one touched the same counter wrote
  // nothing and is repeated after a wait with jitter (up to PLACEMENT_WRITE_ATTEMPTS); the totals stay exact.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await transactAs(ctx, user, items);
      return 'stored';
    } catch (error) {
      let failed: number[] | undefined;
      try {
        failed = failedConditions(error);
      } catch (conflict) {
        // Only a concurrent transaction cancelled it (failedConditions says so as WriteConflictError).
        if (conflict instanceof WriteConflictError && attempt < PLACEMENT_WRITE_ATTEMPTS) {
          await ctx.sleep(Math.min(200, 10 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
          continue;
        }
        throw conflict;
      }
      if (failed?.includes(0)) return 'cap';
      throw error;
    }
  }
}
