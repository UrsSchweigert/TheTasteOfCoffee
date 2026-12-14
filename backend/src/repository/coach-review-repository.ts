// The coach's session records (M15-T19; ADR 0078 addendum of 2026-12-09, section 7): the one
// adapter of the CoachReviewRecords port (coach/review.ts) and the only module that writes or
// deletes a record or replaces a review key.
//
// Items:
// - `COACH_REVIEW#<reviewKey>` / `REC#<YYYY-MM-DD>#<recordId>`: one session record. The review key
//   is a random UUID held on the person's profile item (`coachReviewKey`, outside `values`, so
//   GET /profile and the export never show it); the record holds no user id, no name, no picture
//   and no brew or bean id, only the request's ids and numbers, the checked answer, the outcome,
//   the token units and the UTC day (no time of day). `gsi1pk` `COACH_REVIEW#ALL` and `gsi1sk`
//   `<YYYY-MM-DD>#<recordId>` for the operator's list (M15-T20). TTL `expires_at` 30 days after
//   the start of the UTC day of the write (so at most 30 days, and never the second of the
//   request: that second would link the record to the person's coach counters, which keep their
//   own times).
//
// A record is written in one transaction with two checks: the profile still has
// `consent.coach_review` true and the same review key, and the account is not deleted (ADR 0017).
// So a record can never land after the person switched the review off (the profile write comes
// first) or after account deletion began (the tombstone comes first).
//
// Deletion (switch turned off, account deletion): every record under the current key, then the key
// is replaced by a new one, then the old key's partition is swept once more for a record whose
// write raced the first pass. A failure leaves the key as it was, so a repeat finds every record.
//
// The admin read (M15-T20) is the only reader to come; no method here returns a record. Nothing
// here logs.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { ANSWER_RULES } from '../coach/answer.ts';
import type { CoachReviewEntry, CoachReviewRecords } from '../coach/review.ts';
import { CoachAnswerTextSchema, CoachExplanationRequestSchema, CoachTopicSchema, DialinChangeSchema } from '../generated/contract.ts';
import { CorruptItemError, DeletionIncompleteError, InvalidValuesError } from './errors.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, coachReviewIndexKey, coachReviewPartition, coachReviewRecordKey, isCoachReviewKey, isCoachReviewRecordSortKey, profileKey, tombstoneKey } from './keys.ts';
import type { Key } from './keys.ts';
import { BATCH_WRITE_ATTEMPTS, BATCH_WRITE_SIZE } from './repository.ts';

/** How long a session record is kept (ADR 0078 addendum section 7: at most 30 days). */
export const COACH_REVIEW_TTL_SECONDS = 30 * 24 * 60 * 60;
export const COACH_REVIEW_ITEM_TYPE = 'COACH_REVIEW';

const Units = z.int().min(0).max(1_000_000);
const ChangeIds = z.array(DialinChangeSchema).max(8);

/** The entry as it may be stored: the outcome decides which answer fields exist. Unknown keys are refused. */
const EntrySchema = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('answered'), request: CoachExplanationRequestSchema, topic: CoachTopicSchema.exclude(['not_coffee']), changeIds: ChangeIds, text: CoachAnswerTextSchema, units: Units }),
  z.strictObject({ outcome: z.literal('not_coffee'), request: CoachExplanationRequestSchema, topic: z.literal('not_coffee'), changeIds: ChangeIds, units: Units }),
  z.strictObject({ outcome: z.literal('unusable_answer'), request: CoachExplanationRequestSchema, answerRule: z.enum(ANSWER_RULES), units: Units }),
]);

/** What the record writer reads of the profile item: the review flag and the review key. */
const ProfileView = z.object({
  values: z.object({ consent: z.object({ coach_review: z.boolean().optional() }) }),
  [COACH_REVIEW_KEY_ATTRIBUTE]: z.string().optional(),
});

const KeyAttributes = z.object({ pk: z.string(), sk: z.string() });

