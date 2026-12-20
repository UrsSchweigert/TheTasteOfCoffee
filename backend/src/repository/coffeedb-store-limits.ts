// The limits of source calls: the hourly budget, the pause after a 429, the caller's daily lookups and the job caps (ADR 0067). Part of the store (M19-T37).
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { UserId } from '../auth/user-id.ts';
import { cancelledAt, checkLimit, dayEndSeconds, toEpochSeconds } from './coffeedb-store-core.ts';
import type { StoreContext } from './coffeedb-store-core.ts';
import { COFFEEDB_BUDGET_TTL_SECONDS, COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS, ITEM, SECONDS_PER_DAY } from './coffeedb-store-types.ts';
import type { CoffeeDbLimits, JobReservation, Reservation } from './coffeedb-store-types.ts';
import { AccountDeletedError, InvalidValuesError } from './errors.ts';
import { coffeeDbDailyJobKey, coffeeDbHourBudgetKey, coffeeDbLookupCounterKey, coffeeDbPauseKey, tombstoneKey, utcOf } from './keys.ts';

/**
 * Reserves `calls` source calls for the "New today" job, in one transaction:
 * the shared budget of the current UTC hour, the pause (none in force), and
 * the job's own counter of the UTC day (`CDB#LIMIT` / `DAILYJOB#<day>`)
 * below `jobCap`. No caller is counted. Nothing is counted unless all hold.
 * Order of the answers when several refuse: the job's cap, the pause, the budget.
 */
export async function reserveJob(ctx: StoreContext, calls: number, limits: CoffeeDbLimits, jobCap: number): Promise<JobReservation> {
  checkLimit(limits.hourlyBudget, 'hourly budget');
  checkLimit(jobCap, 'job cap');
  if (!Number.isSafeInteger(calls) || calls < 1) throw new InvalidValuesError('invalid number of calls');
  if (calls > jobCap) return 'job_cap';
  if (calls > limits.hourlyBudget) return 'budget';
  const now = ctx.now();
  const hourStart = new Date(`${utcOf(now).slice(0, 13)}:00:00.000Z`);
  const day = utcOf(now).slice(0, 10);
  try {
    await ctx.client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: ctx.table,
              Key: coffeeDbHourBudgetKey(now),
              UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
              ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
              ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
              ExpressionAttributeValues: {
                ':type': ITEM.budget,
                ':expires': toEpochSeconds(hourStart) + COFFEEDB_BUDGET_TTL_SECONDS,
                ':n': calls,
                ':room': limits.hourlyBudget - calls,
              },
            },
          },
          {
            ConditionCheck: {
              TableName: ctx.table,
              Key: coffeeDbPauseKey(),
              ConditionExpression: 'attribute_not_exists(pk) OR until_ms <= :now',
              ExpressionAttributeValues: { ':now': now.getTime() },
            },
          },
          {
            Update: {
              TableName: ctx.table,
              Key: coffeeDbDailyJobKey(day),
              UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
              ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
              ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
              ExpressionAttributeValues: { ':type': ITEM.job, ':expires': dayEndSeconds(day) + SECONDS_PER_DAY, ':n': calls, ':room': jobCap - calls },
            },
          },
        ],
      }),
    );
    return 'reserved';
  } catch (error) {
    const failed = cancelledAt(error);
    if (failed === undefined) throw error;
    if (failed.has(2)) return 'job_cap';
    if (failed.has(1)) return 'paused';
    if (failed.has(0)) return 'budget';
    throw error;
  }
}

/** Counts one picture copy of the "New today" build against the job's own cap of the UTC day (not a caller's). */
export async function reserveJobPicture(ctx: StoreContext, cap: number): Promise<'reserved' | 'job_cap'> {
  checkLimit(cap, 'picture cap');
  if (cap === 0) return 'job_cap';
  const day = utcOf(ctx.now()).slice(0, 10);
  try {
    await ctx.client.send(
      new UpdateCommand({
        TableName: ctx.table,
        Key: coffeeDbDailyJobKey(day),
        UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #pictures :one',
        ConditionExpression: 'attribute_not_exists(#pictures) OR #pictures < :cap',
        ExpressionAttributeNames: { '#type': 'type', '#pictures': 'pictures' },
        ExpressionAttributeValues: { ':type': ITEM.job, ':expires': dayEndSeconds(day) + SECONDS_PER_DAY, ':one': 1, ':cap': cap },
      }),
    );
    return 'reserved';
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return 'job_cap';
    throw error;
  }
}

