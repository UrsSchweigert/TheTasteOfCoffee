// The audit writer (M4-T35; ADR 0048 point 4): the one function every automated
// step uses to record what it did. A record holds ids from contracts/audit/,
// server-generated ids, numbers and a server timestamp, nothing else; the schema
// below refuses anything more, so no message, name, email or free text can get in.
// It never throws: a failed audit write must not fail a user's request or the
// nightly run. It writes one log line instead, with fixed words only (no subject).
import { z } from 'zod';
import {
  AUDIT_ACTORS,
  AUDIT_COUNT_KEYS,
  AUDIT_DECISIONS,
  AUDIT_MODES,
  AUDIT_PROCESSES,
  AUDIT_REASONS,
  AUDIT_SETTINGS,
  AUDIT_SUBJECT_KINDS,
} from '../generated/audit.ts';
import type { AuditActor, AuditCountKey, AuditDecision, AuditMode, AuditProcess, AuditReason, AuditSubjectKind } from '../generated/audit.ts';
import { ChainIdSchema, ShopKindSchema } from '../generated/admin.ts';
import { AGGREGATION_CONTRACT_VERSION } from '../generated/aggregation.ts';
import { newUlid } from '../ids/ulid.ts';

/** The rule version of the nightly rebuild's decisions: the aggregation contract it was built against. */
export const NIGHTLY_RULE_VERSION = `aggregation.v${String(AGGREGATION_CONTRACT_VERSION)}`;
/** The rule version of the on-demand bean validation (M4-T41; ADR 0048 point 9). Raise it when a rule changes: its proposals are made afresh. */
export const BEAN_RULES_VERSION = 'rules.v1';
/** The version of a step no rule or model decided (a user's request, a payload, an operator write). */
export const NO_RULE_VERSION = 'none';

/** The largest count of the admin contract (`Counter`). */
const MAX_COUNT = 1_000_000_000;

const SHOP_KINDS = ShopKindSchema.options;
const CHAIN_IDS = ChainIdSchema.options;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** An opaque account id: the subject of an app or operator token. */
const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The admin contract's `PlacementId`. */
const PLACEMENT_ID = /^[a-z][a-z0-9_]{2,39}$/;

const SUBJECT_ID: Readonly<Record<AuditSubjectKind, (value: string) => boolean>> = {
  user: (value) => OPAQUE_ID.test(value),
  bean: (value) => ULID.test(value),
  run: (value) => ULID.test(value),
  placement: (value) => PLACEMENT_ID.test(value),
  setting: (value) => (AUDIT_SETTINGS as readonly string[]).includes(value),
  // Server-generated ids (ADR 0053, ADR 0069).
  brand: (value) => ULID.test(value),
  roaster: (value) => ULID.test(value),
  curated_maker: (value) => ULID.test(value),
  contribution: (value) => ULID.test(value),
  // Server-generated ids of the operator capture (ADR 0088).
  visit: (value) => ULID.test(value),
  capture: (value) => ULID.test(value),
  // The method id of the tutorial (ADR 0092), a vocabulary id: the SubjectId pattern of the admin contract.
  tutorial_method: (value) => PLACEMENT_ID.test(value),
  // The server-generated id of an editorial list (audit v8).
  editorial_list: (value) => ULID.test(value),
};

const countShape = Object.fromEntries(AUDIT_COUNT_KEYS.map((key) => [key, z.number().int().min(0).max(MAX_COUNT).optional()])) as Record<
  AuditCountKey,
  z.ZodOptional<z.ZodNumber>
>;

