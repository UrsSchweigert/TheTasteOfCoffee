// Reads of the admin API (contracts/admin.openapi.yaml), called directly at the regional
// address from config.json (CORS allows this page's origin only). Answers are checked against
// the contract's shapes and closed lists before anything is shown.
import { contractIdsOf, isId } from './labels.ts';
import bean from '../../contracts/vocabulary/v7/bean.json';
import brew from '../../contracts/vocabulary/v8/brew.json';
import { MAX_LENGTH } from './tutorials/rules.ts';

export type ReadResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'limited' }
  | { readonly kind: 'error' };

export type Counts = Readonly<Record<string, number>>;

export interface RebuildRun {
  readonly run_id: string;
  readonly at: string;
  readonly outcome: string;
  readonly duration_s: number;
  readonly counts: Counts;
  readonly alarm: boolean;
}

export interface RebuildStatus {
  readonly healthy: boolean;
  readonly last_run?: RebuildRun;
}

export interface AuditRecord {
  readonly audit_id: string;
  readonly at: string;
  readonly actor: string;
  readonly process_id: string;
  readonly subject_kind: string;
  readonly subject_id: string;
  readonly mode: string;
  readonly decision_id: string;
  readonly reason_id: string;
  readonly version: string;
  readonly counts?: Counts;
  /** The audit id of the record this one overrides (only on an override record). */
  readonly overrides?: string;
}

export interface AuditPage {
  readonly items: readonly AuditRecord[];
  readonly next_cursor?: string;
}

export interface AuditFilter {
  readonly process_id?: string;
  readonly decision_id?: string;
  readonly actor?: string;
  readonly subject_kind?: string;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const SUBJECT_ID = /^([0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z][a-z0-9_]{2,39})$/;
const VERSION = /^[a-z0-9._-]{1,32}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,512}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function parseCounts(value: unknown): Counts | undefined {
  if (!isObj(value)) return undefined;
  const out: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if (!isId('count_keys', key) || !isCount(count)) return undefined;
    out[key] = count;
  }
  return out;
}

export function parseRebuildStatus(value: unknown): RebuildStatus | undefined {
  if (!isObj(value) || typeof value.healthy !== 'boolean') return undefined;
  if (value.last_run === undefined) return { healthy: value.healthy };
  const run = value.last_run;
  if (!isObj(run)) return undefined;
  const counts = parseCounts(run.counts);
  if (
    typeof run.run_id !== 'string' ||
    !ULID.test(run.run_id) ||
    !isTime(run.at) ||
    !isId('decisions', run.outcome) ||
    !isCount(run.duration_s) ||
    counts === undefined ||
    typeof run.alarm !== 'boolean'
  ) {
    return undefined;
  }
  return { healthy: value.healthy, last_run: { run_id: run.run_id, at: run.at, outcome: run.outcome, duration_s: run.duration_s, counts, alarm: run.alarm } };
}

const AUDIT_KEYS = ['audit_id', 'at', 'actor', 'process_id', 'subject_kind', 'subject_id', 'mode', 'decision_id', 'reason_id', 'version', 'counts', 'overrides', 'operator_id', 'shop_kind', 'chain_id'];

export function parseAuditRecord(value: unknown): AuditRecord | undefined {
  if (!isObj(value) || !only(value, AUDIT_KEYS)) return undefined;
  const v = value;
  if (
    typeof v.audit_id !== 'string' || !ULID.test(v.audit_id) ||
    !isTime(v.at) ||
    !isId('actors', v.actor) ||
    !isId('processes', v.process_id) ||
    !isId('subject_kinds', v.subject_kind) ||
    typeof v.subject_id !== 'string' || !SUBJECT_ID.test(v.subject_id) ||
    !isId('modes', v.mode) ||
    !isId('decisions', v.decision_id) ||
    !isId('reasons', v.reason_id) ||
    typeof v.version !== 'string' || !VERSION.test(v.version)
  ) {
    return undefined;
  }
  const base = {
    audit_id: v.audit_id, at: v.at, actor: v.actor, process_id: v.process_id, subject_kind: v.subject_kind,
    subject_id: v.subject_id, mode: v.mode, decision_id: v.decision_id, reason_id: v.reason_id, version: v.version,
  };
  if (v.overrides !== undefined && !(typeof v.overrides === 'string' && ULID.test(v.overrides))) return undefined;
  const withOverrides = typeof v.overrides === 'string' ? { ...base, overrides: v.overrides } : base;
  if (v.counts === undefined) return withOverrides;
  const counts = parseCounts(v.counts);
  return counts === undefined ? undefined : { ...withOverrides, counts };
}

export function parseAuditPage(value: unknown): AuditPage | undefined {
  if (!isObj(value) || !Array.isArray(value.items) || value.items.length > 100) return undefined;
  const items: AuditRecord[] = [];
  for (const raw of value.items as unknown[]) {
    const record = parseAuditRecord(raw);
    if (record === undefined) return undefined;
    items.push(record);
  }
  if (value.next_cursor === undefined) return { items };
  if (typeof value.next_cursor !== 'string' || !CURSOR.test(value.next_cursor)) return undefined;
  return { items, next_cursor: value.next_cursor };
}

// ---- Highlight pool (ADR 0095, contracts/admin.openapi.yaml 0.7.0 and 0.8.0) ----

export type HighlightQuality = 'good' | 'poor';
export type HighlightSource = 'operator' | 'phones';

export interface HighlightItem {
  readonly catalogue_coffee_id: string;
  readonly quality: HighlightQuality;
  readonly source: HighlightSource;
  readonly set_at: string;
  readonly country_id?: string;
  /** Response only, present exactly when country_id is (contract 0.12.0). */
  readonly country_code?: string;
  readonly name?: string;
}

export interface HighlightPage {
  readonly items: readonly HighlightItem[];
  readonly next_cursor?: string;
}

export interface HighlightFilter {
  readonly quality?: HighlightQuality;
  readonly country_id?: string;
}

const QUALITIES: readonly string[] = ['good', 'poor'];
const SOURCES: readonly string[] = ['operator', 'phones'];

/** One flagged coffee. A missing source means operator (written before 0.8.0). */
export function parseHighlightItem(value: unknown): HighlightItem | undefined {
  if (!isObj(value)) return undefined;
  const v = value;
  if (typeof v.catalogue_coffee_id !== 'string' || !ULID.test(v.catalogue_coffee_id)) return undefined;
  if (typeof v.quality !== 'string' || !QUALITIES.includes(v.quality)) return undefined;
  if (v.source !== undefined && (typeof v.source !== 'string' || !SOURCES.includes(v.source))) return undefined;
  if (!isTime(v.set_at)) return undefined;
  if (v.country_id !== undefined && (typeof v.country_id !== 'string' || !ULID.test(v.country_id))) return undefined;
  if (v.name !== undefined && (typeof v.name !== 'string' || v.name.length < 1 || v.name.length > 150)) return undefined;
  const code = typeof v.country_code === 'string' && /^[a-z]{2}$/.test(v.country_code) ? v.country_code : undefined;
  return {
    catalogue_coffee_id: v.catalogue_coffee_id,
    quality: v.quality as HighlightQuality,
    source: (v.source ?? 'operator') as HighlightSource,
    set_at: v.set_at,
    ...(typeof v.country_id === 'string' ? { country_id: v.country_id } : {}),
    ...(typeof v.country_id === 'string' && code !== undefined ? { country_code: code } : {}),
    ...(typeof v.name === 'string' ? { name: v.name } : {}),
  };
}

export function parseHighlightPage(value: unknown): HighlightPage | undefined {
  if (!isObj(value) || !Array.isArray(value.items) || value.items.length > 100) return undefined;
  const items: HighlightItem[] = [];
  for (const raw of value.items as unknown[]) {
    const item = parseHighlightItem(raw);
    if (item === undefined) return undefined;
    items.push(item);
  }
  if (value.next_cursor === undefined) return { items };
  if (typeof value.next_cursor !== 'string' || !CURSOR.test(value.next_cursor)) return undefined;
  return { items, next_cursor: value.next_cursor };
}

// ---- Shelf statistics (GET /admin/shelf_stats, ADR 0086) ----

export interface ShelfDaysBoxplot {
  readonly n: number;
  readonly p5?: number;
  readonly p25?: number;
  readonly p50?: number;
  readonly p75?: number;
  readonly p95?: number;
}

export interface ShelfStatsItem {
  readonly bean_id: string;
  /** The coffee's catalogue name (plain text, 1 to 150 characters); absent when the bean has none. */
  readonly name?: string;
  readonly people: number;
  readonly bags: number;
  readonly finished_bags: number;
  readonly finished_with_date: number;
  readonly left_out: number;
  readonly days_until_finished: ShelfDaysBoxplot;
}

export interface ShelfStatsPage {
  readonly enabled: boolean;
  readonly computed_at?: string;
  readonly items: readonly ShelfStatsItem[];
  readonly next_cursor?: string;
}

const isDays = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000;
const PERCENTILES = ['p5', 'p25', 'p50', 'p75', 'p95'] as const;

export function parseShelfStatsItem(value: unknown): ShelfStatsItem | undefined {
  if (!isObj(value)) return undefined;
  const v = value;
  if (typeof v.bean_id !== 'string' || !ULID.test(v.bean_id)) return undefined;
  if (v.name !== undefined && (typeof v.name !== 'string' || Array.from(v.name).length < 1 || Array.from(v.name).length > 150)) return undefined;
  if (!isCount(v.people) || !isCount(v.bags) || !isCount(v.finished_bags) || !isCount(v.finished_with_date) || !isCount(v.left_out)) return undefined;
  const box = v.days_until_finished;
  if (!isObj(box) || !isCount(box.n)) return undefined;
  const present = PERCENTILES.filter((key) => box[key] !== undefined);
  if (present.length !== 0 && present.length !== PERCENTILES.length) return undefined;
  if (present.some((key) => !isDays(box[key]))) return undefined;
  if (present.length === 0 && box.n !== 0) return undefined;
  const days: ShelfDaysBoxplot =
    present.length === 0
      ? { n: box.n }
      : { n: box.n, p5: box.p5 as number, p25: box.p25 as number, p50: box.p50 as number, p75: box.p75 as number, p95: box.p95 as number };
  return {
    bean_id: v.bean_id,
    ...(typeof v.name === 'string' ? { name: v.name } : {}),
    people: v.people,
    bags: v.bags,
    finished_bags: v.finished_bags,
    finished_with_date: v.finished_with_date,
    left_out: v.left_out,
    days_until_finished: days,
  };
}

export function parseShelfStatsPage(value: unknown): ShelfStatsPage | undefined {
  if (!isObj(value) || typeof value.enabled !== 'boolean' || !Array.isArray(value.items) || value.items.length > 100) return undefined;
  const items: ShelfStatsItem[] = [];
  for (const raw of value.items as unknown[]) {
    const item = parseShelfStatsItem(raw);
    if (item === undefined) return undefined;
    items.push(item);
  }
  if (value.computed_at !== undefined && !isTime(value.computed_at)) return undefined;
  if (value.next_cursor !== undefined && (typeof value.next_cursor !== 'string' || !CURSOR.test(value.next_cursor))) return undefined;
  return {
    enabled: value.enabled,
    items,
    ...(typeof value.computed_at === 'string' ? { computed_at: value.computed_at } : {}),
    ...(typeof value.next_cursor === 'string' ? { next_cursor: value.next_cursor } : {}),
  };
}

// ---- Field checks shared by the parsers below ----

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const only = (value: Obj, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));
const inList = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

// ---- Awin deals (ADR 0121). The texts are a merchant's: they are kept as strings and set as text only. ----

