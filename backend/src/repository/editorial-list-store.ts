// The operator's editorial lists (ADR 0083 point j, ADR 0084): `EDITORIAL_LISTS` / `<listId>`. A list is operator text (title,
// blurb) and bean ids in the operator's order. It holds no user id, and no aggregate or ranking code reads it
// (test/lists/structure.test.ts). This module reads the items and plans the two operator writes; it sends no write itself: the
// admin write repository puts a plan into one transaction with the spent confirmation and the audit record. The app's read,
// which needs batch reads the admin roles do not have, is editorial-list-read.ts.
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandOutput } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { IdSchema } from '../generated/admin.ts';
import type { EditorialListAdmin, EditorialListEntry, EditorialListPublication } from '../generated/admin.ts';
import { newUlid } from '../ids/ulid.ts';
import { curatedText, isCuratedText } from './curated-text.ts';
import type { Plan } from './curated-store.ts';
import { CorruptItemError } from './errors.ts';
import { PREFIX, beanMetaKey, editorialListKey } from './keys.ts';
import { isModerated } from './moderation-read.ts';
import { BeanItem, beanOf } from './repository-schemas.ts';
import type { BeanRecord } from './repository-types.ts';

/** At most this many lists exist (contract `EditorialListAdminPage`); there is no delete route, so a new one past it is refused. */
export const MAX_EDITORIAL_LISTS = 200;
export const LIST_TITLE_MAX_CODE_POINTS = 60;
export const LIST_BLURB_MAX_CODE_POINTS = 140;

const ListItem = z.object({
  pk: z.literal(PREFIX.editorialLists),
  sk: z.string(),
  listId: IdSchema,
  title: z.string(),
  blurb: z.string(),
  beanIds: z.array(IdSchema).min(1).max(50),
  revision: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set while the list is published: the time of the publish. It orders the published lists. */
  publishedAt: z.string().optional(),
});
export type EditorialListRecord = z.infer<typeof ListItem>;
export type PublishedListRecord = EditorialListRecord & { readonly publishedAt: string };

/**
 * A coffee the catalogue shows to everyone and can name: not rejected, not a draft, not hidden or blocked, and with a published
 * curated entry, a catalogue coffee or a confirmed Open Food Facts name. A curated-only coffee that is unpublished has no name
 * left and drops out. Only such a coffee may be put on a list, and the app's read leaves out any other.
 */
export function isListable(record: BeanRecord, moderated: boolean): boolean {
  if (moderated || record.status === 'rejected' || record.status === 'draft') return false;
  return record.bean.curated !== undefined || record.catalogueCoffee !== undefined || record.bean.open_food_facts?.name !== undefined;
}

/** The published lists, newest publish first; two published in the same millisecond order by id. The free one is the first that has a coffee to show. */
export function publishedNewestFirst(lists: readonly EditorialListRecord[]): PublishedListRecord[] {
  return lists
    .filter((list): list is PublishedListRecord => list.publishedAt !== undefined)
    .sort((a, b) => (a.publishedAt === b.publishedAt ? (a.listId < b.listId ? 1 : -1) : a.publishedAt < b.publishedAt ? 1 : -1));
}

function decodeList(item: unknown): EditorialListRecord {
  const parsed = ListItem.safeParse(item);
  if (!parsed.success || parsed.data.sk !== parsed.data.listId) throw new CorruptItemError('stored editorial list is invalid');
  return parsed.data;
}

/** Every stored list, strongly consistent. One partition of at most about 200 small items. */
export async function readEditorialLists(client: DynamoDBDocumentClient, table: string): Promise<EditorialListRecord[]> {
  const lists: EditorialListRecord[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page: QueryCommandOutput = await client.send(
      new QueryCommand({
        TableName: table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': PREFIX.editorialLists },
        ConsistentRead: true,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      }),
    );
    lists.push(...(page.Items ?? []).map(decodeList));
    start = page.LastEvaluatedKey;
  } while (start !== undefined);
  return lists;
}

export class EditorialListStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string; readonly now?: () => Date }) {
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  /** Every list as the operator reads it, the newest created first. The bean ids are the stored ones, dropped coffees included. */
  public async adminList(): Promise<EditorialListAdmin[]> {
    const lists = await readEditorialLists(this.#client, this.#table);
    const free = await this.#freeListId(lists);
    return lists
      .sort((a, b) => (a.listId < b.listId ? 1 : -1))
      .slice(0, MAX_EDITORIAL_LISTS)
      .map((list) => ({ list_id: list.listId, title: list.title, blurb: list.blurb, bean_ids: list.beanIds, published: list.publishedAt !== undefined, free: list.listId === free }));
  }

  async #hasListable(beanIds: readonly string[]): Promise<boolean> {
    for (const beanId of beanIds) if (await this.#listable(beanId)) return true;
    return false;
  }

  /** The free list by the app's rule (editorial-list-read.ts). Reads coffees only until one can be shown. */
  async #freeListId(lists: readonly EditorialListRecord[]): Promise<string | undefined> {
    for (const list of publishedNewestFirst(lists)) if (await this.#hasListable(list.beanIds)) return list.listId;
    return undefined;
  }

  async #get(listId: string): Promise<EditorialListRecord | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: editorialListKey(listId), ConsistentRead: true }));
    return result.Item === undefined ? undefined : decodeList(result.Item);
  }

