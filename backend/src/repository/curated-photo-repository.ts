// The package photo upload of a curated entry in the table (ADR 0118 point 13; contracts/admin.openapi.yaml
// adminCreateCuratedPhoto and adminCompleteCuratedPhoto). Item `CURATED_UPLOAD#<photoId>` / `META`: the entry (bean id) the
// photo id was issued for, the state, and after completion the image id it became. No user id, no text.
//
// - Only an id issued here for this entry is ever completed, so no other staged upload (a capture photo, a tutorial photo)
//   can reach `catalogue/`.
// - A pending record expires (TTL) after CURATED_UPLOAD_TTL_SECONDS; a completed one is kept for good, so a repeat of its
//   completion stays a repeat, also after the picture was removed or replaced, and never sets it again.
// - Completion is one transaction: the draft's picture and revision (repository/curated-store.ts, conditional on the revision
//   read), the record turned complete (conditional on pending) and the audit record. All or nothing.
import { GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { AuditRecordSchema, NO_RULE_VERSION } from '../audit/writer.ts';
import { IdSchema } from '../generated/admin.ts';
import { newUlid } from '../ids/ulid.ts';
import { auditItemsOf } from './audit-repository.ts';
import { CuratedStore, isCancelledByCondition, MAX_REVISION } from './curated-store.ts';
import type { EntryRecord } from './curated-store.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import { curatedUploadKey } from './keys.ts';

/** How long an upload target that was never completed is remembered (the raw object itself expires after a day). */
export const CURATED_UPLOAD_TTL_SECONDS = 30 * 24 * 60 * 60;

const UploadItem = z.object({ photo_id: IdSchema, bean_id: IdSchema, state: z.enum(['pending', 'complete']) });

export type IssueCuratedUpload<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** No such entry, or a photo id that was not issued for it. */
  | { readonly kind: 'not_found' }
  /** The photo is complete already. */
  | { readonly kind: 'refused' }
  /** The presigner gave nothing usable; nothing was written. */
  | { readonly kind: 'unavailable' };

export type FoundCuratedUpload = { readonly kind: 'not_found' } | { readonly kind: 'found'; readonly state: 'pending' | 'complete'; readonly entry: EntryRecord };

export interface CuratedPhotoRecords {
  issueUpload<T>(beanId: string, photoId: string | undefined, presign: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueCuratedUpload<T>>;
  findUpload(beanId: string, photoId: string): Promise<FoundCuratedUpload>;
  /** A new ULID for the stored picture; never the photo id. */
  mintImageId(): string;
  /** False, and nothing written, when the entry's revision moved, the upload is not pending any more or the revision is at its limit. */
  setPicture(operator: string, entry: EntryRecord, photoId: string, imageId: string): Promise<boolean>;
}

export interface CuratedPhotoRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

export class CuratedPhotoRepository implements CuratedPhotoRecords {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;
  readonly #curated: CuratedStore;

  public constructor(options: CuratedPhotoRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
    this.#curated = new CuratedStore({ client: options.client, tableName: options.tableName, now: this.#now });
  }

  public async issueUpload<T>(beanId: string, photoId: string | undefined, presign: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueCuratedUpload<T>> {
    const at = this.#now();
    if (photoId !== undefined) {
      // A retry: a new target for an id issued for this entry and not yet complete.
      const found = await this.findUpload(beanId, photoId);
      if (found.kind === 'not_found') return { kind: 'not_found' };
      if (found.state === 'complete') return { kind: 'refused' };
      const value = await presign(photoId, at);
      return value === undefined ? { kind: 'unavailable' } : { kind: 'ok', value };
    }
    if ((await this.#curated.getEntry(beanId)) === undefined) return { kind: 'not_found' };
    const issued = newUlid(at.getTime());
    const value = await presign(issued, at);
    if (value === undefined) return { kind: 'unavailable' };
    await this.#client.send(
      new PutCommand({
        TableName: this.#table,
        Item: {
          ...curatedUploadKey(issued),
          type: 'CURATED_UPLOAD',
          photo_id: issued,
          bean_id: beanId,
          state: 'pending',
          issued_at: at.toISOString(),
          expires_at: Math.floor(at.getTime() / 1000) + CURATED_UPLOAD_TTL_SECONDS,
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
    return { kind: 'ok', value };
  }

  public async findUpload(beanId: string, photoId: string): Promise<FoundCuratedUpload> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: curatedUploadKey(photoId), ConsistentRead: true }));
    if (result.Item === undefined) return { kind: 'not_found' };
    const parsed = UploadItem.safeParse(result.Item);
    if (!parsed.success || parsed.data.photo_id !== photoId) throw new CorruptItemError('stored curated upload is invalid');
    // Another entry's upload is not found here: the path names the entry it was issued for.
    if (parsed.data.bean_id !== beanId) return { kind: 'not_found' };
    const entry = await this.#curated.getEntry(beanId);
    return entry === undefined ? { kind: 'not_found' } : { kind: 'found', state: parsed.data.state, entry };
  }

  public mintImageId(): string {
    return this.#curated.mintImageId();
  }

  public async setPicture(operator: string, entry: EntryRecord, photoId: string, imageId: string): Promise<boolean> {
    if (entry.revision >= MAX_REVISION) return false;
    const at = this.#now();
    const record = AuditRecordSchema.parse({
      audit_id: newUlid(at.getTime()),
      at: at.toISOString(),
      actor: 'operator',
      process_id: 'operator_write',
      subject_kind: 'bean',
      subject_id: entry.beanId,
      mode: 'decided',
      decision_id: 'curated_picture_uploaded',
      reason_id: 'owner_decision',
      version: NO_RULE_VERSION,
      operator_id: operator,
    });
    const items = [
      this.#curated.draftPictureUpdate(entry, imageId),
      {
        Update: {
          TableName: this.#table,
          Key: curatedUploadKey(photoId),
          // The pending target's TTL ends with it: an applied upload is remembered for good.
          UpdateExpression: 'SET #state = :complete, image_id = :image REMOVE expires_at',
          ConditionExpression: '#state = :pending',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: { ':complete': 'complete', ':pending': 'pending', ':image': imageId },
        },
      },
      ...auditItemsOf(record).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } })),
    ];
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: items }));
      return true;
    } catch (error) {
      if (isCancelledByCondition(error)) return false;
      throw error;
    }
  }
}
