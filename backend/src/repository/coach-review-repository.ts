// The coach's old session records (ADR 0078 addendum of 2026-12-09, section 7): the one adapter of
// the CoachReviewRecords port (coach/review.ts). ADR 0117 ended the session review, so this module
// only deletes: nothing writes or reads a record. M22-T36 removes it once every record has expired.
//
// Items left from before:
// - `COACH_REVIEW#<reviewKey>` / `REC#<YYYY-MM-DD>#<recordId>`: one session record. The review key
//   is a random UUID held on the person's profile item (`coachReviewKey`, outside `values`, so
//   GET /profile and the export never show it). Each record expires by its TTL `expires_at`.
//
// Deletion (switch turned off, account deletion): every record under the current key, then the key
// is replaced by a new one, then the old key's partition is swept once more. A failure leaves the
// key as it was, so a repeat finds every record. Nothing here logs.
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import type { CoachReviewRecords } from '../coach/review.ts';
import { CorruptItemError, DeletionIncompleteError, InvalidValuesError } from './errors.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, coachReviewPartition, isCoachReviewKey, isCoachReviewRecordSortKey, profileKey } from './keys.ts';
import type { Key } from './keys.ts';
import { BATCH_WRITE_ATTEMPTS, BATCH_WRITE_SIZE } from './repository.ts';

/** What the deletion reads of the profile item: the review key. */
const ProfileView = z.object({ [COACH_REVIEW_KEY_ATTRIBUTE]: z.string().optional() });

const KeyAttributes = z.object({ pk: z.string(), sk: z.string() });

export interface CoachReviewRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** A new review key; for tests. Default a random UUID. */
  readonly newId?: () => string;
  /** The wait before unprocessed deletes are sent again; for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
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
    if (!isCoachReviewKey(value)) throw new InvalidValuesError('a review key must be a random UUID');
    return value;
  }

  /** The profile's review key (strongly consistent); undefined without a profile or a key. */
  async #reviewKey(user: UserId): Promise<string | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: profileKey(user), ConsistentRead: true }));
    if (result.Item === undefined) return undefined;
    const parsed = ProfileView.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored profile does not match its schema');
    const reviewKey = parsed.data[COACH_REVIEW_KEY_ATTRIBUTE];
    if (reviewKey !== undefined && !isCoachReviewKey(reviewKey)) throw new CorruptItemError('stored review key is not valid');
    return reviewKey;
  }

  public async deleteAllOf(user: UserId): Promise<void> {
    const oldKey = await this.#reviewKey(user);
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
    // A record written while the first pass ran (an old coach function during a deploy).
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
