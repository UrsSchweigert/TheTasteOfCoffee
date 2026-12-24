// The operator's reads (ADR 0048, ADR 0051). Read only: no method here
// writes, and none reads an aggregate or a ranking (those go through
// readAggregate, ADR 0035 point 10; the admin routes show none). Everything that
// is returned is already in the shapes of contracts/admin.openapi.yaml.
//
// The one place of the admin routes that builds keys is this module, with the
// builders of keys.ts:
// - audit log: `AUDIT#<YYYY-MM>`, newest month first, ULIDs newest first; the
//   per-account copy `AUDIT_SUBJECT#<sub>`; expired items are skipped (TTL lags);
// - feedback: the index `gsi1`, partition `FEEDBACK#ALL`, written by createFeedback;
// - placements: `CONFIG#PLACEMENTS` (registry) and `PLACEMENT#<id>` / `DAY#<day>`;
// - one account: `USER#<sub>` (the profile and counts of kinds, never content),
//   by the id the operator typed, which is a lookup key and not an identity claim;
// - moderation: `MODERATED_BEANS` (written by the admin write repository; absent items mean none).
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import {
  AuditRecordSchema,
  CoachRatingItemSchema,
  FeedbackItemSchema,
  IdSchema,
  PlacementIdSchema,
  PlacementKindSchema,
  RegionIdSchema,
  SettingIdSchema,
  ThresholdValueSchema,
  TimestampSchema,
} from '../generated/admin.ts';
import type { AuditRecord, CoachRatingItem, FeedbackItem, Placement, PlacementCounterDay } from '../generated/admin.ts';
import type { StoredThresholds } from '../admin/thresholds.ts';
import type { AuditSetting } from '../generated/audit.ts';
import { PlacementEventSchema, ProfileInputSchema } from '../generated/contract.ts';
import { StoredSubscriptionSchema } from './repository.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import {
  COACH_RATING_INDEX_PK,
  FEEDBACK_INDEX_PK,
  PREFIX,
  SORT_KEY,
  adminAccountPk,
  adminTombstoneKey,
  auditAccountPartition,
  auditLogPartition,
  isCoachRatingIndexSortKey,
  isFeedbackIndexSortKey,
  moderatedBeanKey,
  placementCounterKey,
  placementRegistryKey,
  thresholdPartition,
} from './keys.ts';

/** Months of the audit log that can hold a live record: its retention is 24 months, and the current month. */
export const AUDIT_MONTHS = 25;
/** The most queries one page of a filtered list may make; past it the page is returned short, with a cursor. */
export const MAX_QUERIES_PER_PAGE = 60;
/** The longest range of days the counters route answers. */
export const MAX_COUNTER_DAYS = 92;
/** The contract's `PlacementCounterList` holds at most this many items. */
export const MAX_COUNTER_ITEMS = 5000;

type Item = Record<string, unknown>;

export interface AdminPage<T> {
  readonly items: readonly T[];
  readonly nextCursor?: string;
}

export interface AuditFilter {
  readonly process_id?: AuditRecord['process_id'];
  readonly decision_id?: AuditRecord['decision_id'];
  readonly actor?: AuditRecord['actor'];
  readonly subject_kind?: AuditRecord['subject_kind'];
  readonly mode?: AuditRecord['mode'];
}

export interface AuditQuery {
  readonly limit: number;
  readonly cursor?: string | undefined;
  readonly filter?: AuditFilter;
  /** Only records that nothing has confirmed, rejected or overridden since (the proposals queue). */
  readonly openOnly?: boolean;
}

export interface AccountView {
  readonly profile?: { readonly locale: 'de' | 'en'; readonly consent: boolean; readonly createdAt?: string | undefined; readonly subscription?: z.infer<typeof StoredSubscriptionSchema> | undefined };
  /** A tombstone of the account is in force (it is deleted, and the deletion is recent). */
  readonly tombstone: boolean;
}

export interface ItemCountsOfAccount {
  readonly shelf_entries: number;
  readonly brews: number;
  readonly recipes: number;
  readonly label_photos: number;
  readonly feedback_messages: number;
}

export interface ModeratedBean {
  readonly bean_id: string;
  readonly state: 'hidden' | 'blocked';
  readonly audit_id: string;
  readonly since: string;
}