interface ProfileState {
  readonly reviewOn: boolean;
  readonly reviewKey: string | undefined;
}

export interface CoachReviewRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** A new review key or record id; for tests. Default a random UUID. */
  readonly newId?: () => string;
  /** The wait before unprocessed deletes are sent again; for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

function epochSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** The TTL of a record of `day` (`YYYY-MM-DD`): the start of that UTC day plus 30 days, a whole number of days. */
export function coachReviewExpiry(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 1000 + COACH_REVIEW_TTL_SECONDS;
}

/** The condition names and values of "the profile's review flag is on" (and, with `key`, the review key is `key`). */
function reviewOnCondition(key?: string): { ConditionExpression: string; ExpressionAttributeNames: Record<string, string>; ExpressionAttributeValues: Record<string, unknown> } {
  return {
    ConditionExpression: `#values.#consent.#review = :on${key === undefined ? '' : ' AND #rk = :rk'}`,
    ExpressionAttributeNames: { '#values': 'values', '#consent': 'consent', '#review': 'coach_review', ...(key === undefined ? {} : { '#rk': COACH_REVIEW_KEY_ATTRIBUTE }) },
    ExpressionAttributeValues: { ':on': true, ...(key === undefined ? {} : { ':rk': key }) },
  };
}

export class CoachReviewRepository implements CoachReviewRecords {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #newId: () => string;
  readonly #sleep: (ms: number) => Promise<void>;

  public constructor(options: CoachReviewRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#newId = options.newId ?? randomUUID;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  #id(): string {
    const value = this.#newId();
    if (!isCoachReviewKey(value)) throw new InvalidValuesError('a review key or record id must be a random UUID');
    return value;
  }

