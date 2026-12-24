// The operator's list of all coffees (ADR 0118; `GET /admin/coffees`). Read only, by key only: one Query of the
// directory `ADMIN_COFFEES` (newest bean first) and BatchGetItem of what each row shows. No Scan and no user partition.
// A row holds the bean, its curated entry (the draft) with the maker's name, the moderation state, the kept CoffeeDB
// name, the cached Open Food Facts text and picture id (apart, each as what it is) and the counts of `readRaterCounts`
// (nothing below the rater minimum). A directory row whose bean is missing or rejected gives no row, so a page may hold
// fewer rows than it read, or none, and still have a next one.
//
// No CoffeeDB roaster name: the kept record holds none (ADR 0067), and the cached one may be shown only behind the
// CoffeeDB switch, which this function does not read.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { IdSchema } from '../generated/admin.ts';
import type { AdminCoffee } from '../generated/admin.ts';
import { readRaterCounts } from './aggregate-read.ts';
import { batchGetItems, BATCH_GET_KEYS } from './batch-get.ts';
import { adminEntryOf, curatedEntryOf, curatedMakerOf } from './curated-store.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError } from './errors.ts';
import { PREFIX, adminCoffeeKey, beanMetaKey, coffeeDbCoffeeKeptKey, curatedEntryKey, curatedMakerKey, moderatedBeanKey } from './keys.ts';
import type { Key } from './keys.ts';
import { BeanItem, beanOf } from './repository.ts';
import type { BeanRecord } from './repository.ts';

/** Directory rows read for one page (at most the contract's 100 rows and the 50 beans of one counts read). */
export const ADMIN_COFFEES_PAGE = 50;

export interface AdminCoffeeListPage {
  readonly items: readonly AdminCoffee[];
  readonly nextCursor?: string;
}

type Item = Record<string, unknown>;

const ModeratedItem = z.object({ state: z.enum(['hidden', 'blocked']), since: z.string() });
const KeptItem = z.object({ name: z.string().min(1) });

