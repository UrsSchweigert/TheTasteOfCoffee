// The audit items (M4-T35; ADR 0048 points 4 and 5). Append-only: every Put is
// conditional on the key being free, and nothing here updates, deletes or reads.
// The record's content is checked by the writer (src/audit/writer.ts) before it
// gets here; this file only owns the item shapes.
//
// Items:
// - `AUDIT#<YYYY-MM>` / `<auditId>`: the record, with `expires_at` (TTL).
// - `AUDIT_SUBJECT#<sub>` / `<auditId>`: the same attributes again, for a record
//   about an account, so the per-account view (M4-T36) needs no scan and no index.
// - `AUDIT_ONCE#<day>` / `<process>#<decision>#<reason>#<sub or none>`: the marker
//   of a once-a-day record; TTL 2 days.
// A read (M4-T36) must skip a record whose `expires_at` has passed: the TTL delete
// comes later.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AuditAppendOptions, AuditRecord, AuditStore } from '../audit/writer.ts';
import { InvalidValuesError } from './errors.ts';
import { auditAccountKey, auditLogKey, auditOnceKey } from './keys.ts';

/** Audit records expire this many calendar months after their time (ADR 0048 point 5). */
export const AUDIT_RETENTION_MONTHS = 24;
/** A once-a-day marker lives this long from the start of its UTC day. */
export const AUDIT_ONCE_TTL_SECONDS = 2 * 24 * 60 * 60;
/** The whole write is given up after this time, so a slow audit write cannot use up the request's timeout. */
export const AUDIT_WRITE_TIMEOUT_MS = 2000;

const ITEM = { record: 'AUDIT', once: 'AUDIT_ONCE' } as const;

export interface AuditRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
}

/**
 * The items of one record: the log item and, for a record about an account, its
 * copy. Both have the same attributes and TTL. A write that must hold the audit
 * record in its own transaction (the operator writes, M4-T37) puts these.
 */
export function auditItemsOf(record: AuditRecord): Record<string, unknown>[] {
  const at = new Date(record.at);
  const expires = new Date(at.getTime());
  expires.setUTCMonth(expires.getUTCMonth() + AUDIT_RETENTION_MONTHS);
  const body = { type: ITEM.record, ...record, expires_at: Math.floor(expires.getTime() / 1000) };
  const account = record.subject_kind === 'user' ? record.subject_id : undefined;
  return [{ ...auditLogKey(at, record.audit_id), ...body }, ...(account === undefined ? [] : [{ ...auditAccountKey(account, record.audit_id), ...body }])];
}

export class AuditRepository implements AuditStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;

  public constructor(options: AuditRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
  }

  /**
   * Writes one record. With `oncePerDay`, writes nothing if a record with the same
   * process, decision, reason and account was already written on that UTC day.
   */
  public async append(record: AuditRecord, options: AuditAppendOptions = {}): Promise<void> {
    const at = new Date(record.at);
    const account = record.subject_kind === 'user' ? record.subject_id : undefined;
    const items = auditItemsOf(record);
    const once = options.oncePerDay === true;
    if (once) {
      const dayStart = Date.parse(`${record.at.slice(0, 10)}T00:00:00.000Z`);
      // First in the transaction: its cancellation reason tells a repeat apart from a failure.
      items.unshift({
        ...auditOnceKey(at, record.process_id, record.decision_id, record.reason_id, account),
        type: ITEM.once,
        expires_at: Math.floor(dayStart / 1000) + AUDIT_ONCE_TTL_SECONDS,
      });
    }
    const puts = items.map((item) => ({ TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
    const abort = { abortSignal: AbortSignal.timeout(AUDIT_WRITE_TIMEOUT_MS) };
    const [first] = puts;
    if (first !== undefined && puts.length === 1) {
      await this.#client.send(new PutCommand(first), abort);
      return;
    }
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: puts.map((put) => ({ Put: put })) }), abort);
    } catch (error) {
      // The marker is taken (or being taken by a parallel call): this day's record exists.
      const marker = error instanceof TransactionCanceledException ? error.CancellationReasons?.[0]?.Code : undefined;
      if (once && (marker === 'ConditionalCheckFailed' || marker === 'TransactionConflict')) return;
      throw error;
    }
  }
}
