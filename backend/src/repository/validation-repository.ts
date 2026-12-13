// The table side of the on-demand bean validation (M4-T41; ADR 0048 point 9). Reads the review
// queue of unverified beans (the sparse index `gsi1`, oldest first) and the barcode pointers, and
// writes one proposal at a time: the marker that this rule version already proposed this for this
// bean, and the proposal's audit record, in one transaction. A marker that exists makes the write a
// no-op, so a second run with the same input changes nothing. Nothing here changes a bean.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AuditRecord } from '../audit/writer.ts';
import type { ValidationBean } from '../admin/validation/rules.ts';
import { auditItemsOf } from './audit-repository.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import { PREFIX, REVIEW_QUEUE_PK, barcodeKey, beanMetaKey, parseReviewQueueSortKey, validationMarkKey } from './keys.ts';
import { BeanItem, beanOf } from './repository.ts';
import { z } from 'zod';

/** A marker lives as long as the audit record it stands for, plus a margin (the audit retention is 24 months). */
const MARKER_TTL_SECONDS = 25 * 31 * 24 * 60 * 60;
const QUEUE_PAGE = 100;

export interface ValidationPage {
  readonly beans: readonly ValidationBean[];
  readonly nextCursor?: string;
}

export interface ValidationStore {
  /** One page of unverified beans, oldest first. Beans made from a catalogue coffee are not users' beans and are left out. */
  unverifiedBeans(cursor: string | undefined): Promise<ValidationPage>;
  /** The bean id the barcode's pointer names, or undefined. */
  barcodeOwner(barcode: string): Promise<string | undefined>;
  /** Whether this rule version already proposed this decision and reason for the bean. */
  hasProposal(beanId: string, version: string, decision: string, reason: string): Promise<boolean>;
  /** Writes the marker and the audit record together; false when the marker exists already (nothing written). */
  propose(record: AuditRecord): Promise<boolean>;
}

export interface ValidationRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

const PointerItem = z.object({ beanId: z.string() });

export class ValidationRepository implements ValidationStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: ValidationRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  public async unverifiedBeans(cursor: string | undefined): Promise<ValidationPage> {
    let start: Record<string, unknown> | undefined;
    if (cursor !== undefined) {
      const gsi1sk = decodeCursor(cursor, (value) => parseReviewQueueSortKey(value) !== undefined);
      const parsed = parseReviewQueueSortKey(gsi1sk);
      if (parsed === undefined) throw new CorruptItemError('invalid queue position');
      start = { ...beanMetaKey(parsed.beanId), gsi1pk: REVIEW_QUEUE_PK, gsi1sk };
    }
    const result = await this.#client.send(
      new QueryCommand({
        TableName: this.#table,
        IndexName: 'gsi1',
        KeyConditionExpression: '#p = :p',
        ExpressionAttributeNames: { '#p': 'gsi1pk' },
        ExpressionAttributeValues: { ':p': REVIEW_QUEUE_PK },
        ScanIndexForward: true,
        Limit: QUEUE_PAGE,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      }),
    );
    const beans: ValidationBean[] = [];
    for (const item of result.Items ?? []) {
      const parsed = BeanItem.safeParse(item);
      if (!parsed.success || typeof item.pk !== 'string' || !item.pk.startsWith(PREFIX.bean)) throw new CorruptItemError('review queue item is not a bean');
      const record = beanOf(parsed.data);
      if (record.catalogueCoffee !== undefined) continue;
      beans.push({
        beanId: record.bean.bean_id,
        vocabularyVersion: record.bean.vocabulary_version,
        barcode: record.bean.barcode,
        openFoodFactsMatch: record.bean.open_food_facts_match,
        hasOpenFoodFacts: record.bean.open_food_facts !== undefined,
        pickedAttributes: record.bean.picked_attributes,
      });
    }
    const last = result.LastEvaluatedKey;
    if (last === undefined) return { beans };
    // The cursor is the queue position of the last item read (its `gsi1sk`), skipped ones included.
    const position: unknown = last.gsi1sk;
    if (typeof position !== 'string') throw new CorruptItemError('review queue position is missing');
    return { beans, nextCursor: encodeCursor(position) };
  }

  public async barcodeOwner(barcode: string): Promise<string | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: barcodeKey(barcode), ConsistentRead: true }));
    if (result.Item === undefined) return undefined;
    const parsed = PointerItem.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored barcode pointer is invalid');
    return parsed.data.beanId;
  }

  public async hasProposal(beanId: string, version: string, decision: string, reason: string): Promise<boolean> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: validationMarkKey(beanId, version, decision, reason), ConsistentRead: true, ProjectionExpression: 'pk' }));
    return result.Item !== undefined;
  }

  public async propose(record: AuditRecord): Promise<boolean> {
    if (record.process_id !== 'bean_rules_validation' || record.mode !== 'proposed' || record.subject_kind !== 'bean') throw new InvalidValuesError('not a rules proposal');
    const marker = {
      ...validationMarkKey(record.subject_id, record.version, record.decision_id, record.reason_id),
      type: 'VALIDATION_MARK',
      auditId: record.audit_id,
      expires_at: Math.floor(this.#now().getTime() / 1000) + MARKER_TTL_SECONDS,
    };
    const puts = [marker, ...auditItemsOf(record)].map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }));
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: puts }));
      return true;
    } catch (error) {
      // The marker is first: a cancelled transaction whose first reason is a failed condition is a proposal made before.
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') return false;
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }
}
