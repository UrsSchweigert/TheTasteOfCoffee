// The shared bean catalogue: creating, reading and reviewing beans and their barcode and catalogue-coffee pointers. Part of the repository (M19-T36).
import { BatchGetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { BeanAttributesSchema, IdSchema, OpenFoodFactsProductSchema, VocabularyVersionSchema } from '../generated/contract.ts';
import type { BeanAttributes } from '../generated/contract.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { BarcodeTakenError, BeanNotUnverifiedError, CatalogueCoffeeTakenError, CorruptItemError, CuratedRevisionsUnavailableError, IdempotencyKeyTakenError, InvalidKeyError, InvalidValuesError, ItemExistsError, ItemNotFoundError, WriteConflictError } from './errors.ts';
import { PREFIX, REVIEW_QUEUE_PK, barcodeKey, beanMetaKey, canonicalBarcode, catalogueCoffeeBeanKey, parseBeanPk, parseReviewQueueSortKey, reviewQueueKey, utcOf } from './keys.ts';
import type { Key } from './keys.ts';
import { canonicalBarcodeValue, failedConditions, getItem, isConditionFailure, limitOf, rethrowConflict, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext, TransactItems } from './repository-core.ts';
import { BarcodeItem, BeanItem, CuratedRevisionItem, KeyAttributes, LastKey, beanOf } from './repository-schemas.ts';
import type { BeanItemShape } from './repository-schemas.ts';
import { idempotencyPut } from './repository-sync.ts';
import type { IdempotencyWrite } from './repository-sync.ts';
import { CURATED_REVISION_ATTEMPTS, CURATED_REVISION_BATCH, ITEM_TYPE } from './repository-types.ts';
import type { BeanRecord, ListOptions, NewBean, Page } from './repository-types.ts';
import { REVIEW_QUEUE_INDEX } from './table.ts';

/**
 * Creates an unverified bean, in the review queue (`gsi1`). With a barcode, the
 * `BARCODE#` pointer is written in the same transaction; a barcode that already
 * points to a bean fails with BarcodeTakenError and writes nothing. With a
 * catalogue coffee (M7-T23) the bean holds `catalogue_coffee_id` and
 * `roaster_link` (our ids only), and the same transaction writes the
 * `CATCOFFEE#` pointer (a coffee that already has a bean fails with
 * CatalogueCoffeeTakenError and writes nothing) and the kept `CDB#` record.
 *
 * `caller`, the signed-in user who submits the bean (POST /beans), is used
 * only for the tombstone check in the same transaction (AccountDeletedError);
 * it is never stored on the bean. The API always passes it; operator tooling
 * and test setup may leave it out.
 */
export async function createBean(ctx: RepoContext, input: NewBean, caller?: UserId, idempotency?: IdempotencyWrite): Promise<BeanRecord> {
  const vocabularyVersion = validValues(VocabularyVersionSchema, input.vocabularyVersion, 'vocabulary version');
  const pickedAttributes = validValues(BeanAttributesSchema, input.pickedAttributes, 'bean attributes');
  // Stored and keyed in the canonical 13-digit form, so UPC-A and EAN-13 of one product collide.
  const barcode = input.barcode === undefined ? undefined : canonicalBarcodeValue(input.barcode);
  const openFoodFactsMatch = validValues(z.boolean(), input.openFoodFactsMatch, 'Open Food Facts match');
  const openFoodFacts =
    input.openFoodFacts === undefined ? undefined : validValues(OpenFoodFactsProductSchema, input.openFoodFacts, 'Open Food Facts product');
  // The group is the source tag of its text (D5, ODbL): it exists only on a bean from a confirmed hit.
  if (openFoodFacts !== undefined && (!openFoodFactsMatch || barcode === undefined)) {
    throw new InvalidValuesError('Open Food Facts data needs a confirmed match and a barcode');
  }
  const catalogueCoffee = input.catalogueCoffee;
  if (catalogueCoffee !== undefined) {
    if (barcode !== undefined || openFoodFactsMatch) throw new InvalidValuesError('a catalogue coffee bean has no barcode');
    validValues(IdSchema, catalogueCoffee.catalogueCoffeeId, 'catalogue coffee id');
    if (catalogueCoffee.roasterId !== undefined) validValues(IdSchema, catalogueCoffee.roasterId, 'roaster id');
  }
  const now = ctx.now();
  const beanId = ctx.newId(now);
  const key = beanMetaKey(beanId);
  const createdAt = utcOf(now);
  const item: BeanItemShape & Record<string, unknown> = {
    ...key,
    ...reviewQueueKey(now, beanId),
    type: ITEM_TYPE.bean,
    beanId,
    status: 'unverified',
    createdAt,
    updatedAt: createdAt,
    vocabularyVersion,
    openFoodFactsMatch,
    ...(openFoodFacts === undefined ? {} : { openFoodFacts }),
    pickedAttributes,
    operatorAttributes: {},
    ...(barcode === undefined ? {} : { barcode }),
    ...(catalogueCoffee === undefined ? {} : { catalogue_coffee_id: catalogueCoffee.catalogueCoffeeId }),
    ...(catalogueCoffee?.roasterId === undefined ? {} : { roaster_link: { roaster_id: catalogueCoffee.roasterId, link_source: 'catalogue' as const } }),
  };
  const items: TransactItems = [{ Put: { TableName: ctx.table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }];
  if (barcode !== undefined) {
    items.push({
      Put: {
        TableName: ctx.table,
        Item: { ...barcodeKey(barcode), type: ITEM_TYPE.barcode, beanId, barcode, createdAt },
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    });
  }
  if (catalogueCoffee !== undefined) {
    // One bean per catalogue coffee, like one per barcode; the kept record is written with it (M7-T23).
    items.push(
      {
        Put: {
          TableName: ctx.table,
          Item: { ...catalogueCoffeeBeanKey(catalogueCoffee.catalogueCoffeeId), type: ITEM_TYPE.catalogueCoffee, beanId, createdAt },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      { Put: { TableName: ctx.table, Item: { ...catalogueCoffee.keptRecord } } },
    );
  }
  // Last, so the indices below hold; its failure is a repeat that another request stored first (M19-T63). Needs a caller.
  const idempotencyIndex = items.length;
  if (idempotency !== undefined && caller !== undefined) items.push(idempotencyPut(ctx, caller, idempotency, beanId));
  try {
    if (caller === undefined) await ctx.client.send(new TransactWriteCommand({ TransactItems: items }));
    else await transactAs(ctx, caller, items);
  } catch (error) {
    const failed = failedConditions(error);
    if (idempotency !== undefined && caller !== undefined && failed?.includes(idempotencyIndex)) throw new IdempotencyKeyTakenError('the idempotency key was used');
    if (failed?.includes(1)) {
      throw catalogueCoffee === undefined ? new BarcodeTakenError('barcode already points to a bean') : new CatalogueCoffeeTakenError('catalogue coffee has a bean');
    }
    if (failed?.length) throw new ItemExistsError('bean exists');
    throw error;
  }
  return beanOf(item);
}

/**
 * The revision of the published curated entry of each bean, for the beans that have one (ADR 0069 points 1 and 7). A shelf page
 * carries it as `curated_revision`. One eventually consistent `BatchGetItem` per 100 distinct beans, projected to the key and the
 * revision (about 0.5 read request units a bean). Keys DynamoDB leaves unprocessed are asked again with a growing, jittered wait,
 * up to CURATED_REVISION_ATTEMPTS requests; then the read fails (CuratedRevisionsUnavailableError) rather than answer a shelf that
 * silently lacks a revision. A bean that is missing, or has no published entry, is not in the map.
 */
export async function curatedRevisions(ctx: RepoContext, beanIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  const distinct = [...new Set(beanIds)];
  const found = new Map<string, number>();
  for (let start = 0; start < distinct.length; start += CURATED_REVISION_BATCH) {
    let keys: Key[] = distinct.slice(start, start + CURATED_REVISION_BATCH).map((beanId) => beanMetaKey(beanId));
    for (let attempt = 1; keys.length > 0; attempt += 1) {
      if (attempt > CURATED_REVISION_ATTEMPTS) throw new CuratedRevisionsUnavailableError('curated revisions were left unprocessed after retries');
      if (attempt > 1) await ctx.sleep(Math.min(1000, 25 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
      const result = await ctx.client.send(
        new BatchGetCommand({
          RequestItems: { [ctx.table]: { Keys: keys, ProjectionExpression: 'pk, curated.#revision', ExpressionAttributeNames: { '#revision': 'revision' } } },
        }),
      );
      for (const item of result.Responses?.[ctx.table] ?? []) {
        const parsed = CuratedRevisionItem.safeParse(item);
        const beanId = parsed.success ? parseBeanPk(parsed.data.pk) : undefined;
        if (!parsed.success || beanId === undefined) throw new CorruptItemError('a curated revision read returned something other than a bean');
        if (parsed.data.curated !== undefined) found.set(beanId, parsed.data.curated.revision);
      }
      keys = (result.UnprocessedKeys?.[ctx.table]?.Keys ?? []).map((key) => {
        const parsed = KeyAttributes.safeParse(key);
        if (!parsed.success || parseBeanPk(parsed.data.pk) === undefined) throw new CorruptItemError('an unprocessed key is not a bean');
        return { pk: parsed.data.pk, sk: parsed.data.sk };
      });
    }
  }
  return found;
}

/** The bean made from a catalogue coffee (M7-T23), or undefined when there is none or it was rejected (the reject frees the pointer). */
export async function findBeanIdByCatalogueCoffee(ctx: RepoContext, catalogueCoffeeId: string): Promise<string | undefined> {
  const key = catalogueCoffeeBeanKey(catalogueCoffeeId);
  const item = await getItem(ctx, key);
  return item === undefined ? undefined : storedItem(BarcodeItem, item, key.pk, 'catalogue coffee pointer').beanId;
}

export async function getBean(ctx: RepoContext, beanId: string): Promise<BeanRecord | undefined> {
  const key = beanMetaKey(beanId);
  const item = await getItem(ctx, key);
  return item === undefined ? undefined : beanOf(storedItem(BeanItem, item, key.pk, 'bean'));
}

/** The bean a barcode points to, or undefined for an unknown barcode. */
export async function findBeanIdByBarcode(ctx: RepoContext, barcode: string): Promise<string | undefined> {
  const key = barcodeKey(barcode);
  const item = await getItem(ctx, key);
  return item === undefined ? undefined : storedItem(BarcodeItem, item, key.pk, 'barcode').beanId;
}

/**
 * The bean a barcode (EAN-13 or UPC-A, canonicalised) points to, whatever its
 * status, or undefined for an unknown barcode. Two consistent reads: the
 * `BARCODE#` pointer, then the bean. A pointer whose bean is missing or names
 * another barcode is CorruptItemError: beans are never deleted, and a pointer
 * is only written together with its bean.
 */
export async function getBeanByBarcode(ctx: RepoContext, barcode: string): Promise<BeanRecord | undefined> {
  const ean = canonicalBarcode(barcode);
  const beanId = await findBeanIdByBarcode(ctx, ean);
  if (beanId === undefined) return undefined;
  const record = await getBean(ctx, beanId);
  if (record?.bean.barcode !== ean) throw new CorruptItemError('barcode pointer names no bean with this barcode');
  return record;
}

/** The operator verifies an unverified bean: it leaves the review queue. Its barcode keeps pointing to it. */
export async function verifyBean(ctx: RepoContext, beanId: string, operatorAttributes?: BeanAttributes): Promise<BeanRecord> {
  const attributes =
    operatorAttributes === undefined ? undefined : validValues(BeanAttributesSchema, operatorAttributes, 'bean attributes');
  return reviewBean(ctx, beanId, 'verified', attributes);
}

/**
 * The operator rejects an unverified bean: it leaves the review queue, and its
 * `BARCODE#` pointer (or, for a bean from a catalogue coffee, its
 * `CATCOFFEE#` pointer, M7-T23) is deleted in the same transaction (only
 * while it still names this bean), so the next scan of the barcode, or the
 * next pick of the coffee, can submit a fresh entry. The kept `CDB#` record
 * of the coffee stays: it holds no user data, and a new bean rewrites it.
 * The bean's `META` item stays, with status `rejected`, as the operator's
 * record; the API answers 404 for it.
 */
export async function rejectBean(ctx: RepoContext, beanId: string): Promise<BeanRecord> {
  return reviewBean(ctx, beanId, 'rejected', undefined);
}

/** Unverified beans, oldest first, from the sparse index `gsi1`. */
export async function listReviewQueue(ctx: RepoContext, options: ListOptions = {}): Promise<Page<BeanRecord>> {
  const limit = limitOf(options);
  const input: QueryCommandInput = {
    TableName: ctx.table,
    IndexName: REVIEW_QUEUE_INDEX.indexName,
    KeyConditionExpression: '#gpk = :queue',
    ExpressionAttributeNames: { '#gpk': REVIEW_QUEUE_INDEX.partitionKey },
    ExpressionAttributeValues: { ':queue': REVIEW_QUEUE_PK },
    ScanIndexForward: true,
    Limit: limit,
  };
  if (options.cursor !== undefined) {
    const gsi1sk = decodeCursor(options.cursor, (sk) => parseReviewQueueSortKey(sk) !== undefined);
    const parsed = parseReviewQueueSortKey(gsi1sk);
    if (parsed === undefined) throw new InvalidKeyError('invalid review queue position');
    input.ExclusiveStartKey = { ...beanMetaKey(parsed.beanId), gsi1pk: REVIEW_QUEUE_PK, gsi1sk };
  }
  const result = await ctx.client.send(new QueryCommand(input));
  const items = (result.Items ?? []).map((item) => {
    const pk = z.object({ pk: z.string() }).safeParse(item);
    if (!pk.success || !pk.data.pk.startsWith(PREFIX.bean)) throw new CorruptItemError('review queue item is not a bean');
    const record = beanOf(storedItem(BeanItem, item, pk.data.pk, 'bean'));
    if (record.status !== 'unverified') throw new CorruptItemError('review queue holds a reviewed bean');
    return record;
  });
  const last = LastKey.safeParse(result.LastEvaluatedKey);
  return last.success && last.data.gsi1sk !== undefined
    ? { items, nextCursor: encodeCursor(last.data.gsi1sk) }
    : { items };
}

/**
 * Verifies or rejects an unverified bean. Reads it first: missing is
 * ItemNotFoundError, already reviewed BeanNotUnverifiedError. The update is
 * conditional on the bean still being unverified and removes both review
 * queue attributes in the same write.
 *
 * A reject also deletes the bean's `BARCODE#` pointer in the same
 * transaction, on the condition that it still names this bean. A pointer that
 * already names another bean (or none) is left alone, and the reject is the
 * single update. A pointer that changed between the read and the write
 * cancels the transaction with WriteConflictError, which is safe to repeat.
 * A write that met a concurrent transaction is WriteConflictError too.
 */
async function reviewBean(ctx: RepoContext, beanId: string, status: 'verified' | 'rejected', operatorAttributes: BeanAttributes | undefined): Promise<BeanRecord> {
  const key = beanMetaKey(beanId);
  const current = await getBean(ctx, beanId);
  if (current === undefined) throw new ItemNotFoundError('no such bean');
  if (current.status !== 'unverified') throw new BeanNotUnverifiedError('bean is not unverified');

  const sets = ['#status = :status', 'updatedAt = :now'];
  const values: Record<string, unknown> = {
    ':status': status,
    ':unverified': 'unverified',
    ':now': utcOf(ctx.now()),
  };
  if (operatorAttributes !== undefined) {
    sets.push('operatorAttributes = :attributes');
    values[':attributes'] = operatorAttributes;
  }
  const update = {
    TableName: ctx.table,
    Key: key,
    // Both index attributes go in the same write: the bean leaves the queue atomically.
    UpdateExpression: `SET ${sets.join(', ')} REMOVE #gpk, #gsk`,
    ConditionExpression: 'attribute_exists(pk) AND #status = :unverified',
    ExpressionAttributeNames: {
      '#status': 'status',
      '#gpk': REVIEW_QUEUE_INDEX.partitionKey,
      '#gsk': REVIEW_QUEUE_INDEX.sortKey,
    },
    ExpressionAttributeValues: values,
  };

  // The pointer a reject frees: the barcode's, or the catalogue coffee's (M7-T23), so a new bean can be made from either.
  const barcode = current.bean.barcode;
  const coffeeId = current.catalogueCoffee?.catalogueCoffeeId;
  const pointerKey = barcode !== undefined ? barcodeKey(barcode) : coffeeId !== undefined ? catalogueCoffeeBeanKey(coffeeId) : undefined;
  const pointsHere = async (): Promise<boolean> =>
    barcode !== undefined
      ? (await findBeanIdByBarcode(ctx, barcode)) === beanId
      : coffeeId !== undefined && (await findBeanIdByCatalogueCoffee(ctx, coffeeId)) === beanId;
  const freesPointer = status === 'rejected' && pointerKey !== undefined && (await pointsHere());
  if (!freesPointer) {
    try {
      const result = await ctx.client.send(new UpdateCommand({ ...update, ReturnValues: 'ALL_NEW' }));
      return beanOf(storedItem(BeanItem, result.Attributes, key.pk, 'bean'));
    } catch (error) {
      rethrowConflict(error);
      if (!isConditionFailure(error)) throw error;
      throw await reviewFailure(ctx, beanId);
    }
  }

  try {
    await ctx.client.send(
      new TransactWriteCommand({
        TransactItems: [
          { Update: update },
          {
            Delete: {
              TableName: ctx.table,
              Key: pointerKey,
              ConditionExpression: 'beanId = :bean',
              ExpressionAttributeValues: { ':bean': beanId },
            },
          },
        ],
      }),
    );
  } catch (error) {
    rethrowConflict(error);
    const failed = failedConditions(error);
    if (!failed?.length) throw error;
    if (failed.includes(0)) throw await reviewFailure(ctx, beanId);
    throw new WriteConflictError('the pointer changed during the write', { cause: error });
  }
  // A transaction returns no item. Only status, updatedAt and the queue attributes changed.
  return { ...current, status: 'rejected' };
}

/** Why a review's condition failed: the bean is gone, or no longer unverified. */
async function reviewFailure(ctx: RepoContext, beanId: string): Promise<Error> {
  return (await getBean(ctx, beanId)) === undefined
    ? new ItemNotFoundError('no such bean')
    : new BeanNotUnverifiedError('bean is not unverified');
}
