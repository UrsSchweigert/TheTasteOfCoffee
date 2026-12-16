// Shared set-up of the brew layout tests (ADR 0103, M19-T77): a repository on the in-memory condition table in either switch position,
// brews put straight into the table in each of the three states, and a reader of the state a brew is in.
import { BrewInputSchema } from '../../src/generated/contract.ts';
import type { BrewInput } from '../../src/generated/contract.ts';
import { Repository, brewKey, brewKeyV2, brewRefKey, userPk } from '../../src/repository/index.ts';
import type { BrewKeyLayout } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput } from '../fixtures.ts';
import { ulid } from './aggregate-fixtures.ts';
import { ConditionTable } from './condition-table.ts';
import type { Doc } from './condition-table.ts';

export const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
export const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
export const BEAN = ulid(1);
export const OTHER_BEAN = ulid(2);
export const NOW = new Date('2026-12-16T12:00:00.000Z');
/** When the migration copy ran, in the tests. */
export const COPIED_AT = '2026-12-15T03:00:00.000Z';
export const LAYOUTS = ['v1', 'v2'] as const;

export interface Harness {
  readonly repo: Repository;
  readonly table: ConditionTable;
  /** The wall clock of the repository; move it to see `updatedAt` change. */
  readonly clock: { ms: number };
  /** The number of the next generated id: `ulid(ids.next)`. */
  readonly ids: { next: number };
  /** A repository on the same table with the other switch position. */
  readonly other: (layout: BrewKeyLayout) => Repository;
}

/** A repository whose new ids are ulid(100), ulid(101), ... and whose table holds the two beans. */
export function harness(layout: BrewKeyLayout, table = new ConditionTable(), wrap?: (client: ConditionTable['client']) => ConditionTable['client']): Harness {
  for (const bean of [BEAN, OTHER_BEAN]) table.put({ pk: `BEAN#${bean}`, sk: 'META', beanId: bean, status: 'verified' });
  const clock = { ms: NOW.getTime() };
  const ids = { next: 100 };
  const make = (brewKeyLayout: BrewKeyLayout): Repository =>
    new Repository({
      client: wrap === undefined ? table.client : wrap(table.client),
      tableName: 'cupmark-test-main',
      now: () => new Date(clock.ms),
      newId: () => ulid(ids.next++),
      sleep: () => Promise.resolve(),
      brewKeyLayout,
    });
  return { repo: make(layout), table, clock, ids, other: make };
}

export async function shelfEntry(repo: Repository, bean = BEAN, user = ALICE): Promise<string> {
  return (await repo.createShelfEntry(user, { vocabulary_version: 1, bean_id: bean, purchase_date: '2026-11-20' })).shelf_entry_id;
}

export function brewOf(entry: string, options: { rated?: boolean; at?: string } = {}): BrewInput {
  const { rating, ...rest } = validBrewInput();
  return BrewInputSchema.parse({ ...rest, shelf_entry_id: entry, brewed_at: options.at ?? '2026-11-25T07:00:00.000Z', ...(options.rated === false ? {} : { rating }) });
}

export type BrewStateName = 'none' | 'v1' | 'v2' | 'twin';

export interface BrewItems {
  readonly state: BrewStateName;
  readonly v1: Doc | undefined;
  readonly ref: Doc | undefined;
  readonly v2: Doc | undefined;
}

/** What the table holds for one brew id, and which of the states of ADR 0103 that is. A broken combination throws. */
export function itemsOf(table: ConditionTable, user: typeof ALICE, brewId: string): BrewItems {
  const prefix = `${userPk(user)}\u0000BREW#`;
  const v1s = [...table.items.entries()].filter(([key, item]) => key.startsWith(prefix) && item.brewId === brewId && String(item.sk).length > 31);
  if (v1s.length > 1) throw new Error('two v1 items of one brew');
  const v1 = v1s[0]?.[1];
  const v2 = table.get(brewKeyV2(user, brewId).pk, brewKeyV2(user, brewId).sk);
  const ref = table.get(brewRefKey(user, brewId).pk, brewRefKey(user, brewId).sk);
  const marked = v1?.migratedAt !== undefined;
  const tagged = v2?.migratedFrom !== undefined;
  let state: BrewStateName;
  if (v1 === undefined && v2 === undefined) state = 'none';
  else if (v1 !== undefined && v2 === undefined) state = 'v1';
  else if (v1 === undefined && v2 !== undefined) state = 'v2';
  else state = 'twin';
  // The invariants of point 5: marks tell the states apart, and a pointer exists exactly when a v1 item does.
  if (state === 'v1' && marked) throw new Error('a v1 item with a mark and no twin');
  if (state === 'v2' && tagged) throw new Error('a v2 item with a mark and no v1 item');
  if (state === 'twin' && !(marked && tagged && v2.migratedFrom === v1.sk)) throw new Error('two items that are not a marked twin');
  if ((v1 === undefined) !== (ref === undefined)) throw new Error('a pointer without a v1 item or the other way round');
  if (ref !== undefined && v1 !== undefined && ref.brewSk !== v1.sk) throw new Error('the pointer names another key');
  return { state, v1, ref, v2 };
}

