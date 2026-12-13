// The review queue of unverified beans for the admin page (M8-T10; `GET
// /admin/unverified_beans`; ADR 0069 point 5). Read only. This is the one place
// that shows the cached Open Food Facts name and brand to the operator: as
// catalogue text, apart from the users' picks, with no way back into an entry.
// repository/curated-store.ts, which builds entries, never reads that group.
//
// Oldest first from the sparse index `gsi1` (the queue createBean fills). A bean
// made from a catalogue coffee is not users' content (CoffeeDB stays apart,
// ADR 0061) and is left out. The label photos listed are the bean's stored,
// stripped ones (ADR 0016), oldest first, at most 30.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { IdSchema } from '../generated/admin.ts';
import type { AdminUnverifiedBean } from '../generated/admin.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError } from './errors.ts';
import { PREFIX, REVIEW_QUEUE_PK, beanMetaKey, beanPk, parseReviewQueueSortKey } from './keys.ts';
import { BeanItem, beanOf } from './repository.ts';

const MAX_PAGE = 100;
const MAX_LABEL_PHOTOS_LISTED = 30;
const QUEUE_QUERY_PAGE = 100;

export interface UnverifiedBeanPage {
  readonly items: readonly AdminUnverifiedBean[];
  readonly nextCursor?: string;
}

export async function listUnverifiedBeans(
  client: DynamoDBDocumentClient,
  tableName: string,
  options: { readonly limit: number; readonly cursor?: string | undefined },
): Promise<UnverifiedBeanPage> {
  const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
  const out: AdminUnverifiedBean[] = [];
  let start: Record<string, unknown> | undefined;
  if (options.cursor !== undefined) {
    const gsi1sk = decodeCursor(options.cursor, (value) => parseReviewQueueSortKey(value) !== undefined);
    const parsed = parseReviewQueueSortKey(gsi1sk);
    if (parsed === undefined) throw new CorruptItemError('invalid queue position');
    start = { ...beanMetaKey(parsed.beanId), gsi1pk: REVIEW_QUEUE_PK, gsi1sk };
  }
  for (;;) {
    const result = await client.send(
      new QueryCommand({
        TableName: tableName,
        IndexName: 'gsi1',
        KeyConditionExpression: 'gsi1pk = :queue',
        ExpressionAttributeValues: { ':queue': REVIEW_QUEUE_PK },
        ScanIndexForward: true,
        Limit: QUEUE_QUERY_PAGE,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      }),
    );
    for (const item of result.Items ?? []) {
      const parsed = BeanItem.safeParse(item);
      if (!parsed.success || typeof item.pk !== 'string' || !item.pk.startsWith(PREFIX.bean) || typeof item.gsi1sk !== 'string') throw new CorruptItemError('review queue item is not a bean');
      const record = beanOf(parsed.data);
      if (record.catalogueCoffee !== undefined) continue;
      const photos = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :photo)',
          ExpressionAttributeValues: { ':pk': beanPk(record.bean.bean_id), ':photo': PREFIX.labelPhoto },
          ScanIndexForward: true,
          Limit: MAX_LABEL_PHOTOS_LISTED,
        }),
      );
      const off = record.bean.open_food_facts;
      out.push({
        bean_id: record.bean.bean_id,
        created_at: record.createdAt,
        vocabulary_version: record.bean.vocabulary_version,
        ...(record.bean.barcode === undefined ? {} : { barcode: record.bean.barcode }),
        picked_attributes: record.bean.picked_attributes,
        open_food_facts_match: record.bean.open_food_facts_match,
        ...(off === undefined || (off.name === undefined && off.brand === undefined)
          ? {}
          : { open_food_facts: { ...(off.name === undefined ? {} : { name: off.name }), ...(off.brand === undefined ? {} : { brand: off.brand }) } }),
        label_photo_ids: (photos.Items ?? []).slice(0, MAX_LABEL_PHOTOS_LISTED).map((photo) => z.object({ photoId: IdSchema }).parse(photo).photoId),
      });
      // The page ends here: the cursor is this bean's own queue position.
      if (out.length === limit) return { items: out, nextCursor: encodeCursor(item.gsi1sk) };
    }
    start = result.LastEvaluatedKey;
    if (start === undefined) return { items: out };
  }
}
