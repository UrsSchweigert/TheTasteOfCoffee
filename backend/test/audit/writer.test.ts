// The audit writer and its items (M4-T35; ADR 0048 points 4 and 5).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAudit } from '../../src/audit/writer.ts';
import type { AuditEvent } from '../../src/audit/writer.ts';
import { REASON_IDS } from '../../src/generated/aggregation.ts';
import { AUDIT_COUNT_KEYS, AUDIT_REASONS } from '../../src/generated/audit.ts';
import { AUDIT_ONCE_TTL_SECONDS, AuditRepository, InvalidKeyError, auditAccountKey, auditLogKey, auditOnceKey } from '../../src/repository/index.ts';
import { GENERATED_AUDIT_FILE, generateAuditFromContract } from '../../scripts/codegen/paths.ts';
import { AuditTable } from './audit-table.ts';
import { expectIdsOnly } from './ids-only.ts';

const ALICE = '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
const BOB = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const RUN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';
const AT = new Date('2026-12-04T10:15:30.123Z');

function setup(): { table: AuditTable; lines: string[]; audit: ReturnType<typeof createAudit>; clock: { now: Date } } {
  const table = new AuditTable();
  const lines: string[] = [];
  const clock = { now: AT };
  const audit = createAudit({
    store: new AuditRepository({ client: table.client, tableName: 'cupmark-test-main' }),
    log: (line) => lines.push(line),
    now: () => clock.now,
  });
  return { table, lines, audit, clock };
}

const exportOf = (id: string): AuditEvent => ({
  actor: 'user_request',
  process: 'export',
  subject: { kind: 'user', id },
  decision: 'request_completed',
  reason: 'none',
});

const rejected: AuditEvent = { actor: 'payload', process: 'subscription_notification', decision: 'payload_rejected', reason: 'bad_signature' };

