// The paged Scan of the nightly rebuild (ADR 0035 points 6 and 7, M3-T7).
//
// Pages with `ExclusiveStartKey` and a fixed `Limit`, eventually consistent
// (the SDK's default, no `ConsistentRead`). Keeps profiles, shelf entries,
// brews and bean `META` items, decoded through the same schemas the rest of
// the repository uses, and the existing aggregate and ranking items for the
// writer to compare. Every other item is skipped by its key prefix.
//
// A Scan is not a snapshot: a brew edited or moved during it (a `brewed_at` edit changes
// its sort key) can be seen twice (the rebuild then fails the night, closed) or missed
// for a night. Both are rare and repaired the next night, with the 3-day age limit as
// backstop.
//
// Fail closed: a page error, a throttle that exhausted the SDK's retries, or an
// item of a kept type that does not decode throws, and the caller gets nothing:
// the result is built only after the last page. The one tolerance is an old
// aggregate or ranking item that does not decode: it is kept as a key only (the
// rebuild overwrites or deletes it), because failing on it would stop the very
// run that repairs it.
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, ScanCommandInput } from '@aws-sdk/lib-dynamodb';
import { Rebuilder } from '../aggregation/rebuild/rebuild.ts';
import type { FoundAggregateItem, RebuildBrew, RebuildResult, RebuildShelfEntry } from '../aggregation/rebuild/types.ts';
import { isCognitoSub } from '../auth/user-id.ts';
import type { Bean, Brew, ShelfEntry } from '../generated/contract.ts';
import { decodeStoredAggregate, decodeStoredRanking, decodeStoredTop } from './aggregate-schemas.ts';
import type { RankingBodyValue, TopBodyValue } from './aggregate-schemas.ts';
import { CorruptItemError } from './errors.ts';
import { ExistingAggregates, keyText } from './existing-aggregates.ts';
import { PREFIX, SORT_KEY, parseAggregateSortKey, parseBeanPk, parseBrewSortKey, parseRankingPk, parseShelfSortKey } from './keys.ts';
import type { Key } from './keys.ts';
import { BeanItem, BrewItem, ProfileItem, ShelfItem, beanOf } from './repository.ts';

/** Items per Scan request (`Limit`). A page is at most 1 MB whatever this is. */
export const SCAN_PAGE_SIZE = 500;

export interface RebuildScan {
  readonly brews: readonly RebuildBrew[];
  readonly shelfEntries: readonly RebuildShelfEntry[];
  readonly beans: readonly Bean[];
  /** `consent.contribute_to_aggregates` per user that has a profile item. */
  readonly consentByUser: ReadonlyMap<string, boolean>;
  /** The aggregate and ranking items found, for `replaceAggregates`. Opaque: it answers counts and a write plan only. */
  readonly existing: ExistingAggregates;
  /** Every item the Scan returned, skipped ones included. */
  readonly itemsScanned: number;
}

/** The user id of a `USER#<sub>` partition key. Anything that is not a Cognito sub is a corrupt item (the run fails). */
function userOf(pk: string): string {
  const sub = pk.slice(PREFIX.user.length);
  if (!isCognitoSub(sub)) throw new CorruptItemError('a user partition key does not hold a user id');
  return sub;
}

function stringAttribute(item: Record<string, unknown>, name: 'pk' | 'sk'): string {
  const value = item[name];
  if (typeof value !== 'string') throw new CorruptItemError('a scanned item has no key');
  return value;
}

function decode<T extends { pk: string }>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false } }, item: unknown, pk: string, what: string): T {
  const parsed = schema.safeParse(item);
  if (!parsed.success) throw new CorruptItemError(`a scanned ${what} does not match its schema`);
  if (parsed.data.pk !== pk) throw new CorruptItemError(`a scanned ${what} is outside its partition`);
  return parsed.data;
}

