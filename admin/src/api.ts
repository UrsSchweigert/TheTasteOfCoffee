// Reads of the admin API (contracts/admin.openapi.yaml), called directly at the regional
// address from config.json (CORS allows this page's origin only). Answers are checked against
// the contract's shapes and closed lists before anything is shown.
import { isId } from './labels.ts';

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

  public rebuildStatus(): Promise<ReadResult<RebuildStatus>> {
    return this.get('/admin/rebuild_status', {}, parseRebuildStatus);
  }

  public audit(filter: AuditFilter, cursor?: string): Promise<ReadResult<AuditPage>> {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(filter)) if (typeof value === 'string' && value !== '') query[key] = value;
    if (cursor !== undefined) query.cursor = cursor;
    return this.get('/admin/audit', query, parseAuditPage);
  }
}
