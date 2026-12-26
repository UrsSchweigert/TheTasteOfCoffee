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

export class CuratedBrowseStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #curated: CuratedStore;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string }) {
    this.#client = options.client;
    this.#table = options.tableName;
    this.#curated = new CuratedStore(options);
  }

  public getMaker(makerId: string): Promise<MakerRecord | undefined> {
    return this.#curated.getMaker(makerId);
  }

  public getEntry(beanId: string): Promise<EntryRecord | undefined> {
    return this.#curated.getEntry(beanId);
  }

  /**
   * Every bean with a published curated entry that a person can put on a bag. The entry partition only says which beans to
   * read: what is listed is the published group on the bean, never the draft, which may have been saved with another name or
   * maker since the publish. Left out: a rejected or draft bean, a bean of a catalogue coffee (no curated group there,
   * ADR 0061) and a blocked bean, which takes no new shelf entry. A hidden bean stays.
   */
  public async listPublishedBeans(): Promise<Bean[]> {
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
