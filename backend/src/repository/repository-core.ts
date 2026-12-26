// Shared plumbing of the repository families (M19-T36): the context they run on, the checks and conversions every write uses, and the
// transactional and paged reads. Rules of the repository: see repository.ts.
import { ConditionalCheckFailedException, TransactionCanceledException, TransactionConflictException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandInput, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { AccountDeletedError, CorruptItemError, InvalidKeyError, InvalidValuesError, ItemNotFoundError, WriteConflictError } from './errors.ts';
import { canonicalBarcode, tombstoneKey } from './keys.ts';
import type { Key } from './keys.ts';
import { LastKey } from './repository-schemas.ts';
import type { BrewKeyLayout, ListOptions, Page } from './repository-types.ts';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/** What every function of a family needs from the repository: the client, the table and the injectable clock, ids and waits. */
export interface RepoContext {
  readonly client: DynamoDBDocumentClient;
  readonly table: string;
  readonly now: () => Date;
  readonly newId: (now: Date) => string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly newReviewKey: () => string;
  /** The layout new and touched brews are written in (ADR 0103). */
  readonly brewKeyLayout: BrewKeyLayout;
}

/** The part of the context that the reads and the guarded transaction below need. */
export type TableContext = Pick<RepoContext, 'client' | 'table' | 'now'>;

export type TransactItems = NonNullable<TransactWriteCommandInput['TransactItems']>;

export function byId<T>(id: (item: T) => string): (a: T, b: T) => number {
  return (a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0);
}


export function validValues<T>(schema: z.ZodType<T>, values: unknown, what: string): T {
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new InvalidValuesError(`invalid ${what}`);
  return parsed.data;
}

export function storedItem<T extends { pk: string }>(schema: z.ZodType<T>, item: unknown, expectedPk: string, what: string): T {
  const parsed = schema.safeParse(item);
  if (!parsed.success) throw new CorruptItemError(`stored ${what} does not match its schema`);
  // Defence in depth: the key was built from expectedPk, but never return an item from elsewhere.
  if (parsed.data.pk !== expectedPk) throw new CorruptItemError(`stored ${what} is outside the expected partition`);
  return parsed.data;
}

export function canonicalBarcodeValue(value: unknown): string {
  try {
    return canonicalBarcode(value);
  } catch (error) {
    if (error instanceof InvalidKeyError) throw new InvalidValuesError('invalid barcode', { cause: error });
    throw error;
  }
}

export function isConditionFailure(error: unknown): boolean {
  return error instanceof ConditionalCheckFailedException;
}

/**
 * Index of each item whose condition failed in a cancelled transaction; undefined if not a cancellation.
 *
 * A transaction cancelled only because another transaction was writing one of
 * its items at the same time (reason `TransactionConflict`, for example two
 * brews counted on one shelf entry, ADR 0012) wrote nothing and is safe to
 * repeat: it throws WriteConflictError, which the API retries.
 */
export function failedConditions(error: unknown): number[] | undefined {
  if (!(error instanceof TransactionCanceledException)) return undefined;
  const reasons = error.CancellationReasons ?? [];
  const failed = reasons.flatMap((reason, index) => (reason.Code === 'ConditionalCheckFailed' ? [index] : []));
  if (failed.length === 0 && reasons.some((reason) => reason.Code === 'TransactionConflict')) {
    throw new WriteConflictError('a concurrent transaction wrote the same item', { cause: error });
  }
  return failed;
}

/** A single-item write that met an item inside an ongoing transaction: nothing was written; safe to repeat. */
export function rethrowConflict(error: unknown): void {
  if (error instanceof TransactionConflictException) {
    throw new WriteConflictError('a concurrent transaction wrote the same item', { cause: error });
  }
}

export function epochSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export function limitOf(options: ListOptions): number {
  const limit = options.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new InvalidValuesError('invalid limit');
  return limit;
}

export async function getItem(ctx: TableContext, key: Key): Promise<unknown> {
  const result = await ctx.client.send(new GetCommand({ TableName: ctx.table, Key: key, ConsistentRead: true }));
  return result.Item;
}

/**
 * ConditionCheck: the caller's account tombstone is not in force. An expired
 * tombstone that TTL has not removed yet no longer blocks (ADR 0017,
 * Addendum): it outlived every token issued before the deletion.
 */
export function notDeleted(ctx: TableContext, user: UserId): NonNullable<TransactItems[number]['ConditionCheck']> {
  return {
    TableName: ctx.table,
    Key: tombstoneKey(user),
    ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
    ExpressionAttributeValues: { ':now': epochSeconds(ctx.now()) },
  };
}

/**
 * One transaction of the caller's: `items`, then the tombstone check as the
 * last item, so the indices callers inspect on failure stay the same. A
 * failed tombstone check is AccountDeletedError; any other error is thrown
 * as it came.
 */
export async function transactAs(ctx: TableContext, user: UserId, items: TransactItems): Promise<void> {
  const guard = items.length;
  try {
    await ctx.client.send(new TransactWriteCommand({ TransactItems: [...items, { ConditionCheck: notDeleted(ctx, user) }] }));
  } catch (error) {
    if (error instanceof TransactionCanceledException && error.CancellationReasons?.[guard]?.Code === 'ConditionalCheckFailed') {
      throw new AccountDeletedError('the account is deleted', { cause: error });
    }
    throw error;
  }
}

/** Every item of `pk` (with `prefix` on the sort key, if given), all pages, strongly consistent. */
export async function queryAll(ctx: TableContext, pk: string, prefix: string | undefined, projection?: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const input: QueryCommandInput = {
      TableName: ctx.table,
      KeyConditionExpression: prefix === undefined ? 'pk = :pk' : 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: prefix === undefined ? { ':pk': pk } : { ':pk': pk, ':prefix': prefix },
      ConsistentRead: true,
      ...(projection === undefined ? {} : { ProjectionExpression: projection }),
      ...(start === undefined ? {} : { ExclusiveStartKey: start }),
    };
    const result = await ctx.client.send(new QueryCommand(input));
    items.push(...((result.Items ?? []) as Record<string, unknown>[]));
    start = result.LastEvaluatedKey;
  } while (start !== undefined);
  return items;
}

