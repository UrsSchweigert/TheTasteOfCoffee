// The app's read of the published editorial lists (ADR 0083 point j). Read only. Apart from editorial-list-store.ts because
// only the app's API has the batch reads this needs. A coffee the catalogue no longer shows is left out without an error
// (isListable); the free list is the newest published one that has a
// coffee to show, decided here and never by the app.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { BATCH_GET_KEYS, batchGetItems } from './batch-get.ts';
import { isListable, publishedNewestFirst, readEditorialLists } from './editorial-list-store.ts';
import { CorruptItemError } from './errors.ts';
import { beanMetaKey } from './keys.ts';
import { moderatedAmong } from './moderation-read.ts';
import { BeanItem, beanOf } from './repository-schemas.ts';

/** How long a warm function answers from what it read: a publish, an unpublish or a hidden coffee shows within this time. */
export const EDITORIAL_LISTS_TTL_MS = 60_000;

export interface PublishedList {
  readonly listId: string;
  readonly title: string;
  readonly blurb: string;
  readonly publishedAt: string;
  /** In the operator's order, without the coffees the catalogue no longer shows; may be empty. */
  readonly beanIds: readonly string[];
  readonly free: boolean;
}

export class EditorialListBrowse {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => number;
  #cached: { readonly lists: readonly PublishedList[]; readonly readAt: number } | undefined;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string; readonly now?: () => number }) {
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? Date.now;
  }

  /** Every published list, newest first. Kept in memory for EDITORIAL_LISTS_TTL_MS; a failed read is not kept. */
  public async published(): Promise<readonly PublishedList[]> {
    const readAt = this.#now();
    if (this.#cached === undefined || readAt - this.#cached.readAt >= EDITORIAL_LISTS_TTL_MS) {
      this.#cached = { lists: await this.#read(), readAt };
    }
    return this.#cached.lists;
  }

  async #read(): Promise<PublishedList[]> {
    const lists = publishedNewestFirst(await readEditorialLists(this.#client, this.#table));
    const listable = await this.#listable([...new Set(lists.flatMap((list) => list.beanIds))]);
    const shown = lists.map((list) => ({ list, beanIds: list.beanIds.filter((beanId) => listable.has(beanId)) }));
    const free = shown.find((entry) => entry.beanIds.length > 0)?.list.listId;
    return shown.map(({ list, beanIds }) => ({
      listId: list.listId,
      title: list.title,
      blurb: list.blurb,
      publishedAt: list.publishedAt,
      beanIds,
      free: list.listId === free,
    }));
  }

  async #listable(beanIds: readonly string[]): Promise<ReadonlySet<string>> {
    const options = { client: this.#client, table: this.#table, sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) };
    const listable = new Set<string>();
    for (let start = 0; start < beanIds.length; start += BATCH_GET_KEYS) {
      const chunk = beanIds.slice(start, start + BATCH_GET_KEYS);
      const [items, moderated] = await Promise.all([batchGetItems(options, chunk.map((beanId) => beanMetaKey(beanId))), moderatedAmong(options, chunk)]);
      for (const item of items) {
        const parsed = BeanItem.safeParse(item);
        if (!parsed.success || parsed.data.pk !== beanMetaKey(parsed.data.beanId).pk) throw new CorruptItemError('stored bean is invalid');
        if (isListable(beanOf(parsed.data), moderated.has(parsed.data.beanId))) listable.add(parsed.data.beanId);
      }
    }
    return listable;
  }
}