/**
 * Reserves `calls` source calls, in one transaction: the shared budget of
 * the current UTC hour (`ADD calls n` if it stays within the budget), the
 * pause (none in force), and, when a caller is given, the caller's lookups
 * of the UTC day (`ADD lookups 1` below the cap) and the account tombstone.
 * Nothing is counted unless all hold. A deleted account throws
 * AccountDeletedError. The order of the answers when several refuse:
 * the caller's cap, then the pause, then the budget.
 */
export async function reserve(ctx: StoreContext, user: UserId | undefined, calls: number, limits: CoffeeDbLimits): Promise<Reservation> {
  checkLimit(limits.hourlyBudget, 'hourly budget');
  checkLimit(limits.userDailyCap, 'daily cap');
  if (!Number.isSafeInteger(calls) || calls < 1) throw new InvalidValuesError('invalid number of calls');
  if (user !== undefined && !UserId.is(user)) throw new InvalidValuesError('a UserId is required');
  if (user !== undefined && limits.userDailyCap === 0) return 'caller_cap';
  if (calls > limits.hourlyBudget) return 'budget';
  const now = ctx.now();
  const nowSeconds = toEpochSeconds(now);
  const hourStart = new Date(`${utcOf(now).slice(0, 13)}:00:00.000Z`);
  const day = utcOf(now).slice(0, 10);
  type Items = NonNullable<TransactWriteCommandInput['TransactItems']>;
  const items: Items = [
    {
      Update: {
        TableName: ctx.table,
        Key: coffeeDbHourBudgetKey(now),
        UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #calls :n',
        ConditionExpression: 'attribute_not_exists(#calls) OR #calls <= :room',
        ExpressionAttributeNames: { '#type': 'type', '#calls': 'calls' },
        ExpressionAttributeValues: {
          ':type': ITEM.budget,
          ':expires': toEpochSeconds(hourStart) + COFFEEDB_BUDGET_TTL_SECONDS,
          ':n': calls,
          ':room': limits.hourlyBudget - calls,
        },
      },
    },
    {
      ConditionCheck: {
        TableName: ctx.table,
        Key: coffeeDbPauseKey(),
        ConditionExpression: 'attribute_not_exists(pk) OR until_ms <= :now',
        ExpressionAttributeValues: { ':now': now.getTime() },
      },
    },
  ];
  if (user !== undefined) {
    items.push(
      {
        Update: {
          TableName: ctx.table,
          Key: coffeeDbLookupCounterKey(user, day),
          UpdateExpression: 'SET #type = :type, expires_at = if_not_exists(expires_at, :expires) ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :cap',
          ExpressionAttributeNames: { '#type': 'type', '#count': 'lookups' },
          ExpressionAttributeValues: {
            ':type': ITEM.lookups,
            ':expires': toEpochSeconds(new Date(`${day}T00:00:00.000Z`)) + COFFEEDB_LOOKUP_COUNTER_TTL_SECONDS,
            ':one': 1,
            ':cap': limits.userDailyCap,
          },
        },
      },
      {
        ConditionCheck: {
          TableName: ctx.table,
          Key: tombstoneKey(user),
          ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
          ExpressionAttributeValues: { ':now': nowSeconds },
        },
      },
    );
  }
  try {
    await ctx.client.send(new TransactWriteCommand({ TransactItems: items }));
    return 'reserved';
  } catch (error) {
    const failed = cancelledAt(error);
    if (failed === undefined) throw error;
    if (failed.has(3)) throw new AccountDeletedError('the account is deleted', { cause: error });
    if (failed.has(2)) return 'caller_cap';
    if (failed.has(1)) return 'paused';
    if (failed.has(0)) return 'budget';
    throw error;
  }
}

/** Starts or extends the pause after a 429, until `untilMs`; a pause that already lasts longer is kept. */
export async function pauseUntil(ctx: StoreContext, untilMs: number): Promise<void> {
  if (!Number.isSafeInteger(untilMs) || untilMs < 0) throw new InvalidValuesError('invalid pause');
  try {
    await ctx.client.send(
      new PutCommand({
        TableName: ctx.table,
        Item: { ...coffeeDbPauseKey(), type: ITEM.pause, until_ms: untilMs, expires_at: Math.ceil(untilMs / 1000) + 60 },
        ConditionExpression: 'attribute_not_exists(pk) OR until_ms < :until',
        ExpressionAttributeValues: { ':until': untilMs },
      }),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}