describe('the generated lists', () => {
  it('are a fresh generation of contracts/audit/v1', () => {
    expect(readFileSync(GENERATED_AUDIT_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(generateAuditFromContract());
  });

  it('hold every plausibility reason id as a reason and as a count key', () => {
    for (const id of REASON_IDS) {
      expect(AUDIT_REASONS).toContain(id);
      expect(AUDIT_COUNT_KEYS).toContain(id);
    }
  });
});

describe('a record', () => {
  it('has the fields of the admin contract, a server time and a TTL 24 months ahead', async () => {
    const { table, lines, audit } = setup();
    await audit(exportOf(ALICE));
    expect(lines).toEqual([]);
    const [record] = table.records();
    expect(record).toEqual({
      pk: 'AUDIT#2026-12',
      sk: record?.audit_id,
      type: 'AUDIT',
      audit_id: record?.audit_id,
      at: '2026-12-04T10:15:30.123Z',
      actor: 'user_request',
      process_id: 'export',
      subject_kind: 'user',
      subject_id: ALICE,
      mode: 'decided',
      decision_id: 'request_completed',
      reason_id: 'none',
      version: 'none',
      expires_at: Math.floor(Date.parse('2028-12-04T10:15:30.123Z') / 1000),
    });
    expectIdsOnly(table.items.values());
  });

  it('about an account is also kept under the account, with the same content; another account has none of it', async () => {
    const { table, audit } = setup();
    await audit(exportOf(ALICE));
    const [record] = table.records();
    const copy = table.items.get(`AUDIT_SUBJECT#${ALICE}|${String(record?.audit_id)}`);
    expect(copy).toEqual({ ...record, pk: `AUDIT_SUBJECT#${ALICE}` });
    expect([...table.items.keys()].some((key) => key.includes(BOB))).toBe(false);
    expect(table.items.size).toBe(2);
  });

  it('about no account is one item, under a new run id', async () => {
    const { table, audit } = setup();
    await audit({ actor: 'job', process: 'nightly_rebuild', decision: 'rebuild_completed', reason: 'none', counts: { brews_seen: 3 } });
    expect(table.items.size).toBe(1);
    expect(table.records()[0]).toMatchObject({ subject_kind: 'run', counts: { brews_seen: 3 } });
    expect(String(table.records()[0]?.subject_id)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expectIdsOnly(table.items.values());
  });

  it('of an operator names the operator and what it overrides', async () => {
    const { table, audit } = setup();
    await audit({
      actor: 'operator',
      operatorId: BOB,
      process: 'operator_write',
      subject: { kind: 'bean', id: RUN },
      decision: 'override',
      reason: 'false_positive',
      overrides: RUN,
    });
    expect(table.records()[0]).toMatchObject({ operator_id: BOB, overrides: RUN });
  });

  const refused: [string, unknown][] = [
    ['free text as a subject id', exportOf('alice@example.com')],
    ['a run id for a user subject', exportOf(RUN)],
    ['a decision outside the list', { ...exportOf(ALICE), decision: 'because I said so' }],
    ['a reason outside the list', { ...exportOf(ALICE), reason: 'free text' }],
    ['a version outside the list', { ...exportOf(ALICE), version: 'my note' }],
    ['an unknown count key', { ...exportOf(ALICE), counts: { message: 1 } }],
    ['a text count', { ...exportOf(ALICE), counts: { applied: 'one' } }],
    ['a negative count', { ...exportOf(ALICE), counts: { applied: -1 } }],
    ['an operator id on a user request', { ...exportOf(ALICE), operatorId: BOB }],
    ['an operator write without an operator', { ...exportOf(ALICE), actor: 'operator' }],
  ];
  for (const [what, event] of refused) {
    it(`is refused with ${what}: nothing is written and one fixed line is logged`, async () => {
      const { table, lines, audit } = setup();
      await expect(audit(event as AuditEvent)).resolves.toBeUndefined();
      expect(table.items.size).toBe(0);
      expect(lines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"export","error":"ZodError"}']);
    });
  }
});

describe('a failing write', () => {
  it('resolves and logs the process and the error class, never the message or the subject', async () => {
    const { table, lines, audit } = setup();
    table.broken = true;
    await expect(audit(exportOf(ALICE))).resolves.toBeUndefined();
    expect(lines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"export","error":"InternalServerError"}']);
  });
});

describe('a once-a-day record', () => {
  it('is written once per UTC day, again the next day', async () => {
    const { table, lines, audit, clock } = setup();
    await audit(rejected, { oncePerDay: true });
    await audit(rejected, { oncePerDay: true });
    await audit(rejected, { oncePerDay: true });
    expect(table.records()).toHaveLength(1);
    clock.now = new Date('2026-12-05T00:00:00.000Z');
    await audit(rejected, { oncePerDay: true });
    expect(table.records()).toHaveLength(2);
    expect(lines).toEqual([]);
    expectIdsOnly(table.items.values());
  });

  it('has a marker per process, decision, reason and account, expiring after two days', async () => {
    const { table, audit } = setup();
    await audit(rejected, { oncePerDay: true });
    await audit({ ...rejected, reason: 'none' }, { oncePerDay: true });
    await audit({ ...rejected, subject: { kind: 'user', id: ALICE } }, { oncePerDay: true });
    await audit({ ...rejected, subject: { kind: 'user', id: BOB } }, { oncePerDay: true });
    expect(table.records()).toHaveLength(4);
    expect(table.items.get('AUDIT_ONCE#2026-12-04|subscription_notification#payload_rejected#bad_signature#none')).toMatchObject({
      type: 'AUDIT_ONCE',
      expires_at: Date.parse('2026-12-04T00:00:00.000Z') / 1000 + AUDIT_ONCE_TTL_SECONDS,
    });
  });

  it('still reports a failure that is not the marker', async () => {
    const { table, lines, audit } = setup();
    table.broken = true;
    await audit(rejected, { oncePerDay: true });
    expect(lines).toHaveLength(1);
  });
});

describe('audit keys', () => {
  it('are built from checked parts only', () => {
    expect(auditLogKey(AT, RUN)).toEqual({ pk: 'AUDIT#2026-12', sk: RUN });
    expect(auditAccountKey(ALICE, RUN)).toEqual({ pk: `AUDIT_SUBJECT#${ALICE}`, sk: RUN });
    expect(auditOnceKey(AT, 'export', 'request_failed', 'run_error', undefined)).toEqual({ pk: 'AUDIT_ONCE#2026-12-04', sk: 'export#request_failed#run_error#none' });
    expect(() => auditLogKey(AT, 'x#y')).toThrow(InvalidKeyError);
    expect(() => auditAccountKey('x#y', RUN)).toThrow(InvalidKeyError);
    expect(() => auditOnceKey(AT, 'a#b', 'request_failed', 'run_error', undefined)).toThrow(InvalidKeyError);
  });
});
