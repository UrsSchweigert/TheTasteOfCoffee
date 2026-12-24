// The paged Scan of the nightly rebuild (ADR 0035 points 6 and 7, M3-T7).
//
// Pages with `ExclusiveStartKey` and a fixed `Limit`, eventually consistent
// (the SDK's default, no `ConsistentRead`). Keeps profiles, shelf entries,
// brews and bean `META` items, decoded through the same schemas the rest of
// the repository uses, and the existing aggregate and ranking items for the
// writer to compare. Every other item is skipped by its key prefix.
//
// A Scan is not a snapshot. Brews of both key layouts are read (ADR 0103). In layout v1 a brew edited or
// moved during the Scan (a `brewed_at` edit changes its sort key) can be seen twice (the rebuild then fails
// the night, closed) or missed for a night; both are rare and repaired the next night, with the 3-day age
// limit as backstop. In layout v2 the key never changes, so that cannot happen once the migration is done.
// While both layouts exist a brew can be a twin: a v1 item marked `migratedAt` and a v2 item of the same
// id in the same partition, equal in content. The Scan pairs them per partition and counts the brew once
// (a marked v1 item whose v2 item was not seen, a copy that committed during the Scan, is counted once as
// well). Two items of one id that are not such a pair, or a pair whose content differs, fail the run.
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
import { countsInAggregates, countsInShelfStatistics } from '../entitlement/sharing.ts';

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

/**
 * How a profile becomes the rebuild's consent. Absent: the stored `contribute_to_aggregates` (the opt-in rule of
 * before). Present (the sharing switch is on, ADR 0112): the person counts only with all three sharing answers true
 * (`countsInAggregates`); the entitlement and `sharing_opt_out` are not read.
 */
export interface SharingRule {
  readonly runTimeMs: number;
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
  | { readonly kind: 'profile'; readonly pk: string; readonly userId: string; readonly consent: boolean; readonly shelfStats: boolean }
  | { readonly kind: 'shelf'; readonly pk: string; readonly row: RebuildShelfEntry; readonly createdAt: string | undefined }
  | { readonly kind: 'brew'; readonly pk: string; readonly row: RebuildBrew; readonly copy: BrewCopy }
  | { readonly kind: 'bean'; readonly bean: Bean }
  | { readonly kind: 'top'; readonly key: Key; readonly body: TopBodyValue | undefined }
  | { readonly kind: 'aggregate'; readonly key: Key; readonly body: FoundAggregateItem | undefined }
  | { readonly kind: 'ranking'; readonly key: Key; readonly body: RankingBodyValue | undefined }
  | { readonly kind: 'listed'; readonly beanId: string }
  | { readonly kind: 'skip' };

const SKIP: Scanned = { kind: 'skip' };

/** What the pairing of twins needs of a scanned brew item: its layout, its marks and a text that is equal for equal content. */
interface BrewCopy {
  readonly layout: 'v1' | 'v2';
  /** v1: carries `migratedAt`. v2: carries `migratedFrom`. */
  readonly marked: boolean;
  readonly content: string;
}

/** JSON with sorted keys: equal values give equal text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * The brews of one partition, one per id (ADR 0103): a single item is the brew; a marked v1 item and the marked v2 item of its id are one brew
 * if their content is equal (the v2 item is taken); a marked v1 item alone is one brew (its v2 item was written after this partition's
 * v2 range was read). Anything else, two items of one id that are not such a pair, is a corrupt read and throws.
 */
class BrewPairing {
  readonly #seen = new Map<string, { brew: Brew; copy: BrewCopy }[]>();

  public add(brew: Brew, copy: BrewCopy): void {
    const list = this.#seen.get(brew.brew_id);
    if (list === undefined) this.#seen.set(brew.brew_id, [{ brew, copy }]);
    else list.push({ brew, copy });
  }

