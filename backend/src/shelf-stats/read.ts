// The operator's read of the shelf statistics (ADR 0086 point 2): one page of coffees and the time of the last run.
// GetItem and Query on the one admin-only partition, plus one GetItem per listed coffee on its `BEAN#<id>` / `META`
// item for the catalogue name: no Scan, no write (the admin read role has no more). It decodes every item through the stored schemas and fails closed on one that does not fit.
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AdminShelfStatsItemSchema } from '../generated/admin.ts';
import type { AdminShelfStatsItem } from '../generated/admin.ts';
import { decodeCursor, encodeCursor } from '../repository/cursor.ts';
import { CorruptItemError } from '../repository/errors.ts';
import { beanMetaKey } from '../repository/keys.ts';
import { SHELF_STATS_BEAN_PREFIX, SHELF_STATS_PARTITION, parseShelfStatsBeanSortKey, shelfStatsMetaKey } from './layout.ts';
import type { ShelfStatsKey } from './layout.ts';
import { SHELF_STATS_MIN_PEOPLE } from './minimum.ts';
import { StoredBeanItem, StoredMetaItem, itemOf } from './schema.ts';

const MAX_PAGE = 100;
/** How many bean items are read at the same time (one GetItem each; the admin read role has no BatchGetItem). */
const NAME_READS_AT_ONCE = 10;
/** The contract's rule for the name (text of 1 to 150 characters); anything else on a bean item is left out. */
const NameSchema = AdminShelfStatsItemSchema.shape.name.unwrap();

export interface ShelfStatsPageRead {
  /** The time of the last successful run; absent while no run has written yet. */
  readonly computedAt?: string;
  readonly items: readonly AdminShelfStatsItem[];
  readonly nextCursor?: string;
}

export class ShelfStatsReader {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;

  readonly #log: ((entry: { readonly operation: string; readonly error: string; readonly bean_id: string }) => void) | undefined;

  /** `log` hears the id of a bean whose name could not be read (ids and outcomes only); the page then shows that coffee without a name. */
  public constructor(options: {
    readonly client: DynamoDBDocumentClient;
    readonly tableName: string;
    readonly log?: ((entry: { readonly operation: string; readonly error: string; readonly bean_id: string }) => void) | undefined;
  }) {
    if (options.tableName === '') throw new RangeError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#log = options.log;
  }

  /**
   * The catalogue name of one bean: the published curated entry's, else Open Food Facts' (the order of the barcode lookup), from
   * its `BEAN#<id>` / `META` item. A coffee made from the CoffeeDB catalogue holds no name there (it is joined at read time) and
   * has none here. A missing bean, a bean without a name, a name outside the contract's length and a failed read all give
   * undefined: the numbers do not depend on the name, so one unreadable bean never fails the page; the failure is logged by id.
   */
  async #nameOf(beanId: string): Promise<string | undefined> {
    try {
      const found = await this.#client.send(
        new GetCommand({
          TableName: this.#table,
          Key: beanMetaKey(beanId),
          ProjectionExpression: '#c.#n, #o.#n',
          ExpressionAttributeNames: { '#c': 'curated', '#o': 'openFoodFacts', '#n': 'name' },
        }),
      );
      const item: unknown = found.Item;
      if (typeof item !== 'object' || item === null) return undefined;
      for (const group of ['curated', 'openFoodFacts']) {
        const value = (item as Record<string, unknown>)[group];
        const name = typeof value === 'object' && value !== null ? NameSchema.safeParse((value as Record<string, unknown>).name) : undefined;
        if (name?.success === true) return name.data;
      }
      return undefined;
    } catch {
      this.#log?.({ operation: 'adminListShelfStats', error: 'ShelfStatsNameUnread', bean_id: beanId });
      return undefined;
    }
  }

  /** The names of the listed beans, at most NAME_READS_AT_ONCE reads at a time. */
  async #namesOf(beanIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const names = new Map<string, string>();
    for (let at = 0; at < beanIds.length; at += NAME_READS_AT_ONCE) {
      const slice = beanIds.slice(at, at + NAME_READS_AT_ONCE);
      const found = await Promise.all(slice.map((beanId) => this.#nameOf(beanId)));
      slice.forEach((beanId, index) => {
        const name = found[index];
        if (name !== undefined) names.set(beanId, name);
      });
    }
    return names;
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
    // An item of an older rule (no or another `min_people`, ADR 0125) is never served; the next run removes it.
    const current = rows.slice(0, limit).filter((row) => row.min_people === SHELF_STATS_MIN_PEOPLE);
    const stored = current.map((row) => {
      const parsed = StoredBeanItem.safeParse(row);
      if (!parsed.success) throw new CorruptItemError('a statistics item does not match its schema');
      return parsed.data;
    });
    const names = await this.#namesOf(stored.map((item) => item.bean_id));
    const items = stored.map((item): AdminShelfStatsItem => {
      const name = names.get(item.bean_id);
      return { ...(name === undefined ? {} : { name }), ...itemOf(item) };
    });
    const last = rows[limit - 1];
    const more = rows.length > limit && last !== undefined;
    return { ...(computedAt === undefined ? {} : { computedAt }), items, ...(more ? { nextCursor: encodeCursor(String(last.sk)) } : {}) };
  }
}
