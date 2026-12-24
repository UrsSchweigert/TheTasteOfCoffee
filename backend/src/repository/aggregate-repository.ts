// The aggregation side of the repository (ADR 0035, M3-T7): the nightly Scan,
// the write of the rebuild's result, and `readAggregate`, the one function that
// returns aggregate data. A class of its own so `Repository` never touches
// aggregate keys.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AggregateItem, RankingItem, TopItem } from '../aggregation/rebuild/types.ts';
import type { Method } from '../generated/contract.ts';
import { readAggregate, readAggregates, readTopAggregate } from './aggregate-read.ts';
import type { AggregateRead, BeanAggregateRead, TopRead } from './aggregate-read.ts';
import { isModerated } from './moderation-read.ts';
import { readRankingList } from './ranking-read.ts';
import { adminCoffeeKey } from './keys.ts';
import type { RankingFacet } from './keys.ts';
import { replaceAggregates } from './aggregate-write.ts';
import { sendAll } from './batch-write.ts';
import type { WriteReport } from './aggregate-write.ts';
import { InvalidCursorError, InvalidValuesError } from './errors.ts';
import type { ExistingAggregates } from './existing-aggregates.ts';
import { scanAndRebuild, scanForRebuild } from './scan.ts';
import type { SharingRule, ShelfPass } from './scan.ts';
import type { ScanAndRebuild } from './scan.ts';
import type { RebuildScan } from './scan.ts';

export interface AggregateRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock for `readAggregate`, for tests. */
  readonly now?: () => Date;
  /** Wait before retrying unprocessed writes, for tests. Default: setTimeout. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Items per Scan page; default SCAN_PAGE_SIZE. For tests that need several pages. */
  readonly scanPageSize?: number;
  /** Parallel Scan segments of the nightly job (default 4). */
  readonly scanSegments?: number;
}

export class AggregateRepository {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #pageSize: number | undefined;
  readonly #segments: number | undefined;

  public constructor(options: AggregateRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? (() => new Date());
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#pageSize = options.scanPageSize;
    this.#segments = options.scanSegments;
  }

  /** The whole table in pages. Throws on any failure, and returns nothing then (ADR 0035 point 7). */
  public scanForRebuild(sharing?: SharingRule): Promise<RebuildScan> {
    return scanForRebuild(this.#client, this.#table, this.#pageSize, sharing);
  }

  /** The nightly read: parallel Scan segments, the rebuild accumulated as pages arrive (M19-T23). Throws on any failure and returns nothing then. */
  public scanAndRebuild(runTimeMs: number, sharing = false, shelfPass?: ShelfPass): Promise<ScanAndRebuild> {
    return scanAndRebuild(this.#client, this.#table, {
      runTimeMs,
      sharing,
      ...(shelfPass === undefined ? {} : { shelfPass }),
      ...(this.#pageSize === undefined ? {} : { pageSize: this.#pageSize }),
      ...(this.#segments === undefined ? {} : { segments: this.#segments }),
    });
  }

  /**
   * Writes the rebuilt set and deletes what it no longer contains. `existing` is
   * the one the same run's scan returned; `runDay` is the UTC day of the run.
   */
  public replaceAggregates(
    next: { readonly aggregates: readonly AggregateItem[]; readonly rankings: readonly RankingItem[]; readonly tops: readonly TopItem[] },
    existing: ExistingAggregates,
    runDay: string,
  ): Promise<WriteReport> {
    return replaceAggregates(this.#client, this.#table, this.#sleep, existing, next, runDay);
  }

  /**
   * Writes a row of the coffee directory (`ADMIN_COFFEES`, ADR 0118 point 5) for each of these beans: the key alone. The caller
   * passes only beans without one; a repeat writes the same item. In batches of their own (the role's key condition).
   */
  public async addToCoffeeDirectory(beanIds: readonly string[]): Promise<void> {
    await sendAll(this.#client, this.#table, this.#sleep, beanIds.map((beanId) => ({ PutRequest: { Item: { ...adminCoffeeKey(beanId) } } })));
  }

  /**
   * The only function that returns aggregate data: behind the MIN_RATERS threshold
   * and the age limit. A bean the operator hid or blocked (M4-T37) is "not
   * available", whatever its figures; this check runs only for a bean that would
   * be served, so a bean with too few raters is still "not enough raters".
   */
  public async readAggregate(beanId: string, method?: Method): Promise<AggregateRead> {
    const read = await readAggregate(this.#client, this.#table, this.#now(), beanId, method);
    if (read.kind === 'served' && (await isModerated(this.#client, this.#table, beanId))) return { kind: 'not_available' };
    return read;
  }

  /**
   * `readAggregate` for up to 50 distinct beans at once: the same threshold, age, per-part and moderation rules, plus the
   * bean's `verified`; a bean that is not in the catalogue is `no_bean`. One BatchGetItem of the beans and their all-methods items.
   */
  public readAggregates(beanIds: readonly string[]): Promise<ReadonlyMap<string, BeanAggregateRead>> {
    return readAggregates(this.#client, this.#table, this.#now(), this.#sleep, beanIds);
  }

  /** The top-scoring quarter of one bean and method (ADR 0047), as ranges: behind the MIN_RATERS minimum per part and the age limit. */
  public async readTopRecipes(beanId: string, method: Method): Promise<TopRead> {
    const read = await readTopAggregate(this.#client, this.#table, this.#now(), beanId, method);
    if (read.kind === 'served' && (await isModerated(this.#client, this.#table, beanId))) return { kind: 'not_available' };
    return read;
  }

  /**
   * One page of the ranking list of `facet`: the beans of the next `limit` places
   * after bean `after` (or from the top), each with its all-methods overall mean
   * in tenths, read through `readAggregate`. A bean that is not served (below MIN_RATERS
   * raters, or stale) is left out, so a page may hold fewer than `limit` items.
   * `after` that is not in the list is an InvalidCursorError. Reads at most
   * `limit` aggregates.
   */
  public async readRanking(facet: RankingFacet, options: { readonly limit: number; readonly after?: string }): Promise<RankingPageRead> {
    const list = await readRankingList(this.#client, this.#table, this.#now(), facet);
    if (list.kind === 'stale') return { kind: 'not_available' };
    const beanIds = list.kind === 'list' ? list.beanIds : [];
    let start = 0;
    if (options.after !== undefined) {
      const at = beanIds.indexOf(options.after);
      if (at < 0) throw new InvalidCursorError('invalid cursor');
      start = at + 1;
    }
    const candidates = beanIds.slice(start, start + options.limit);
    const reads = await Promise.all(candidates.map(async (beanId) => ({ beanId, read: await this.readAggregate(beanId) })));
    const items: RankedBean[] = [];
    for (const { beanId, read } of reads) {
      if (read.kind === 'served') items.push({ bean_id: beanId, overall_tenths: read.aggregate.criteria.overall.mean_tenths, raters: read.aggregate.raters });
    }
    const last = candidates[candidates.length - 1];
    const more = start + candidates.length < beanIds.length;
    return { kind: 'served', items, ...(more && last !== undefined ? { next_after: last } : {}) };
  }
}

/** One listed bean: its id, its all-methods overall mean in tenths of a bean and its distinct raters (at least MIN_RATERS). */
export interface RankedBean {
  readonly bean_id: string;
  readonly overall_tenths: number;
  readonly raters: number;
}

export type RankingPageRead =
  /** The stored list is too old. Carries nothing. */
  | { readonly kind: 'not_available' }
  /** `next_after`: the last bean of the places read, when more places follow. */
  | { readonly kind: 'served'; readonly items: readonly RankedBean[]; readonly next_after?: string };