export interface AdminCoffeesReaderOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock of the counts' age rule, for tests. */
  readonly now?: () => Date;
  /** Wait before asking unprocessed keys again, for tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export class AdminCoffeesReader {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;

  public constructor(options: AdminCoffeesReaderOptions) {
    if (options.tableName === '') throw new RangeError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
    this.#sleep = options.sleep ?? ((ms): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** The items under `keys` (no key twice), found by their key; consistent, so what an admin just saved is there. */
  async #get(keys: readonly Key[]): Promise<(key: Key) => Item | undefined> {
    const found = new Map<string, Item>();
    for (let at = 0; at < keys.length; at += BATCH_GET_KEYS) {
      const items = await batchGetItems({ client: this.#client, table: this.#table, sleep: this.#sleep, consistent: true }, keys.slice(at, at + BATCH_GET_KEYS));
      for (const item of items) found.set(`${String(item.pk)}\u0000${String(item.sk)}`, item);
    }
    return (key) => found.get(`${key.pk}\u0000${key.sk}`);
  }

  async #directory(cursor: string | undefined): Promise<{ readonly beanIds: readonly string[]; readonly nextCursor?: string }> {
    const after = cursor === undefined ? undefined : decodeCursor(cursor, (value) => IdSchema.safeParse(value).success);
    const result = await this.#client.send(
      new QueryCommand({
        TableName: this.#table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': PREFIX.adminCoffees },
        ScanIndexForward: false,
        ConsistentRead: true,
        Limit: ADMIN_COFFEES_PAGE,
        ...(after === undefined ? {} : { ExclusiveStartKey: { ...adminCoffeeKey(after) } }),
      }),
    );
    const beanIds = (result.Items ?? []).map((item) => {
      const parsed = IdSchema.safeParse(item.sk);
      if (!parsed.success) throw new CorruptItemError('a coffee directory row is invalid');
      return parsed.data;
    });
    const last = result.LastEvaluatedKey === undefined ? undefined : beanIds.at(-1);
    return { beanIds, ...(last === undefined ? {} : { nextCursor: encodeCursor(last) }) };
  }

  /** One page, newest first. Throws `InvalidCursorError` for a cursor that is not a position in this list. */
  public async readPage(options: { readonly cursor?: string | undefined }): Promise<AdminCoffeeListPage> {
    const directory = await this.#directory(options.cursor);
    const { beanIds } = directory;
    const [first, counts] = await Promise.all([
      this.#get(beanIds.flatMap((beanId) => [beanMetaKey(beanId), curatedEntryKey(beanId), moderatedBeanKey(beanId)])),
      readRaterCounts(this.#client, this.#table, this.#now(), this.#sleep, beanIds),
    ]);

    const beans = beanIds.flatMap((beanId) => {
      const stored = first(beanMetaKey(beanId));
      if (stored === undefined) return [];
      const parsed = BeanItem.safeParse(stored);
      if (!parsed.success || parsed.data.beanId !== beanId) throw new CorruptItemError('stored bean is invalid');
      if (parsed.data.status === 'rejected') return [];
      const entry = first(curatedEntryKey(beanId));
      return [{ record: beanOf(parsed.data), entry: entry === undefined ? undefined : curatedEntryOf(entry, beanId) }];
    });

    const makerIds = new Set(beans.flatMap(({ entry }) => (entry === undefined ? [] : [entry.makerId])));
    const coffeeIds = new Set(beans.flatMap(({ record }) => (record.catalogueCoffee === undefined ? [] : [record.catalogueCoffee.catalogueCoffeeId])));
    const second = await this.#get([...[...makerIds].map((id) => curatedMakerKey(id)), ...[...coffeeIds].map((id) => coffeeDbCoffeeKeptKey(id))]);

    const items = beans.map(({ record, entry }): AdminCoffee => {
      const { bean } = record;
      const storedMaker = entry === undefined ? undefined : second(curatedMakerKey(entry.makerId));
      const maker = storedMaker === undefined ? undefined : curatedMakerOf(storedMaker);
      const moderated = first(moderatedBeanKey(bean.bean_id));
      const rated = counts.get(bean.bean_id);
      return {
        ...rowOfBean(record),
        ...stateOf(moderated),
        ...coffeeDbOf(record.catalogueCoffee === undefined ? undefined : second(coffeeDbCoffeeKeptKey(record.catalogueCoffee.catalogueCoffeeId))),
        ...(entry === undefined || maker === undefined ? {} : { curated: adminEntryOf(entry), maker_name: maker.name }),
        ...(rated === undefined ? {} : { counts: rated }),
        picked_attributes: bean.picked_attributes,
        operator_attributes: bean.operator_attributes,
      };
    });
    return { items, ...(directory.nextCursor === undefined ? {} : { nextCursor: directory.nextCursor }) };
  }
}

/** The bean's own fields, with the cached Open Food Facts text and picture id; an empty text object is left out. */
function rowOfBean(record: BeanRecord): Pick<AdminCoffee, 'bean_id' | 'created_at' | 'vocabulary_version' | 'barcode' | 'verified' | 'open_food_facts' | 'open_food_facts_image_id'> {
  const { bean } = record;
  const off = bean.open_food_facts;
  const text = { ...(off?.name === undefined ? {} : { name: off.name }), ...(off?.brand === undefined ? {} : { brand: off.brand }) };
  return {
    bean_id: bean.bean_id,
    created_at: record.createdAt,
    vocabulary_version: bean.vocabulary_version,
    ...(bean.barcode === undefined ? {} : { barcode: bean.barcode }),
    verified: record.status === 'verified',
    ...(Object.keys(text).length === 0 ? {} : { open_food_facts: text }),
    ...(off?.image_id === undefined ? {} : { open_food_facts_image_id: off.image_id }),
  };
}

/** `state`, with `state_since` for a hidden or blocked coffee only. */
function stateOf(stored: Item | undefined): Pick<AdminCoffee, 'state' | 'state_since'> {
  if (stored === undefined) return { state: 'visible' };
  const parsed = ModeratedItem.safeParse(stored);
  if (!parsed.success) throw new CorruptItemError('stored moderation item is invalid');
  return { state: parsed.data.state, state_since: parsed.data.since };
}

function coffeeDbOf(stored: Item | undefined): Pick<AdminCoffee, 'coffeedb'> {
  if (stored === undefined) return {};
  const parsed = KeptItem.safeParse(stored);
  if (!parsed.success) throw new CorruptItemError('a kept coffee record is invalid');
  return { coffeedb: { name: parsed.data.name } };
}
