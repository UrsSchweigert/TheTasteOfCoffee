// The audit record of the nightly rebuild (M4-T35; ADR 0048 point 3).
import { describe, expect, it } from 'vitest';
import { NIGHTLY_RULE_VERSION, createAudit } from '../../src/audit/writer.ts';
import { createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import type { NightlyDependencies } from '../../src/handlers/nightly-aggregates.ts';
import { REASON_IDS } from '../../src/generated/aggregation.ts';
import { AggregateRepository, AuditRepository } from '../../src/repository/index.ts';
import { RUN_MS, seedCrowd } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { AuditTable } from './audit-table.ts';
import { expectIdsOnly } from './ids-only.ts';

interface Run {
  readonly table: FakeTable;
  readonly audits: AuditTable;
  readonly lines: string[];
  readonly auditLines: string[];
  run(event?: unknown): Promise<void>;
}

function setup(rebuild?: NightlyDependencies['rebuild']): Run {
  const table = new FakeTable();
  seedCrowd(table, 6, { brewsEach: 2 });
  const audits = new AuditTable();
  const lines: string[] = [];
  const auditLines: string[] = [];
  const handle = createNightlyHandler({
    store: new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve() }),
    audit: createAudit({ store: new AuditRepository({ client: audits.client, tableName: 'cupmark-test-main' }), log: (line) => auditLines.push(line) }),
    now: () => RUN_MS,
    log: (line) => lines.push(line),
    ...(rebuild === undefined ? {} : { rebuild }),
  });
  return {
    table,
    audits,
    lines,
    auditLines,
    run: (event: unknown = {}) => {
      let calls = 0;
      return handle(event, { getRemainingTimeInMillis: () => (calls++ === 0 ? 300_000 : 270_000) });
    },
  };
}

describe('the nightly run', () => {
  it('records its outcome and the counts as numbers, with no user or bean id', async () => {
    const h = setup();
    await h.run();
    const [record, ...more] = h.audits.records();
    expect(more).toEqual([]);
    expect(record).toMatchObject({
      actor: 'job',
      process_id: 'nightly_rebuild',
      subject_kind: 'run',
      mode: 'decided',
      decision_id: 'rebuild_completed',
      reason_id: 'none',
      version: NIGHTLY_RULE_VERSION,
      at: new Date(RUN_MS).toISOString(),
    });
    expect(record?.counts).toEqual({
      ...Object.fromEntries(REASON_IDS.map((id) => [id, 0])),
      brews_seen: 12,
      brews_counted: 12,
      beans_seen: expect.any(Number) as number,
      beans_with_aggregates: 1,
      beans_ranked: 1,
      duration_s: 30,
    });
    expect(h.audits.items.size).toBe(1);
    expectIdsOnly(h.audits.items.values());
  });

  it('writes no record on a dry run', async () => {
    const h = setup();
    await h.run({ dry_run: true });
    expect(h.audits.items.size).toBe(0);
  });

  it('records a failed run and still throws', async () => {
    const h = setup(() => {
      throw new RangeError('secret detail');
    });
    await expect(h.run()).rejects.toThrow('secret detail');
    expect(h.audits.records()).toMatchObject([{ decision_id: 'rebuild_failed', reason_id: 'run_error', counts: { duration_s: 30 } }]);
    expect(h.table.writes).toHaveLength(0);
    expectIdsOnly(h.audits.items.values());
  });

  it('succeeds and writes the aggregates when the audit write fails', async () => {
    const h = setup();
    h.audits.broken = true;
    await expect(h.run()).resolves.toBeUndefined();
    expect(h.table.writes.length).toBeGreaterThan(0);
    expect(h.lines).toHaveLength(1);
    expect(h.auditLines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"nightly_rebuild","error":"InternalServerError"}']);
  });
});