  /** The profile's review flag and key (strongly consistent); undefined without a profile. */
  async #profile(user: UserId): Promise<ProfileState | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: profileKey(user), ConsistentRead: true }));
    if (result.Item === undefined) return undefined;
    const parsed = ProfileView.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored profile does not match its schema');
    const reviewKey = parsed.data[COACH_REVIEW_KEY_ATTRIBUTE];
    if (reviewKey !== undefined && !isCoachReviewKey(reviewKey)) throw new CorruptItemError('stored review key is not valid');
    return { reviewOn: parsed.data.values.consent.coach_review === true, reviewKey };
  }

  /**
   * The review key of a profile that has the flag on but no key yet (a flag set before the key
   * existed): created now, only while the flag is on. Undefined when the flag went off meanwhile.
   */
  async #ensureKey(user: UserId): Promise<string | undefined> {
    const condition = reviewOnCondition();
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
          Key: profileKey(user),
          UpdateExpression: 'SET #rk = if_not_exists(#rk, :new)',
          ConditionExpression: condition.ConditionExpression,
          ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#rk': COACH_REVIEW_KEY_ATTRIBUTE },
          ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':new': this.#id() },
        }),
      );
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return undefined;
      throw error;
    }
    const profile = await this.#profile(user);
    return profile?.reviewOn === true ? profile.reviewKey : undefined;
  }

  public async record(user: UserId, entry: CoachReviewEntry, now: Date): Promise<boolean> {
    const parsed = EntrySchema.safeParse(entry);
    if (!parsed.success) throw new InvalidValuesError('the session record is not valid');
    const values = parsed.data;
    const profile = await this.#profile(user);
    if (profile?.reviewOn !== true) return false;
    const reviewKey = profile.reviewKey ?? (await this.#ensureKey(user));
    if (reviewKey === undefined) return false;

    const day = now.toISOString().slice(0, 10);
    const recordId = this.#id();
    // Built field by field: nothing of the entry is stored that is not named here.
    const item: Record<string, unknown> = {
      ...coachReviewRecordKey(reviewKey, day, recordId),
      ...coachReviewIndexKey(day, recordId),
      type: COACH_REVIEW_ITEM_TYPE,
      day,
      request: values.request,
      outcome: values.outcome,
      ...(values.outcome === 'unusable_answer' ? { answer_rule: values.answerRule } : { topic: values.topic, change_ids: [...values.changeIds] }),
      ...(values.outcome === 'answered' ? { text: values.text } : {}),
      units: values.units,
      expires_at: coachReviewExpiry(day),
    };
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } },
            { ConditionCheck: { TableName: this.#table, Key: profileKey(user), ...reviewOnCondition(reviewKey) } },
            {
              ConditionCheck: {
                TableName: this.#table,
                Key: tombstoneKey(user),
                ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
                ExpressionAttributeValues: { ':now': epochSeconds(now) },
              },
            },
          ],
        }),
      );
      return true;
    } catch (error) {
      // The flag went off, the key was replaced or the account is being deleted: nothing is written.
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.some((reason) => reason.Code === 'ConditionalCheckFailed') === true) return false;
      throw error;
    }
  }

  public async deleteAllOf(user: UserId): Promise<void> {
    const profile = await this.#profile(user);
    const oldKey = profile?.reviewKey;
    if (oldKey === undefined) return;
    await this.#deletePartition(oldKey);
    try {
      await this.#client.send(
        new UpdateCommand({
          TableName: this.#table,
          Key: profileKey(user),
          UpdateExpression: 'SET #rk = :new',
          ConditionExpression: '#rk = :old',
          ExpressionAttributeNames: { '#rk': COACH_REVIEW_KEY_ATTRIBUTE },
          ExpressionAttributeValues: { ':new': this.#id(), ':old': oldKey },
        }),
      );
    } catch (error) {
      // Replaced by another deletion meanwhile, or the profile is gone: the old key is retired either way.
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
    // A record whose write passed its checks just before the key changed.
    await this.#deletePartition(oldKey);
  }

  /** Every record of one review key: all keys read first (all pages, strongly consistent), then deleted in batches. */
  async #deletePartition(reviewKey: string): Promise<void> {
    const pk = coachReviewPartition(reviewKey);
    const keys: Key[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const input: QueryCommandInput = {
        TableName: this.#table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ProjectionExpression: 'pk, sk',
        ConsistentRead: true,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      };
      const result = await this.#client.send(new QueryCommand(input));
      for (const item of result.Items ?? []) {
        const key = KeyAttributes.safeParse(item);
        // Defence in depth: never send a delete for anything but a record of this key.
        if (!key.success || key.data.pk !== pk || !isCoachReviewRecordSortKey(key.data.sk)) throw new CorruptItemError('an item under a review key is not a session record');
        keys.push({ pk: key.data.pk, sk: key.data.sk });
      }
      start = result.LastEvaluatedKey;
    } while (start !== undefined);
    for (let index = 0; index < keys.length; index += BATCH_WRITE_SIZE) await this.#deleteBatch(pk, keys.slice(index, index + BATCH_WRITE_SIZE));
  }

  async #deleteBatch(pk: string, page: readonly Key[]): Promise<void> {
    let requests = page.map((key) => ({ DeleteRequest: { Key: key } }));
    for (let attempt = 1; requests.length > 0; attempt += 1) {
      if (attempt > BATCH_WRITE_ATTEMPTS) throw new DeletionIncompleteError('session records are left after retries');
      if (attempt > 1) await this.#sleep(Math.min(1000, 25 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
      const result = await this.#client.send(new BatchWriteCommand({ RequestItems: { [this.#table]: requests } }));
      requests = (result.UnprocessedItems?.[this.#table] ?? []).map((request) => {
        const key = KeyAttributes.safeParse(request.DeleteRequest?.Key);
        if (!key.success || key.data.pk !== pk) throw new CorruptItemError('an unprocessed delete is outside the review key');
        return { DeleteRequest: { Key: { pk: key.data.pk, sk: key.data.sk } } };
      });
    }
  }
}