export interface AdminDeal {
  readonly placement_id: string;
  readonly offer_kind: 'coupon_code' | 'partner_link' | 'own_shop_link';
  readonly code?: string;
  readonly shop_name: string;
  readonly title: string;
  readonly short_text: string;
  readonly link: string;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly valid_until: string;
  readonly removed: boolean;
  readonly counts_30_days: { readonly shown: number; readonly tapped: number; readonly opened_in_store: number };
}

export interface DealScanRun {
  readonly at: string;
  readonly published: number;
  readonly repaired: number;
  readonly dropped: readonly { readonly drop_reason: string; readonly count: number }[];
}

export interface AdminDealList {
  readonly deals: readonly AdminDeal[];
  readonly last_run?: DealScanRun;
}

const DEAL_ID = /^awin_[0-9]{1,30}$/;
const DEAL_CODE = /^[A-Z0-9]{4,20}$/;
const DEAL_LINK = /^https:\/\/www\.awin1\.com\/cread\.php\?awinmid=[0-9]{1,10}&awinaffid=[0-9]{1,10}&ued=[A-Za-z0-9._~%!()*-]{1,430}$/;
const DEAL_KEYS = ['placement_id', 'offer_kind', 'code', 'shop_name', 'title', 'short_text', 'link', 'starts_at', 'ends_at', 'valid_until', 'removed', 'counts_30_days'];
const isDealText = (v: unknown, max: number): v is string => typeof v === 'string' && v !== '' && Array.from(v).length <= max;

function parseDeal(v: unknown): AdminDeal | undefined {
  if (!isObj(v) || !only(v, DEAL_KEYS)) return undefined;
  const { placement_id, offer_kind, code, shop_name, title, short_text, link, starts_at, ends_at, valid_until, removed, counts_30_days: counts } = v;
  if (typeof placement_id !== 'string' || !DEAL_ID.test(placement_id)) return undefined;
  if (!inList(['coupon_code', 'partner_link', 'own_shop_link'] as const, offer_kind)) return undefined;
  if (code !== undefined && (typeof code !== 'string' || !DEAL_CODE.test(code))) return undefined;
  if (!isDealText(shop_name, 40) || !isDealText(title, 120) || !isDealText(short_text, 500)) return undefined;
  if (typeof link !== 'string' || link.length > 508 || !DEAL_LINK.test(link)) return undefined;
  if (!isTime(starts_at) || !isTime(ends_at) || !isDay(valid_until) || typeof removed !== 'boolean') return undefined;
  if (!isObj(counts) || !only(counts, ['shown', 'tapped', 'opened_in_store']) || !isCount(counts.shown) || !isCount(counts.tapped) || !isCount(counts.opened_in_store)) return undefined;
  return {
    placement_id,
    offer_kind,
    ...(code === undefined ? {} : { code }),
    shop_name,
    title,
    short_text,
    link,
    starts_at,
    ends_at,
    valid_until,
    removed,
    counts_30_days: { shown: counts.shown, tapped: counts.tapped, opened_in_store: counts.opened_in_store },
  };
}

function parseDealRun(v: unknown): DealScanRun | undefined {
  if (!isObj(v) || !only(v, ['at', 'published', 'repaired', 'dropped']) || !isTime(v.at)) return undefined;
  if (!isInt(v.published, 0, 1000) || !isInt(v.repaired, 0, 1000) || !Array.isArray(v.dropped) || v.dropped.length > 11) return undefined;
  const dropped: { drop_reason: string; count: number }[] = [];
  for (const entry of v.dropped as unknown[]) {
    if (!isObj(entry) || !only(entry, ['drop_reason', 'count']) || !inList(contractIdsOf('deal_drop_reason'), entry.drop_reason) || !isInt(entry.count, 0, 1000)) return undefined;
    dropped.push({ drop_reason: entry.drop_reason, count: entry.count });
  }
  return { at: v.at, published: v.published, repaired: v.repaired, dropped };
}

export function parseDealList(value: unknown): AdminDealList | undefined {
  if (!isObj(value) || !only(value, ['deals', 'last_run']) || !Array.isArray(value.deals) || value.deals.length > 50) return undefined;
  const deals: AdminDeal[] = [];
  for (const raw of value.deals as unknown[]) {
    const deal = parseDeal(raw);
    if (deal === undefined) return undefined;
    deals.push(deal);
  }
  if (value.last_run === undefined) return { deals };
  const run = parseDealRun(value.last_run);
  return run === undefined ? undefined : { deals, last_run: run };
}

// ---- Capture writes (ADR 0088, contracts/admin.openapi.yaml 0.5.0) ----

export type WriteResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'notfound' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'refused'; readonly value: TutorialRefusal }
  | { readonly kind: 'bad' }
  | { readonly kind: 'limited' }
  | { readonly kind: 'error' };

export interface UploadTarget {
  readonly photo_id: string;
  readonly url: string;
  /** The S3 form fields in the order of the form, names as S3 expects them. */
  readonly fields: readonly (readonly [string, string])[];
}

const BUCKET_URL = /^https:\/\/cupmark-[a-z0-9-]{1,55}\.s3\.eu-central-1\.amazonaws\.com\/$/;
const FIELD_NAMES: readonly (readonly [string, string, RegExp, boolean])[] = [
  ['key', 'key', /^uploads\/operator\/[0-9A-HJKMNP-TV-Z]{26}\.jpg$/, true],
  ['bucket', 'bucket', /^cupmark-[a-z0-9-]{1,55}$/, true],
  ['content_type', 'Content-Type', /^image\/jpeg$/, true],
  ['policy', 'Policy', /^[A-Za-z0-9+/=]{1,8192}$/, true],
  ['x_amz_algorithm', 'X-Amz-Algorithm', /^AWS4-HMAC-SHA256$/, true],
  ['x_amz_credential', 'X-Amz-Credential', /^[A-Z0-9]{16,128}\/[0-9]{8}\/eu-central-1\/s3\/aws4_request$/, true],
  ['x_amz_date', 'X-Amz-Date', /^[0-9]{8}T[0-9]{6}Z$/, true],
  ['x_amz_security_token', 'X-Amz-Security-Token', /^[A-Za-z0-9+/=]{1,4096}$/, false],
  ['x_amz_signature', 'X-Amz-Signature', /^[0-9a-f]{64}$/, true],
];

export function parseUploadTarget(value: unknown): UploadTarget | undefined {
  if (!isObj(value) || typeof value.photo_id !== 'string' || !ULID.test(value.photo_id) || !isObj(value.upload)) return undefined;
  const { url, fields } = value.upload;
  if (typeof url !== 'string' || !BUCKET_URL.test(url) || !isObj(fields)) return undefined;
  const out: (readonly [string, string])[] = [];
  for (const [name, formName, pattern, required] of FIELD_NAMES) {
    const field = fields[name];
    if (field === undefined) {
      if (required) return undefined;
      continue;
    }
    if (typeof field !== 'string' || !pattern.test(field)) return undefined;
    out.push([formName, field]);
  }
  // The key names this photo, and the bucket is the host of the url: a target for anything else is refused.
  const key = fields.key;
  const bucket = fields.bucket;
  if (key !== `uploads/operator/${value.photo_id}.jpg`) return undefined;
  if (typeof bucket !== 'string' || new URL(url).hostname !== `${bucket}.s3.eu-central-1.amazonaws.com`) return undefined;
  return { photo_id: value.photo_id, url, fields: out };
}

export interface BarcodeLookup {
  readonly known: boolean;
  readonly source?: string;
  readonly name?: string;
}

export function parseBarcodeLookup(value: unknown): BarcodeLookup | undefined {
  if (!isObj(value) || typeof value.known !== 'boolean') return undefined;
  if (Object.keys(value).some((k) => !['known', 'source', 'name'].includes(k))) return undefined;
  if (!value.known) return value.source === undefined && value.name === undefined ? { known: false } : undefined;
  const { source, name } = value;
  if (typeof source !== 'string' || !contractIdsOf('barcode_source').includes(source)) return undefined;
  if (typeof name !== 'string' || name.length < 1 || name.length > 150) return undefined;
  return { known: true, source, name };
}

const CODE = /^[0-9]{8,14}$/;

/** One suggestion of the position lookup: closed ids only (ADR 0088 addendum 5). */
export interface NearbyCandidate {
  readonly shopKind: string;
  readonly chainId?: string;
  readonly distanceBand: string;
}

export interface NearbyShops {
  readonly available: boolean;
  readonly candidates: readonly NearbyCandidate[];
}

/**
 * Keeps closed ids only: a candidate whose ids are not in their lists is dropped, and any other
 * key is ignored, so no text from the server can reach the page (even a hostile answer).
 */
export function parseNearbyShops(value: unknown): NearbyShops | undefined {
  if (!isObj(value) || typeof value.available !== 'boolean' || !Array.isArray(value.candidates)) return undefined;
  const candidates: NearbyCandidate[] = [];
  for (const raw of value.candidates.slice(0, 3) as unknown[]) {
    if (!isObj(raw) || !isId('shop_kinds', raw.shop_kind)) continue;
    const band = raw.distance_band;
    if (typeof band !== 'string' || !contractIdsOf('distance_band').includes(band)) continue;
    if (raw.chain_id !== undefined && !isId('chains', raw.chain_id)) continue;
    candidates.push({ shopKind: raw.shop_kind, distanceBand: band, ...(typeof raw.chain_id === 'string' ? { chainId: raw.chain_id } : {}) });
  }
  return { available: value.available, candidates: value.available ? candidates : [] };
}

// ---- Tutorials (ADR 0092, contracts/admin.openapi.yaml 0.9.0) ----

export interface TutorialStepStatus {
  readonly step_id: string;
  readonly text_edited: boolean;
  readonly photo_present: boolean;
}

export interface TutorialMethodStatus {
  readonly method_id: string;
  readonly revision: number;
  readonly unpublished_changes: boolean;
  readonly hero_present: boolean;
  readonly steps: readonly TutorialStepStatus[];
}

export interface TutorialTotals {
  readonly methods: number;
  readonly methods_with_changes: number;
  readonly steps: number;
  readonly steps_text_edited: number;
  readonly steps_with_photo: number;
  readonly heroes: number;
}

export interface TutorialList {
  readonly revision: number;
  readonly totals: TutorialTotals;
  readonly methods: readonly TutorialMethodStatus[];
}

export interface TutorialSeedStep {
  readonly step_id: string;
  readonly safety: boolean;
  readonly text_en: string;
  readonly text_de: string;
}

export interface TutorialStep {
  readonly step_id: string;
  readonly text_en: string;
  readonly text_de: string;
  readonly photo_id?: string;
}

export interface TutorialPublished {
  readonly revision: number;
  readonly published_at: string;
  readonly hero_photo_id?: string;
  readonly steps: readonly TutorialStep[];
}

export interface TutorialDraft {
  readonly base_revision: number;
  readonly hero_photo_id?: string;
  readonly steps: readonly TutorialStep[];
}

export interface TutorialMethod {
  readonly method_id: string;
  readonly seed: readonly TutorialSeedStep[];
  readonly published?: TutorialPublished;
  readonly draft?: TutorialDraft;
}

/** The reason ids of a refused save (422), per language and for the pair. */
export interface TutorialRefusal {
  readonly en: readonly string[];
  readonly de: readonly string[];
  readonly pair: readonly string[];
}

export interface PublishEffect {
  readonly items_affected: number;
  readonly texts_changed: number;
  readonly photos_changed: number;
  readonly heroes_changed: number;
  readonly to_revision: number;
}

