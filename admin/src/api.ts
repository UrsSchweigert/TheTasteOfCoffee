// Reads of the admin API (contracts/admin.openapi.yaml), called directly at the regional
// address from config.json (CORS allows this page's origin only). Answers are checked against
// the contract's shapes and closed lists before anything is shown.
import { contractIdsOf, isId } from './labels.ts';

export type ReadResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'forbidden' }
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

function parseAuditRecord(value: unknown): AuditRecord | undefined {
  if (!isObj(value)) return undefined;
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
  if (v.counts === undefined) return base;
  const counts = parseCounts(v.counts);
  return counts === undefined ? undefined : { ...base, counts };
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
  return {
    catalogue_coffee_id: v.catalogue_coffee_id,
    quality: v.quality as HighlightQuality,
    source: (v.source ?? 'operator') as HighlightSource,
    set_at: v.set_at,
    ...(typeof v.country_id === 'string' ? { country_id: v.country_id } : {}),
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

// ---- Capture writes (ADR 0088, contracts/admin.openapi.yaml 0.5.0) ----

export type WriteResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'notfound' }
  | { readonly kind: 'conflict' }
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

function parseId(field: string): (v: unknown) => string | undefined {
  return (v) => (isObj(v) && typeof v[field] === 'string' && ULID.test(v[field]) ? v[field] : undefined);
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

  private async get<T>(path: string, query: Readonly<Record<string, string>>, parse: (v: unknown) => T | undefined): Promise<ReadResult<T>> {
    const search = new URLSearchParams(query).toString();
    try {
      const response = await this.fetchFn(`${this.base}${path}${search === '' ? '' : `?${search}`}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
        cache: 'no-store',
      });
      if (response.status === 401) return { kind: 'unauthorized' };
      if (response.status === 403) return { kind: 'forbidden' };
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

  public highlightPool(filter: HighlightFilter, cursor?: string): Promise<ReadResult<HighlightPage>> {
    const query: Record<string, string> = {};
    if (filter.quality !== undefined) query.quality = filter.quality;
    if (filter.country_id !== undefined) query.country_id = filter.country_id;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/highlight_pool', query, parseHighlightPage);
  }

  /** The operator's override: the answer is the stored item, whose source is operator. */
  public setHighlightQuality(coffeeId: string, quality: HighlightQuality): Promise<WriteResult<HighlightItem>> {
    return this.send('PUT', `/admin/highlight_pool/${coffeeId}`, { quality }, parseHighlightItem);
  }

  private async send<T>(method: string, path: string, body: unknown, parse: (v: unknown) => T | undefined): Promise<WriteResult<T>> {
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
}
