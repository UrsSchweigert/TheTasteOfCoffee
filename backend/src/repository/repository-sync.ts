// The change cursor and the idempotency keys (ADR 0101, docs/05 Data model). Part of the repository.
//
// Change cursor. Every write of a shelf entry, brew or recipe adds, in its own transaction, one unconditional update of the caller's
// marker `SYNC#<list>` (`lastChangeAt`); a delete also puts one `SYNC_DELETED#<list>#<time>#<id>` record (ids only, TTL). An incremental
// pull (`since`) first reads the marker (one strongly consistent GetItem): if nothing changed since the cursor it answers with an empty
// page and the same cursor and reads nothing else. Otherwise it reads the deletion records of the window (ascending, 100 ids a page),
// then the list's items with a filter on `updatedAt` (descending, as the full list). There is no index: the filtered Query of the
// caller's own list is as large a read as the full pull, so the saving is the answer's size and the app's work, not read units, and the
// common case (no change) is one read. A write that was not marked (an account from before this change) leaves no marker: it counts as changed.
//
// The cursor is a time. A pull stamps `now - SYNC_OVERLAP_MS`, not `now`, so a write that was assigned its time before the pull and
// committed after it is seen by the next pull as well (a repeat is harmless, the app upserts by id). The time of every page of one pull
// is the stamp made on its first page, and the API carries it in its signed page cursor.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { AccountDeletedError, CorruptItemError, InvalidCursorError, InvalidValuesError } from './errors.ts';
import { idempotencyKey, parseSyncDeletedSortKey, syncDeletedKey, syncDeletedPrefix, syncMarkerKey, userPk, utcOf } from './keys.ts';
import type { IdempotentRoute, SyncList } from './keys.ts';
import { epochSeconds, failedConditions, getItem, limitOf, transactAs } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import { LastKey } from './repository-schemas.ts';
import {
  IDEMPOTENCY_TTL_SECONDS,
  ITEM_TYPE,
  SYNC_DELETED_PAGE,
  SYNC_DELETED_TTL_SECONDS,
  SYNC_MARKER_SLACK_MS,
  SYNC_OVERLAP_MS,
  SYNC_RESYNC_WINDOW_MS,
} from './repository-types.ts';
import type { ListOptions } from './repository-types.ts';

// ---- the writes' part of the change cursor ----

/** Transaction item: the caller's marker of `list` says "changed now". Unconditional, so it never fails a write. */
export function touchSync(ctx: RepoContext, user: UserId, list: SyncList): NonNullable<TransactItems[number]> {
  return {
    Update: {
      TableName: ctx.table,
      Key: syncMarkerKey(user, list),
      UpdateExpression: 'SET #type = :type, lastChangeAt = :now',
      ExpressionAttributeNames: { '#type': 'type' },
      ExpressionAttributeValues: { ':type': ITEM_TYPE.syncMarker, ':now': utcOf(ctx.now()) },
    },
  };
}

/** Transaction items of a delete: the marker, and the record of the deleted id (ids only), with its TTL. */
export function syncDeleteItems(ctx: RepoContext, user: UserId, list: SyncList, itemId: string): TransactItems {
  const now = ctx.now();
  return [
    touchSync(ctx, user, list),
    {
      Put: {
        TableName: ctx.table,
        Item: { ...syncDeletedKey(user, list, now, itemId), type: ITEM_TYPE.syncDeleted, list, itemId, deletedAt: utcOf(now), expires_at: epochSeconds(now) + SYNC_DELETED_TTL_SECONDS },
      },
    },
  ];
}

// ---- reading changes ----

export interface ChangeQuery extends ListOptions {
  /** The cursor of the earlier pull, as milliseconds since the epoch. Absent: a full pull. */
  readonly since?: number;
  /** The stamp of this pull, from its first page (the page cursor); absent on the first page. */
  readonly stamp?: number;
  /** A position in the pull (`D...` deletions, `I...` items), made by this module. Absent: the start. */
  readonly cursor?: string;
}