export interface PublishDryRun {
  readonly confirmation_id: string;
  readonly effect: PublishEffect;
}

const METHOD_ID = /^[a-z][a-z0-9_]{2,39}$/;
const STEP_ID = /^[a-z][a-z0-9_]{1,39}$/;
/** A text of the server: at most 160 code points by contract; a longer one is not accepted. */
const isTutorialText = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && [...v].length <= MAX_LENGTH;
const isRevision = (v: unknown): v is number => isCount(v) && v <= 1000000;
const isMethodId = (v: unknown): v is string => typeof v === 'string' && METHOD_ID.test(v);
const isStepId = (v: unknown): v is string => typeof v === 'string' && STEP_ID.test(v);
const isUlid = (v: unknown): v is string => typeof v === 'string' && ULID.test(v);

function parseStepStatus(v: unknown): TutorialStepStatus | undefined {
  if (!isObj(v) || !isStepId(v.step_id) || typeof v.text_edited !== 'boolean' || typeof v.photo_present !== 'boolean') return undefined;
  return { step_id: v.step_id, text_edited: v.text_edited, photo_present: v.photo_present };
}

export function parseTutorialList(value: unknown): TutorialList | undefined {
  if (!isObj(value) || !isRevision(value.revision) || !isObj(value.totals) || !Array.isArray(value.methods) || value.methods.length > 13) return undefined;
  const t = value.totals;
  if (![t.methods, t.methods_with_changes, t.steps, t.steps_text_edited, t.steps_with_photo, t.heroes].every(isCount)) return undefined;
  const methods: TutorialMethodStatus[] = [];
  for (const raw of value.methods as unknown[]) {
    if (!isObj(raw) || !isMethodId(raw.method_id) || !isRevision(raw.revision) || typeof raw.unpublished_changes !== 'boolean' || typeof raw.hero_present !== 'boolean') return undefined;
    if (!Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > 8) return undefined;
    const steps: TutorialStepStatus[] = [];
    for (const s of raw.steps as unknown[]) {
      const step = parseStepStatus(s);
      if (step === undefined) return undefined;
      steps.push(step);
    }
    methods.push({ method_id: raw.method_id, revision: raw.revision, unpublished_changes: raw.unpublished_changes, hero_present: raw.hero_present, steps });
  }
  return {
    revision: value.revision,
    totals: {
      methods: t.methods as number, methods_with_changes: t.methods_with_changes as number, steps: t.steps as number,
      steps_text_edited: t.steps_text_edited as number, steps_with_photo: t.steps_with_photo as number, heroes: t.heroes as number,
    },
    methods,
  };
}

function parseTutorialSteps(value: unknown): TutorialStep[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return undefined;
  const out: TutorialStep[] = [];
  for (const raw of value as unknown[]) {
    if (!isObj(raw) || !isStepId(raw.step_id) || !isTutorialText(raw.text_en) || !isTutorialText(raw.text_de)) return undefined;
    if (raw.photo_id !== undefined && !isUlid(raw.photo_id)) return undefined;
    out.push({ step_id: raw.step_id, text_en: raw.text_en, text_de: raw.text_de, ...(typeof raw.photo_id === 'string' ? { photo_id: raw.photo_id } : {}) });
  }
  return out;
}

export function parseTutorialMethod(value: unknown): TutorialMethod | undefined {
  if (!isObj(value) || !isMethodId(value.method_id) || !Array.isArray(value.seed) || value.seed.length < 1 || value.seed.length > 8) return undefined;
  const seed: TutorialSeedStep[] = [];
  for (const raw of value.seed as unknown[]) {
    if (!isObj(raw) || !isStepId(raw.step_id) || typeof raw.safety !== 'boolean' || !isTutorialText(raw.text_en) || !isTutorialText(raw.text_de)) return undefined;
    seed.push({ step_id: raw.step_id, safety: raw.safety, text_en: raw.text_en, text_de: raw.text_de });
  }
  let published: TutorialPublished | undefined;
  if (value.published !== undefined) {
    const p = value.published;
    if (!isObj(p) || !isRevision(p.revision) || !isTime(p.published_at)) return undefined;
    if (p.hero_photo_id !== undefined && !isUlid(p.hero_photo_id)) return undefined;
    const steps = parseTutorialSteps(p.steps);
    if (steps === undefined) return undefined;
    published = { revision: p.revision, published_at: p.published_at, steps, ...(typeof p.hero_photo_id === 'string' ? { hero_photo_id: p.hero_photo_id } : {}) };
  }
  let draft: TutorialDraft | undefined;
  if (value.draft !== undefined) {
    const d = value.draft;
    if (!isObj(d) || !isRevision(d.base_revision)) return undefined;
    if (d.hero_photo_id !== undefined && !isUlid(d.hero_photo_id)) return undefined;
    const steps = parseTutorialSteps(d.steps);
    if (steps === undefined) return undefined;
    draft = { base_revision: d.base_revision, steps, ...(typeof d.hero_photo_id === 'string' ? { hero_photo_id: d.hero_photo_id } : {}) };
  }
  return { method_id: value.method_id, seed, ...(published === undefined ? {} : { published }), ...(draft === undefined ? {} : { draft }) };
}

export function parseTutorialRefusal(value: unknown): TutorialRefusal | undefined {
  if (!isObj(value)) return undefined;
  const reasons = (list: unknown): string[] | undefined =>
    Array.isArray(list) && list.length <= 16 && list.every((id) => typeof id === 'string' && /^[a-z][a-z_]{1,39}$/.test(id)) ? (list as string[]) : undefined;
  const en = reasons(value.en);
  const de = reasons(value.de);
  const pair = reasons(value.pair);
  return en === undefined || de === undefined || pair === undefined ? undefined : { en, de, pair };
}

export function parsePublishDryRun(value: unknown): PublishDryRun | undefined {
  if (!isObj(value) || typeof value.confirmation_id !== 'string' || !ULID.test(value.confirmation_id) || !isObj(value.effect)) return undefined;
  const e = value.effect;
  if (![e.items_affected, e.texts_changed, e.photos_changed, e.heroes_changed, e.to_revision].every(isCount)) return undefined;
  return {
    confirmation_id: value.confirmation_id,
    effect: {
      items_affected: e.items_affected as number, texts_changed: e.texts_changed as number, photos_changed: e.photos_changed as number,
      heroes_changed: e.heroes_changed as number, to_revision: e.to_revision as number,
    },
  };
}

/** The effect of a picture withdrawal's dry run (M10-T26a): counts only; `to_revision` only when the published state changes. */
export interface WithdrawEffect {
  readonly items_affected: number;
  readonly photos_changed: number;
  readonly heroes_changed: number;
  readonly to_revision?: number;
}

export interface WithdrawDryRun {
  readonly confirmation_id: string;
  readonly effect: WithdrawEffect;
}

export function parseWithdrawDryRun(value: unknown): WithdrawDryRun | undefined {
  if (!isObj(value) || typeof value.confirmation_id !== 'string' || !ULID.test(value.confirmation_id) || !isObj(value.effect)) return undefined;
  const e = value.effect;
  if (![e.items_affected, e.photos_changed, e.heroes_changed].every(isCount)) return undefined;
  if (e.to_revision !== undefined && !isCount(e.to_revision)) return undefined;
  return {
    confirmation_id: value.confirmation_id,
    effect: {
      items_affected: e.items_affected as number, photos_changed: e.photos_changed as number, heroes_changed: e.heroes_changed as number,
      ...(typeof e.to_revision === 'number' ? { to_revision: e.to_revision } : {}),
    },
  };
}

function parseId(field: string): (v: unknown) => string | undefined {
  return (v) => (isObj(v) && typeof v[field] === 'string' && ULID.test(v[field]) ? v[field] : undefined);
}

// ---- Placements, counters and thresholds (contracts/admin.openapi.yaml, M4-T40a) ----

export type PlacementKind = 'premium' | 'affiliate';
export const PLACEMENT_KINDS: readonly PlacementKind[] = ['premium', 'affiliate'];

export interface Placement {
  readonly placement_id: string;
  readonly kind: PlacementKind;
  readonly region_id?: string;
  readonly active: boolean;
}

export interface PlacementCounterDay {
  readonly placement_id: string;
  readonly day: string;
  readonly counts: { readonly shown: number; readonly tapped: number; readonly opened_in_store: number };
}

export interface Threshold {
  readonly setting_id: string;
  readonly value: number;
  readonly minimum: number;
  readonly maximum: number;
}

export interface ThresholdChange {
  readonly setting_id: string;
  readonly value: number;
  readonly reason_id: string;
}

export interface DryRunEffect {
  readonly items_affected: number;
  readonly from_state?: string;
  readonly to_state?: string;
  readonly from_value?: number;
  readonly to_value?: number;
  /** The revision a curated entry would have after the write. */
  readonly to_revision?: number;
}

export interface DryRun {
  readonly confirmation_id: string;
  readonly expires_at: string;
  readonly effect: DryRunEffect;
}

export interface Applied {
  readonly audit_id: string;
  /** The bean or maker the write created. */
  readonly created_id?: string;
}

const PLACEMENT_ID = /^[a-z][a-z0-9_]{2,39}$/;
const REGION_ID = /^[a-z][a-z0-9_]{1,31}$/;
const AUDIT_ID = ULID;
const THRESHOLD_MAX = 3600000;

export function parsePlacement(value: unknown): Placement | undefined {
  if (!isObj(value) || Object.keys(value).some((k) => !['placement_id', 'kind', 'region_id', 'active'].includes(k))) return undefined;
  if (typeof value.placement_id !== 'string' || !PLACEMENT_ID.test(value.placement_id)) return undefined;
  if (value.kind !== 'premium' && value.kind !== 'affiliate') return undefined;
  if (typeof value.active !== 'boolean') return undefined;
  if (value.region_id === undefined) return { placement_id: value.placement_id, kind: value.kind, active: value.active };
  if (typeof value.region_id !== 'string' || !REGION_ID.test(value.region_id)) return undefined;
  return { placement_id: value.placement_id, kind: value.kind, region_id: value.region_id, active: value.active };
}

