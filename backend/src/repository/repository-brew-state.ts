// One truth per brew while two key layouts exist (ADR 0103 point 5): the read that tells which of the three states a brew is in, and
// the conditions every write puts on the items of that state. Part of the repository.
//
// States of a brew id: only a v1 item (`BREW#<brewedAt>#<id>` with its pointer `BREWID#<id>`), only a v2 item (`BREW#<id>`), or a twin:
// both, equal in content, the v1 item marked `migratedAt` and the v2 item `migratedFrom` (the v1 sort key). Only the migration copy
// makes a twin. A writer learns the state from the item it read, and a condition on that item's mark proves the state did not change
// before the commit; a failed condition makes the writer read again (repository-brews.ts).
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { CorruptItemError, WriteConflictError } from './errors.ts';
import { brewKeyV2, brewRefKey, parseBrewSortKey } from './keys.ts';
import type { Key } from './keys.ts';
import { getItem, storedItem } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import { BrewItem, BrewRefItem } from './repository-schemas.ts';

export type StoredBrew = z.infer<typeof BrewItem>;
export type StoredBrewRef = z.infer<typeof BrewRefItem>;

/** The brew as read, in one of the three states of ADR 0103. `brew` is the item the values come from: the v1 item, or the v2 item (of a twin too). */
export type BrewState =
  | { readonly kind: 'v1'; readonly brew: StoredBrew; readonly ref: StoredBrewRef }
  | { readonly kind: 'v2'; readonly brew: StoredBrew }
  | { readonly kind: 'twin'; readonly brew: StoredBrew; readonly v1Sk: string };

/** A v1 brew item with a v2 twin: the lists, the export and give-to-get skip it, the v2 item stands for the brew (ADR 0103). */
export function isTwinOfV2(item: Record<string, unknown>): boolean {
  return item.migratedAt !== undefined;
}

/** How many times the whole read starts over when the brew moves between its reads. */
const READ_ATTEMPTS = 3;

/**
 * Reads a brew by id in both layouts. One strongly consistent `GetItem` of `BREW#<id>` (v2); on a miss the pointer, then the v1 item.
 * A v1 item that carries `migratedAt` means the copy ran since the miss: the read starts over and finds the twin. A pointer miss reads
 * v2 once more (a v2-mode write may have moved the brew meanwhile), so "not found" is only said after both layouts were read.
 * Returns undefined when the brew is in neither layout.
 */
export async function readBrew(ctx: RepoContext, user: UserId, brewId: string): Promise<BrewState | undefined> {
  let followed: string | undefined;
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    const v2 = await readV2(ctx, user, brewId);
    if (v2 !== undefined) return v2;
    const ref = await readRef(ctx, user, brewId);
    if (ref === undefined) return readV2(ctx, user, brewId);
    // The pointer still names the key just found empty: the brew is gone.
    if (ref.brewSk === followed) return undefined;
    followed = ref.brewSk;
    const item = await getItem(ctx, { pk: ref.pk, sk: ref.brewSk });
    if (item === undefined) continue;
    const brew = storedItem(BrewItem, item, ref.pk, 'brew');
    if (brew.brewId !== brewId || brew.sk !== ref.brewSk) throw new CorruptItemError('stored brew does not match its pointer');
    if (brew.migratedAt !== undefined) {
      // The copy ran: the twin is read next. An undo may remove it again, so this key is no longer a sign that the brew is gone.
      followed = undefined;
      continue;
    }
    return { kind: 'v1', brew, ref };
  }
  throw new WriteConflictError('the brew kept moving during the read');
}

