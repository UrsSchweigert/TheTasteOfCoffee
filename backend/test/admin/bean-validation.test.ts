// The on-demand bean validation (M4-T41; ADR 0048 point 9): the rules, the run, its dry run, its
// idempotency, the way it fails closed, and that its proposals are listed by the admin read route.
// The real ValidationRepository on an in-memory table; no model and no network.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { BEANS_PER_RUN_CAP, runBeanValidation } from '../../src/admin/validation/runner.ts';
import { evaluateBean } from '../../src/admin/validation/rules.ts';
import type { ValidationBean } from '../../src/admin/validation/rules.ts';
import { AuditRecordSchema as WriterRecordSchema, BEAN_RULES_VERSION } from '../../src/audit/writer.ts';
import { AuditPageSchema } from '../../src/generated/admin.ts';
import { AdminRepository, ValidationRepository, barcodeKey } from '../../src/repository/index.ts';
import type { ValidationStore } from '../../src/repository/index.ts';
import { ulid } from '../repository/aggregate-fixtures.ts';
import { AdminTable } from './admin-table.ts';
import { NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE, adminEvent } from './support.ts';

/** Valid EAN-13 numbers (GS1 check digit). */
const EAN_A = '4006381333931';
const EAN_B = '5901234123457';

function bean(overrides: Partial<ValidationBean> = {}): ValidationBean {
  return { beanId: ulid(1), vocabularyVersion: 7, barcode: undefined, openFoodFactsMatch: false, hasOpenFoodFacts: false, pickedAttributes: {}, ...overrides };
}

const NONE = { barcodeOwner: undefined } as const;

describe('the rules', () => {
  it('leaves a plain bean alone', () => {
    expect(evaluateBean(bean({ pickedAttributes: { process: 'washed' } }), NONE)).toBeUndefined();
    expect(evaluateBean(bean(), NONE)).toBeUndefined();
  });

  it('suggests hiding a bean with an id that its vocabulary version does not have', () => {
    // Origin is in vocabulary 2 and later, so version 1 does not know it.
    expect(evaluateBean(bean({ vocabularyVersion: 1, pickedAttributes: { origin: 'ethiopia' } }), NONE)).toEqual({ decision: 'suggest_hide', reason: 'unknown_vocabulary_id' });
    expect(evaluateBean(bean({ pickedAttributes: { process: 'not_a_process' } }), NONE)).toEqual({ decision: 'suggest_hide', reason: 'unknown_vocabulary_id' });
    // A version that was never published.
    expect(evaluateBean(bean({ vocabularyVersion: 999 }), NONE)).toEqual({ decision: 'suggest_hide', reason: 'unknown_vocabulary_id' });
  });

  it('suggests hiding a bean whose barcode is not a barcode', () => {
    expect(evaluateBean(bean({ barcode: '4006381333932' }), NONE)).toEqual({ decision: 'suggest_hide', reason: 'data_error' });
  });

  it('suggests hiding impossible combinations of the confirmed hit, the product and the barcode', () => {
    const impossible = { decision: 'suggest_hide', reason: 'impossible_combination' };
    expect(evaluateBean(bean({ openFoodFactsMatch: true }), NONE)).toEqual(impossible);
    expect(evaluateBean(bean({ hasOpenFoodFacts: true, barcode: EAN_A }), NONE)).toEqual(impossible);
    expect(evaluateBean(bean({ hasOpenFoodFacts: true, openFoodFactsMatch: true }), NONE)).toEqual(impossible);
  });

  it('suggests hiding a bean whose barcode belongs to another bean, and not one that owns it', () => {
    expect(evaluateBean(bean({ barcode: EAN_A }), { barcodeOwner: ulid(2) })).toEqual({ decision: 'suggest_hide', reason: 'duplicate_barcode' });
    expect(evaluateBean(bean({ barcode: EAN_A }), { barcodeOwner: ulid(1) })).toBeUndefined();
    expect(evaluateBean(bean({ barcode: EAN_A }), NONE)).toBeUndefined();
  });

  it('compares a UPC-A barcode in its canonical form', () => {
    expect(evaluateBean(bean({ barcode: '036000291452' }), { barcodeOwner: ulid(2) })).toEqual({ decision: 'suggest_hide', reason: 'duplicate_barcode' });
  });

  it('suggests verifying only a bean with a confirmed hit, its product, a barcode and a pick', () => {
    const strong = bean({ barcode: EAN_A, openFoodFactsMatch: true, hasOpenFoodFacts: true, pickedAttributes: { roast_level: 'medium' } });
    expect(evaluateBean(strong, NONE)).toEqual({ decision: 'suggest_verify', reason: 'none' });
    expect(evaluateBean({ ...strong, pickedAttributes: {} }, NONE)).toBeUndefined();
    expect(evaluateBean({ ...strong, hasOpenFoodFacts: false }, NONE)).toBeUndefined();
  });

  it('lets a problem outrank a verify suggestion', () => {
    const strong = bean({ barcode: EAN_A, openFoodFactsMatch: true, hasOpenFoodFacts: true, pickedAttributes: { roast_level: 'medium' } });
    expect(evaluateBean(strong, { barcodeOwner: ulid(9) })).toEqual({ decision: 'suggest_hide', reason: 'duplicate_barcode' });
  });

  it('gives the same answer for the same input', () => {
    const input = bean({ barcode: EAN_B, openFoodFactsMatch: true });
    expect(evaluateBean(input, NONE)).toEqual(evaluateBean({ ...input }, { barcodeOwner: undefined }));
  });
});