type Scanned =
  | { readonly kind: 'profile'; readonly pk: string; readonly userId: string; readonly consent: boolean }
  | { readonly kind: 'shelf'; readonly pk: string; readonly row: RebuildShelfEntry }
  | { readonly kind: 'brew'; readonly pk: string; readonly row: RebuildBrew }
  | { readonly kind: 'bean'; readonly bean: Bean }
  | { readonly kind: 'top'; readonly key: Key; readonly body: TopBodyValue | undefined }
  | { readonly kind: 'aggregate'; readonly key: Key; readonly body: FoundAggregateItem | undefined }
  | { readonly kind: 'ranking'; readonly key: Key; readonly body: RankingBodyValue | undefined }
  | { readonly kind: 'skip' };

const SKIP: Scanned = { kind: 'skip' };

/** Decodes one scanned item by its key prefix. A kept item that does not decode throws (the run fails); every other item is skipped. */
function classify(raw: unknown): Scanned {
  const item = raw as Record<string, unknown>;
  const pk = stringAttribute(item, 'pk');
  const sk = stringAttribute(item, 'sk');
  if (pk.startsWith(PREFIX.user)) {
    if (sk === SORT_KEY.profile) {
      const profile = decode(ProfileItem, item, pk, 'profile');
      return { kind: 'profile', pk, userId: userOf(pk), consent: profile.values.consent.contribute_to_aggregates };
    }
    if (sk.startsWith(PREFIX.shelf)) {
      const stored = decode(ShelfItem, item, pk, 'shelf entry');
      if (parseShelfSortKey(sk) !== stored.shelfEntryId) throw new CorruptItemError('a scanned shelf entry does not match its key');
      return { kind: 'shelf', pk, row: { userId: userOf(pk), entry: { shelf_entry_id: stored.shelfEntryId, values: stored.values } } };
    }
    if (sk.startsWith(PREFIX.brew)) {
      const stored = decode(BrewItem, item, pk, 'brew');
      if (parseBrewSortKey(sk)?.brewId !== stored.brewId) throw new CorruptItemError('a scanned brew does not match its key');
      return { kind: 'brew', pk, row: { userId: userOf(pk), brew: { brew_id: stored.brewId, values: stored.values } } };
    }
    // BREWID#, RECIPE#, LOOKUPS#, PHOTO#, PHOTO_PENDING#, BEANPHOTOS#, PHOTO_UPLOADS#, and the
    // user's other write-only items: skipped.
    return SKIP;
  }
  if (pk.startsWith(PREFIX.bean)) {
    if (sk === SORT_KEY.beanMeta) {
      const stored = decode(BeanItem, item, pk, 'bean');
      if (parseBeanPk(pk) !== stored.beanId) throw new CorruptItemError('a scanned bean does not match its key');
      return { kind: 'bean', bean: beanOf(stored).bean };
    }
    if (sk.startsWith(PREFIX.aggregateTop)) {
      const key = { pk, sk };
      const decoded = decodeStoredTop(item);
      const kind = parseAggregateSortKey(sk);
      const matches = decoded !== undefined && kind?.kind === 'top' && decoded.pk === pk && decoded.sk === sk && parseBeanPk(pk) !== undefined;
      return { kind: 'top', key, body: matches ? decoded.body : undefined };
    }
    if (sk.startsWith(PREFIX.aggregate)) {
      const key = { pk, sk };
      const decoded = decodeStoredAggregate(item);
      const kind = parseAggregateSortKey(sk);
      const matches =
        decoded !== undefined &&
        kind !== undefined &&
        decoded.pk === pk &&
        decoded.sk === sk &&
        parseBeanPk(pk) === decoded.body.bean_id &&
        decoded.body.kind === kind.kind &&
        decoded.body.method === (kind.kind === 'method' ? kind.method : undefined);
      return { kind: 'aggregate', key, body: matches ? decoded.body : undefined };
    }
    // PHOTO#, and anything else in a bean partition: skipped.
    return SKIP;
  }
  if (pk.startsWith(PREFIX.ranking)) {
    const key = { pk, sk };
    const decoded = decodeStoredRanking(item);
    const facet = parseRankingPk(pk);
    return { kind: 'ranking', key, body: decoded !== undefined && facet !== undefined && decoded.body.run_day === sk ? decoded.body : undefined };
  }
  // BARCODE#, DELETED# (account tombstones), counters and every other partition: skipped.
  return SKIP;
}