async function readV2(ctx: RepoContext, user: UserId, brewId: string): Promise<BrewState | undefined> {
  const key = brewKeyV2(user, brewId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const brew = storedItem(BrewItem, item, key.pk, 'brew');
  if (brew.brewId !== brewId || brew.sk !== key.sk || brew.migratedAt !== undefined) throw new CorruptItemError('stored brew does not match its key');
  if (brew.migratedFrom === undefined) return { kind: 'v2', brew };
  const v1 = parseBrewSortKey(brew.migratedFrom);
  if (v1?.layout !== 'v1' || v1.brewId !== brewId) throw new CorruptItemError('stored brew names no v1 key of its own');
  return { kind: 'twin', brew, v1Sk: brew.migratedFrom };
}

async function readRef(ctx: RepoContext, user: UserId, brewId: string): Promise<StoredBrewRef | undefined> {
  const key = brewRefKey(user, brewId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const ref = storedItem(BrewRefItem, item, key.pk, 'brew pointer');
  const target = parseBrewSortKey(ref.brewSk);
  if (target?.layout !== 'v1' || target.brewId !== brewId || ref.brewId !== brewId) throw new CorruptItemError('brew pointer does not match its id');
  return ref;
}

/** A condition expression with the names and values it uses, ready to merge into a transaction item. */
export interface Condition {
  readonly expression: string;
  readonly names: Record<string, string>;
  readonly values: Record<string, unknown>;
}

const condition = (expression: string, names: Record<string, string> = {}, values: Record<string, unknown> = {}): Condition => ({ expression, names, values });

/** The parts joined by AND. */
function allOf(...parts: Condition[]): Condition {
  return condition(
    parts.map((part) => part.expression).join(' AND '),
    Object.assign({}, ...parts.map((part) => part.names)) as Record<string, string>,
    Object.assign({}, ...parts.map((part) => part.values)) as Record<string, unknown>,
  );
}

/** The condition attributes of a transaction item, without empty name or value maps (DynamoDB refuses unused ones). */
export function conditionOf(c: Condition, extraNames: Record<string, string> = {}, extraValues: Record<string, unknown> = {}): {
  ConditionExpression: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
} {
  const names = { ...c.names, ...extraNames };
  const values = { ...c.values, ...extraValues };
  return {
    ConditionExpression: c.expression,
    ...(Object.keys(names).length === 0 ? {} : { ExpressionAttributeNames: names }),
    ...(Object.keys(values).length === 0 ? {} : { ExpressionAttributeValues: values }),
  };
}

/**
 * The conditions of today's writes on the brew item that was read (M19-T21): its shelf entry as read, and its rating as present or
 * absent as read, because the marker action of the same transaction follows that state.
 */
function asRead(brew: StoredBrew): Condition {
  const rated = brew.values.rating !== undefined;
  return condition(`shelfEntryId = :oldShelf AND ${rated ? 'attribute_exists' : 'attribute_not_exists'}(#values.#rating)`, { '#values': 'values', '#rating': 'rating' }, { ':oldShelf': brew.shelfEntryId });
}

/** `updatedAt = :read` for an item that has an `updatedAt`, `attribute_not_exists(updatedAt)` for one that was written without. */
function updatedAtRead(brew: StoredBrew): Condition {
  return brew.updatedAt === undefined ? condition('attribute_not_exists(updatedAt)') : condition('updatedAt = :read', {}, { ':read': brew.updatedAt });
}

/**
 * The conditions an item is written under, one per row of ADR 0103's table, each in addition to today's (`asRead`). They prove that the
 * state the writer read is the state at the commit: a failed one means the brew changed and the writer reads again.
 */
export const conditions = {
  /** A v1-only item: it exists and has no twin (the copy has not run). */
  v1Only: (brew: StoredBrew): Condition => allOf(condition('attribute_exists(pk) AND attribute_not_exists(migratedAt)'), asRead(brew)),
  /** The v1 item of a twin: marked; `sameContent` adds the `updatedAt` read (the switch `v1` writes it back as the truth). */
  v1OfTwin: (brew: StoredBrew, sameContent: boolean): Condition =>
    sameContent ? allOf(condition('attribute_exists(migratedAt)'), updatedAtRead(brew), asRead(brew)) : condition('attribute_exists(migratedAt)'),
  /** The v2 item of a twin: it names the v1 key as read and has the `updatedAt` read. */
  v2OfTwin: (brew: StoredBrew, v1Sk: string): Condition => allOf(condition('migratedFrom = :v1Sk', {}, { ':v1Sk': v1Sk }), updatedAtRead(brew), asRead(brew)),
  /** A v2-only item: it has no twin; `sameContent` adds the `updatedAt` read (the switch `v1` deletes it). */
  v2Only: (brew: StoredBrew, sameContent: boolean): Condition => allOf(condition('attribute_not_exists(migratedFrom)'), ...(sameContent ? [updatedAtRead(brew)] : []), asRead(brew)),
  /** The pointer still names the key read. */
  pointer: (sk: string): Condition => condition('brewSk = :old', {}, { ':old': sk }),
};

/** The partition and sort key a transaction item writes or checks. */
function keyOf(item: TransactItems[number]): Key | undefined {
  const key = item.Put?.Item ?? item.Update?.Key ?? item.Delete?.Key ?? item.ConditionCheck?.Key;
  const pk: unknown = key?.pk;
  const sk: unknown = key?.sk;
  return typeof pk === 'string' && typeof sk === 'string' ? { pk, sk } : undefined;
}

/** What failed in a cancelled transaction, found by the key of each failed item (the positions shift with the layout and the state). */
export interface FailedItems {
  /** A brew item or the pointer: the brew changed state or content since it was read. */
  readonly brew: boolean;
  /** The sort keys of the shelf entries whose check failed. */
  readonly shelfKeys: readonly string[];
  /** The idempotency key item. */
  readonly idempotency: boolean;
}

export function failedItems(items: TransactItems, failed: readonly number[]): FailedItems {
  let brew = false;
  let idempotency = false;
  const shelfKeys: string[] = [];
  for (const index of failed) {
    const item = items[index];
    const sk = (item === undefined ? undefined : keyOf(item))?.sk ?? '';
    if (sk.startsWith('BREW#') || sk.startsWith('BREWID#')) brew = true;
    else if (sk.startsWith('IDEM#')) idempotency = true;
    else if (sk.startsWith('SHELF#')) shelfKeys.push(sk);
  }
  return { brew, shelfKeys, idempotency };
}
