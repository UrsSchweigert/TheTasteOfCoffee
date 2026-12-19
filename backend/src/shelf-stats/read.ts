// The operator's read of the shelf statistics (ADR 0086 point 2): one page of coffees and the time of the last run.
// GetItem and Query on the one admin-only partition, nothing else: no Scan, no write (the admin read role has no
// more). It decodes every item through the stored schemas and fails closed on one that does not fit.
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AdminShelfStatsItem } from '../generated/admin.ts';
import { decodeCursor, encodeCursor } from '../repository/cursor.ts';
import { CorruptItemError } from '../repository/errors.ts';
import { SHELF_STATS_BEAN_PREFIX, SHELF_STATS_PARTITION, parseShelfStatsBeanSortKey, shelfStatsMetaKey } from './layout.ts';
import type { ShelfStatsKey } from './layout.ts';
import { StoredBeanItem, StoredMetaItem, itemOf } from './schema.ts';

const MAX_PAGE = 100;

export interface ShelfStatsPageRead {
  /** The time of the last successful run; absent while no run has written yet. */
  readonly computedAt?: string;
  readonly items: readonly AdminShelfStatsItem[];
  readonly nextCursor?: string;
}

export class ShelfStatsReader {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string }) {
    if (options.tableName === '') throw new RangeError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
  }

  /**
   * One page of coffees in bean id order, and the time of the last run. Throws `InvalidCursorError` for a cursor that
   * is not a position in this list and `CorruptItemError` for a stored item that does not fit its schema.
   */
  public async readPage(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<ShelfStatsPageRead> {
    const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
    let start: ShelfStatsKey | undefined;
    if (options.cursor !== undefined) {
      const sk = decodeCursor(options.cursor, (value) => parseShelfStatsBeanSortKey(value) !== undefined);
      start = { pk: SHELF_STATS_PARTITION, sk };
    }
    const [meta, page] = await Promise.all([
      this.#client.send(new GetCommand({ TableName: this.#table, Key: shelfStatsMetaKey() })),
      this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
          ExpressionAttributeValues: { ':pk': SHELF_STATS_PARTITION, ':prefix': SHELF_STATS_BEAN_PREFIX },
          ScanIndexForward: true,
          Limit: limit + 1,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      ),
    ]);
    let computedAt: string | undefined;
    if (meta.Item !== undefined) {
      const parsed = StoredMetaItem.safeParse(meta.Item);
      if (!parsed.success) throw new CorruptItemError('the statistics meta item does not match its schema');
      computedAt = parsed.data.computed_at;
    }
    const rows = (page.Items ?? []).filter((item) => typeof item.sk === 'string' && item.sk.startsWith(SHELF_STATS_BEAN_PREFIX));
    const items = rows.slice(0, limit).map((row): AdminShelfStatsItem => {
      const parsed = StoredBeanItem.safeParse(row);
      if (!parsed.success) throw new CorruptItemError('a statistics item does not match its schema');
      return itemOf(parsed.data);
    });
    const last = rows[limit - 1];
    const more = rows.length > limit && last !== undefined;
    return { ...(computedAt === undefined ? {} : { computedAt }), items, ...(more ? { nextCursor: encodeCursor(String(last.sk)) } : {}) };
  }
}
