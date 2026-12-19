// The stored shelf statistics (ADR 0086 points 2, 5 and 6): the nightly write and the switch-off delete. One admin-only partition (layout.ts); one item per coffee and one `META` item with the time of
// the last successful run. No user id and no shelf entry id is in any attribute.
//
// The job finds the existing items with the Scan it already makes (`ShelfStatsRun.foundItem`); it has no Query.
// The statistics items go in their own BatchWriteItem calls, never mixed with aggregate items (the role's
// `dynamodb:LeadingKeys` condition refuses a mixed batch). The write happens after the whole scan and rebuild
// succeeded, so a failed or partial scan writes nothing. The operator's read is in read.ts: it shares no file with
// this one, so the admin read function never reaches a write command.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AdminShelfStatsItem } from '../generated/admin.ts';
import { sendAll } from '../repository/batch-write.ts';
import type { WriteRequest } from '../repository/batch-write.ts';
import { CorruptItemError } from '../repository/errors.ts';
import { ShelfStatsAccumulator } from './compute.ts';
import type { ShelfStatsUser } from './compute.ts';
import { SHELF_STATS_META_SORT_KEY, SHELF_STATS_PARTITION, shelfStatsBeanKey, shelfStatsMetaKey } from './layout.ts';
import type { ShelfStatsKey } from './layout.ts';
import { StoredBeanItem, itemOf } from './schema.ts';


/** The numbers of two items of one coffee are the same. */
function sameNumbers(a: AdminShelfStatsItem, b: AdminShelfStatsItem): boolean {
  const x = a.days_until_finished;
  const y = b.days_until_finished;
  return (
    a.bean_id === b.bean_id &&
    a.people === b.people &&
    a.bags === b.bags &&
    a.finished_bags === b.finished_bags &&
    a.finished_with_date === b.finished_with_date &&
    a.left_out === b.left_out &&
    x.n === y.n &&
    x.p5 === y.p5 &&
    x.p25 === y.p25 &&
    x.p50 === y.p50 &&
    x.p75 === y.p75 &&
    x.p95 === y.p95
  );
}

/** What the scan needs of the statistics pass (structurally the scan's `ShelfPass`; the scan does not import this module). */
export class ShelfStatsRun {
  readonly #compute: boolean;
  readonly #accumulator = new ShelfStatsAccumulator();
  /** Sort key of each existing item in the partition, with its decoded numbers when it decodes. */
  readonly #existing = new Map<string, AdminShelfStatsItem | undefined>();

  /** `compute`: the switch is on. Off: the run only finds the existing items, to delete them. */
  public constructor(compute: boolean) {
    this.#compute = compute;
  }

  public get computes(): boolean {
    return this.#compute;
  }

  public claims(pk: string): boolean {
    return pk === SHELF_STATS_PARTITION;
  }

  /** One scanned item of the statistics partition. An item that does not decode is kept as a key, to be replaced or deleted. */
  public foundItem(item: Record<string, unknown>): void {
    const sk = item.sk;
    if (typeof sk !== 'string') throw new CorruptItemError('a scanned statistics item has no sort key');
    const parsed = StoredBeanItem.safeParse(item);
    if (!parsed.success) {
      this.#existing.set(sk, undefined);
      return;
    }
    this.#existing.set(sk, itemOf(parsed.data));
  }

  public addUser(user: ShelfStatsUser): void {
    if (this.#compute) this.#accumulator.addUser(user);
  }

  public items(): AdminShelfStatsItem[] {
    return this.#compute ? this.#accumulator.items() : [];
  }

  /** The sort keys of the items found in the partition. */
  public existingSortKeys(): string[] {
    return [...this.#existing.keys()];
  }

  public existingItem(sortKey: string): AdminShelfStatsItem | undefined {
    return this.#existing.get(sortKey);
  }
}

export interface ShelfStatsWriteReport {
  readonly written: number;
  readonly deleted: number;
  /** Coffee items left as they were because their numbers did not change. */
  readonly unchanged: number;
}

export interface ShelfStatsStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Wait before retrying unprocessed writes, for tests. Default: setTimeout. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export class ShelfStatsStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #sleep: (ms: number) => Promise<void>;

  public constructor(options: ShelfStatsStoreOptions) {
    if (options.tableName === '') throw new RangeError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * The nightly write, after a scan and rebuild that both succeeded. Switch on: the coffee items that are new or
   * changed, then the delete of every item the new set no longer holds, then the `META` item with `computedAt`, alone and last.
   * Switch off: the delete of everything found, and nothing computed. A coffee whose numbers did not change is not
   * rewritten, so a second run on the same input changes only the run time.
   */
  public async apply(run: ShelfStatsRun, computedAt: string): Promise<ShelfStatsWriteReport> {
    const found = run.existingSortKeys();
    if (!run.computes) {
      await sendAll(this.#client, this.#table, this.#sleep, found.map((sk) => deleteOf({ pk: SHELF_STATS_PARTITION, sk })));
      return { written: 0, deleted: found.length, unchanged: 0 };
    }
    const next = run.items();
    const puts: WriteRequest[] = [];
    let unchanged = 0;
    for (const item of next) {
      const key = shelfStatsBeanKey(item.bean_id);
      const before = run.existingItem(key.sk);
      if (before !== undefined && sameNumbers(before, item)) unchanged += 1;
      else puts.push({ PutRequest: { Item: { ...key, ...item } } });
    }
    const keep = new Set<string>([SHELF_STATS_META_SORT_KEY, ...next.map((item) => shelfStatsBeanKey(item.bean_id).sk)]);
    const deletes = found.filter((sk) => !keep.has(sk)).map((sk) => deleteOf({ pk: SHELF_STATS_PARTITION, sk }));
    await sendAll(this.#client, this.#table, this.#sleep, puts);
    await sendAll(this.#client, this.#table, this.#sleep, deletes);
    // The run time goes last and alone: a failure before this point leaves the old set with its own, older, time.
    await sendAll(this.#client, this.#table, this.#sleep, [{ PutRequest: { Item: { ...shelfStatsMetaKey(), computed_at: computedAt } } }]);
    return { written: puts.length + 1, deleted: deletes.length, unchanged };
  }
}

function deleteOf(key: ShelfStatsKey): WriteRequest {
  return { DeleteRequest: { Key: key } };
}