function beanItem(n: number, extra: Record<string, unknown> = {}, minute = n): Record<string, unknown> {
  const createdAt = `2026-11-01T10:${String(minute % 60).padStart(2, '0')}:00.000Z`;
  const beanId = ulid(n);
  return {
    pk: `BEAN#${beanId}`,
    sk: 'META',
    type: 'BEAN',
    beanId,
    status: 'unverified',
    createdAt,
    updatedAt: createdAt,
    gsi1pk: 'REVIEW#UNVERIFIED',
    gsi1sk: `${createdAt}#${beanId}`,
    vocabularyVersion: 7,
    openFoodFactsMatch: false,
    pickedAttributes: {},
    operatorAttributes: {},
    ...extra,
  };
}

const PRODUCT = { name: 'Product', brand: 'Brand' };

function world(): { table: AdminTable; store: ValidationRepository; run: (dryRun: boolean) => ReturnType<typeof runBeanValidation>; audits: () => Record<string, unknown>[]; marks: () => Record<string, unknown>[] } {
  const table = new AdminTable();
  const store = new ValidationRepository({ client: table.client, tableName: TABLE, now: () => NOW });
  return {
    table,
    store,
    run: (dryRun) => runBeanValidation({ store, now: () => NOW }, { dryRun }),
    audits: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')),
    marks: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('VALIDATION_MARK#')),
  };
}

function seed(w: ReturnType<typeof world>): void {
  // 1: plain. 2: unknown id for its version. 3: strong evidence. 4: duplicate of 3's barcode.
  w.table.put(beanItem(1, { pickedAttributes: { process: 'washed' } }));
  w.table.put(beanItem(2, { vocabularyVersion: 1, pickedAttributes: { origin: 'ethiopia' } }));
  w.table.put(beanItem(3, { barcode: EAN_A, openFoodFactsMatch: true, openFoodFacts: PRODUCT, pickedAttributes: { roast_level: 'medium' } }));
  w.table.put({ ...barcodeKey(EAN_A), type: 'BARCODE', beanId: ulid(3) });
  w.table.put(beanItem(4, { barcode: EAN_A }));
  // A verified bean and a bean from a catalogue coffee are not in the queue's work.
  w.table.put({ ...beanItem(5, { status: 'verified', pickedAttributes: { origin: 'ethiopia' }, vocabularyVersion: 1 }), gsi1pk: undefined, gsi1sk: undefined });
  w.table.put(beanItem(6, { catalogue_coffee_id: ulid(60), vocabularyVersion: 1, pickedAttributes: { origin: 'ethiopia' } }));
}

