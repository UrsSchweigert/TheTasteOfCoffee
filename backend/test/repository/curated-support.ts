// Shared set-up of the curated tests (M8-T8 to T10): a table, the store on it, stored beans and makers.
import { CuratedStore } from '../../src/repository/curated-store.ts';
import type { EntrySaveInput, Plan } from '../../src/repository/curated-store.ts';
import { CuratedTable } from './curated-table.ts';
import type { Doc } from './condition-table.ts';

export const TABLE = 'cupmark-test-main';
export const NOW = new Date('2026-12-09T10:00:00.000Z');
export const BEAN_A = '01JEA00000000000000000000A';
export const BEAN_B = '01JEA00000000000000000000B';
export const MAKER_X = '01JEM00000000000000000000X';
export const MAKER_Y = '01JEM00000000000000000000Y';
export const CONTRIBUTION_1 = '01JEC00000000000000000000A';
export const CONTRIBUTION_2 = '01JEC00000000000000000000B';
export const PHOTO_1 = '01JEP00000000000000000000A';
export const PHOTO_2 = '01JEP00000000000000000000B';
export const BARCODE = '4006381333931';

export interface Clock {
  now: Date;
}

export function setup(options: { clock?: Clock } = {}): { table: CuratedTable; store: CuratedStore; clock: Clock } {
  const table = new CuratedTable();
  const clock = options.clock ?? { now: new Date(NOW) };
  const store = new CuratedStore({ client: table.client, tableName: TABLE, now: () => clock.now });
  return { table, store, clock };
}

/** A bean as createBean stores it. */
export function beanDoc(beanId: string, extra: Doc = {}): Doc {
  return {
    pk: `BEAN#${beanId}`,
    sk: 'META',
    type: 'BEAN',
    beanId,
    status: 'unverified',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    vocabularyVersion: 2,
    openFoodFactsMatch: false,
    pickedAttributes: { process: 'washed' },
    operatorAttributes: {},
    gsi1pk: 'REVIEW#UNVERIFIED',
    gsi1sk: `2026-11-01T10:00:00.000Z#${beanId}`,
    ...extra,
  };
}

export function makerDoc(makerId: string, name: string, updatedAt = '2026-12-01T10:00:00.000Z'): Doc {
  return { pk: 'CURATED_MAKERS', sk: makerId, type: 'CURATED_MAKER', makerId, name, updatedAt };
}

export function save(overrides: Partial<EntrySaveInput> = {}): EntrySaveInput {
  return { makerId: MAKER_X, name: 'Ethiopia Guji', vocabularyVersion: 2, attributes: { process: 'natural', roast_level: 'light' }, ...overrides };
}

export function ok(plan: Plan): Plan & { kind: 'ok' } {
  if (plan.kind !== 'ok') throw new Error(`plan is ${plan.kind}`);
  return plan;
}