  /** The number of items held (the retained brews of the peak count). */
  public get held(): number {
    let count = 0;
    for (const list of this.#seen.values()) count += list.length;
    return count;
  }

  public resolve(): Brew[] {
    const brews: Brew[] = [];
    for (const list of this.#seen.values()) {
      const [first, second, third] = list;
      if (first === undefined || third !== undefined) throw new CorruptItemError('a brew was scanned more than twice');
      if (second === undefined) {
        brews.push(first.brew);
        continue;
      }
      const v1 = first.copy.layout === 'v1' ? first : second;
      const v2 = first.copy.layout === 'v1' ? second : first;
      if (v1.copy.layout !== 'v1' || v2.copy.layout !== 'v2' || !v1.copy.marked || !v2.copy.marked) throw new CorruptItemError('a brew was scanned twice and is not a twin');
      if (v1.copy.content !== v2.copy.content) throw new CorruptItemError('the two items of a twin brew differ');
      brews.push(v2.brew);
    }
    return brews;
  }
}

/** Decodes one scanned item by its key prefix. A kept item that does not decode throws (the run fails); every other item is skipped. */
function classify(raw: unknown, rule: SharingRule | undefined): Scanned {
  const item = raw as Record<string, unknown>;
  const pk = stringAttribute(item, 'pk');
  const sk = stringAttribute(item, 'sk');
  if (pk.startsWith(PREFIX.user)) {
    if (sk === SORT_KEY.profile) {
      const profile = decode(ProfileItem, item, pk, 'profile');
      const shelfStats = countsInShelfStatistics(profile.values);
      if (rule === undefined) return { kind: 'profile', pk, userId: userOf(pk), consent: profile.values.consent.contribute_to_aggregates, shelfStats };
      return { kind: 'profile', pk, userId: userOf(pk), consent: countsInAggregates(profile.values), shelfStats };
    }
    if (sk.startsWith(PREFIX.shelf)) {
      const stored = decode(ShelfItem, item, pk, 'shelf entry');
      if (parseShelfSortKey(sk) !== stored.shelfEntryId) throw new CorruptItemError('a scanned shelf entry does not match its key');
      return { kind: 'shelf', pk, row: { userId: userOf(pk), entry: { shelf_entry_id: stored.shelfEntryId, values: stored.values } }, createdAt: stored.createdAt };
    }
    if (sk.startsWith(PREFIX.brew)) {
      const stored = decode(BrewItem, item, pk, 'brew');
      const parsed = parseBrewSortKey(sk);
      if (parsed?.brewId !== stored.brewId) throw new CorruptItemError('a scanned brew does not match its key');
      // The marks belong to one layout each: `migratedAt` on a v1 item, `migratedFrom` (its own v1 key) on a v2 item.
      const from = stored.migratedFrom === undefined ? undefined : parseBrewSortKey(stored.migratedFrom);
      if (parsed.layout === 'v1' ? stored.migratedFrom !== undefined : stored.migratedAt !== undefined || (from !== undefined && (from.layout !== 'v1' || from.brewId !== stored.brewId)) || (stored.migratedFrom !== undefined && from === undefined)) {
        throw new CorruptItemError('a scanned brew carries a mark of the other layout');
      }
      const copy: BrewCopy = {
        layout: parsed.layout,
        marked: parsed.layout === 'v1' ? stored.migratedAt !== undefined : stored.migratedFrom !== undefined,
        content: canonical({ values: stored.values, shelfEntryId: stored.shelfEntryId, beanId: stored.beanId }),
      };
      return { kind: 'brew', pk, row: { userId: userOf(pk), brew: { brew_id: stored.brewId, values: stored.values } }, copy };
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
  if (pk === PREFIX.adminCoffees) return { kind: 'listed', beanId: sk };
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
export async function scanForRebuild(client: DynamoDBDocumentClient, tableName: string, pageSize = SCAN_PAGE_SIZE, rule?: SharingRule): Promise<RebuildScan> {
  const pairings = new Map<string, { userId: string; pairing: BrewPairing }>();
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
      const scanned = classify(raw, rule);
      if (found.add(scanned)) continue;
      if (scanned.kind === 'profile') consentByUser.set(scanned.userId, scanned.consent);
      else if (scanned.kind === 'shelf') shelfEntries.push(scanned.row);
      else if (scanned.kind === 'brew') {
        const entry = pairings.get(scanned.pk) ?? { userId: scanned.row.userId, pairing: new BrewPairing() };
        pairings.set(scanned.pk, entry);
        entry.pairing.add(scanned.row.brew, scanned.copy);
      } else if (scanned.kind === 'bean') beans.push(scanned.bean);
    }
    start = page.LastEvaluatedKey;
  } while (start !== undefined);

  const brews: RebuildBrew[] = [...pairings.values()].flatMap(({ userId, pairing }) => pairing.resolve().map((brew) => ({ userId, brew })));
  return { brews, shelfEntries, beans, consentByUser, existing: found.existing(), itemsScanned };
}

/** Number of parallel Scan segments of the nightly job (`NIGHTLY_SCAN_SEGMENTS`, infra/src/config.ts). */
export const DEFAULT_SCAN_SEGMENTS = 4;
/** The most segments a run may use (the handler accepts the same range). */
export const MAX_SCAN_SEGMENTS = 32;

/** One bag of a person, as a pass over the shelf entries reads it: the coffee, whether it is finished, its finished date and the server time it was added. */
export interface ShelfPassBag {
  readonly beanId: string;
  readonly finished: boolean;
  readonly finishedDate?: string | undefined;
  readonly createdAt?: string | undefined;
}

/**
 * An extra pass over what the nightly Scan already reads (the operator shelf statistics). It is handed one person at a
 * time, when that person's partition is complete, and the items of the one partition it claims. It reads nothing more
 * from the table. The scan holds no knowledge of what the pass does with it.
 */
export interface ShelfPass {
  /** True for the partition key of the items this pass owns; the scan hands those items to `foundItem` instead of skipping them. */
  claims(pk: string): boolean;
  foundItem(item: Record<string, unknown>): void;
  /** A person's bags and whether they switched on `contribute_shelf_statistics`. Called once per user partition. */
  addUser(user: { readonly consent: boolean; readonly bags: readonly ShelfPassBag[] }): void;
}

export interface ScanAndRebuildOptions {
  readonly pageSize?: number;
  readonly segments?: number;
  /** The run time, epoch milliseconds (the run's single clock read). */
  readonly runTimeMs: number;
  /** The sharing rule (the switch is on); absent: the opt-in rule of before. */
  readonly sharing?: boolean;
  /** An extra pass over the shelf entries and profiles (not for a dry run). */
  readonly shelfPass?: ShelfPass;
}

export interface ScanAndRebuild {
  readonly result: RebuildResult;
  readonly existing: ExistingAggregates;
  /** Beans without a row in `ADMIN_COFFEES`, sorted (ADR 0118 point 5). */
  readonly unlistedBeanIds: readonly string[];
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
  readonly brews: BrewPairing;
  shelfEntries: ShelfEntry[];
  consent: boolean | undefined;
  /** `contribute_shelf_statistics` of the profile (absent profile: false). */
  shelfStats: boolean;
  /** Filled only when a shelf pass is given. */
  readonly bags: ShelfPassBag[];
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
  const rule: SharingRule | undefined = options.sharing === true ? { runTimeMs: options.runTimeMs } : undefined;
  const beans: Bean[] = [];
  const found = new FoundCollector();
  const listed = new Set<string>();
  /** Every partition key any segment has opened (open or finished). A key can be opened once: a second opening, in the same or another segment, means it would be judged in two halves. */
  const claimed = new Set<string>();
  let itemsScanned = 0;
  let retained = 0;
  let peak = 0;
  let failed = false;

  const finish = (partition: Partition): void => {
    const held = partition.brews.held;
    rebuilder.addUser({ userId: partition.userId, brews: partition.brews.resolve(), shelfEntries: partition.shelfEntries, consent: partition.consent });
    options.shelfPass?.addUser({ consent: partition.shelfStats, bags: partition.bags });
    retained -= held;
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
        const rawPk = (raw as Record<string, unknown>).pk;
        if (options.shelfPass !== undefined && typeof rawPk === 'string' && options.shelfPass.claims(rawPk)) {
          options.shelfPass.foundItem(raw as Record<string, unknown>);
          continue;
        }
        const scanned = classify(raw, rule);
        if (scanned.kind !== 'profile' && scanned.kind !== 'shelf' && scanned.kind !== 'brew') {
          found.add(scanned);
          if (scanned.kind === 'bean') beans.push(scanned.bean);
          else if (scanned.kind === 'listed') listed.add(scanned.beanId);
          continue;
        }
        let partition = current;
        if (partition?.pk !== scanned.pk) {
          if (partition !== undefined) finish(partition);
          if (claimed.has(scanned.pk)) throw new CorruptItemError('a scanned partition was read in two parts');
          claimed.add(scanned.pk);
          partition = { pk: scanned.pk, userId: userOf(scanned.pk), brews: new BrewPairing(), shelfEntries: [], consent: undefined, shelfStats: false, bags: [] };
          current = partition;
        }
        if (scanned.kind === 'profile') {
          partition.consent = scanned.consent;
          partition.shelfStats = scanned.shelfStats;
        } else if (scanned.kind === 'shelf') {
          partition.shelfEntries.push(scanned.row.entry);
          if (options.shelfPass !== undefined) {
            const { values } = scanned.row.entry;
            partition.bags.push({ beanId: values.bean_id, finished: values.finished === true, finishedDate: values.finished_date, createdAt: scanned.createdAt });
          }
        } else {
          partition.brews.add(scanned.row.brew, scanned.copy);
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
  const unlistedBeanIds = beans.map((bean) => bean.bean_id).filter((beanId) => !listed.has(beanId)).sort();
  return { result: rebuilder.finish(beans), existing: found.existing(), unlistedBeanIds, itemsScanned, beansSeen: beans.length, peakRetainedBrews: peak, segments };
}