/** Puts one brew in the state the test needs, the way the code before the migration (v1) and the copy (twin) would have. */
export function putBrew(table: ConditionTable, user: typeof ALICE, brewId: string, entryId: string, state: 'v1' | 'v2' | 'twin', options: { rated?: boolean; at?: string; beanId?: string; updatedAt?: string } = {}): void {
  const values = brewOf(entryId, options);
  const body = { type: 'BREW', brewId, shelfEntryId: entryId, beanId: options.beanId ?? BEAN, values, createdAt: '2026-11-26T00:00:00.000Z', updatedAt: options.updatedAt ?? '2026-11-26T00:00:00.000Z' };
  const v1key = brewKey(user, values.brewed_at, brewId);
  if (state !== 'v2') {
    table.put({ ...v1key, ...body, ...(state === 'twin' ? { migratedAt: COPIED_AT } : {}) });
    table.put({ ...brewRefKey(user, brewId), type: 'BREW_REF', brewId, brewSk: v1key.sk, createdAt: body.createdAt });
  }
  if (state !== 'v1') table.put({ ...brewKeyV2(user, brewId), ...body, ...(state === 'twin' ? { migratedFrom: v1key.sk } : {}) });
}

/** The brew count on a shelf entry. */
export function brewCount(table: ConditionTable, user: typeof ALICE, entryId: string): number {
  return Number(table.get(userPk(user), `SHELF#${entryId}`)?.brewCount ?? 0);
}

/** Makes the brew count of a shelf entry match brews put in with `putBrew` (they bypass the repository). */
export function setBrewCount(table: ConditionTable, user: typeof ALICE, entryId: string, count: number): void {
  const key = `${userPk(user)}\u0000SHELF#${entryId}`;
  const item = table.items.get(key);
  if (item === undefined) throw new Error('no shelf entry');
  table.put({ ...item, brewCount: count });
}

export const syncDeletedKeys = (table: ConditionTable, user: typeof ALICE): string[] => table.keys(userPk(user)).filter((key) => key.includes('SYNC_DELETED#'));

/** The migration copy of one v1 brew, committed at once: the v2 item with `migratedFrom`, the v1 item marked `migratedAt`. */
export function copyBrew(table: ConditionTable, user: typeof ALICE, brewId: string): void {
  const { v1, state } = itemsOf(table, user, brewId);
  if (state !== 'v1' || v1 === undefined) throw new Error('only a v1 brew is copied');
  table.put({ ...v1, migratedAt: COPIED_AT });
  table.put({ ...v1, ...brewKeyV2(user, brewId), migratedFrom: v1.sk });
}

/** What a transaction does to the brew items (`BREW#...` and the pointer), as `Op kind: condition`, in order: the condition of ADR 0103's table, in text. */
export function brewOps(transaction: Doc[]): string[] {
  const out: string[] = [];
  for (const entry of transaction) {
    const [op, body] = Object.entries(entry)[0] ?? [];
    if (op === undefined || body === undefined) continue;
    const detail = body as { Key?: { sk: string }; Item?: { sk: string }; ConditionExpression?: string };
    const sk = (detail.Key ?? detail.Item)?.sk ?? '';
    if (!sk.startsWith('BREW')) continue;
    const kind = sk.startsWith('BREWID#') ? 'pointer' : /^BREW#[0-9A-Z]{26}$/.test(sk) ? 'v2' : 'v1';
    out.push(`${op} ${kind}: ${detail.ConditionExpression ?? ''}`);
  }
  return out;
}

/** Brews of the three states on one shelf entry, interleaved by id so a v1 range, twins and v2 items all hold ids of every size. Returns the ids, oldest first. */
export function mixedAccount(table: ConditionTable, entry: string, counts: { v1: number; twin: number; v2: number }, options: { updatedAt?: string } = {}): string[] {
  const states = [...Array<'v1'>(counts.v1).fill('v1'), ...Array<'twin'>(counts.twin).fill('twin'), ...Array<'v2'>(counts.v2).fill('v2')];
  // Deterministic interleave: take the states round-robin, so neighbouring ids are in different states.
  const order: ('v1' | 'twin' | 'v2')[] = [];
  const pools = { v1: counts.v1, twin: counts.twin, v2: counts.v2 };
  while (order.length < states.length) {
    for (const state of ['v1', 'twin', 'v2'] as const) {
      if (pools[state] > 0) {
        pools[state] -= 1;
        order.push(state);
      }
    }
  }
  const ids = order.map((state, index) => {
    const id = ulid(1000 + index);
    putBrew(table, ALICE, id, entry, state, { at: new Date(Date.UTC(2026, 10, 1, 0, 0, 100 - index)).toISOString(), ...(options.updatedAt === undefined ? {} : { updatedAt: options.updatedAt }) });
    return id;
  });
  setBrewCount(table, ALICE, entry, ids.length);
  return ids;
}
