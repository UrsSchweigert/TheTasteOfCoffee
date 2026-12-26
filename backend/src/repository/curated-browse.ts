// The app's read of the published curated coffees (ADR 0069 point 3). Read only. It is apart from curated-store.ts because
// the admin functions load that module and their roles have no batch read of beans: only the app's API loads this one.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Bean } from '../generated/contract.ts';
import { BATCH_GET_KEYS, batchGetItems } from './batch-get.ts';
import { CuratedStore } from './curated-store.ts';
import type { EntryRecord, MakerRecord } from './curated-store.ts';
import { CorruptItemError } from './errors.ts';
import { beanMetaKey } from './keys.ts';
import { blockedAmong } from './moderation-read.ts';
import { BeanItem, beanOf } from './repository-schemas.ts';
import { getItem } from './repository-core.ts';

/** How long a warm function answers from the list it read: an unpublish or a block shows within this time. */
export const PUBLISHED_LIST_TTL_MS = 60_000;

export class CuratedBrowseStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #curated: CuratedStore;

  readonly #now: () => number;
  #cached: { readonly beans: readonly Bean[]; readonly readAt: number } | undefined;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string; readonly now?: () => number }) {
    this.#now = options.now ?? Date.now;
    this.#client = options.client;
    this.#table = options.tableName;
    this.#curated = new CuratedStore({ client: options.client, tableName: options.tableName });
  }

  public getMaker(makerId: string): Promise<MakerRecord | undefined> {
    return this.#curated.getMaker(makerId);
  }

  public getEntry(beanId: string): Promise<EntryRecord | undefined> {
    return this.#curated.getEntry(beanId);
  }

  /** The name of the bean's published group, also of a blocked bean; undefined without one. Not cached. */
  public async publishedName(beanId: string): Promise<string | undefined> {
    const key = beanMetaKey(beanId);
    const item = await getItem({ client: this.#client, table: this.#table, now: () => new Date(this.#now()) }, key);
    if (item === undefined) return undefined;
    const parsed = BeanItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk) throw new CorruptItemError('stored bean is invalid');
    return beanOf(parsed.data).bean.curated?.name;
  }

  /**
   * Every bean with a published curated entry that a person can put on a bag. The entry partition only says which beans to
   * read: what is listed is the published group on the bean, never the draft, which may have been saved with another name or
   * maker since the publish. Left out: a rejected or draft bean, a bean of a catalogue coffee (no curated group there,
   * ADR 0061) and a blocked bean, which takes no new shelf entry. A hidden bean stays.
   * Kept in memory for PUBLISHED_LIST_TTL_MS; a failed read is not kept.
   */
  public async listPublishedBeans(): Promise<readonly Bean[]> {
    const readAt = this.#now();
    if (this.#cached === undefined || readAt - this.#cached.readAt >= PUBLISHED_LIST_TTL_MS) {
      this.#cached = { beans: await this.#readPublishedBeans(), readAt };
    }
    return this.#cached.beans;
  }

  async #readPublishedBeans(): Promise<Bean[]> {
    const ids = (await this.#curated.listAllEntries()).filter((entry) => entry.publishedRevision !== undefined).map((entry) => entry.beanId);
    const options = { client: this.#client, table: this.#table, sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) };
    const beans: Bean[] = [];
    for (let start = 0; start < ids.length; start += BATCH_GET_KEYS) {
      const chunk = ids.slice(start, start + BATCH_GET_KEYS);
      const [items, blocked] = await Promise.all([batchGetItems(options, chunk.map((beanId) => beanMetaKey(beanId))), blockedAmong(options, chunk)]);
      for (const item of items) {
        const parsed = BeanItem.safeParse(item);
        if (!parsed.success || parsed.data.pk !== beanMetaKey(parsed.data.beanId).pk) throw new CorruptItemError('stored bean is invalid');
        const { status, catalogueCoffee, bean } = beanOf(parsed.data);
        if (status === 'rejected' || status === 'draft' || catalogueCoffee !== undefined || bean.curated === undefined || blocked.has(bean.bean_id)) continue;
        beans.push(bean);
      }
    }
    return beans;
  }
}