export interface ChangePage<T> {
  readonly items: T[];
  readonly deletedIds: string[];
  /** The position of the next page (an opaque string of this module); absent on the last page. */
  readonly nextCursor?: string;
  /** The cursor to keep (ms): the one given when nothing changed, else the stamp of this pull. Absent with `fullResync`. */
  readonly stamp?: number;
  /** The cursor is older than the deletion records reach: nothing is read, the app pulls in full. */
  readonly fullResync?: true;
}

const DeletedRecord = z.object({ pk: z.string(), sk: z.string(), itemId: z.string() });
const Marker = z.object({ lastChangeAt: z.string() });

/** The position of a page: which part of the pull and the last sort key read. */
function position(cursor: string | undefined, fallback: 'D' | 'I'): { phase: 'D' | 'I'; after?: string } {
  if (cursor === undefined) return { phase: fallback };
  const phase = cursor.charAt(0);
  if (phase !== 'D' && phase !== 'I') throw new InvalidCursorError('invalid cursor');
  const rest = cursor.slice(1);
  return rest === '' ? { phase } : { phase, after: rest };
}

/**
 * One page of the changes of one list of the caller. `since` absent: the whole list newest first, as `listUserItems`, plus the stamp.
 * `since` present: the deletions of the window and the items changed in it (see the module comment).
 */
export async function listChanges<T>(
  ctx: RepoContext,
  user: UserId,
  list: SyncList,
  itemPrefix: string,
  isItemSortKey: (sk: string) => boolean,
  toRecord: (item: unknown) => T,
  query: ChangeQuery,
  skip?: (item: Record<string, unknown>) => boolean,
): Promise<ChangePage<T>> {
  const limit = limitOf(query);
  const nowMs = ctx.now().getTime();
  const { since } = query;
  if (since !== undefined && (!Number.isSafeInteger(since) || since < 0)) throw new InvalidValuesError('invalid cursor time');
  if (since !== undefined && since < nowMs - SYNC_RESYNC_WINDOW_MS) return { items: [], deletedIds: [], fullResync: true };
  const stamp = query.stamp ?? Math.max(since ?? 0, nowMs - SYNC_OVERLAP_MS);
  const { phase, after } = position(query.cursor, since === undefined ? 'I' : 'D');
  if (since === undefined && phase === 'D') throw new InvalidCursorError('invalid cursor');
  const pk = userPk(user);

  // Nothing changed since the cursor: one read, the same cursor.
  if (since !== undefined && query.cursor === undefined) {
    const marker = await getItem(ctx, syncMarkerKey(user, list));
    const parsed = marker === undefined ? undefined : Marker.safeParse(marker);
    if (parsed !== undefined && !parsed.success) throw new CorruptItemError('stored change marker does not match its schema');
    if (parsed === undefined) {
      // No marker: an account that never wrote since the markers exist, or a deleted account that came back with the same user id and
      // an old cursor. Its deletions cannot be known, so the app pulls in full. The marker is made now (never overwritten), so the next
      // cursor, made after it, converges: one more read of the list, then the one-read answer.
      await putMarkerIfAbsent(ctx, user, list);
      return { items: [], deletedIds: [], fullResync: true };
    }
    if (parsed.data.lastChangeAt < utcOf(new Date(Math.max(0, since - SYNC_MARKER_SLACK_MS)))) {
      return { items: [], deletedIds: [], stamp: since };
    }
  }

  let deletedIds: string[] = [];
  if (phase === 'D' && since !== undefined) {
    const input: QueryCommandInput = {
      TableName: ctx.table,
      KeyConditionExpression: 'pk = :pk AND sk BETWEEN :from AND :to',
      ExpressionAttributeValues: { ':pk': pk, ':from': `${syncDeletedPrefix(list)}${utcOf(new Date(since))}`, ':to': `${syncDeletedPrefix(list)}9999-12-31T23:59:59.999Z#~` },
      ConsistentRead: true,
      Limit: SYNC_DELETED_PAGE,
      ...(after === undefined ? {} : { ExclusiveStartKey: { pk, sk: decodeCursor(after, (sk) => parseSyncDeletedSortKey(sk)?.list === list) } }),
    };
    const result = await ctx.client.send(new QueryCommand(input));
    const records = (result.Items ?? []).map((item) => {
      const parsed = DeletedRecord.safeParse(item);
      if (!parsed.success || parsed.data.pk !== pk || parseSyncDeletedSortKey(parsed.data.sk)?.id !== parsed.data.itemId) throw new CorruptItemError('stored deletion record does not match its key');
      return parsed.data;
    });
    deletedIds = records.map((record) => record.itemId);
    const last = LastKey.safeParse(result.LastEvaluatedKey);
    // A page of deletions only; the items follow on the next request.
    if (last.success) return { items: [], deletedIds, nextCursor: `D${encodeCursor(last.data.sk)}`, stamp };
    // The deletions are exhausted: the items follow in this answer.
    const items = await changedItems(ctx, pk, itemPrefix, isItemSortKey, toRecord, limit, since, undefined, skip);
    return { ...items, deletedIds, stamp };
  }
  const items = await changedItems(ctx, pk, itemPrefix, isItemSortKey, toRecord, limit, since, after, skip);
  return { ...items, deletedIds, stamp };
}