function parseList<T>(value: unknown, max: number, one: (v: unknown) => T | undefined): { readonly items: readonly T[] } | undefined {
  if (!isObj(value) || !Array.isArray(value.items) || value.items.length > max) return undefined;
  const items: T[] = [];
  for (const raw of value.items as unknown[]) {
    const parsed = one(raw);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  return { items };
}

export function parsePlacementList(value: unknown): readonly Placement[] | undefined {
  return parseList(value, 500, parsePlacement)?.items;
}

const COUNTER_MAX = 1_000_000_000;
const isBounded = (v: unknown): v is number => isCount(v) && v <= COUNTER_MAX;

function parseCounterDay(value: unknown): PlacementCounterDay | undefined {
  if (!isObj(value) || typeof value.placement_id !== 'string' || !PLACEMENT_ID.test(value.placement_id)) return undefined;
  if (!only(value, ['placement_id', 'day', 'counts']) || !isDay(value.day) || !isObj(value.counts)) return undefined;
  const c = value.counts;
  if (!only(c, ['shown', 'tapped', 'opened_in_store']) || !isBounded(c.shown) || !isBounded(c.tapped) || !isBounded(c.opened_in_store)) return undefined;
  return { placement_id: value.placement_id, day: value.day, counts: { shown: c.shown, tapped: c.tapped, opened_in_store: c.opened_in_store } };
}

export function parsePlacementCounters(value: unknown): readonly PlacementCounterDay[] | undefined {
  return parseList(value, 5000, parseCounterDay)?.items;
}

const isThresholdValue = (v: unknown): v is number => isCount(v) && v <= THRESHOLD_MAX;

function parseThreshold(value: unknown): Threshold | undefined {
  if (!isObj(value) || !isId('settings', value.setting_id)) return undefined;
  if (!only(value, ['setting_id', 'value', 'minimum', 'maximum'])) return undefined;
  if (!isThresholdValue(value.value) || !isThresholdValue(value.minimum) || !isThresholdValue(value.maximum)) return undefined;
  if (value.minimum > value.value || value.value > value.maximum) return undefined;
  return { setting_id: value.setting_id as string, value: value.value, minimum: value.minimum, maximum: value.maximum };
}

export function parseThresholdList(value: unknown): readonly Threshold[] | undefined {
  return parseList(value, 64, parseThreshold)?.items;
}

export function parseDryRun(value: unknown): DryRun | undefined {
  if (!isObj(value) || !only(value, ['confirmation_id', 'expires_at', 'effect'])) return undefined;
  if (typeof value.confirmation_id !== 'string' || !ULID.test(value.confirmation_id) || !isTime(value.expires_at) || !isObj(value.effect)) return undefined;
  const e = value.effect;
  if (!isBounded(e.items_affected)) return undefined;
  if (e.from_state !== undefined && !isId('bean_states', e.from_state)) return undefined;
  if (e.to_state !== undefined && !isId('bean_states', e.to_state)) return undefined;
  if (e.from_value !== undefined && !isThresholdValue(e.from_value)) return undefined;
  if (e.to_value !== undefined && !isThresholdValue(e.to_value)) return undefined;
  if (e.to_revision !== undefined && !(isCount(e.to_revision) && e.to_revision >= 1 && e.to_revision <= 1_000_000)) return undefined;
  return {
    confirmation_id: value.confirmation_id,
    expires_at: value.expires_at,
    effect: {
      items_affected: e.items_affected,
      ...(typeof e.from_state === 'string' ? { from_state: e.from_state } : {}),
      ...(typeof e.to_state === 'string' ? { to_state: e.to_state } : {}),
      ...(typeof e.from_value === 'number' ? { from_value: e.from_value } : {}),
      ...(typeof e.to_value === 'number' ? { to_value: e.to_value } : {}),
      ...(typeof e.to_revision === 'number' ? { to_revision: e.to_revision } : {}),
    },
  };
}

// ---- Moderated beans, proposals, overrides (contracts/admin.openapi.yaml, M4-T40b) ----

export interface ModeratedBean {
  readonly bean_id: string;
  readonly state: string;
  readonly audit_id: string;
  readonly since: string;
}

export interface ModeratedBeanPage {
  readonly items: readonly ModeratedBean[];
  readonly next_cursor?: string;
}

export interface BeanStateChange {
  readonly bean_id: string;
  readonly state: string;
  readonly reason_id: string;
}

export interface ProposalDecision {
  readonly proposal_id: string;
  readonly confirm: boolean;
  readonly reason_id: string;
}

export interface OverrideRequest {
  readonly overrides: string;
  readonly reason_id: string;
}

function parseModeratedBean(value: unknown): ModeratedBean | undefined {
  if (!isObj(value) || !only(value, ['bean_id', 'state', 'audit_id', 'since'])) return undefined;
  if (typeof value.bean_id !== 'string' || !ULID.test(value.bean_id)) return undefined;
  if (!isId('bean_states', value.state) || typeof value.audit_id !== 'string' || !ULID.test(value.audit_id) || !isTime(value.since)) return undefined;
  return { bean_id: value.bean_id, state: value.state as string, audit_id: value.audit_id, since: value.since };
}

export function parseModeratedBeanPage(value: unknown): ModeratedBeanPage | undefined {
  if (!isObj(value) || !only(value, ['items', 'next_cursor'])) return undefined;
  const list = parseList(value, 100, parseModeratedBean);
  if (list === undefined) return undefined;
  if (value.next_cursor === undefined) return list;
  if (typeof value.next_cursor !== 'string' || !CURSOR.test(value.next_cursor)) return undefined;
  return { items: list.items, next_cursor: value.next_cursor };
}

export function parseApplied(value: unknown): Applied | undefined {
  if (!isObj(value) || !only(value, ['audit_id', 'created_id', 'run_id'])) return undefined;
  if (value.created_id !== undefined && !(typeof value.created_id === 'string' && ULID.test(value.created_id))) return undefined;
  if (value.run_id !== undefined && !(typeof value.run_id === 'string' && ULID.test(value.run_id))) return undefined;
  if (typeof value.audit_id !== 'string' || !AUDIT_ID.test(value.audit_id)) return undefined;
  return { audit_id: value.audit_id, ...(typeof value.created_id === 'string' ? { created_id: value.created_id } : {}) };
}

// ---- Accounts: subscription state and data requests (M4-T40c; read only) ----
// The ids of the closed lists of contracts/admin.openapi.yaml (EntitlementState, SubscriptionProduct,
// SubscriptionEnvironment, SubscriptionSource, Locale); test/people.test.ts compares them with the contract.
export const ENTITLEMENT_STATES = ['trial', 'subscribed', 'expired', 'free'] as const;
export const SUBSCRIPTION_PRODUCTS = ['explore_annual', 'explore_monthly'] as const;
export const SUBSCRIPTION_ENVIRONMENTS = ['sandbox', 'production'] as const;
export const SUBSCRIPTION_SOURCES = ['apple_transaction'] as const;
export const LOCALES = ['de', 'en'] as const;
export const ITEM_COUNT_KEYS = ['shelf_entries', 'brews', 'recipes', 'label_photos', 'feedback_messages'] as const;
/** The opaque account id: a lowercase UUID (OpaqueId). */
export const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface SubscriptionRecord {
  readonly product: string;
  readonly expires_at: string;
  readonly environment: string;
  readonly revoked_at?: string;
  readonly source: string;
}

export interface SubscriptionState {
  readonly state: string;
  readonly trial_ends_on?: string;
  readonly profile_created_at?: string;
  readonly subscription?: SubscriptionRecord;
  readonly recent: readonly AuditRecord[];
}

export interface AccountSummary {
  readonly profile_exists: boolean;
  readonly locale?: string;
  readonly consent?: boolean;
  readonly item_counts?: Readonly<Record<string, number>>;
  readonly requests: readonly AuditRecord[];
}

const isCounter = (v: unknown): v is number => isCount(v) && v <= 1_000_000_000;

function parseAuditRecords(value: unknown, max: number): AuditRecord[] | undefined {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const out: AuditRecord[] = [];
  for (const raw of value as unknown[]) {
    const record = parseAuditRecord(raw);
    if (record === undefined) return undefined;
    out.push(record);
  }
  return out;
}

function parseSubscriptionRecord(value: unknown): SubscriptionRecord | undefined {
  if (!isObj(value) || !only(value, ['product', 'expires_at', 'environment', 'revoked_at', 'source'])) return undefined;
  if (!inList(SUBSCRIPTION_PRODUCTS, value.product) || !isTime(value.expires_at) || !inList(SUBSCRIPTION_ENVIRONMENTS, value.environment) || !inList(SUBSCRIPTION_SOURCES, value.source)) return undefined;
  const base = { product: value.product, expires_at: value.expires_at, environment: value.environment, source: value.source };
  if (value.revoked_at === undefined) return base;
  return isTime(value.revoked_at) ? { ...base, revoked_at: value.revoked_at } : undefined;
}

export function parseSubscriptionState(value: unknown): SubscriptionState | undefined {
  if (!isObj(value) || !only(value, ['state', 'trial_ends_on', 'profile_created_at', 'subscription', 'recent'])) return undefined;
  if (!inList(ENTITLEMENT_STATES, value.state)) return undefined;
  const recent = parseAuditRecords(value.recent, 50);
  if (recent === undefined) return undefined;
  if (value.trial_ends_on !== undefined && !isDay(value.trial_ends_on)) return undefined;
  if (value.profile_created_at !== undefined && !isTime(value.profile_created_at)) return undefined;
  const subscription = value.subscription === undefined ? undefined : parseSubscriptionRecord(value.subscription);
  if (value.subscription !== undefined && subscription === undefined) return undefined;
  return {
    state: value.state,
    ...(value.trial_ends_on === undefined ? {} : { trial_ends_on: value.trial_ends_on as string }),
    ...(value.profile_created_at === undefined ? {} : { profile_created_at: value.profile_created_at as string }),
    ...(subscription === undefined ? {} : { subscription }),
    recent,
  };
}

function parseItemCounts(value: unknown): Readonly<Record<string, number>> | undefined {
  if (!isObj(value) || !only(value, ITEM_COUNT_KEYS) || !ITEM_COUNT_KEYS.every((key) => isCounter(value[key]))) return undefined;
  const out: Record<string, number> = {};
  for (const key of ITEM_COUNT_KEYS) out[key] = value[key] as number;
  return out;
}

export function parseAccountSummary(value: unknown): AccountSummary | undefined {
  if (!isObj(value) || !only(value, ['profile_exists', 'locale', 'consent', 'item_counts', 'requests'])) return undefined;
  if (typeof value.profile_exists !== 'boolean') return undefined;
  const requests = parseAuditRecords(value.requests, 100);
  if (requests === undefined) return undefined;
  if (value.locale !== undefined && !inList(LOCALES, value.locale)) return undefined;
  if (value.consent !== undefined && typeof value.consent !== 'boolean') return undefined;
  const counts = value.item_counts === undefined ? undefined : parseItemCounts(value.item_counts);
  if (value.item_counts !== undefined && counts === undefined) return undefined;
  return {
    profile_exists: value.profile_exists,
    ...(value.locale === undefined ? {} : { locale: value.locale as string }),
    ...(value.consent === undefined ? {} : { consent: value.consent as boolean }),
    ...(counts === undefined ? {} : { item_counts: counts }),
    requests,
  };
}

// ---- Feedback, brands, roasters, contributions, unverified beans (M4-T40d; read only) ----
// Everything typed or imported (feedback message, brand, roaster name and city, contribution name and
// maker, Open Food Facts text) is checked for its length and kept as a string; the views set it with
// textContent only.

export interface FeedbackItem {
  readonly topic: string;
  readonly satisfaction?: number;
  readonly app_version: string;
  readonly at: string;
  readonly message: string;
}
export interface Page<T> {
  readonly items: readonly T[];
  readonly next_cursor?: string;
}
export interface AdminRoaster {
  readonly roaster_id: string;
  readonly name: string;
  readonly city?: string;
  readonly country_id?: string;
  readonly country_code?: string;
  readonly coffeedb_url: string;
}
export interface BrandProposal {
  readonly proposal_id: string;
  readonly roaster_id: string;
  readonly reason_id: string;
  readonly roaster?: AdminRoaster;
}
export interface AdminBrand {
  readonly brand_id: string;
  readonly brand: string;
  readonly bean_count: number;
  readonly link?: { readonly roaster_id: string; readonly roaster?: AdminRoaster };
  readonly proposals: readonly BrandProposal[];
}
export interface AdminRoasterCountry {
  readonly country_id: string;
  readonly country_code: string;
  readonly roaster_count: number;
}
export type CuratedAttributes = Readonly<Record<string, string>>;
export interface AdminContribution {
  readonly contribution_id: string;
  readonly state: string;
  readonly created_at: string;
  readonly contributor_code: string;
  readonly bean_id?: string;
  readonly barcode?: string;
  readonly name?: string;
  readonly maker?: string;
  readonly maker_id?: string;
  readonly vocabulary_version: number;
  readonly attributes: CuratedAttributes;
  readonly photo_ids: readonly string[];
}
export interface ContributionRejection {
  readonly contribution_id: string;
  readonly reason_id: string;
}
export interface AdminUnverifiedBean {
  readonly bean_id: string;
  readonly created_at: string;
  readonly vocabulary_version: number;
  readonly barcode?: string;
  readonly picked_attributes: CuratedAttributes;
  readonly open_food_facts_match: boolean;
  readonly open_food_facts?: { readonly name?: string; readonly brand?: string };
  readonly label_photo_ids: readonly string[];
}

export const FEEDBACK_MAX = 1000;
const APP_VERSION = /^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$/;
const COUNTRY_CODE = /^[a-z]{2}$/;
const COFFEEDB_ROASTER_URL = /^https:\/\/coffeedb\.pro\/roasters\/[a-z0-9-]{1,120}$/;
/** The contract's ContributorCode pattern. */
export const CONTRIBUTOR_CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const BARCODE = /^[0-9]{12,13}$/;
/** The closed list of the contract's ContributionState, in the order the contract has it. */
export const CONTRIBUTION_STATES: readonly string[] = ['pending', 'accepted', 'rejected'];
// Published vocabulary versions only add ids, so the newest list holds every id an older version had.
const ATTRIBUTE_LISTS: Readonly<Record<string, readonly { readonly id: string }[]>> = {
  process: bean.processes,
  roast_level: bean.roast_levels,
  origin: bean.origins,
  species: bean.species,
  variety: bean.varieties,
};

const isUlid26 = (v: unknown): v is string => typeof v === 'string' && ULID.test(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && [...v].length >= 1 && [...v].length <= max;
const isOpt = <T>(v: unknown, test: (x: unknown) => x is T): boolean => v === undefined || test(v);
const isBarcode = (v: unknown): v is string => typeof v === 'string' && BARCODE.test(v);

function parseItemsPage<T>(value: unknown, one: (v: unknown) => T | undefined): Page<T> | undefined {
  if (!isObj(value) || !only(value, ['items', 'next_cursor'])) return undefined;
  const list = parseList(value, 100, one);
  if (list === undefined) return undefined;
  if (value.next_cursor === undefined) return list;
  if (typeof value.next_cursor !== 'string' || !CURSOR.test(value.next_cursor)) return undefined;
  return { items: list.items, next_cursor: value.next_cursor };
}

function parseFeedbackItem(value: unknown): FeedbackItem | undefined {
  if (!isObj(value) || !only(value, ['topic', 'satisfaction', 'app_version', 'at', 'message'])) return undefined;
  if (!isId('feedback_topics', value.topic) || !isTime(value.at) || !isText(value.message, FEEDBACK_MAX)) return undefined;
  if (typeof value.app_version !== 'string' || !APP_VERSION.test(value.app_version)) return undefined;
  if (value.satisfaction !== undefined && !isInt(value.satisfaction, 1, 5)) return undefined;
  return {
    topic: value.topic,
    ...(typeof value.satisfaction === 'number' ? { satisfaction: value.satisfaction } : {}),
    app_version: value.app_version,
    at: value.at,
    message: value.message,
  };
}

export function parseFeedbackPage(value: unknown): Page<FeedbackItem> | undefined {
  return parseItemsPage(value, parseFeedbackItem);
}

export interface CoachRatingItem {
  readonly day: string;
  readonly surface: string;
  readonly rating: string;
  readonly method?: string;
  readonly model_id: string;
  readonly reason?: string;
}

export const COACH_REASON_MAX = 300;
const MODEL_ID = /^[a-z][a-z0-9.:-]{1,149}$/;

function parseCoachRating(value: unknown): CoachRatingItem | undefined {
  if (!isObj(value) || !only(value, ['day', 'surface', 'rating', 'method', 'model_id', 'reason'])) return undefined;
  if (!isDay(value.day) || !inList(contractIdsOf('coach_surface'), value.surface) || !inList(contractIdsOf('coach_rating'), value.rating)) return undefined;
  if (value.method !== undefined && !brew.methods.some((m) => m.id === value.method)) return undefined;
  if (typeof value.model_id !== 'string' || !MODEL_ID.test(value.model_id)) return undefined;
  if (!isOpt(value.reason, (v): v is string => isText(v, COACH_REASON_MAX))) return undefined;
  return {
    day: value.day,
    surface: value.surface,
    rating: value.rating,
    ...(typeof value.method === 'string' ? { method: value.method } : {}),
    model_id: value.model_id,
    ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
  };
}

export function parseCoachRatingPage(value: unknown): Page<CoachRatingItem> | undefined {
  return parseItemsPage(value, parseCoachRating);
}

export function parseAdminRoaster(value: unknown): AdminRoaster | undefined {
  if (!isObj(value) || !only(value, ['roaster_id', 'name', 'city', 'country_id', 'country_code', 'coffeedb_url'])) return undefined;
  if (!isUlid26(value.roaster_id) || !isText(value.name, 120) || !isOpt(value.city, (v): v is string => isText(v, 100))) return undefined;
  if (typeof value.coffeedb_url !== 'string' || !COFFEEDB_ROASTER_URL.test(value.coffeedb_url)) return undefined;
  // country_id and country_code come together.
  if ((value.country_id === undefined) !== (value.country_code === undefined)) return undefined;
  if (value.country_id !== undefined && (!isUlid26(value.country_id) || typeof value.country_code !== 'string' || !COUNTRY_CODE.test(value.country_code))) return undefined;
  return {
    roaster_id: value.roaster_id,
    name: value.name,
    ...(typeof value.city === 'string' ? { city: value.city } : {}),
    ...(typeof value.country_id === 'string' && typeof value.country_code === 'string' ? { country_id: value.country_id, country_code: value.country_code } : {}),
    coffeedb_url: value.coffeedb_url,
  };
}

export function parseRoasterPage(value: unknown): Page<AdminRoaster> | undefined {
  return parseItemsPage(value, parseAdminRoaster);
}

function parseBrandProposal(value: unknown): BrandProposal | undefined {
  if (!isObj(value) || !only(value, ['proposal_id', 'roaster_id', 'reason_id', 'roaster'])) return undefined;
  if (!isUlid26(value.proposal_id) || !isUlid26(value.roaster_id) || !isId('reasons', value.reason_id)) return undefined;
  const roaster = value.roaster === undefined ? undefined : parseAdminRoaster(value.roaster);
  if (value.roaster !== undefined && roaster === undefined) return undefined;
  return { proposal_id: value.proposal_id, roaster_id: value.roaster_id, reason_id: value.reason_id, ...(roaster === undefined ? {} : { roaster }) };
}

function parseBrand(value: unknown): AdminBrand | undefined {
  if (!isObj(value) || !only(value, ['brand_id', 'brand', 'bean_count', 'link', 'proposals'])) return undefined;
  if (!isUlid26(value.brand_id) || !isText(value.brand, 200) || !isInt(value.bean_count, 0, 1_000_000_000)) return undefined;
  if (!Array.isArray(value.proposals) || value.proposals.length > 10) return undefined;
  const proposals: BrandProposal[] = [];
  for (const raw of value.proposals as unknown[]) {
    const proposal = parseBrandProposal(raw);
    if (proposal === undefined) return undefined;
    proposals.push(proposal);
  }
  const base = { brand_id: value.brand_id, brand: value.brand, bean_count: value.bean_count, proposals };
  if (value.link === undefined) return base;
  const link = value.link;
  if (!isObj(link) || !only(link, ['roaster_id', 'roaster']) || !isUlid26(link.roaster_id)) return undefined;
  const roaster = link.roaster === undefined ? undefined : parseAdminRoaster(link.roaster);
  if (link.roaster !== undefined && roaster === undefined) return undefined;
  return { ...base, link: { roaster_id: link.roaster_id, ...(roaster === undefined ? {} : { roaster }) } };
}

export function parseBrandPage(value: unknown): Page<AdminBrand> | undefined {
  return parseItemsPage(value, parseBrand);
}

function parseRoasterCountry(value: unknown): AdminRoasterCountry | undefined {
  if (!isObj(value) || !only(value, ['country_id', 'country_code', 'roaster_count'])) return undefined;
  if (!isUlid26(value.country_id) || typeof value.country_code !== 'string' || !COUNTRY_CODE.test(value.country_code)) return undefined;
  if (!isInt(value.roaster_count, 1, 1_000_000_000)) return undefined;
  return { country_id: value.country_id, country_code: value.country_code, roaster_count: value.roaster_count };
}

export function parseRoasterCountryPage(value: unknown): Page<AdminRoasterCountry> | undefined {
  return parseItemsPage(value, parseRoasterCountry);
}

function parseAttributes(value: unknown): CuratedAttributes | undefined {
  if (!isObj(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, id] of Object.entries(value)) {
    const list = ATTRIBUTE_LISTS[key];
    if (list === undefined || typeof id !== 'string' || !list.some((entry) => entry.id === id)) return undefined;
    out[key] = id;
  }
  return out;
}

const isVocabularyVersion = (v: unknown): v is number => isInt(v, 1, 8);
function parseIdList(value: unknown, max: number): string[] | undefined {
  if (!Array.isArray(value) || value.length > max || !value.every(isUlid26)) return undefined;
  return value as string[];
}

function parseContribution(value: unknown): AdminContribution | undefined {
  const keys = ['contribution_id', 'state', 'created_at', 'contributor_code', 'bean_id', 'barcode', 'name', 'maker', 'maker_id', 'vocabulary_version', 'attributes', 'photo_ids'];
  if (!isObj(value) || !only(value, keys)) return undefined;
  const attributes = parseAttributes(value.attributes);
  const photos = parseIdList(value.photo_ids, 3);
  if (!isUlid26(value.contribution_id) || typeof value.state !== 'string' || !CONTRIBUTION_STATES.includes(value.state) || !isTime(value.created_at)) return undefined;
  if (typeof value.contributor_code !== 'string' || !CONTRIBUTOR_CODE.test(value.contributor_code)) return undefined;
  if (!isOpt(value.bean_id, isUlid26) || !isOpt(value.maker_id, isUlid26) || !isOpt(value.barcode, isBarcode)) return undefined;
  if (!isOpt(value.name, (v): v is string => isText(v, 80)) || !isOpt(value.maker, (v): v is string => isText(v, 60))) return undefined;
  if (!isVocabularyVersion(value.vocabulary_version) || attributes === undefined || photos === undefined) return undefined;
  return {
    contribution_id: value.contribution_id,
    state: value.state,
    created_at: value.created_at,
    contributor_code: value.contributor_code,
    ...(typeof value.bean_id === 'string' ? { bean_id: value.bean_id } : {}),
    ...(typeof value.barcode === 'string' ? { barcode: value.barcode } : {}),
    ...(typeof value.name === 'string' ? { name: value.name } : {}),
    ...(typeof value.maker === 'string' ? { maker: value.maker } : {}),
    ...(typeof value.maker_id === 'string' ? { maker_id: value.maker_id } : {}),
    vocabulary_version: value.vocabulary_version,
    attributes,
    photo_ids: photos,
  };
}

export function parseContributionPage(value: unknown): Page<AdminContribution> | undefined {
  return parseItemsPage(value, parseContribution);
}

function parseUnverifiedBean(value: unknown): AdminUnverifiedBean | undefined {
  const keys = ['bean_id', 'created_at', 'vocabulary_version', 'barcode', 'picked_attributes', 'open_food_facts_match', 'open_food_facts', 'label_photo_ids'];
  if (!isObj(value) || !only(value, keys)) return undefined;
  const attributes = parseAttributes(value.picked_attributes);
  const photos = parseIdList(value.label_photo_ids, 30);
  if (!isUlid26(value.bean_id) || !isTime(value.created_at) || !isVocabularyVersion(value.vocabulary_version) || !isOpt(value.barcode, isBarcode)) return undefined;
  if (attributes === undefined || photos === undefined || typeof value.open_food_facts_match !== 'boolean') return undefined;
  let off: { name?: string; brand?: string } | undefined;
  if (value.open_food_facts !== undefined) {
    const raw = value.open_food_facts;
    if (!isObj(raw) || !only(raw, ['name', 'brand'])) return undefined;
    if (!isOpt(raw.name, (v): v is string => isText(v, 150)) || !isOpt(raw.brand, (v): v is string => isText(v, 100))) return undefined;
    off = { ...(typeof raw.name === 'string' ? { name: raw.name } : {}), ...(typeof raw.brand === 'string' ? { brand: raw.brand } : {}) };
  }
  return {
    bean_id: value.bean_id,
    created_at: value.created_at,
    vocabulary_version: value.vocabulary_version,
    ...(typeof value.barcode === 'string' ? { barcode: value.barcode } : {}),
    picked_attributes: attributes,
    open_food_facts_match: value.open_food_facts_match,
    ...(off === undefined ? {} : { open_food_facts: off }),
    label_photo_ids: photos,
  };
}

export function parseUnverifiedBeanPage(value: unknown): Page<AdminUnverifiedBean> | undefined {
  return parseItemsPage(value, parseUnverifiedBean);
}

// ---- Trusted contributors (ADR 0069 point 4): named by their code, never by account ----

export interface AdminContributor {
  readonly contributor_code: string;
  readonly since: string;
  readonly publication_consent: boolean;
  readonly pending: number;
}

export interface AdminContributorState {
  readonly contributor_code: string;
  readonly contributor: boolean;
  readonly since?: string;
  readonly publication_consent: boolean;
  readonly pending: number;
}

export interface ContributorChange {
  readonly contributor_code: string;
  readonly grant: boolean;
  readonly reason_id: string;
}

const isCode = (v: unknown): v is string => typeof v === 'string' && CONTRIBUTOR_CODE.test(v);

function parseContributor(value: unknown): AdminContributor | undefined {
  if (!isObj(value) || !only(value, ['contributor_code', 'since', 'publication_consent', 'pending'])) return undefined;
  if (!isCode(value.contributor_code) || !isTime(value.since) || typeof value.publication_consent !== 'boolean' || !isCount(value.pending)) return undefined;
  return { contributor_code: value.contributor_code, since: value.since, publication_consent: value.publication_consent, pending: value.pending };
}

export function parseContributorPage(value: unknown): Page<AdminContributor> | undefined {
  return parseItemsPage(value, parseContributor);
}

export function parseContributorState(value: unknown): AdminContributorState | undefined {
  if (!isObj(value) || !only(value, ['contributor_code', 'contributor', 'since', 'publication_consent', 'pending'])) return undefined;
  if (!isCode(value.contributor_code) || typeof value.contributor !== 'boolean' || typeof value.publication_consent !== 'boolean' || !isCount(value.pending)) return undefined;
  if (value.since !== undefined && !isTime(value.since)) return undefined;
  return {
    contributor_code: value.contributor_code,
    contributor: value.contributor,
    publication_consent: value.publication_consent,
    pending: value.pending,
    ...(typeof value.since === 'string' ? { since: value.since } : {}),
  };
}

export class AdminApi {
  private readonly fetchFn: typeof fetch;
  private readonly token: string;
  private readonly base: string;

  public constructor(fetchFn: typeof fetch, token: string, apiUrl: string) {
    this.base = apiUrl;
    this.fetchFn = fetchFn;
    this.token = token;
  }

  private async get<T>(path: string, query: Readonly<Record<string, string>>, parse: (v: unknown) => T | undefined, knows404 = false): Promise<ReadResult<T>> {
    const search = new URLSearchParams(query).toString();
    try {
      const response = await this.fetchFn(`${this.base}${path}${search === '' ? '' : `?${search}`}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (response.status === 401) return { kind: 'unauthorized' };
      if (response.status === 403) return { kind: 'forbidden' };
      if (response.status === 404 && knows404) return { kind: 'not_found' };
      if (response.status === 429) return { kind: 'limited' };
      if (!response.ok) return { kind: 'error' };
      const value = parse(await response.json());
      return value === undefined ? { kind: 'error' } : { kind: 'ok', value };
    } catch {
      return { kind: 'error' };
    }
  }

  /** Shops near a position given in thousandths of a degree (already rounded by the caller). */
  public nearbyShops(latMilli: number, lonMilli: number): Promise<ReadResult<NearbyShops>> {
    return this.get('/admin/nearby_shops', { lat_milli: String(latMilli), lon_milli: String(lonMilli) }, parseNearbyShops);
  }

  public rebuildStatus(): Promise<ReadResult<RebuildStatus>> {
    return this.get('/admin/rebuild_status', {}, parseRebuildStatus);
  }

  public audit(filter: AuditFilter, cursor?: string): Promise<ReadResult<AuditPage>> {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(filter)) if (typeof value === 'string' && value !== '') query[key] = value;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/audit', query, parseAuditPage);
  }

  /** One account's entitlement, trial and subscription record. The id is checked against the contract's pattern first. */
  public subscription(accountId: string): Promise<ReadResult<SubscriptionState>> {
    if (!OPAQUE_ID.test(accountId)) return Promise.resolve({ kind: 'error' });
    return this.get(`/admin/subscriptions/${accountId}`, {}, parseSubscriptionState, true);
  }

  /** One account's profile summary and the audit records of its deletion, export and consent requests. */
  public dataRequests(accountId: string): Promise<ReadResult<AccountSummary>> {
    if (!OPAQUE_ID.test(accountId)) return Promise.resolve({ kind: 'error' });
    return this.get(`/admin/data_requests/${accountId}`, {}, parseAccountSummary, true);
  }

  public highlightPool(filter: HighlightFilter, cursor?: string): Promise<ReadResult<HighlightPage>> {
    const query: Record<string, string> = {};
    if (filter.quality !== undefined) query.quality = filter.quality;
    if (filter.country_id !== undefined) query.country_id = filter.country_id;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/highlight_pool', query, parseHighlightPage);
  }

  public feedback(cursor?: string): Promise<ReadResult<Page<FeedbackItem>>> {
    return this.get('/admin/feedback', cursor === undefined ? {} : { cursor }, parseFeedbackPage);
  }

  public coachRatings(cursor?: string): Promise<ReadResult<Page<CoachRatingItem>>> {
    return this.get('/admin/coach_ratings', cursor === undefined ? {} : { cursor }, parseCoachRatingPage);
  }

  public brands(cursor?: string): Promise<ReadResult<Page<AdminBrand>>> {
    return this.get('/admin/brands', cursor === undefined ? {} : { cursor }, parseBrandPage);
  }

  /** Imported roasters; one country when `countryId` is given (an id from roasterCountries). */
  public roasters(countryId?: string, cursor?: string): Promise<ReadResult<Page<AdminRoaster>>> {
    const query: Record<string, string> = {};
    if (countryId !== undefined) query.country_id = countryId;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/roasters', query, parseRoasterPage);
  }

  public roasterCountries(cursor?: string): Promise<ReadResult<Page<AdminRoasterCountry>>> {
    return this.get('/admin/roaster_countries', cursor === undefined ? {} : { cursor }, parseRoasterCountryPage);
  }

  /** Contributors' submissions, oldest first; pending when `state` is left out. */
  public contributions(state?: string, cursor?: string): Promise<ReadResult<Page<AdminContribution>>> {
    const query: Record<string, string> = {};
    if (state !== undefined) query.state = state;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/contributions', query, parseContributionPage);
  }

  public dryRunContributionRejection(rejection: ContributionRejection): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/contribution_rejections/dry_run', rejection, parseDryRun);
  }

  public rejectContribution(rejection: ContributionRejection, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/contribution_rejections', { ...rejection, confirmation_id: confirmationId }, parseApplied);
  }

  /** All coffees, newest first (ADR 0118); a page may be short or empty and still have a next one. */
  public coffees(cursor?: string): Promise<ReadResult<Page<AdminCoffee>>> {
    return this.get('/admin/coffees', cursor === undefined ? {} : { cursor }, parseCoffeePage);
  }

  public curatedMakers(cursor?: string): Promise<ReadResult<Page<AdminMaker>>> {
    return this.get('/admin/curated_makers', cursor === undefined ? {} : { cursor }, parseMakerPage);
  }

  public dryRunMaker(name: string): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/curated_makers/dry_run', { name }, parseDryRun);
  }

  public saveMaker(name: string, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/curated_makers', { name, confirmation_id: confirmationId }, parseApplied);
  }

  public dryRunCoffeeEntry(edit: CoffeeEntryEdit): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/curated_entries/dry_run', edit, parseDryRun);
  }

  public saveCoffeeEntry(edit: CoffeeEntryEdit, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/curated_entries', { ...edit, confirmation_id: confirmationId }, parseApplied);
  }

  public dryRunPublication(change: Publication): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/curated_publications/dry_run', change, parseDryRun);
  }

  public publishEntry(change: Publication, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/curated_publications', { ...change, confirmation_id: confirmationId }, parseApplied);
  }

  /** Every editorial list, drafts and published; the bean ids are the stored ones. */
  public lists(): Promise<ReadResult<readonly AdminList[]>> {
    return this.get('/admin/lists', {}, parseListPage);
  }

  public dryRunListEdit(list: ListEntry): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/lists/dry_run', { list }, parseDryRun);
  }

  public saveList(list: ListEntry, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/lists', { list, confirmation_id: confirmationId }, parseApplied);
  }

  public dryRunListPublication(listId: string, published: boolean): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/list_publications/dry_run', { list_id: listId, published }, parseDryRun);
  }

  public publishList(listId: string, published: boolean, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/list_publications', { list_id: listId, published, confirmation_id: confirmationId }, parseApplied);
  }

  public unverifiedBeans(cursor?: string): Promise<ReadResult<Page<AdminUnverifiedBean>>> {
    return this.get('/admin/unverified_beans', cursor === undefined ? {} : { cursor }, parseUnverifiedBeanPage);
  }

  /** The accounts with the contributor role, by code. 404 means the route is not on this server. */
  public contributors(cursor?: string): Promise<ReadResult<Page<AdminContributor>>> {
    return this.get('/admin/contributors', cursor === undefined ? {} : { cursor }, parseContributorPage, true);
  }

  /** One code's role and consent. The code is checked against the contract's pattern first. */
  public contributor(code: string): Promise<ReadResult<AdminContributorState>> {
    if (!CONTRIBUTOR_CODE.test(code)) return Promise.resolve({ kind: 'error' });
    return this.get(`/admin/contributors/${code}`, {}, parseContributorState, true);
  }

  public dryRunContributor(change: ContributorChange): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/contributors/dry_run', { contributor_code: change.contributor_code, grant: change.grant, reason_id: change.reason_id }, parseDryRun);
  }

  public setContributor(change: ContributorChange, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send(
      'POST',
      '/admin/contributors',
      { contributor_code: change.contributor_code, grant: change.grant, reason_id: change.reason_id, confirmation_id: confirmationId },
      parseApplied,
    );
  }

  public shelfStats(cursor?: string): Promise<ReadResult<ShelfStatsPage>> {
    return this.get('/admin/shelf_stats', cursor === undefined ? {} : { cursor }, parseShelfStatsPage);
  }

  /** The operator's override: the answer is the stored item, whose source is operator. */
  public setHighlightQuality(coffeeId: string, quality: HighlightQuality): Promise<WriteResult<HighlightItem>> {
    return this.send('PUT', `/admin/highlight_pool/${coffeeId}`, { quality }, parseHighlightItem);
  }

  private async send<T>(method: string, path: string, body: unknown, parse: (v: unknown) => T | undefined, refusal = false): Promise<WriteResult<T>> {
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${this.token}`, Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers,
        cache: 'no-store',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status === 401) return { kind: 'unauthorized' };
      if (response.status === 403) return { kind: 'forbidden' };
      if (response.status === 404) return { kind: 'notfound' };
      if (response.status === 409) return { kind: 'conflict' };
      if (response.status === 400) return { kind: 'bad' };
      if (response.status === 422 && refusal) {
        const reasons = parseTutorialRefusal(await response.json());
        return reasons === undefined ? { kind: 'error' } : { kind: 'refused', value: reasons };
      }
      if (response.status === 429) return { kind: 'limited' };
      if (!response.ok) return { kind: 'error' };
      if (response.status === 204) {
        const nothing = parse(undefined);
        return nothing === undefined ? { kind: 'error' } : { kind: 'ok', value: nothing };
      }
      const value = parse(await response.json());
      return value === undefined ? { kind: 'error' } : { kind: 'ok', value };
    } catch {
      return { kind: 'error' };
    }
  }

  public deals(): Promise<ReadResult<AdminDealList>> {
    return this.get('/admin/deals', {}, parseDealList);
  }

  public dryRunDealRemoval(placementId: string): Promise<WriteResult<DryRun>> {
    if (!DEAL_ID.test(placementId)) return Promise.resolve({ kind: 'bad' });
    return this.send('POST', `/admin/deals/${placementId}/removal/dry_run`, {}, parseDryRun);
  }

  public removeDeal(placementId: string, confirmationId: string): Promise<WriteResult<Applied>> {
    if (!DEAL_ID.test(placementId)) return Promise.resolve({ kind: 'bad' });
    return this.send('POST', `/admin/deals/${placementId}/removal`, { confirmation_id: confirmationId }, parseApplied);
  }

  public placements(): Promise<ReadResult<readonly Placement[]>> {
    return this.get('/admin/placements', {}, parsePlacementList);
  }

  /** Counters from `from` to `to` (UTC days, `YYYY-MM-DD`), oldest first; one placement when `placementId` is given. */
  public placementCounters(from: string, to: string, placementId?: string): Promise<ReadResult<readonly PlacementCounterDay[]>> {
    const query: Record<string, string> = { from, to };
    if (placementId !== undefined) query.placement_id = placementId;
    return this.get('/admin/placement_counters', query, parsePlacementCounters);
  }

  /** Open rules proposals, newest first (records with mode proposed). */
  public proposals(cursor?: string): Promise<ReadResult<AuditPage>> {
    return this.get('/admin/proposals', cursor === undefined ? {} : { cursor }, parseAuditPage);
  }

  /** Beans that are hidden or blocked; one state when `state` is given. */
  public moderatedBeans(state?: string, cursor?: string): Promise<ReadResult<ModeratedBeanPage>> {
    const query: Record<string, string> = {};
    if (state !== undefined) query.state = state;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/moderated_beans', query, parseModeratedBeanPage);
  }

  public dryRunBeanState(change: BeanStateChange): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/bean_states/dry_run', { bean_id: change.bean_id, state: change.state, reason_id: change.reason_id }, parseDryRun);
  }

  public setBeanState(change: BeanStateChange, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/bean_states', { bean_id: change.bean_id, state: change.state, reason_id: change.reason_id, confirmation_id: confirmationId }, parseApplied);
  }

  public dryRunProposalDecision(decision: ProposalDecision): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/proposal_decisions/dry_run', { proposal_id: decision.proposal_id, confirm: decision.confirm, reason_id: decision.reason_id }, parseDryRun);
  }

  public decideProposal(decision: ProposalDecision, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send(
      'POST',
      '/admin/proposal_decisions',
      { proposal_id: decision.proposal_id, confirm: decision.confirm, reason_id: decision.reason_id, confirmation_id: confirmationId },
      parseApplied,
    );
  }

  public dryRunOverride(request: OverrideRequest): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/overrides/dry_run', { overrides: request.overrides, reason_id: request.reason_id }, parseDryRun);
  }

  public overrideDecision(request: OverrideRequest, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/overrides', { overrides: request.overrides, reason_id: request.reason_id, confirmation_id: confirmationId }, parseApplied);
  }

  public thresholds(): Promise<ReadResult<readonly Threshold[]>> {
    return this.get('/admin/thresholds', {}, parseThresholdList);
  }

  public dryRunPlacement(placement: Placement): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/placements/dry_run', { placement }, parseDryRun);
  }

  public editPlacement(placement: Placement, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send('POST', '/admin/placements', { placement, confirmation_id: confirmationId }, parseApplied);
  }

  public dryRunThreshold(change: ThresholdChange): Promise<WriteResult<DryRun>> {
    return this.send('POST', '/admin/thresholds/dry_run', { setting_id: change.setting_id, value: change.value, reason_id: change.reason_id }, parseDryRun);
  }

  public changeThreshold(change: ThresholdChange, confirmationId: string): Promise<WriteResult<Applied>> {
    return this.send(
      'POST',
      '/admin/thresholds',
      { setting_id: change.setting_id, value: change.value, reason_id: change.reason_id, confirmation_id: confirmationId },
      parseApplied,
    );
  }

  public startVisit(shopKind: string, chainId?: string): Promise<WriteResult<string>> {
    return this.send('POST', '/admin/visits', chainId === undefined ? { shop_kind: shopKind } : { shop_kind: shopKind, chain_id: chainId }, parseId('visit_id'));
  }

  public createCapture(visitId: string): Promise<WriteResult<string>> {
    return this.send('POST', `/admin/visits/${visitId}/captures`, undefined, parseId('capture_id'));
  }

  public createPhotoTarget(captureId: string, angle: string | undefined, photoId: string | undefined): Promise<WriteResult<UploadTarget>> {
    const body: Record<string, string> = {};
    if (angle !== undefined) body.angle = angle;
    if (photoId !== undefined) body.photo_id = photoId;
    return this.send('POST', `/admin/captures/${captureId}/photos`, body, parseUploadTarget);
  }

  /** The upload target for the admin's own package photo of an entry; `photoId` retries an upload issued before. */
  public createCoffeePhotoTarget(beanId: string, photoId: string | undefined): Promise<WriteResult<UploadTarget>> {
    return this.send('POST', `/admin/curated_entries/${beanId}/photos`, photoId === undefined ? {} : { photo_id: photoId }, parseUploadTarget);
  }

  /** Sets the uploaded photo as the draft's picture; the answer is the entry with its new image id and revision. */
  public completeCoffeePhoto(beanId: string, photoId: string, expectedRevision: number): Promise<WriteResult<AdminCoffeeEntry>> {
    return this.send('POST', `/admin/curated_entries/${beanId}/photos/${photoId}/complete`, { expected_revision: expectedRevision }, (v) => parseCoffeeEntry(v, beanId));
  }

  public completePhoto(captureId: string, photoId: string): Promise<WriteResult<true>> {
    return this.send('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`, undefined, (v) => (isObj(v) ? true : undefined));
  }

  public deletePhoto(captureId: string, photoId: string): Promise<WriteResult<true>> {
    return this.send('DELETE', `/admin/captures/${captureId}/photos/${photoId}`, undefined, () => true);
  }

  public deleteCapture(captureId: string): Promise<WriteResult<true>> {
    return this.send('DELETE', `/admin/captures/${captureId}`, undefined, (v) => (isObj(v) ? true : undefined));
  }

  /** What the server already has for a scanned code (cache only, no outbound call). */
  public lookupBarcode(code: string): Promise<ReadResult<BarcodeLookup>> {
    if (!CODE.test(code)) return Promise.resolve({ kind: 'error' });
    return this.get(`/admin/barcodes/${code}`, {}, parseBarcodeLookup);
  }

  /** Stores the bag's code; the answer is the stored (13 digit) form. */
  public setCaptureEan(captureId: string, code: string): Promise<WriteResult<string>> {
    return this.send('PUT', `/admin/captures/${captureId}/ean`, { ean: code }, (v) => (isObj(v) && typeof v.ean === 'string' && CODE.test(v.ean) ? v.ean : undefined));
  }

  /** The presigned POST to the photo bucket: every field first, the file last. No token goes along. */
  public async uploadToTarget(target: UploadTarget, photo: Blob): Promise<boolean> {
    try {
      const form = new FormData();
      for (const [name, value] of target.fields) form.append(name, value);
      form.append('file', photo, 'photo.jpg');
      const response = await this.fetchFn(target.url, { method: 'POST', body: form, cache: 'no-store', credentials: 'omit' });
      return response.status === 204 || response.status === 201 || response.status === 200;
    } catch {
      return false;
    }
  }

  // ---- Tutorials ----

  public tutorials(): Promise<ReadResult<TutorialList>> {
    return this.get('/admin/tutorials', {}, parseTutorialList);
  }

  public tutorial(methodId: string): Promise<ReadResult<TutorialMethod>> {
    return this.get(`/admin/tutorials/${methodId}`, {}, parseTutorialMethod);
  }

  /** Both languages together, with the published revision the page saw. A refused text is `refused`, nothing changed. */
  public saveTutorialStep(methodId: string, stepId: string, baseRevision: number, textEn: string, textDe: string): Promise<WriteResult<TutorialMethod>> {
    return this.send('PUT', `/admin/tutorials/${methodId}/steps/${stepId}`, { base_revision: baseRevision, text_en: textEn, text_de: textDe }, parseTutorialMethod, true);
  }

  public discardTutorialDraft(methodId: string): Promise<WriteResult<TutorialMethod>> {
    return this.send('DELETE', `/admin/tutorials/${methodId}/draft`, undefined, parseTutorialMethod);
  }

  /** The upload target for a step's photo, or for the hero when no step is named. */
  public createTutorialPhotoTarget(methodId: string, stepId: string | undefined): Promise<WriteResult<UploadTarget>> {
    return this.send('POST', `/admin/tutorials/${methodId}/photos`, stepId === undefined ? {} : { step_id: stepId }, parseUploadTarget);
  }

  public completeTutorialPhoto(methodId: string, photoId: string): Promise<WriteResult<TutorialMethod>> {
    return this.send('POST', `/admin/tutorials/${methodId}/photos/${photoId}/complete`, undefined, parseTutorialMethod);
  }

  public removeTutorialStepPhoto(methodId: string, stepId: string): Promise<WriteResult<TutorialMethod>> {
    return this.send('DELETE', `/admin/tutorials/${methodId}/steps/${stepId}/photo`, undefined, parseTutorialMethod);
  }

  public removeTutorialHeroPhoto(methodId: string): Promise<WriteResult<TutorialMethod>> {
    return this.send('DELETE', `/admin/tutorials/${methodId}/hero_photo`, undefined, parseTutorialMethod);
  }

  public publishTutorialDryRun(methodId: string, expectedRevision: number): Promise<WriteResult<PublishDryRun>> {
    return this.send('POST', `/admin/tutorials/${methodId}/publication/dry_run`, { expected_revision: expectedRevision }, parsePublishDryRun);
  }

  public publishTutorial(methodId: string, expectedRevision: number, confirmationId: string): Promise<WriteResult<true>> {
    return this.send('POST', `/admin/tutorials/${methodId}/publication`, { expected_revision: expectedRevision, confirmation_id: confirmationId }, (v) => (isObj(v) ? true : undefined));
  }

  /** What withdrawing a published picture would change (M10-T26a). 404: not a published picture of the method; 409: stale. */
  public withdrawTutorialPictureDryRun(methodId: string, photoId: string, expectedRevision: number): Promise<WriteResult<WithdrawDryRun>> {
    if (!ULID.test(photoId)) return Promise.resolve({ kind: 'bad' });
    return this.send('POST', `/admin/tutorials/${methodId}/pictures/${photoId}/withdrawal/dry_run`, { expected_revision: expectedRevision }, parseWithdrawDryRun);
  }

  /** Withdraws the picture with the dry run's confirmation: the app stops showing it at once. */
  public withdrawTutorialPicture(methodId: string, photoId: string, expectedRevision: number, confirmationId: string): Promise<WriteResult<true>> {
    if (!ULID.test(photoId)) return Promise.resolve({ kind: 'bad' });
    return this.send('POST', `/admin/tutorials/${methodId}/pictures/${photoId}/withdrawal`, { expected_revision: expectedRevision, confirmation_id: confirmationId }, (v) => (isObj(v) ? true : undefined));
  }

  /** The stored JPEG of a draft or published tutorial photo (GET /admin/photos/{photo_id}). */
  public async photo(photoId: string): Promise<ReadResult<Blob>> {
    if (!ULID.test(photoId)) return { kind: 'error' };
    try {
      const response = await this.fetchFn(`${this.base}/admin/photos/${photoId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'image/jpeg' },
        cache: 'no-store',
      });
      if (response.status === 401) return { kind: 'unauthorized' };
      if (response.status === 403) return { kind: 'forbidden' };
      if (response.status === 429) return { kind: 'limited' };
      if (!response.ok) return { kind: 'error' };
      const blob = await response.blob();
      return blob.size > 0 && blob.size <= 8 * 1024 * 1024 ? { kind: 'ok', value: new Blob([blob], { type: 'image/jpeg' }) } : { kind: 'error' };
    } catch {
      return { kind: 'error' };
    }
  }
}

// ---- All coffees (GET /admin/coffees, ADR 0118) ----

export interface AdminCoffeeEntry {
  readonly maker_id: string;
  readonly name: string;
  readonly revision: number;
  readonly published_revision?: number;
  readonly attributes: CuratedAttributes;
  readonly barcode?: string;
  readonly image_id?: string;
  readonly capture_image_id?: string;
}

export interface AdminCoffee {
  readonly bean_id: string;
  readonly created_at: string;
  readonly barcode?: string;
  readonly verified: boolean;
  readonly state: string;
  readonly coffeedb?: { readonly name?: string; readonly roaster?: string };
  readonly open_food_facts?: { readonly name?: string; readonly brand?: string };
  readonly open_food_facts_image_id?: string;
  readonly curated?: AdminCoffeeEntry;
  readonly maker_name?: string;
  readonly picked_attributes: CuratedAttributes;
  readonly operator_attributes: CuratedAttributes;
  /** Present only from 5 distinct raters. */
  readonly counts?: { readonly testers: number; readonly brews: number; readonly day: string };
}

/** The server never sends a smaller number (invariant 4); a smaller one is refused, never shown. */
export const MIN_TESTERS = 5;
const BEAN_VERSION_MAX = 8;
const isRevisionNumber = (v: unknown): v is number => isInt(v, 1, 1_000_000);
const isShownCount = (v: unknown): v is number => isInt(v, MIN_TESTERS, 1_000_000_000);

/** `{name?, roaster|brand?}` of another source, each with its length limit. */
function parseSourceText(value: unknown, makerKey: string, makerMax: number): Record<string, string> | undefined {
  if (!isObj(value) || !only(value, ['name', makerKey])) return undefined;
  if (!isOpt(value.name, (v): v is string => isText(v, 150)) || !isOpt(value[makerKey], (v): v is string => isText(v, makerMax))) return undefined;
  return value as Record<string, string>;
}

function parseCoffeeEntry(value: unknown, beanId: string): AdminCoffeeEntry | undefined {
  const keys = ['bean_id', 'maker_id', 'name', 'revision', 'published_revision', 'vocabulary_version', 'attributes', 'barcode', 'image_id', 'capture_image_id', 'updated_at'];
  if (!isObj(value) || !only(value, keys) || value.bean_id !== beanId) return undefined;
  const attributes = parseAttributes(value.attributes);
  if (!isUlid26(value.maker_id) || !isText(value.name, 80) || !isRevisionNumber(value.revision) || !isOpt(value.published_revision, isRevisionNumber)) return undefined;
  if (attributes === undefined || !isInt(value.vocabulary_version, 1, BEAN_VERSION_MAX) || !isTime(value.updated_at)) return undefined;
  if (!isOpt(value.barcode, isBarcode) || !isOpt(value.image_id, isUlid26) || !isOpt(value.capture_image_id, isUlid26)) return undefined;
  return {
    maker_id: value.maker_id,
    name: value.name,
    revision: value.revision,
    attributes,
    ...(typeof value.published_revision === 'number' ? { published_revision: value.published_revision } : {}),
    ...(typeof value.barcode === 'string' ? { barcode: value.barcode } : {}),
    ...(typeof value.image_id === 'string' ? { image_id: value.image_id } : {}),
    ...(typeof value.capture_image_id === 'string' ? { capture_image_id: value.capture_image_id } : {}),
  };
}

export function parseCoffee(value: unknown): AdminCoffee | undefined {
  const keys = ['bean_id', 'created_at', 'vocabulary_version', 'barcode', 'verified', 'state', 'state_since', 'coffeedb', 'open_food_facts', 'open_food_facts_image_id', 'curated', 'maker_name', 'picked_attributes', 'operator_attributes', 'counts'];
  if (!isObj(value) || !only(value, keys)) return undefined;
  const picked = parseAttributes(value.picked_attributes);
  const operator = parseAttributes(value.operator_attributes);
  if (!isUlid26(value.bean_id) || !isTime(value.created_at) || !isInt(value.vocabulary_version, 1, BEAN_VERSION_MAX)) return undefined;
  if (!isOpt(value.barcode, isBarcode) || typeof value.verified !== 'boolean' || !isId('bean_states', value.state) || !isOpt(value.state_since, isTime)) return undefined;
  if (picked === undefined || operator === undefined || !isOpt(value.open_food_facts_image_id, isUlid26)) return undefined;
  const coffeedb = value.coffeedb === undefined ? undefined : parseSourceText(value.coffeedb, 'roaster', 120);
  const off = value.open_food_facts === undefined ? undefined : parseSourceText(value.open_food_facts, 'brand', 100);
  if ((value.coffeedb !== undefined && coffeedb === undefined) || (value.open_food_facts !== undefined && off === undefined)) return undefined;
  // The entry and its maker's name come together.
  const curated = value.curated === undefined ? undefined : parseCoffeeEntry(value.curated, value.bean_id);
  if ((value.curated !== undefined && curated === undefined) || (value.curated === undefined) !== (value.maker_name === undefined)) return undefined;
  if (!isOpt(value.maker_name, (v): v is string => isText(v, 60))) return undefined;
  let counts: AdminCoffee['counts'];
  if (value.counts !== undefined) {
    const c = value.counts;
    if (!isObj(c) || !only(c, ['testers', 'brews', 'day']) || !isShownCount(c.testers) || !isShownCount(c.brews) || !isDay(c.day)) return undefined;
    counts = { testers: c.testers, brews: c.brews, day: c.day };
  }
  return {
    bean_id: value.bean_id,
    created_at: value.created_at,
    verified: value.verified,
    state: value.state as string,
    picked_attributes: picked,
    operator_attributes: operator,
    ...(typeof value.barcode === 'string' ? { barcode: value.barcode } : {}),
    ...(coffeedb === undefined ? {} : { coffeedb }),
    ...(off === undefined ? {} : { open_food_facts: off }),
    ...(typeof value.open_food_facts_image_id === 'string' ? { open_food_facts_image_id: value.open_food_facts_image_id } : {}),
    ...(curated === undefined ? {} : { curated }),
    ...(typeof value.maker_name === 'string' ? { maker_name: value.maker_name } : {}),
    ...(counts === undefined ? {} : { counts }),
  };
}

export function parseCoffeePage(value: unknown): Page<AdminCoffee> | undefined {
  return parseItemsPage(value, parseCoffee);
}

// ---- Curated makers and entry drafts (ADR 0069, used by the Coffees screen) ----

export interface AdminMaker {
  readonly maker_id: string;
  readonly name: string;
}

/** A draft as the save route takes it: ids, a barcode and the one typed name. */
export interface CoffeeEntryEdit {
  readonly bean_id?: string;
  readonly barcode?: string;
  readonly maker_id: string;
  readonly name: string;
  readonly vocabulary_version: number;
  readonly attributes: CuratedAttributes;
  readonly expected_revision?: number;
  /** Takes the picture out of the draft. */
  readonly remove_picture?: true;
  /** The pending submission this save takes over; it becomes accepted. */
  readonly contribution_id?: string;
  /** A photo of that submission to keep as the picture. */
  readonly picture_photo_id?: string;
}

/** Publish (true) or unpublish (false) the entry of a bean, at the revision the admin saw. */
export interface Publication {
  readonly bean_id: string;
  readonly publish: boolean;
  readonly expected_revision: number;
  readonly reason_id: string;
}

function parseMaker(value: unknown): AdminMaker | undefined {
  if (!isObj(value) || !only(value, ['maker_id', 'name', 'entries', 'published'])) return undefined;
  if (!isUlid26(value.maker_id) || !isText(value.name, 60) || !isCount(value.entries) || !isCount(value.published)) return undefined;
  return { maker_id: value.maker_id, name: value.name };
}

export function parseMakerPage(value: unknown): Page<AdminMaker> | undefined {
  return parseItemsPage(value, parseMaker);
}

// ---- Editorial lists (ADR 0083 point j, ADR 0084) ----

/** The contract's limits: title and blurb in Unicode code points, and the coffees of one list. */
export const LIST_TITLE_MAX = 60;
export const LIST_BLURB_MAX = 140;
export const LIST_BEANS_MAX = 50;

/** What a save sends; `list_id` is absent for a new list. */
export interface ListEntry {
  readonly list_id?: string;
  readonly title: string;
  readonly blurb: string;
  readonly bean_ids: readonly string[];
}

export interface AdminList {
  readonly list_id: string;
  readonly title: string;
  readonly blurb: string;
  readonly bean_ids: readonly string[];
  readonly published: boolean;
  readonly free: boolean;
}

function parseAdminList(value: unknown): AdminList | undefined {
  if (!isObj(value) || !only(value, ['list_id', 'title', 'blurb', 'bean_ids', 'published', 'free'])) return undefined;
  const { list_id, title, blurb, bean_ids, published, free } = value;
  const fits = (v: unknown, max: number): v is string => typeof v === 'string' && v !== '' && [...v].length <= max;
  if (!isUlid26(list_id) || !fits(title, LIST_TITLE_MAX) || !fits(blurb, LIST_BLURB_MAX)) return undefined;
  if (!Array.isArray(bean_ids) || bean_ids.length > LIST_BEANS_MAX || !bean_ids.every(isUlid26)) return undefined;
  if (typeof published !== 'boolean' || typeof free !== 'boolean') return undefined;
  return { list_id, title, blurb, bean_ids, published, free };
}

export function parseListPage(value: unknown): readonly AdminList[] | undefined {
  if (!isObj(value) || !only(value, ['items'])) return undefined;
  return parseList(value, 200, parseAdminList)?.items;
}