/** What the admin read routes need of the table. A fake of it is enough for the route tests. */
export interface AdminReadStore {
  placements(): Promise<readonly Placement[]>;
  placementCounters(range: { readonly from: string; readonly to: string; readonly placementId?: string | undefined }): Promise<readonly PlacementCounterDay[]>;
  feedback(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<AdminPage<FeedbackItem>>;
  coachRatings(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<AdminPage<CoachRatingItem>>;
  account(lookupId: string): Promise<AccountView>;
  itemCounts(lookupId: string): Promise<ItemCountsOfAccount>;
  /** An account's audit records, newest first, of the given processes, at most `max`. */
  accountAudit(lookupId: string, processes: readonly AuditRecord['process_id'][], max: number): Promise<readonly AuditRecord[]>;
  auditPage(query: AuditQuery): Promise<AdminPage<AuditRecord>>;
  /** The stored threshold changes, by setting id. */
  thresholdValues(): Promise<StoredThresholds>;
  moderatedBeans(options: { readonly limit: number; readonly cursor?: string | undefined; readonly state?: 'visible' | 'hidden' | 'blocked' | undefined }): Promise<AdminPage<ModeratedBean>>;
}

export interface AdminRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

const PlacementRegistryItem = z.object({
  placementIds: z.array(PlacementIdSchema),
  placements: z
    .array(z.strictObject({ placementId: PlacementIdSchema, kind: PlacementKindSchema, regionId: RegionIdSchema.optional(), active: z.boolean() }))
    .optional(),
});

const ProfileItem = z.object({
  values: ProfileInputSchema,
  createdAt: TimestampSchema.optional(),
  subscription: StoredSubscriptionSchema.optional(),
});

const ModeratedItem = z.object({ state: z.enum(['hidden', 'blocked']), auditId: IdSchema, since: TimestampSchema });

const FeedbackStored = z.object({
  topic: FeedbackItemSchema.shape.topic,
  satisfaction: FeedbackItemSchema.shape.satisfaction,
  appVersion: FeedbackItemSchema.shape.app_version,
  createdAt: FeedbackItemSchema.shape.at,
  message: FeedbackItemSchema.shape.message,
  gsi1sk: z.string(),
});

const CoachRatingStored = z.object({
  day: CoachRatingItemSchema.shape.day,
  surface: CoachRatingItemSchema.shape.surface,
  rating: CoachRatingItemSchema.shape.rating,
  method: CoachRatingItemSchema.shape.method,
  modelId: CoachRatingItemSchema.shape.model_id,
  reason: CoachRatingItemSchema.shape.reason,
});

const AUDIT_FIELDS = ['audit_id', 'at', 'actor', 'process_id', 'subject_kind', 'subject_id', 'mode', 'decision_id', 'reason_id', 'version', 'counts', 'overrides', 'operator_id', 'shop_kind', 'chain_id'] as const;

/** [count name, sort key prefix, a filter]. A v1 brew with a v2 twin is not counted (ADR 0103): the count query filters after reading and pages on its own. */
const ACCOUNT_KINDS = [
  ['shelf_entries', PREFIX.shelf, undefined],
  ['brews', PREFIX.brew, 'attribute_not_exists(migratedAt)'],
  ['recipes', PREFIX.recipe, undefined],
  ['label_photos', PREFIX.labelPhoto, undefined],
  ['feedback_messages', PREFIX.feedback, undefined],
] as const;

/** `YYYY-MM` of a date, UTC. */
function monthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

function sortKeyOf(item: Item): string {
  return typeof item.sk === 'string' ? item.sk : '';
}

function expired(item: Item, nowSeconds: number): boolean {
  return typeof item.expires_at === 'number' && item.expires_at <= nowSeconds;
}

export class AdminRepository implements AdminReadStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: AdminRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  #nowSeconds(): number {
    return Math.floor(this.#now().getTime() / 1000);
  }

  async #query(input: { pk: string; below?: string | undefined; limit?: number | undefined; descending?: boolean; between?: readonly [string, string]; prefix?: string; count?: boolean; filter?: string; startAfter?: string | undefined }): Promise<{ items: Item[]; count: number; last?: string | undefined }> {
    const names: Record<string, string> = { '#pk': 'pk' };
    const values: Record<string, unknown> = { ':pk': input.pk };
    let condition = '#pk = :pk';
    if (input.below !== undefined || input.between !== undefined || input.prefix !== undefined) names['#sk'] = 'sk';
    if (input.below !== undefined) {
      condition += ' AND #sk < :below';
      values[':below'] = input.below;
    } else if (input.between !== undefined) {
      condition += ' AND #sk BETWEEN :from AND :to';
      values[':from'] = input.between[0];
      values[':to'] = input.between[1];
    } else if (input.prefix !== undefined) {
      condition += ' AND begins_with(#sk, :prefix)';
      values[':prefix'] = input.prefix;
    }
    const result = await this.#client.send(
      new QueryCommand({
        TableName: this.#table,
        KeyConditionExpression: condition,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ScanIndexForward: input.descending !== true,
        ...(input.limit === undefined ? {} : { Limit: input.limit }),
        ...(input.count === true ? { Select: 'COUNT' as const } : {}),
        ...(input.filter === undefined ? {} : { FilterExpression: input.filter }),
        ...(input.startAfter === undefined ? {} : { ExclusiveStartKey: { pk: input.pk, sk: input.startAfter } }),
      }),
    );
    const last: unknown = result.LastEvaluatedKey?.sk;
    return { items: (result.Items ?? []) as Item[], count: result.Count ?? 0, last: typeof last === 'string' ? last : undefined };
  }

  // ---- placements ----

  async #registry(): Promise<z.infer<typeof PlacementRegistryItem> | undefined> {
    const key = placementRegistryKey();
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key }));
    if (result.Item === undefined) return undefined;
    const parsed = PlacementRegistryItem.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored placement registry is invalid');
    return parsed.data;
  }

  public async placements(): Promise<readonly Placement[]> {
    const registry = await this.#registry();
    // An id with no details (registered before the registry held a kind) has nothing to show here.
    return (registry?.placements ?? []).map((entry) => ({
      placement_id: entry.placementId,
      kind: entry.kind,
      ...(entry.regionId === undefined ? {} : { region_id: entry.regionId }),
      active: entry.active,
    }));
  }

  public async placementCounters(range: { readonly from: string; readonly to: string; readonly placementId?: string | undefined }): Promise<readonly PlacementCounterDay[]> {
    const registry = await this.#registry();
    const ids =
      range.placementId === undefined
        ? [...new Set([...(registry?.placementIds ?? []), ...(registry?.placements ?? []).map((entry) => entry.placementId)])].sort()
        : [range.placementId];
    const out: PlacementCounterDay[] = [];
    for (const placementId of ids) {
      const lower = placementCounterKey(placementId, range.from);
      const upper = placementCounterKey(placementId, range.to);
      // Ascending by day; a range is at most MAX_COUNTER_DAYS items of a few bytes, far below one page.
      const { items } = await this.#query({ pk: lower.pk, between: [lower.sk, upper.sk] });
      for (const item of items) {
        if (expired(item, this.#nowSeconds())) continue;
        const day = sortKeyOf(item).slice(PREFIX.placementDay.length);
        const counts: Record<string, number> = {};
        for (const event of PlacementEventSchema.options) {
          const value = item[event];
          counts[event] = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
        }
        out.push({ placement_id: placementId, day, counts: counts as PlacementCounterDay['counts'] });
      }
    }
    return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.placement_id < b.placement_id ? -1 : a.placement_id > b.placement_id ? 1 : 0));
  }

  // ---- feedback ----

  public async feedback(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<AdminPage<FeedbackItem>> {
    return this.#newestFirst(FEEDBACK_INDEX_PK, isFeedbackIndexSortKey, options, (raw) => {
      const stored = FeedbackStored.safeParse(raw);
      if (!stored.success) throw new CorruptItemError('stored feedback is invalid');
      const { topic, satisfaction, appVersion, createdAt, message } = stored.data;
      return { topic, ...(satisfaction === undefined ? {} : { satisfaction }), app_version: appVersion, at: createdAt, message };
    });
  }

  // ---- coach ratings ----

  /** Newest day first. Only the fields of the contract are taken: the key holds the user id. */
  public async coachRatings(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<AdminPage<CoachRatingItem>> {
    return this.#newestFirst(COACH_RATING_INDEX_PK, isCoachRatingIndexSortKey, options, (raw) => {
      const stored = CoachRatingStored.safeParse(raw);
      if (!stored.success) throw new CorruptItemError('stored coach rating is invalid');
      const { day, surface, rating, method, modelId, reason } = stored.data;
      return { day, surface, rating, ...(method === undefined ? {} : { method }), model_id: modelId, ...(reason === undefined ? {} : { reason }) };
    });
  }

  /** One page of a list partition of `gsi1`, highest sort key first, expired items skipped. */
  async #newestFirst<T>(
    partition: string,
    isSortKey: (value: string) => boolean,
    options: { readonly limit: number; readonly cursor?: string | undefined },
    toItem: (raw: Item) => T,
  ): Promise<AdminPage<T>> {
    const below = options.cursor === undefined ? undefined : decodeCursor(options.cursor, isSortKey);
    const items: T[] = [];
    let after = below;
    for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          IndexName: 'gsi1',
          KeyConditionExpression: after === undefined ? '#p = :p' : '#p = :p AND #s < :after',
          ExpressionAttributeNames: after === undefined ? { '#p': 'gsi1pk' } : { '#p': 'gsi1pk', '#s': 'gsi1sk' },
          ExpressionAttributeValues: after === undefined ? { ':p': partition } : { ':p': partition, ':after': after },
          ScanIndexForward: false,
          Limit: options.limit,
        }),
      );
      const page = (result.Items ?? []) as Item[];
      for (const raw of page) {
        const gsi1sk = typeof raw.gsi1sk === 'string' ? raw.gsi1sk : '';
        after = gsi1sk;
        if (expired(raw, this.#nowSeconds())) continue;
        items.push(toItem(raw));
        if (items.length === options.limit) return { items, nextCursor: encodeCursor(gsi1sk) };
      }
      if (result.LastEvaluatedKey === undefined) return { items };
    }
    return after === undefined ? { items } : { items, nextCursor: encodeCursor(after) };
  }

  // ---- one account, by the opaque id the operator typed ----

  public async account(lookupId: string): Promise<AccountView> {
    const pk = adminAccountPk(lookupId);
    const profile = await this.#client.send(new GetCommand({ TableName: this.#table, Key: { pk, sk: SORT_KEY.profile } }));
    const tombstone = await this.#client.send(new GetCommand({ TableName: this.#table, Key: adminTombstoneKey(lookupId) }));
    if (profile.Item === undefined) return { tombstone: tombstone.Item !== undefined };
    const parsed = ProfileItem.safeParse(profile.Item);
    if (!parsed.success) throw new CorruptItemError('stored profile is invalid');
    return {
      profile: { locale: parsed.data.values.locale, consent: parsed.data.values.consent.contribute_to_aggregates, createdAt: parsed.data.createdAt, subscription: parsed.data.subscription },
      tombstone: tombstone.Item !== undefined,
    };
  }

  public async itemCounts(lookupId: string): Promise<ItemCountsOfAccount> {
    const pk = adminAccountPk(lookupId);
    const counts: Record<string, number> = {};
    for (const [name, prefix, filter] of ACCOUNT_KINDS) {
      let total = 0;
      let startAfter: string | undefined;
      // A count query still pages at 1 MB of scanned items.
      for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
        const page = await this.#query({ pk, prefix, count: true, ...(filter === undefined ? {} : { filter }), startAfter });
        total += page.count;
        if (page.last === undefined) break;
        startAfter = page.last;
      }
      counts[name] = total;
    }
    return counts as unknown as ItemCountsOfAccount;
  }

  public async accountAudit(lookupId: string, processes: readonly AuditRecord['process_id'][], max: number): Promise<readonly AuditRecord[]> {
    const pk = auditAccountPartition(lookupId);
    const wanted = new Set<string>(processes);
    const out: AuditRecord[] = [];
    let below: string | undefined;
    for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
      const page = await this.#query({ pk, below, descending: true, limit: 100 });
      for (const item of page.items) {
        if (expired(item, this.#nowSeconds())) continue;
        const record = toAuditRecord(item);
        if (!wanted.has(record.process_id)) continue;
        out.push(record);
        if (out.length === max) return out;
      }
      if (page.last === undefined) break;
      below = page.last;
    }
    return out;
  }

  // ---- the audit log ----

  #auditMonths(): string[] {
    const now = this.#now();
    return Array.from({ length: AUDIT_MONTHS }, (_, index) => monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1))));
  }

  /** The ids that a later record confirms, rejects or overrides: a proposal named here is closed. */
  async #closedIds(months: readonly string[]): Promise<Set<string>> {
    const closed = new Set<string>();
    for (const month of months) {
      let below: string | undefined;
      for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
        const page = await this.#query({ pk: auditLogPartition(month), below, descending: true });
        for (const item of page.items) if (typeof item.overrides === 'string') closed.add(item.overrides);
        if (page.last === undefined) break;
        below = page.last;
      }
    }
    return closed;
  }

  public async auditPage(query: AuditQuery): Promise<AdminPage<AuditRecord>> {
    const months = this.#auditMonths();
    let startIndex = 0;
    let startBelow: string | undefined;
    if (query.cursor !== undefined) {
      const position = decodeCursor(query.cursor, (value) => /^\d{4}-\d{2}#[0-9A-HJKMNP-TV-Z]{26}$/.test(value) && months.includes(value.slice(0, 7)));
      startIndex = months.indexOf(position.slice(0, 7));
      startBelow = position.slice(8);
    }
    const filter = query.filter ?? {};
    const items: AuditRecord[] = [];
    let closed: Set<string> | undefined;
    let position: string | undefined;
    let queries = 0;
    for (let index = startIndex; index < months.length; index += 1) {
      const month = months[index] ?? '';
      let below = index === startIndex ? startBelow : undefined;
      for (;;) {
        if (queries >= MAX_QUERIES_PER_PAGE) return position === undefined ? { items } : { items, nextCursor: encodeCursor(position) };
        queries += 1;
        const page = await this.#query({ pk: auditLogPartition(month), below, descending: true, limit: query.limit });
        for (const raw of page.items) {
          position = `${month}#${sortKeyOf(raw)}`;
          if (expired(raw, this.#nowSeconds())) continue;
          const record = toAuditRecord(raw);
          if (filter.process_id !== undefined && record.process_id !== filter.process_id) continue;
          if (filter.decision_id !== undefined && record.decision_id !== filter.decision_id) continue;
          if (filter.actor !== undefined && record.actor !== filter.actor) continue;
          if (filter.subject_kind !== undefined && record.subject_kind !== filter.subject_kind) continue;
          if (filter.mode !== undefined && record.mode !== filter.mode) continue;
          if (query.openOnly === true) {
            closed ??= await this.#closedIds(months);
            if (closed.has(record.audit_id)) continue;
          }
          items.push(record);
          if (items.length === query.limit) return { items, nextCursor: encodeCursor(position) };
        }
        if (page.last === undefined) break;
        below = page.last;
      }
    }
    return { items };
  }

  // ---- thresholds ----

  public async thresholdValues(): Promise<StoredThresholds> {
    const { items } = await this.#query({ pk: thresholdPartition() });
    const out: Partial<Record<AuditSetting, number>> = {};
    for (const item of items) {
      const setting = SettingIdSchema.safeParse(sortKeyOf(item));
      const value = ThresholdValueSchema.safeParse(item.value);
      if (!setting.success || !value.success) throw new CorruptItemError('stored threshold is invalid');
      out[setting.data] = value.data;
    }
    return out;
  }

  // ---- moderation ----

  public async moderatedBeans(options: { readonly limit: number; readonly cursor?: string | undefined; readonly state?: 'visible' | 'hidden' | 'blocked' | undefined }): Promise<AdminPage<ModeratedBean>> {
    // A visible bean is not in this list: nothing is stored for it.
    if (options.state === 'visible') return { items: [] };
    const first = moderatedBeanKey('00000000000000000000000000');
    const after = options.cursor === undefined ? undefined : decodeCursor(options.cursor, (value) => IdSchema.safeParse(value).success);
    const items: ModeratedBean[] = [];
    let start = after;
    for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          KeyConditionExpression: start === undefined ? '#pk = :pk' : '#pk = :pk AND #sk > :after',
          ExpressionAttributeNames: start === undefined ? { '#pk': 'pk' } : { '#pk': 'pk', '#sk': 'sk' },
          ExpressionAttributeValues: start === undefined ? { ':pk': first.pk } : { ':pk': first.pk, ':after': start },
          Limit: options.limit,
        }),
      );
      for (const raw of (result.Items ?? []) as Item[]) {
        start = sortKeyOf(raw);
        const parsed = ModeratedItem.safeParse(raw);
        const beanId = IdSchema.safeParse(start);
        if (!parsed.success || !beanId.success) throw new CorruptItemError('stored moderation item is invalid');
        if (options.state !== undefined && parsed.data.state !== options.state) continue;
        items.push({ bean_id: beanId.data, state: parsed.data.state, audit_id: parsed.data.auditId, since: parsed.data.since });
        if (items.length === options.limit) return { items, nextCursor: encodeCursor(start) };
      }
      if (result.LastEvaluatedKey === undefined) return { items };
    }
    return start === undefined ? { items } : { items, nextCursor: encodeCursor(start) };
  }
}

function toAuditRecord(item: Item): AuditRecord {
  const picked: Record<string, unknown> = {};
  for (const field of AUDIT_FIELDS) if (item[field] !== undefined) picked[field] = item[field];
  const parsed = AuditRecordSchema.safeParse(picked);
  if (!parsed.success) throw new CorruptItemError('stored audit record is invalid');
  return parsed.data;
}