/** The aggregate, ranking and top items found, for the writer. */
class FoundCollector {
  readonly aggregates = new Map<string, { key: Key; body: FoundAggregateItem | undefined }>();
  readonly rankings = new Map<string, { key: Key; body: RankingBodyValue | undefined }>();
  readonly tops = new Map<string, { key: Key; body: TopBodyValue | undefined }>();

  /** True when the item was one of the three kinds. */
  add(scanned: Scanned): boolean {
    if (scanned.kind === 'aggregate') this.aggregates.set(keyText(scanned.key), scanned);
    else if (scanned.kind === 'ranking') this.rankings.set(keyText(scanned.key), scanned);
    else if (scanned.kind === 'top') this.tops.set(keyText(scanned.key), scanned);
    else return false;
    return true;
  }

  existing(): ExistingAggregates {
    return new ExistingAggregates(this.aggregates, this.rankings, this.tops);
  }
}

/**
 * Reads the whole table and returns what the rebuild needs, all in memory (every
 * brew and shelf entry). The nightly job uses `scanAndRebuild` instead; this is
 * the plain read, and the reference of the differential test. Throws on the
 * first failure; nothing is returned then.
 */
export async function scanForRebuild(client: DynamoDBDocumentClient, tableName: string, pageSize = SCAN_PAGE_SIZE): Promise<RebuildScan> {
  const brews: RebuildBrew[] = [];
  const shelfEntries: RebuildShelfEntry[] = [];
  const beans: Bean[] = [];
  const consentByUser = new Map<string, boolean>();
  const found = new FoundCollector();
  let itemsScanned = 0;

  let start: Record<string, unknown> | undefined;
  do {
    const input: ScanCommandInput = { TableName: tableName, Limit: pageSize, ...(start === undefined ? {} : { ExclusiveStartKey: start }) };
    const page = await client.send(new ScanCommand(input));
    for (const raw of page.Items ?? []) {
      itemsScanned += 1;
      const scanned = classify(raw);
      if (found.add(scanned)) continue;
      if (scanned.kind === 'profile') consentByUser.set(scanned.userId, scanned.consent);
      else if (scanned.kind === 'shelf') shelfEntries.push(scanned.row);
      else if (scanned.kind === 'brew') brews.push(scanned.row);
      else if (scanned.kind === 'bean') beans.push(scanned.bean);
    }
    start = page.LastEvaluatedKey;
  } while (start !== undefined);

  return { brews, shelfEntries, beans, consentByUser, existing: found.existing(), itemsScanned };
}

/** Number of parallel Scan segments of the nightly job (`NIGHTLY_SCAN_SEGMENTS`, infra/src/config.ts). */
export const DEFAULT_SCAN_SEGMENTS = 4;
/** The most segments a run may use (the handler accepts the same range). */
export const MAX_SCAN_SEGMENTS = 32;

export interface ScanAndRebuildOptions {
  readonly pageSize?: number;
  readonly segments?: number;
  /** The run time, epoch milliseconds (the run's single clock read). */
  readonly runTimeMs: number;
}

export interface ScanAndRebuild {
  readonly result: RebuildResult;
  readonly existing: ExistingAggregates;
  readonly itemsScanned: number;
  /** Bean `META` items seen. */
  readonly beansSeen: number;
  /** The most brews held at once, summed over the segments. At most one page of items per segment (a user's partition is held whole: more only for a user with more brews than a page). */
  readonly peakRetainedBrews: number;
  readonly segments: number;
}