  async #listable(beanId: string): Promise<boolean> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: beanMetaKey(beanId), ConsistentRead: true }));
    if (result.Item === undefined) return false;
    const parsed = BeanItem.safeParse(result.Item);
    if (!parsed.success || parsed.data.beanId !== beanId) throw new CorruptItemError('stored bean is invalid');
    return isListable(beanOf(parsed.data), await isModerated(this.#client, this.#table, beanId));
  }

  /** The one conditional Put of a list: a new item must not exist, a changed one must be at the revision it was read at. */
  #put(item: EditorialListRecord, readRevision: number | undefined): Record<string, unknown> {
    return {
      Put: {
        TableName: this.#table,
        Item: { ...item, type: 'EDITORIAL_LIST' },
        ...(readRevision === undefined
          ? { ConditionExpression: 'attribute_not_exists(pk)' }
          : { ConditionExpression: '#revision = :read', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':read': readRevision } }),
      },
    };
  }

  /** Create (no `list_id`) or change a list. `invalid`: see the contract (also an unknown list id: the route declares no 404). */
  public async planSave(entry: EditorialListEntry): Promise<Plan> {
    if (!isCuratedText(entry.title, LIST_TITLE_MAX_CODE_POINTS) || !isCuratedText(entry.blurb, LIST_BLURB_MAX_CODE_POINTS)) return { kind: 'invalid' };
    const title = curatedText(entry.title, LIST_TITLE_MAX_CODE_POINTS);
    const blurb = curatedText(entry.blurb, LIST_BLURB_MAX_CODE_POINTS);
    const at = this.#now().toISOString();
    let before: EditorialListRecord | undefined;
    if (entry.list_id !== undefined) {
      before = await this.#get(entry.list_id);
      if (before === undefined) return { kind: 'invalid' };
      if (before.title === title && before.blurb === blurb && before.beanIds.join() === entry.bean_ids.join()) return { kind: 'invalid' };
    } else if ((await readEditorialLists(this.#client, this.#table)).length >= MAX_EDITORIAL_LISTS) {
      return { kind: 'invalid' };
    }
    const listable = await Promise.all(entry.bean_ids.map((beanId) => this.#listable(beanId)));
    if (listable.includes(false)) return { kind: 'invalid' };
    const listId = before?.listId ?? newUlid(this.#now().getTime());
    const item: EditorialListRecord = {
      ...(before ?? { createdAt: at }),
      ...editorialListKey(listId),
      pk: PREFIX.editorialLists,
      listId,
      title,
      blurb,
      beanIds: entry.bean_ids,
      revision: (before?.revision ?? 0) + 1,
      updatedAt: at,
    };
    return {
      kind: 'ok',
      items: [this.#put(item, before?.revision)],
      fingerprint: `list:${String(before?.revision ?? 'new')}`,
      effect: { items_affected: 1 },
      audit: { decision: 'editorial_list_saved', subject: { kind: 'editorial_list', id: listId } },
      deletePhotoIds: [],
      ...(before === undefined ? { createdId: listId } : {}),
    };
  }

  /** Publish or unpublish. A list already in that state, an unknown one, or a publish with no coffee to show is `invalid`. A publish makes it the newest. */
  public async planPublication(change: EditorialListPublication): Promise<Plan> {
    const before = await this.#get(change.list_id);
    if (before === undefined || (before.publishedAt !== undefined) === change.published) return { kind: 'invalid' };
    if (change.published && !(await this.#hasListable(before.beanIds))) return { kind: 'invalid' };
    const at = this.#now().toISOString();
    const item: EditorialListRecord = { ...before, revision: before.revision + 1, updatedAt: at };
    if (change.published) item.publishedAt = at;
    else delete item.publishedAt;
    return {
      kind: 'ok',
      items: [this.#put(item, before.revision)],
      fingerprint: `list:${String(before.revision)}`,
      effect: { items_affected: 1 },
      audit: { decision: change.published ? 'editorial_list_published' : 'editorial_list_unpublished', subject: { kind: 'editorial_list', id: before.listId } },
      deletePhotoIds: [],
    };
  }
}