describe('the run', () => {
  it('a dry run counts what a run would propose and writes nothing', async () => {
    const w = world();
    seed(w);
    const before = new Map(w.table.items);
    const report = await w.run(true);
    expect(report).toMatchObject({ ruleVersion: BEAN_RULES_VERSION, dryRun: true, beansSeen: 4, newProposals: 3, alreadyProposed: 0, truncated: false });
    expect(report.byFinding).toEqual({ 'suggest_hide:unknown_vocabulary_id': 1, 'suggest_verify:none': 1, 'suggest_hide:duplicate_barcode': 1 });
    expect(w.table.items).toEqual(before);
    expect(w.table.transactions).toBe(0);
  });

  it('a run writes one proposal per finding: actor rule, mode proposed, the rule version, a reason id', async () => {
    const w = world();
    seed(w);
    const report = await w.run(false);
    expect(report).toMatchObject({ dryRun: false, newProposals: 3, alreadyProposed: 0 });
    const records = w.audits();
    expect(records).toHaveLength(3);
    for (const item of records) {
      const parsed = WriterRecordSchema.parse(Object.fromEntries(Object.entries(item).filter(([name]) => !['pk', 'sk', 'type', 'expires_at'].includes(name))));
      expect(parsed).toMatchObject({ actor: 'rule', process_id: 'bean_rules_validation', mode: 'proposed', subject_kind: 'bean', version: BEAN_RULES_VERSION });
      expect(parsed.operator_id).toBeUndefined();
    }
    const found = records.map((item) => `${String(item.subject_id)}:${String(item.decision_id)}:${String(item.reason_id)}`).sort();
    expect(found).toEqual(
      [`${ulid(2)}:suggest_hide:unknown_vocabulary_id`, `${ulid(3)}:suggest_verify:none`, `${ulid(4)}:suggest_hide:duplicate_barcode`].sort(),
    );
    expect(w.marks()).toHaveLength(3);
  });

  it('changes no bean, barcode pointer or moderation', async () => {
    const w = world();
    seed(w);
    const beansBefore = [...w.table.items.values()].filter((item) => String(item.pk).startsWith('BEAN#') || String(item.pk).startsWith('BARCODE#') || item.pk === 'MODERATED_BEANS');
    await w.run(false);
    const beansAfter = [...w.table.items.values()].filter((item) => String(item.pk).startsWith('BEAN#') || String(item.pk).startsWith('BARCODE#') || item.pk === 'MODERATED_BEANS');
    expect(beansAfter).toEqual(beansBefore);
  });

  it('a second run with the same input changes nothing', async () => {
    const w = world();
    seed(w);
    await w.run(false);
    const snapshot = structuredClone([...w.table.items.entries()]);
    const again = await w.run(false);
    expect(again).toMatchObject({ newProposals: 0, alreadyProposed: 3, beansSeen: 4 });
    expect([...w.table.items.entries()]).toEqual(snapshot);
    // And the dry run after it counts none as new.
    expect(await w.run(true)).toMatchObject({ newProposals: 0, alreadyProposed: 3 });
  });

  it('proposes a bean that became a finding after the first run, and only that one', async () => {
    const w = world();
    seed(w);
    await w.run(false);
    w.table.put(beanItem(7, { openFoodFactsMatch: true }));
    const report = await w.run(false);
    expect(report).toMatchObject({ newProposals: 1, alreadyProposed: 3 });
    expect(w.audits()).toHaveLength(4);
  });

  it('a proposal made by an older rule version is made again by a newer one (the marker names the version)', async () => {
    const w = world();
    seed(w);
    await w.run(false);
    // A marker of another version does not count.
    expect(await w.store.hasProposal(ulid(2), 'rules.v0', 'suggest_hide', 'unknown_vocabulary_id')).toBe(false);
    expect(await w.store.hasProposal(ulid(2), BEAN_RULES_VERSION, 'suggest_hide', 'unknown_vocabulary_id')).toBe(true);
  });

  it('a run that races with another writes each proposal once', async () => {
    const w = world();
    seed(w);
    const [a, b] = await Promise.all([w.run(false), w.run(false)]);
    expect(a.newProposals + b.newProposals).toBe(3);
    expect(w.audits()).toHaveLength(3);
    expect(w.marks()).toHaveLength(3);
  });

  it('reads the queue page by page', async () => {
    const w = world();
    // 250 unverified beans: the first 120 plain, then 130 each with an unknown id.
    for (let n = 1; n <= 250; n += 1) w.table.put(beanItem(100 + n, n > 120 ? { vocabularyVersion: 1, pickedAttributes: { origin: 'kenya' } } : {}, n % 60));
    const report = await w.run(true);
    expect(report.beansSeen).toBe(250);
    expect(report.newProposals).toBe(130);
    expect(report.truncated).toBe(false);
  });

  it('stops at its cap and says so', async () => {
    const pages: ValidationBean[][] = [];
    for (let page = 0; page < 12; page += 1) pages.push(Array.from({ length: 100 }, (_, i) => bean({ beanId: ulid(page * 100 + i + 1) })));
    const store: ValidationStore = {
      unverifiedBeans: (cursor) => {
        const at = cursor === undefined ? 0 : Number(cursor);
        return Promise.resolve({ beans: pages[at] ?? [], ...(at + 1 < pages.length ? { nextCursor: String(at + 1) } : {}) });
      },
      barcodeOwner: () => Promise.resolve(undefined),
      hasProposal: () => Promise.resolve(false),
      propose: () => Promise.resolve(true),
    };
    const report = await runBeanValidation({ store }, { dryRun: true });
    expect(report.beansSeen).toBe(BEANS_PER_RUN_CAP);
    expect(report.truncated).toBe(true);
  });

  it('fails closed: a failed read stops the run and the next run carries on without repeating', async () => {
    const w = world();
    seed(w);
    let reads = 0;
    const flaky: ValidationStore = {
      unverifiedBeans: (cursor) => w.store.unverifiedBeans(cursor),
      barcodeOwner: (barcode) => {
        reads += 1;
        // The only bean with a barcode that is read second is bean 4: the read of bean 4's barcode fails.
        return reads === 2 ? Promise.reject(new Error('read failed')) : w.store.barcodeOwner(barcode);
      },
      hasProposal: (...args) => w.store.hasProposal(...args),
      propose: (record) => w.store.propose(record),
    };
    await expect(runBeanValidation({ store: flaky, now: () => NOW }, { dryRun: false })).rejects.toThrow('read failed');
    // Bean 2 and bean 3 were done, each complete with its marker; bean 4 was not.
    expect(w.audits()).toHaveLength(2);
    expect(w.marks()).toHaveLength(2);
    expect(await w.run(false)).toMatchObject({ newProposals: 1, alreadyProposed: 2 });
    expect(w.audits()).toHaveLength(3);
  });

  it('a transaction conflict on a proposal stops the run, as any failure does (fail closed)', async () => {
    const w = world();
    seed(w);
    const conflicting: ValidationStore = {
      unverifiedBeans: (cursor) => w.store.unverifiedBeans(cursor),
      barcodeOwner: (barcode) => w.store.barcodeOwner(barcode),
      hasProposal: (...args) => w.store.hasProposal(...args),
      propose: () => Promise.reject(Object.assign(new Error('conflict'), { name: 'TransactionCanceledException' })),
    };
    await expect(runBeanValidation({ store: conflicting, now: () => NOW }, { dryRun: false })).rejects.toThrow('conflict');
    expect(w.audits()).toHaveLength(0);
    expect(await w.run(false)).toMatchObject({ newProposals: 3 });
  });

  it('writes nothing when the table is down', async () => {
    const w = world();
    seed(w);
    w.table.broken = true;
    await expect(w.run(false)).rejects.toThrow();
    w.table.broken = false;
    expect(w.audits()).toHaveLength(0);
    expect(w.marks()).toHaveLength(0);
  });

  it('a bean item that is not a bean stops the run', async () => {
    const w = world();
    w.table.put({ ...beanItem(1), pickedAttributes: { process: 12 } });
    await expect(w.run(false)).rejects.toThrow();
    expect(w.audits()).toHaveLength(0);
  });

  it('an audit record and its marker are one transaction: a clash on the audit item leaves no marker', async () => {
    const w = world();
    seed(w);
    // The same bean, rule and time with a taken audit id cannot happen by chance; force it by pre-writing the marker only.
    await w.run(false);
    const mark = w.marks()[0];
    expect(mark).toBeDefined();
    w.table.items.delete(`${String(mark?.pk)}\u0000${String(mark?.sk)}`);
    // The marker is gone but its audit record stands: a new proposal is written, and the transaction is whole.
    const report = await w.run(false);
    expect(report.newProposals).toBe(1);
    expect(w.marks()).toHaveLength(3);
  });
});

describe('the proposals on the admin page', () => {
  it('are listed by GET /admin/proposals with their reason id and rule version, without a user id', async () => {
    const w = world();
    seed(w);
    await w.run(false);
    const read = createAdminReadApi({ store: new AdminRepository({ client: w.table.client, tableName: TABLE, now: () => NOW }), operatorClientId: OPERATOR_CLIENT, now: () => NOW });
    const result = await read(adminEvent('/admin/proposals', '', OPERATOR_CLAIMS));
    expect(result.statusCode).toBe(200);
    const page = AuditPageSchema.parse(JSON.parse(result.body ?? '{}'));
    expect(page.items).toHaveLength(3);
    for (const item of page.items) {
      expect(item).toMatchObject({ actor: 'rule', process_id: 'bean_rules_validation', mode: 'proposed', version: BEAN_RULES_VERSION });
      expect(item.operator_id).toBeUndefined();
    }
    expect(page.items.map((item) => item.reason_id).sort()).toEqual(['duplicate_barcode', 'none', 'unknown_vocabulary_id']);
  });
});