interface Partition {
  readonly pk: string;
  readonly userId: string;
  brews: Brew[];
  shelfEntries: ShelfEntry[];
  consent: boolean | undefined;
}

/**
 * Reads the table in `segments` parallel Scan segments and rebuilds as pages
 * arrive (M19-T23). The items of one partition are read in key order inside
 * one segment, so a user's partition is held until the next partition begins
 * and is then judged, weighed and added to the per-bean accumulators (see
 * `Rebuilder`); the brews are dropped. Memory depends on the number of beans and
 * raters, not on the number of brews.
 *
 * Fail closed: the first page error, undecodable item or rebuild error stops
 * every segment and throws; nothing is returned. A partition key that is opened a second time, by the
 * same or by another segment (it would be judged in two halves), is a corrupt read
 * and fails the run.
 */
export async function scanAndRebuild(client: DynamoDBDocumentClient, tableName: string, options: ScanAndRebuildOptions): Promise<ScanAndRebuild> {
  const pageSize = options.pageSize ?? SCAN_PAGE_SIZE;
  const segments = options.segments ?? DEFAULT_SCAN_SEGMENTS;
  if (!Number.isInteger(segments) || segments < 1 || segments > MAX_SCAN_SEGMENTS) throw new RangeError('the number of scan segments is not valid');
  const rebuilder = new Rebuilder(options.runTimeMs);
  const beans: Bean[] = [];
  const found = new FoundCollector();
  /** Every partition key any segment has opened (open or finished). A key can be opened once: a second opening, in the same or another segment, means it would be judged in two halves. */
  const claimed = new Set<string>();
  let itemsScanned = 0;
  let retained = 0;
  let peak = 0;
  let failed = false;

  const finish = (partition: Partition): void => {
    rebuilder.addUser({ userId: partition.userId, brews: partition.brews, shelfEntries: partition.shelfEntries, consent: partition.consent });
    retained -= partition.brews.length;
  };

  const readSegment = async (segment: number): Promise<void> => {
    let current: Partition | undefined;
    let start: Record<string, unknown> | undefined;
    do {
      if (failed) return;
      const input: ScanCommandInput = {
        TableName: tableName,
        Limit: pageSize,
        ...(segments > 1 ? { Segment: segment, TotalSegments: segments } : {}),
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      };
      const page = await client.send(new ScanCommand(input));
      for (const raw of page.Items ?? []) {
        itemsScanned += 1;
        const scanned = classify(raw);
        if (scanned.kind !== 'profile' && scanned.kind !== 'shelf' && scanned.kind !== 'brew') {
          found.add(scanned);
          if (scanned.kind === 'bean') beans.push(scanned.bean);
          continue;
        }
        let partition = current;
        if (partition?.pk !== scanned.pk) {
          if (partition !== undefined) finish(partition);
          if (claimed.has(scanned.pk)) throw new CorruptItemError('a scanned partition was read in two parts');
          claimed.add(scanned.pk);
          partition = { pk: scanned.pk, userId: userOf(scanned.pk), brews: [], shelfEntries: [], consent: undefined };
          current = partition;
        }
        if (scanned.kind === 'profile') partition.consent = scanned.consent;
        else if (scanned.kind === 'shelf') partition.shelfEntries.push(scanned.row.entry);
        else {
          partition.brews.push(scanned.row.brew);
          retained += 1;
          peak = Math.max(peak, retained);
        }
      }
      start = page.LastEvaluatedKey;
    } while (start !== undefined);
    if (current !== undefined) finish(current);
  };

  try {
    await Promise.all(Array.from({ length: segments }, (_, segment) => readSegment(segment)));
  } catch (error) {
    failed = true;
    throw error;
  }
  return { result: rebuilder.finish(beans), existing: found.existing(), itemsScanned, beansSeen: beans.length, peakRetainedBrews: peak, segments };
}