/** One record, in the names of the admin contract's `AuditRecord`. */
export const AuditRecordSchema = z
  .strictObject({
    audit_id: z.string().regex(ULID),
    at: z.iso.datetime({ precision: 3 }),
    actor: z.enum(AUDIT_ACTORS),
    process_id: z.enum(AUDIT_PROCESSES),
    subject_kind: z.enum(AUDIT_SUBJECT_KINDS),
    subject_id: z.string(),
    mode: z.enum(AUDIT_MODES),
    decision_id: z.enum(AUDIT_DECISIONS),
    reason_id: z.enum(AUDIT_REASONS),
    // The rule version of the nightly run, `none`, or the label of the model a capture analysis proposal came from (the contract's RuleVersion pattern; ADR 0088).
    version: z.string().regex(/^[a-z0-9._-]{1,32}$/),
    counts: z.strictObject(countShape).optional(),
    overrides: z.string().regex(ULID).optional(),
    operator_id: z.string().regex(OPAQUE_ID).optional(),
    // ADR 0088 addendum 5 point 7: closed ids of a visit_started record, and of no other.
    shop_kind: z.enum(SHOP_KINDS).optional(),
    chain_id: z.enum(CHAIN_IDS).optional(),
  })
  // A free label is the version of a capture analysis record only; the bean validation names its rule version; every other process uses `none` or the nightly rule version.
  .refine(
    (record) =>
      record.process_id === 'capture_analysis' ||
      record.version === NO_RULE_VERSION ||
      record.version === NIGHTLY_RULE_VERSION ||
      (record.process_id === 'bean_rules_validation' && record.version === BEAN_RULES_VERSION),
    { error: 'this process has no model label' },
  )
  .refine((record) => SUBJECT_ID[record.subject_kind](record.subject_id), { error: 'the subject id does not match its kind' })
  .refine((record) => record.decision_id === 'visit_started' || (record.shop_kind === undefined && record.chain_id === undefined), { error: 'shop_kind and chain_id belong to a visit_started record only' })
  .refine((record) => (record.actor === 'operator') === (record.operator_id !== undefined), { error: 'an operator record names its operator, and no other does' });

export type AuditRecord = z.infer<typeof AuditRecordSchema>;

export interface AuditEvent {
  readonly actor: AuditActor;
  readonly process: AuditProcess;
  /** Absent: the step is about no account or item; the record then names a new run id. */
  readonly subject?: { readonly kind: AuditSubjectKind; readonly id: string };
  /** Default: decided. */
  readonly mode?: AuditMode;
  readonly decision: AuditDecision;
  readonly reason: AuditReason;
  /** Default: none. */
  readonly version?: string;
  readonly counts?: Readonly<Partial<Record<AuditCountKey, number>>>;
  readonly overrides?: string;
  readonly operatorId?: string;
  /** A server time already read by the caller; default: now. Never a client time. */
  readonly at?: Date;
}

export interface AuditAppendOptions {
  /** At most one record per UTC day for this process, decision, reason and account (for steps anyone can trigger at will). */
  readonly oncePerDay?: boolean;
}

export interface AuditStore {
  append(record: AuditRecord, options?: AuditAppendOptions): Promise<void>;
}

/** Records one step. Resolves in every case. */
export type Audit = (event: AuditEvent, options?: AuditAppendOptions) => Promise<void>;

export interface AuditDependencies {
  readonly store: AuditStore;
  /** Receives the one JSON line of a failed write. */
  readonly log: (line: string) => void;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

/** The error's class name when it is a plain identifier, else a fixed word. Never the message. */
function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The log line of a failed audit write; an alarm on the alerts topic is to match `operation` and `status`. */
export function auditFailureLine(process: AuditProcess, error: unknown): string {
  return JSON.stringify({ operation: 'audit', status: 'FAILED', process_id: process, error: errorName(error) });
}

export function createAudit(deps: AuditDependencies): Audit {
  return async (event, options) => {
    try {
      const at = event.at ?? deps.now?.() ?? new Date();
      const record = AuditRecordSchema.parse({
        audit_id: newUlid(at.getTime()),
        at: at.toISOString(),
        actor: event.actor,
        process_id: event.process,
        subject_kind: event.subject?.kind ?? 'run',
        subject_id: event.subject?.id ?? newUlid(at.getTime()),
        mode: event.mode ?? 'decided',
        decision_id: event.decision,
        reason_id: event.reason,
        version: event.version ?? NO_RULE_VERSION,
        ...(event.counts === undefined ? {} : { counts: event.counts }),
        ...(event.overrides === undefined ? {} : { overrides: event.overrides }),
        ...(event.operatorId === undefined ? {} : { operator_id: event.operatorId }),
      });
      await deps.store.append(record, options);
    } catch (error) {
      deps.log(auditFailureLine(event.process, error));
    }
  };
}