/** The pages of a strongly consistent Query of the table, one request per page, only as far as the caller reads. */
export async function* queryPages(
  ctx: RepoContext,
  query: Pick<QueryCommandInput, 'KeyConditionExpression' | 'FilterExpression' | 'ProjectionExpression' | 'ExpressionAttributeNames' | 'ExpressionAttributeValues'>,
): AsyncGenerator<Record<string, unknown>[]> {
  let start: Record<string, unknown> | undefined;
  do {
    const input: QueryCommandInput = { TableName: ctx.table, ...query, ConsistentRead: true, ...(start === undefined ? {} : { ExclusiveStartKey: start }) };
    const result = await ctx.client.send(new QueryCommand(input));
    yield (result.Items ?? []) as Record<string, unknown>[];
    start = result.LastEvaluatedKey;
  } while (start !== undefined);
}

/** Runs a transaction on an item that existed; on a failed condition, tells "gone" from "raced". */
export async function transactOnExisting(ctx: RepoContext, user: UserId, transactItems: TransactItems, stillThere: () => Promise<unknown>): Promise<void> {
  try {
    await transactAs(ctx, user, transactItems);
  } catch (error) {
    if (!failedConditions(error)?.length) throw error;
    if ((await stillThere()) === undefined) throw new ItemNotFoundError('no such item');
    throw new WriteConflictError('the item changed during the write');
  }
}

/**
 * One page of a list of the caller, newest first (strongly consistent). `skip` drops items in code after they were read (a v1 brew
 * with a v2 twin, ADR 0103): a Query's `Limit` counts items read, not kept, so the page is read on until it holds `limit` kept items
 * or the range ends, and the next cursor is the last key READ, kept or skipped. A page of only skipped items still has a cursor.
 */
export async function listUserItems<T>(
  ctx: TableContext & Partial<RepoContext>,
  pk: string,
  prefix: string,
  options: ListOptions,
  isSortKey: (sk: string) => boolean,
  toRecord: (item: unknown) => T,
  skip?: (item: Record<string, unknown>) => boolean,
): Promise<Page<T>> {
  const limit = limitOf(options);
  const items: T[] = [];
  // Only the sort key comes from the cursor; the partition is always the caller's.
  let start: Record<string, unknown> | undefined = options.cursor === undefined ? undefined : { pk, sk: decodeCursor(options.cursor, isSortKey) };
  for (;;) {
    const input: QueryCommandInput = {
      TableName: ctx.table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix },
      ScanIndexForward: false,
      ConsistentRead: true,
      // At most what is still missing: every item read can be kept, so this request cannot overshoot the page.
      Limit: limit - items.length,
      ...(start === undefined ? {} : { ExclusiveStartKey: start }),
    };
    const result = await ctx.client.send(new QueryCommand(input));
    for (const item of (result.Items ?? []) as Record<string, unknown>[]) {
      if (skip?.(item) !== true) items.push(toRecord(item));
    }
    const last = LastKey.safeParse(result.LastEvaluatedKey);
    if (!last.success) return { items };
    if (items.length >= limit) return { items, nextCursor: encodeCursor(last.data.sk) };
    start = { pk, sk: last.data.sk };
  }
}