async function putMarkerIfAbsent(ctx: RepoContext, user: UserId, list: SyncList): Promise<void> {
  try {
    // With the tombstone check, so a deleted account gets nothing written back into its emptied partition.
    await transactAs(ctx, user, [
      {
        Put: {
          TableName: ctx.table,
          Item: { ...syncMarkerKey(user, list), type: ITEM_TYPE.syncMarker, lastChangeAt: utcOf(ctx.now()) },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
    ]);
  } catch (error) {
    // Already there (a write made it first), or the account is deleted: either way nothing to do.
    if (!(error instanceof AccountDeletedError) && !(failedConditions(error)?.length)) throw error;
  }
}

/**
 * The items phase: newest first; with `since` only items changed at or after it (an item with no `updatedAt` counts as changed).
 * `skip` drops an item in code after it was read (a v1 brew with a v2 twin, ADR 0103). Without `since` a request reads at most the
 * missing number of items, so the page is read on until it is full or the range ends, and the cursor is the last key read, skipped
 * ones included (a page of only skipped items still has one). With `since` the Query is filtered on the server and reads on until more
 * than a page of kept items is found; the cursor is the last kept key, so the items after it are read again by the next page.
 */
async function changedItems<T>(
  ctx: RepoContext,
  pk: string,
  prefix: string,
  isSortKey: (sk: string) => boolean,
  toRecord: (item: unknown) => T,
  limit: number,
  since: number | undefined,
  after: string | undefined,
  skip?: (item: Record<string, unknown>) => boolean,
): Promise<{ items: T[]; nextCursor?: string }> {
  const filtered = since !== undefined;
  const found: { sk: string; item: unknown }[] = [];
  let start: Record<string, unknown> | undefined = after === undefined ? undefined : { pk, sk: decodeCursor(after, isSortKey) };
  let lastRead: string | undefined;
  do {
    const input: QueryCommandInput = {
      TableName: ctx.table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': pk, ':prefix': prefix, ...(filtered ? { ':since': utcOf(new Date(since)) } : {}) },
      ...(filtered ? { FilterExpression: 'updatedAt >= :since OR attribute_not_exists(updatedAt)' } : { Limit: limit - found.length }),
      ScanIndexForward: false,
      ConsistentRead: true,
      ...(start === undefined ? {} : { ExclusiveStartKey: start }),
    };
    const result = await ctx.client.send(new QueryCommand(input));
    for (const item of result.Items ?? []) {
      const sk = (item as { sk?: unknown }).sk;
      if (typeof sk !== 'string') throw new CorruptItemError('a listed item has no sort key');
      if (skip?.(item as Record<string, unknown>) === true) continue;
      found.push({ sk, item });
    }
    const last = LastKey.safeParse(result.LastEvaluatedKey);
    start = last.success ? { pk, sk: last.data.sk } : undefined;
    lastRead = last.success ? last.data.sk : lastRead;
    // Filtered: go on until more than a page is found or the list ends. Unfiltered: until the page holds `limit` kept items.
    if (filtered ? found.length > limit : found.length >= limit) break;
  } while (start !== undefined);
  const kept = found.slice(0, limit);
  const lastKept = kept.at(-1);
  const items = kept.map((entry) => toRecord(entry.item));
  if (filtered) {
    const hasMore = found.length > limit || start !== undefined;
    return { items, ...(hasMore && lastKept !== undefined ? { nextCursor: `I${encodeCursor(lastKept.sk)}` } : {}) };
  }
  return { items, ...(start !== undefined && lastRead !== undefined ? { nextCursor: `I${encodeCursor(lastRead)}` } : {}) };
}

// ---- idempotency keys ----

export interface IdempotencyEntry {
  /** SHA-256 of the canonical parsed body, hex. */
  readonly bodyHash: string;
  /** The id of what the first request created. */
  readonly resultId: string;
}

/** What a create stores with its Idempotency-Key. `replaces`: the id of an earlier result that is gone, whose key this one takes over. */
export interface IdempotencyWrite {
  readonly route: IdempotentRoute;
  readonly key: string;
  readonly bodyHash: string;
  readonly replaces?: string;
}

const IdempotencyItem = z.object({ pk: z.string(), sk: z.string(), bodyHash: z.string().regex(/^[0-9a-f]{64}$/), resultId: z.string(), expires_at: z.number() });

/** The caller's key, if it was used less than 24 hours ago (an expired item the TTL has not removed yet is not a key). One strongly consistent GetItem. */
export async function getIdempotencyEntry(ctx: RepoContext, user: UserId, route: IdempotentRoute, key: string): Promise<IdempotencyEntry | undefined> {
  const itemKey = idempotencyKey(user, route, key);
  const item = await getItem(ctx, itemKey);
  if (item === undefined) return undefined;
  const parsed = IdempotencyItem.safeParse(item);
  if (!parsed.success || parsed.data.pk !== itemKey.pk || parsed.data.sk !== itemKey.sk) throw new CorruptItemError('stored idempotency key does not match its schema');
  if (parsed.data.expires_at <= epochSeconds(ctx.now())) return undefined;
  return { bodyHash: parsed.data.bodyHash, resultId: parsed.data.resultId };
}

/**
 * The transaction item of a create that carries a key: stored with the created id, conditional on there being no live key (an expired
 * one, or the one of a result that has since been deleted, may be replaced). Its failure means another request stored it first.
 */
export function idempotencyPut(ctx: RepoContext, user: UserId, write: IdempotencyWrite, resultId: string): NonNullable<TransactItems[number]> {
  const now = ctx.now();
  const replaces = write.replaces;
  return {
    Put: {
      TableName: ctx.table,
      Item: {
        ...idempotencyKey(user, write.route, write.key),
        type: ITEM_TYPE.idempotency,
        bodyHash: write.bodyHash,
        resultId,
        createdAt: utcOf(now),
        expires_at: epochSeconds(now) + IDEMPOTENCY_TTL_SECONDS,
      },
      ConditionExpression: replaces === undefined ? 'attribute_not_exists(pk) OR expires_at <= :now' : 'attribute_not_exists(pk) OR expires_at <= :now OR resultId = :replaces',
      ExpressionAttributeValues: { ':now': epochSeconds(now), ...(replaces === undefined ? {} : { ':replaces': replaces }) },
    },
  };
}
