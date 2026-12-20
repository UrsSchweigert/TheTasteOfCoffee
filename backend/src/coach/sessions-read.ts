// The operator's read of the coach session records (ADR 0078 addendum section 7, ADR 0048): one page, newest day first.
// Query only, on the operator's index partition (`gsi1`, `COACH_REVIEW#ALL`): no Scan, no write, no read by review key, so
// nothing here can tell whose record it is. A record whose deletion time has come is skipped on every read, because DynamoDB
// deletes expired items late. It decodes every item through a stored schema and fails closed on one that does not fit.
// The item it returns holds no user id, no review key, no key attribute and no time of day.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { CoachAnswerRuleSchema } from '../generated/admin.ts';
import type { AdminCoachSession } from '../generated/admin.ts';
import { CoachAnswerTextSchema, CoachExplanationRequestSchema, CoachTopicSchema, DialinChangeSchema } from '../generated/contract.ts';
import { decodeCursor, encodeCursor } from '../repository/cursor.ts';
import { CorruptItemError, InvalidCursorError } from '../repository/errors.ts';
import { COACH_REVIEW_INDEX_PK, coachReviewDayRange, parseCoachReviewIndexSortKey } from '../repository/keys.ts';

const MAX_PAGE = 100;
/** The most queries one page may take while filters drop records; a page that is not full by then ends with a cursor. */
const MAX_QUERIES_PER_PAGE = 60;
const DAY_SECONDS = 24 * 60 * 60;
/** How long a record is kept: the same 30 days the writer gives (a test pins the two together). */
const KEEP_DAYS = 30;

export type CoachSessionOutcomeFilter = 'answered' | 'not_coffee' | 'unusable_answer';

export interface CoachSessionFilters {
  readonly day?: string | undefined;
  readonly topic?: z.infer<typeof CoachTopicSchema> | undefined;
  readonly outcome?: CoachSessionOutcomeFilter | undefined;
}

export interface CoachSessionPageRead {
  readonly items: readonly AdminCoachSession[];
  readonly nextCursor?: string;
}

/** What is read of a stored record; attributes it does not name (keys, type, TTL) are never copied out. */
const StoredRecord = z.object({
  gsi1sk: z.string(),
  day: z.string(),
  outcome: z.enum(['answered', 'not_coffee', 'unusable_answer']),
  request: CoachExplanationRequestSchema,
  topic: CoachTopicSchema.optional(),
  change_ids: z.array(DialinChangeSchema).max(8).optional(),
  text: CoachAnswerTextSchema.optional(),
  answer_rule: CoachAnswerRuleSchema.optional(),
  units: z.int().min(0).max(1_000_000),
});

/** The UTC second at which a record of `day` is deleted: the start of the day it expires on. */
function deletionSecond(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 1000 + KEEP_DAYS * DAY_SECONDS;
}

export class CoachSessionReader {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string; readonly now?: () => Date }) {
    if (options.tableName === '') throw new RangeError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * One page, newest day first and then by record id, descending. A record that is expired is skipped; so is one the filters
   * drop (`topic` keeps only records that have that topic, so a dropped answer never matches it). The cursor holds the position
   * of the last record read (`<day>#<recordId>`), never a key of the table. Throws `InvalidCursorError` for a cursor that is not
   * a position in this list (or not on the filtered day) and `CorruptItemError` for a stored item that does not fit.
   */
  public async readPage(options: { readonly limit: number; readonly cursor?: string | undefined; readonly filters?: CoachSessionFilters | undefined }): Promise<CoachSessionPageRead> {
    const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
    const filters = options.filters ?? {};
    const nowSeconds = Math.floor(this.#now().getTime() / 1000);
    const range = filters.day === undefined ? undefined : coachReviewDayRange(filters.day);
    const start = options.cursor === undefined ? undefined : decodeCursor(options.cursor, (value) => parseCoachReviewIndexSortKey(value) !== undefined);
    if (start !== undefined && filters.day !== undefined && parseCoachReviewIndexSortKey(start)?.day !== filters.day) throw new InvalidCursorError('invalid cursor');

    const items: AdminCoachSession[] = [];
    let after = start;
    for (let queries = 0; queries < MAX_QUERIES_PER_PAGE; queries += 1) {
      const names: Record<string, string> = { '#p': 'gsi1pk' };
      const values: Record<string, string> = { ':p': COACH_REVIEW_INDEX_PK };
      let condition = '#p = :p';
      if (range !== undefined) {
        // Within the one day; the bound is inclusive, so the record at the cursor is dropped below.
        condition = '#p = :p AND #s BETWEEN :from AND :to';
        names['#s'] = 'gsi1sk';
        values[':from'] = range.from;
        values[':to'] = after ?? range.to;
      } else if (after !== undefined) {
        condition = '#p = :p AND #s < :after';
        names['#s'] = 'gsi1sk';
        values[':after'] = after;
      }
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          IndexName: 'gsi1',
          KeyConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ScanIndexForward: false,
          Limit: limit,
        }),
      );
      for (const raw of result.Items ?? []) {
        const stored = StoredRecord.safeParse(raw);
        if (!stored.success) throw new CorruptItemError('a session record does not match its schema');
        const record = stored.data;
        const position = parseCoachReviewIndexSortKey(record.gsi1sk);
        if (position?.day !== record.day) throw new CorruptItemError('a session record does not match its position');
        if (record.gsi1sk === after) continue;
        after = record.gsi1sk;
        if (deletionSecond(record.day) <= nowSeconds) continue;
        if (filters.topic !== undefined && record.topic !== filters.topic) continue;
        if (filters.outcome !== undefined && record.outcome !== filters.outcome) continue;
        items.push({
          record_id: position.recordId,
          day: record.day,
          expires_on: new Date(deletionSecond(record.day) * 1000).toISOString().slice(0, 10),
          outcome: record.outcome,
          request: record.request,
          ...(record.answer_rule === undefined ? {} : { answer_rule: record.answer_rule }),
          ...(record.topic === undefined ? {} : { topic: record.topic }),
          ...(record.change_ids === undefined ? {} : { change_ids: record.change_ids }),
          ...(record.text === undefined ? {} : { text: record.text }),
          units: record.units,
        });
        if (items.length === limit) return { items, nextCursor: encodeCursor(record.gsi1sk) };
      }
      if (result.LastEvaluatedKey === undefined) return { items };
    }
    return after === undefined ? { items } : { items, nextCursor: encodeCursor(after) };
  }
}
