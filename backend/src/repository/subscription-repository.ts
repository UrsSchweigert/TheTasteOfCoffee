// The subscription writes (task M4-T10, ADR 0046 point 7): the record on the profile item,
// the owner item that ties an Apple original transaction to one account, and the consumed
// notification marker. Its own class, like AggregateRepository, so repository.ts stays
// the home of the user's own data.
//
// Items:
// - `USER#<sub>` / `PROFILE`, attribute `subscription`: the contract's Subscription plus
//   `revoked_at` (what the entitlement reads, M4-T8) and the bookkeeping `original_transaction_id`,
//   `signed_date` (Apple's signedDate of the applied payload, epoch ms) and `notification_uuid`.
//   Written only by an Update that requires the profile item to exist (never creates one).
// - `APPLE_TX#<originalTransactionId>` / `OWNER` {sub}: first account to post it owns it.
//   Written with `attribute_not_exists(pk) OR sub = :sub`. Deleted with the account.
// - `USER#<sub>` / `APPLE_TX#<originalTransactionId>`: the caller's side of it, so account
//   deletion (Repository.deleteUserPartition) finds the owner item.
// - `APPLE_NOTIF#<uuid>` / `META` with `expires_at` (TTL): a consumed notification.
//
// Ordering: a payload applies only if its signedDate is strictly later than the stored one
// (newest wins, a duplicate or an older payload changes nothing). The decision is read first
// (strongly consistent) and every write repeats it as a condition, so a race writes nothing
// and surfaces as WriteConflictError (the router repeats the call).
// Nothing here logs; errors carry no ids.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { UserId } from '../auth/user-id.ts';
import { SubscriptionSchema, TimestampSchema } from '../generated/contract.ts';
import type { Subscription } from '../generated/contract.ts';
import { AccountDeletedError, CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { SORT_KEY, appleNotificationKey, appleOwnerKey, profileKey, storedUserKeys, userAppleTransactionKey, utcOf } from './keys.ts';
import type { Key } from './keys.ts';

/** A consumed notification marker lives this long (Apple retries for about three days). */
export const NOTIFICATION_MARKER_TTL_SECONDS = 7 * 24 * 60 * 60;

const ITEM = { owner: 'APPLE_TX_OWNER', userOwner: 'APPLE_TX', notification: 'APPLE_NOTIFICATION' } as const;

export interface SubscriptionWrite {
  readonly originalTransactionId: string;
  readonly subscription: Subscription;
  /** Set when Apple revoked or refunded the transaction. */
  readonly revokedAt?: string | undefined;
  /** Apple's signedDate of the payload, epoch milliseconds. */
  readonly signedDate: number;
}

export type ClaimOutcome = 'applied' | 'stale' | 'owned_by_other' | 'no_profile' | 'rejected';
export type NotificationOutcome = 'applied' | 'stale' | 'replay' | 'unknown';

const WriteSchema = z.object({
  originalTransactionId: z.string(),
  subscription: SubscriptionSchema,
  revokedAt: TimestampSchema.optional(),
  signedDate: z.number().int().nonnegative(),
});

const ProfileBookkeeping = z.object({
  pk: z.string(),
  sk: z.string(),
  subscription: z
    .object({ original_transaction_id: z.string().optional(), signed_date: z.number().int().optional(), expires_at: TimestampSchema.optional(), revoked_at: TimestampSchema.optional() })
    .optional(),
});
const OwnerItem = z.object({ pk: z.string(), sk: z.string(), sub: z.string() });
const MarkerItem = z.object({ pk: z.string(), sk: z.string(), expires_at: z.number() });

export interface SubscriptionRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

type TransactItems = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>;

function storedSubscription(write: z.infer<typeof WriteSchema>, notificationUuid?: string): Record<string, unknown> {
  return {
    ...write.subscription,
    ...(write.revokedAt === undefined ? {} : { revoked_at: write.revokedAt }),
    original_transaction_id: write.originalTransactionId,
    signed_date: write.signedDate,
    ...(notificationUuid === undefined ? {} : { notification_uuid: notificationUuid }),
  };
}

function failedIndexes(error: unknown): number[] | undefined {
  if (!(error instanceof TransactionCanceledException)) return undefined;
  const reasons = error.CancellationReasons ?? [];
  const failed = reasons.flatMap((reason, index) => (reason.Code === 'ConditionalCheckFailed' ? [index] : []));
  if (failed.length === 0 && reasons.some((reason) => reason.Code === 'TransactionConflict')) {
    throw new WriteConflictError('a concurrent transaction wrote the same item', { cause: error });
  }
  return failed;
}

export class SubscriptionRepository {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: SubscriptionRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * POST /subscription/transactions: writes the caller's subscription record from a verified
   * transaction and claims its original transaction id. 'owned_by_other': another account owns
   * the id (nothing written). 'no_profile': the caller has no profile item yet (nothing
   * written; the record needs the profile's creation time). 'stale': the stored record is as
   * new or newer (nothing written).
   */
  public async claimSubscription(user: UserId, input: SubscriptionWrite): Promise<ClaimOutcome> {
    if (!UserId.is(user)) throw new InvalidValuesError('a UserId from userIdFromEvent is required');
    let write = this.#valid(input);
    const ownerKey = appleOwnerKey(write.originalTransactionId);
    const owner = await this.#get(ownerKey);
    const ownerSub = owner === undefined ? undefined : this.#ownerOf(owner, ownerKey);
    // A revoked transaction only lowers access: it is applied for the account that already owns the id, and never claims one.
    if (write.revokedAt !== undefined && ownerSub !== user.value) return 'rejected';
    if (ownerSub !== undefined && ownerSub !== user.value) return 'owned_by_other';
    const profile = await this.#profile(profileKey(user));
    if (profile === undefined) return 'no_profile';
    const stored = profile.subscription?.signed_date;
    if (stored !== undefined && write.signedDate <= stored) return 'stale';
    // The app re-posts the transaction as StoreKit has it, without the billing grace period a notification stored:
    // for the same original transaction the later expiry stays (a revocation is the exception: it is applied as is).
    const current = profile.subscription;
    if (write.revokedAt === undefined && current?.revoked_at === undefined && current?.original_transaction_id === write.originalTransactionId && current.expires_at !== undefined) {
      if (Date.parse(current.expires_at) > Date.parse(write.subscription.expires_at)) {
        write = { ...write, subscription: { ...write.subscription, expires_at: current.expires_at } };
      }
    }

    const at = utcOf(this.#now());
    const items: TransactItems = [
      {
        Put: {
          TableName: this.#table,
          Item: { ...ownerKey, type: ITEM.owner, sub: user.value, createdAt: at },
          ConditionExpression: 'attribute_not_exists(pk) OR #owner = :owner',
          ExpressionAttributeNames: { '#owner': 'sub' },
          ExpressionAttributeValues: { ':owner': user.value },
        },
      },
      { Put: { TableName: this.#table, Item: { ...userAppleTransactionKey(user, write.originalTransactionId), type: ITEM.userOwner, createdAt: at } } },
      {
        Update: {
          TableName: this.#table,
          Key: profileKey(user),
          UpdateExpression: 'SET #subscription = :subscription',
          // The write rests on what was read (the kept expiry, the revocation): it commits only if the stored
          // signed_date is still the one read, so a notification in between makes it conflict and the call is repeated.
          ConditionExpression: stored === undefined ? 'attribute_exists(pk) AND attribute_not_exists(#subscription.#signed)' : 'attribute_exists(pk) AND #subscription.#signed = :read',
          ExpressionAttributeNames: { '#subscription': 'subscription', '#signed': 'signed_date' },
          ExpressionAttributeValues: { ':subscription': storedSubscription(write), ...(stored === undefined ? {} : { ':read': stored }) },
        },
      },
    ];
    try {
      await this.#transact(storedUserKeys(user.value).tombstone, items);
    } catch (error) {
      if (error instanceof AccountDeletedError) throw error;
      const failed = failedIndexes(error);
      if (failed?.includes(0)) return 'owned_by_other';
      if (failed?.length) throw new WriteConflictError('the profile changed during the write', { cause: error });
      throw error;
    }
    return 'applied';
  }

  /**
   * POST /apple/notifications, after the payload verified: applies the transaction fields of a
   * notification to the account that owns its original transaction id. 'unknown': no owner, no
   * profile, or the account is being deleted (nothing written, answer 200). 'replay': the uuid was
   * consumed. 'stale': the stored record is as new or newer, or belongs to another original
   * transaction of the account. 'applied': the record and the marker were written together.
   * `onAccount`, if given, receives the id of the owning account once it is read (for the audit
   * record, M4-T35); it changes nothing here.
   */
  public async applyNotification(input: SubscriptionWrite, notificationUuid: string, onAccount?: (sub: string) => void): Promise<NotificationOutcome> {
    const write = this.#valid(input);
    const markerKey = appleNotificationKey(notificationUuid);
    const now = this.#now();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const marker = await this.#get(markerKey);
    if (marker !== undefined && this.#markerExpiry(marker, markerKey) > nowSeconds) return 'replay';

    const ownerKey = appleOwnerKey(write.originalTransactionId);
    const owner = await this.#get(ownerKey);
    if (owner === undefined) return 'unknown';
    const sub = this.#ownerOf(owner, ownerKey);
    const account = storedUserKeys(sub);
    onAccount?.(sub);
    const profile = await this.#profile({ pk: account.pk, sk: SORT_KEY.profile });
    if (profile === undefined) return 'unknown';
    const current = profile.subscription;
    if (current !== undefined) {
      if (current.original_transaction_id !== write.originalTransactionId) return 'stale';
      if (current.signed_date !== undefined && write.signedDate <= current.signed_date) return 'stale';
    }

    const items: TransactItems = [
      {
        Put: {
          TableName: this.#table,
          Item: { ...markerKey, type: ITEM.notification, expires_at: nowSeconds + NOTIFICATION_MARKER_TTL_SECONDS },
          ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
          ExpressionAttributeValues: { ':now': nowSeconds },
        },
      },
      {
        Update: {
          TableName: this.#table,
          Key: { pk: account.pk, sk: SORT_KEY.profile },
          UpdateExpression: 'SET #subscription = :subscription',
          ConditionExpression:
            'attribute_exists(pk) AND (attribute_not_exists(#subscription) OR (#subscription.#original = :original AND (attribute_not_exists(#subscription.#signed) OR #subscription.#signed < :signed)))',
          ExpressionAttributeNames: { '#subscription': 'subscription', '#original': 'original_transaction_id', '#signed': 'signed_date' },
          ExpressionAttributeValues: {
            ':subscription': storedSubscription(write, notificationUuid.toLowerCase()),
            ':original': write.originalTransactionId,
            ':signed': write.signedDate,
          },
        },
      },
      {
        ConditionCheck: {
          TableName: this.#table,
          Key: ownerKey,
          ConditionExpression: '#owner = :owner',
          ExpressionAttributeNames: { '#owner': 'sub' },
          ExpressionAttributeValues: { ':owner': sub },
        },
      },
    ];
    try {
      await this.#transact(account.tombstone, items);
    } catch (error) {
      if (error instanceof AccountDeletedError) return 'unknown';
      const failed = failedIndexes(error);
      if (failed?.includes(0)) return 'replay';
      if (failed?.length) throw new WriteConflictError('the profile or its owner changed during the write', { cause: error });
      throw error;
    }
    return 'applied';
  }

  #valid(input: SubscriptionWrite): z.infer<typeof WriteSchema> {
    const parsed = WriteSchema.safeParse(input);
    if (!parsed.success) throw new InvalidValuesError('invalid subscription write');
    return parsed.data;
  }

  #ownerOf(item: unknown, key: Key): string {
    const parsed = OwnerItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.sk !== key.sk) throw new CorruptItemError('stored owner item is invalid');
    return parsed.data.sub;
  }

  #markerExpiry(item: unknown, key: Key): number {
    const parsed = MarkerItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.sk !== key.sk) throw new CorruptItemError('stored notification marker is invalid');
    return parsed.data.expires_at;
  }

  async #profile(key: Key): Promise<z.infer<typeof ProfileBookkeeping> | undefined> {
    const item = await this.#get(key);
    if (item === undefined) return undefined;
    const parsed = ProfileBookkeeping.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.sk !== key.sk) throw new CorruptItemError('stored profile is invalid');
    return parsed.data;
  }

  async #get(key: Key): Promise<unknown> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item;
  }

  /** The items, then the account's tombstone check as the last item (an expired tombstone no longer blocks). */
  async #transact(tombstone: Key, items: TransactItems): Promise<void> {
    const guard = items.length;
    const nowSeconds = Math.floor(this.#now().getTime() / 1000);
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: [
            ...items,
            {
              ConditionCheck: {
                TableName: this.#table,
                Key: tombstone,
                ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
                ExpressionAttributeValues: { ':now': nowSeconds },
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.[guard]?.Code === 'ConditionalCheckFailed') {
        throw new AccountDeletedError('the account is deleted', { cause: error });
      }
      throw error;
    }
  }
}
