// The operator's shop capture items (M11-T5; ADR 0088 points 2 to 8). The only
// module that builds the keys of a visit, a bag and a photo, and the only one
// that writes them. It shares nothing with the app's Repository, takes the
// operator's id as an argument from the validated token, and holds no S3 code:
// the route (src/admin/capture-api.ts) deletes the objects and this module the
// items.
//
// Items (docs/05-system-design.md, Data model; keys in keys.ts):
// - `CAPTURE_VISITS` / `<visitId>`: a visit (closed shop kind, start time).
// - `VISIT#<visitId>` / `CAP#<captureId>`: a bag (state, `rev`, optional `ean`).
// - `VISIT#<visitId>` / `CAP#<captureId>#<photoId>`: a photo of the bag (state,
//   closed angle, issue time). Key order puts a bag directly before its photos.
// - `CAPTURE#<captureId>` / `META`: the bag's visit, so a route that carries the
//   bag's id only finds it.
// Bags, photos and pointers carry a TTL of 91 days (ADR 0088 point 8); a visit
// has none, so deleting every bag keeps it.
//
// Every change to a bag or its photos is one TransactWriteItems that also puts the
// bag with `rev` + 1 on the condition that `rev` is unchanged since the read. Two
// requests that race (two uploads at the cap, a completion and a delete) cannot
// both succeed from the same state; the loser reads again, up to ATTEMPTS times.
// The cap of 6 photos is checked inside that rule.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { AuditRecordSchema, NO_RULE_VERSION } from '../audit/writer.ts';
import { AngleSchema, CaptureStateSchema, ChainIdSchema, EanSchema, IdSchema, PhotoStateSchema, ShopKindSchema } from '../generated/admin.ts';
import type { AdminCapture, AdminCapturePhoto, AdminVisit, Angle, ChainId, ShopKind } from '../generated/admin.ts';
import { newUlid } from '../ids/ulid.ts';
import { auditItemsOf } from './audit-repository.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { captureBagKey, capturePhotoKey, capturePhotoPrefix, capturePointerKey, captureVisitKey, captureVisitPartition, PREFIX } from './keys.ts';

/** Photos per bag (ADR 0088 point 3). */
export const PHOTOS_PER_BAG = 6;
/** A pending upload target counts against the cap for this long (ADR 0088 point 4). */
export const PENDING_PHOTO_MS = 15 * 60 * 1000;
/** Items of a bag kept at most, stale pending targets included; a bag at this size takes no new photo (409). */
export const MAX_PHOTO_ITEMS_PER_BAG = 30;
/** Capture items expire this long after their bag was made (ADR 0088 point 8: 91 days). */
export const CAPTURE_TTL_SECONDS = 91 * 24 * 60 * 60;
/** Reads of a bag that raced another write are repeated this often. */
const ATTEMPTS = 3;

type Item = Record<string, unknown>;

const ITEM_TYPE = { visit: 'CAPTURE_VISIT', bag: 'CAPTURE_BAG', photo: 'CAPTURE_PHOTO', pointer: 'CAPTURE_POINTER' } as const;

const VisitItem = z.object({ sk: IdSchema, shop_kind: ShopKindSchema, chain_id: ChainIdSchema.optional(), started_at: z.string() });
const PointerItem = z.object({ visit_id: IdSchema });
const BagItem = z.object({
  type: z.literal(ITEM_TYPE.bag),
  capture_id: IdSchema,
  visit_id: IdSchema,
  state: CaptureStateSchema,
  created_at: z.string(),
  rev: z.number().int().min(0),
  ean: EanSchema.optional(),
});
/** Loose: the whole item is written back with a new state, so the key and the TTL stay as they are. */
const PhotoItem = z.looseObject({
  type: z.literal(ITEM_TYPE.photo),
  photo_id: IdSchema,
  state: PhotoStateSchema,
  angle: AngleSchema.optional(),
  issued_at_ms: z.number().int(),
});

type Bag = z.infer<typeof BagItem>;
type Photo = z.infer<typeof PhotoItem>;

export interface CapturePage<T> {
  readonly items: readonly T[];
  readonly nextCursor?: string;
}

export interface CapturePageOptions {
  readonly limit: number;
  readonly cursor?: string | undefined;
}

export interface PhotoRequest {
  readonly angle?: Angle | undefined;
  /** The photo id the server issued earlier for this bag, to retry the same photo. */
  readonly photoId?: string | undefined;
}

export type IssueOutcome<T> =
  | { readonly kind: 'ok'; readonly visitId: string; readonly photoId: string; readonly value: T }
  /** No such bag, or a retry names a photo this bag does not have. */
  | { readonly kind: 'not_found' }
  /** The bag holds 6 uploaded or pending photos (or too many items), or the photo id is of a photo that is uploaded or failed. */
  | { readonly kind: 'refused' }
  /** The target could not be made. Nothing was written. */
  | { readonly kind: 'unavailable' };

export type FoundPhoto =
  | { readonly kind: 'no_capture' }
  | { readonly kind: 'no_photo'; readonly visitId: string }
  | { readonly kind: 'found'; readonly visitId: string; readonly photo: AdminCapturePhoto };

export type CaptureFound = { readonly kind: 'not_found' } | { readonly kind: 'found'; readonly visitId: string; readonly photoIds: readonly string[] };

export type CompleteOutcome =
  | { readonly kind: 'ok'; readonly photo: AdminCapturePhoto }
  | { readonly kind: 'gone' }
  /** The target is older than the pending window and the bag already holds 6 uploaded or live pending photos. */
  | { readonly kind: 'full' };

/** A bag as the analysis reads it (M11-T6): its state, its checked barcode and its photos in id (upload) order. */
export type CaptureRead =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'found'; readonly visitId: string; readonly state: z.infer<typeof CaptureStateSchema>; readonly ean?: string; readonly photos: readonly { readonly photoId: string; readonly state: AdminCapturePhoto['state'] }[] };

export type RemoveCaptureOutcome = { readonly kind: 'not_found' } | { readonly kind: 'ok'; readonly auditId: string; readonly visitId: string; readonly photoIds: readonly string[] };

/** What the capture routes need of the table. A fake of it is enough for the route tests. */
export interface CaptureStore {
  startVisit(operator: string, shopKind: ShopKind, chainId?: ChainId): Promise<{ readonly visitId: string; readonly startedAt: string; readonly auditId: string }>;
  listVisits(options: CapturePageOptions): Promise<CapturePage<AdminVisit>>;
  /** The new bag's id, or undefined if the visit does not exist. */
  createCapture(visitId: string): Promise<string | undefined>;
  /** One page of a visit's bags, oldest first; undefined if the visit does not exist. */
  listCaptures(visitId: string, options: CapturePageOptions): Promise<CapturePage<AdminCapture> | undefined>;
  /** Checks the cap, calls `target` for the photo id, then stores a pending photo. */
  issuePhoto<T>(captureId: string, request: PhotoRequest, target: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueOutcome<T>>;
  findPhoto(captureId: string, photoId: string): Promise<FoundPhoto>;
  /** Marks a pending photo uploaded (or reads an uploaded one); `gone` when the photo or the bag no longer exists or is in another state. */
  markUploaded(captureId: string, photoId: string): Promise<CompleteOutcome>;
  /** Deletes the photo's item (the bag stays; empty when it was the last uploaded photo). Idempotent. */
  removePhoto(captureId: string, photoId: string): Promise<void>;
  findCapture(captureId: string): Promise<CaptureFound>;
  /** Deletes the bag, its photos and its pointer, and writes the audit record, in one transaction. */
  removeCapture(operator: string, captureId: string): Promise<RemoveCaptureOutcome>;
  /** Stores the checked, 13-digit-form code on the bag. False if there is no such bag. */
  setEan(captureId: string, ean: string): Promise<boolean>;
  /** The bag with its photos for the analysis (M11-T6). Pending targets are left out. */
  readCapture(captureId: string): Promise<CaptureRead>;
  /** Sets an uploaded photo to `person_removed` (the analysis found a person; its objects are deleted by the caller). Idempotent; false if there is no such photo. An uploaded bag left with no uploaded photo becomes empty. */
  markPersonRemoved(captureId: string, photoId: string): Promise<boolean>;
  /** Sets an uploaded bag to `analysed` (the analysis made its proposal). Idempotent; false if there is no such bag. */
  markAnalysed(captureId: string): Promise<boolean>;
}

export interface CaptureRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

function isCancelledByCondition(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  return error instanceof TransactionCanceledException && (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict');
}

const isId = (value: string): boolean => IdSchema.safeParse(value).success;

function parseItem<T>(schema: z.ZodType<T>, item: Item, what: string): T {
  const parsed = schema.safeParse(item);
  if (!parsed.success) throw new CorruptItemError(`stored ${what} is invalid`);
  return parsed.data;
}

/** What a bag holds, read in one query: the bag item and its photo items in key order. */
interface BagRead {
  readonly bag: Bag;
  readonly bagItem: Item;
  readonly photos: readonly Photo[];
}

export class CaptureRepository implements CaptureStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: CaptureRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  // ---- visits ----

  public async startVisit(operator: string, shopKind: ShopKind, chainId?: ChainId): Promise<{ visitId: string; startedAt: string; auditId: string }> {
    const at = this.#now();
    const visitId = newUlid(at.getTime());
    const audit = AuditRecordSchema.parse({
      audit_id: newUlid(at.getTime()),
      at: at.toISOString(),
      actor: 'operator',
      process_id: 'capture',
      subject_kind: 'visit',
      subject_id: visitId,
      mode: 'decided',
      decision_id: 'visit_started',
      reason_id: 'none',
      version: NO_RULE_VERSION,
      operator_id: operator,
      // ADR 0088 addendum 5 point 7: the two closed ids appear on this record only.
      shop_kind: shopKind,
      ...(chainId === undefined ? {} : { chain_id: chainId }),
    });
    const visit = { ...captureVisitKey(visitId), type: ITEM_TYPE.visit, shop_kind: shopKind, ...(chainId === undefined ? {} : { chain_id: chainId }), started_at: at.toISOString() };
    await this.#commit([
      { Put: { TableName: this.#table, Item: visit, ConditionExpression: 'attribute_not_exists(pk)' } },
      ...auditItemsOf(audit).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } })),
    ]);
    return { visitId, startedAt: at.toISOString(), auditId: audit.audit_id };
  }

  public async listVisits(options: CapturePageOptions): Promise<CapturePage<AdminVisit>> {
    const below = options.cursor === undefined ? undefined : decodeCursor(options.cursor, isId);
    const result = await this.#client.send(
      new QueryCommand({
        TableName: this.#table,
        KeyConditionExpression: below === undefined ? '#pk = :pk' : '#pk = :pk AND #sk < :below',
        ExpressionAttributeNames: below === undefined ? { '#pk': 'pk' } : { '#pk': 'pk', '#sk': 'sk' },
        ExpressionAttributeValues: below === undefined ? { ':pk': PREFIX.captureVisits } : { ':pk': PREFIX.captureVisits, ':below': below },
        ScanIndexForward: false,
        Limit: options.limit + 1,
        ConsistentRead: true,
      }),
    );
    const rows = (result.Items ?? []).map((item) => parseItem(VisitItem, item, 'visit'));
    const page = rows.slice(0, options.limit);
    const items: AdminVisit[] = [];
    for (const row of page) {
      const bags = (await this.#readVisit(row.sk)).bags;
      const counts = { empty: 0, uploaded: 0, analysed: 0, failed: 0 };
      for (const entry of bags) counts[entry.bag.state] += 1;
      items.push({ visit_id: row.sk, shop_kind: row.shop_kind, ...(row.chain_id === undefined ? {} : { chain_id: row.chain_id }), started_at: row.started_at, captures: counts });
    }
    const last = page.at(-1);
    return rows.length > options.limit && last !== undefined ? { items, nextCursor: encodeCursor(last.sk) } : { items };
  }

  // ---- bags ----

  public async createCapture(visitId: string): Promise<string | undefined> {
    if (!isId(visitId)) return undefined;
    // A visit is never deleted, so the read is enough (no ConditionCheck: the function's role has none).
    const visit = await this.#get(captureVisitKey(visitId));
    if (visit === undefined) return undefined;
    const at = this.#now();
    const captureId = newUlid(at.getTime());
    const expiresAt = Math.floor(at.getTime() / 1000) + CAPTURE_TTL_SECONDS;
    const bag = { ...captureBagKey(visitId, captureId), type: ITEM_TYPE.bag, capture_id: captureId, visit_id: visitId, state: 'empty', created_at: at.toISOString(), rev: 0, expires_at: expiresAt };
    const pointer = { ...capturePointerKey(captureId), type: ITEM_TYPE.pointer, visit_id: visitId, expires_at: expiresAt };
    await this.#commit([
      { Put: { TableName: this.#table, Item: bag, ConditionExpression: 'attribute_not_exists(pk)' } },
      { Put: { TableName: this.#table, Item: pointer, ConditionExpression: 'attribute_not_exists(pk)' } },
    ]);
    return captureId;
  }

  public async listCaptures(visitId: string, options: CapturePageOptions): Promise<CapturePage<AdminCapture> | undefined> {
    if (!isId(visitId)) return undefined;
    if ((await this.#get(captureVisitKey(visitId))) === undefined) return undefined;
    const after = options.cursor === undefined ? undefined : decodeCursor(options.cursor, isId);
    // Bags in key order, each with its photos; one more bag than the page tells whether a next page exists.
    const all = (await this.#readVisit(visitId, after, options.limit + 1)).bags;
    const page = all.slice(0, options.limit);
    const now = this.#now().getTime();
    const items = page.map((entry) => this.#captureOf(entry, now));
    const last = page.at(-1);
    return all.length > options.limit && last !== undefined ? { items, nextCursor: encodeCursor(last.bag.capture_id) } : { items };
  }

  /** Uploaded, a photo the analysis removed (its item stays, so a bag never lists more than 6), or a pending target inside its window: the photos that hold a place under the cap. */
  #live(photo: Photo): boolean {
    return photo.state === 'uploaded' || photo.state === 'person_removed' || (photo.state === 'pending' && this.#now().getTime() - photo.issued_at_ms < PENDING_PHOTO_MS);
  }

  #captureOf(entry: BagRead, now: number): AdminCapture {
    // A pending target older than the window is no photo yet; it is hidden, not counted and not listed.
    const photos = entry.photos.filter((photo) => photo.state !== 'pending' || now - photo.issued_at_ms < PENDING_PHOTO_MS);
    // The cap keeps the live ones to 6; more than 6 shown photos is a corrupt bag, never silently cut.
    if (photos.length > PHOTOS_PER_BAG) throw new CorruptItemError('a bag holds more photos than the cap');
    return {
      capture_id: entry.bag.capture_id,
      state: entry.bag.state,
      created_at: entry.bag.created_at,
      ...(entry.bag.ean === undefined ? {} : { ean: entry.bag.ean }),
      photos: photos.map((photo) => photoOf(photo)),
    };
  }

  public async setEan(captureId: string, ean: string): Promise<boolean> {
    if (!isId(captureId)) return false;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return false;
      const { read } = found;
      if (await this.#commitBag(read, { ...read.bagItem, ean }, [])) return true;
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  // ---- photos ----

  public async issuePhoto<T>(captureId: string, request: PhotoRequest, target: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueOutcome<T>> {
    if (!isId(captureId) || (request.photoId !== undefined && !isId(request.photoId))) return { kind: 'not_found' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return { kind: 'not_found' };
      const { read, visitId } = found;
      const issuedAt = this.#now();
      const nowMs = issuedAt.getTime();
      const existing = request.photoId === undefined ? undefined : read.photos.find((photo) => photo.photo_id === request.photoId);
      if (request.photoId !== undefined) {
        if (existing === undefined) return { kind: 'not_found' };
        if (existing.state !== 'pending') return { kind: 'refused' };
      }
      // A bag at the item bound makes room by deleting its stale pending targets (older than the window, never completed);
      // a photo id retried before that still works, and one retried after it is 404 and asks for a new photo.
      const stale =
        request.photoId === undefined && read.photos.length >= MAX_PHOTO_ITEMS_PER_BAG
          ? read.photos.filter((photo) => photo.state === 'pending' && nowMs - photo.issued_at_ms >= PENDING_PHOTO_MS)
          : [];
      if (request.photoId === undefined && read.photos.length - stale.length >= MAX_PHOTO_ITEMS_PER_BAG) return { kind: 'refused' };
      // The same photo's own pending target is replaced, so it never counts against itself.
      const live = read.photos.filter((photo) => photo.photo_id !== request.photoId && this.#live(photo));
      if (live.length >= PHOTOS_PER_BAG) return { kind: 'refused' };
      const photoId = request.photoId ?? newUlid(nowMs);
      const value = await target(photoId, issuedAt);
      if (value === undefined) return { kind: 'unavailable' };
      const angle = request.angle ?? existing?.angle;
      const key = capturePhotoKey(visitId, captureId, photoId);
      const item = {
        ...key,
        type: ITEM_TYPE.photo,
        photo_id: photoId,
        state: 'pending',
        ...(angle === undefined ? {} : { angle }),
        issued_at_ms: nowMs,
        expires_at: Number(read.bagItem.expires_at ?? Math.floor(nowMs / 1000) + CAPTURE_TTL_SECONDS),
      };
      const put =
        existing === undefined
          ? { Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }
          : { Put: { TableName: this.#table, Item: item, ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':pending': 'pending' } } };
      const clear = stale.map((photo) => ({
        Delete: { TableName: this.#table, Key: capturePhotoKey(visitId, captureId, photo.photo_id), ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':pending': 'pending' } },
      }));
      if (await this.#commitBag(read, { ...read.bagItem }, [put, ...clear])) return { kind: 'ok', visitId, photoId, value };
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  public async findPhoto(captureId: string, photoId: string): Promise<FoundPhoto> {
    if (!isId(captureId) || !isId(photoId)) return { kind: 'no_capture' };
    const found = await this.#readBag(captureId);
    if (found === undefined) return { kind: 'no_capture' };
    const photo = found.read.photos.find((entry) => entry.photo_id === photoId);
    return photo === undefined ? { kind: 'no_photo', visitId: found.visitId } : { kind: 'found', visitId: found.visitId, photo: photoOf(photo) };
  }

  public async markUploaded(captureId: string, photoId: string): Promise<CompleteOutcome> {
    if (!isId(captureId) || !isId(photoId)) return { kind: 'gone' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return { kind: 'gone' };
      const { read } = found;
      const photo = read.photos.find((entry) => entry.photo_id === photoId);
      if (photo === undefined) return { kind: 'gone' };
      // A second completion: nothing changes and the answer is the same.
      if (photo.state === 'uploaded') return { kind: 'ok', photo: photoOf(photo) };
      if (photo.state !== 'pending') return { kind: 'gone' };
      // A target past its window no longer holds a place: it may only be completed if a place is free now.
      if (this.#now().getTime() - photo.issued_at_ms >= PENDING_PHOTO_MS) {
        const others = read.photos.filter((entry) => entry.photo_id !== photoId && this.#live(entry)).length;
        if (others >= PHOTOS_PER_BAG) return { kind: 'full' };
      }
      const uploaded = { ...photo, state: 'uploaded' };
      const put = { Put: { TableName: this.#table, Item: uploaded, ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':pending': 'pending' } } };
      const bagState = read.bag.state === 'empty' ? 'uploaded' : read.bag.state;
      if (await this.#commitBag(read, { ...read.bagItem, state: bagState }, [put])) return { kind: 'ok', photo: photoOf({ ...photo, state: 'uploaded' }) };
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  public async removePhoto(captureId: string, photoId: string): Promise<void> {
    if (!isId(captureId) || !isId(photoId)) return;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return;
      const { read, visitId } = found;
      if (!read.photos.some((photo) => photo.photo_id === photoId)) return;
      const remaining = read.photos.filter((photo) => photo.photo_id !== photoId);
      // An uploaded bag with no uploaded photo left is empty; analysed and failed bags keep their state.
      const bagState = read.bag.state === 'uploaded' && !remaining.some((photo) => photo.state === 'uploaded') ? 'empty' : read.bag.state;
      const del = { Delete: { TableName: this.#table, Key: capturePhotoKey(visitId, captureId, photoId), ConditionExpression: 'attribute_exists(pk)' } };
      if (await this.#commitBag(read, { ...read.bagItem, state: bagState }, [del])) return;
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  // ---- the analysis (M11-T6) ----

  public async readCapture(captureId: string): Promise<CaptureRead> {
    if (!isId(captureId)) return { kind: 'not_found' };
    const found = await this.#readBag(captureId);
    if (found === undefined) return { kind: 'not_found' };
    const photos = found.read.photos
      .filter((photo) => photo.state !== 'pending')
      .map((photo) => ({ photoId: photo.photo_id, state: photo.state }))
      .sort((a, b) => (a.photoId < b.photoId ? -1 : a.photoId > b.photoId ? 1 : 0));
    return { kind: 'found', visitId: found.visitId, state: found.read.bag.state, ...(found.read.bag.ean === undefined ? {} : { ean: found.read.bag.ean }), photos };
  }

  public async markPersonRemoved(captureId: string, photoId: string): Promise<boolean> {
    if (!isId(captureId) || !isId(photoId)) return false;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return false;
      const { read } = found;
      const photo = read.photos.find((entry) => entry.photo_id === photoId);
      if (photo === undefined) return false;
      if (photo.state === 'person_removed') return true;
      if (photo.state !== 'uploaded') return false;
      const remaining = read.photos.filter((entry) => entry.photo_id !== photoId && entry.state === 'uploaded');
      const bagState = read.bag.state === 'uploaded' && remaining.length === 0 ? 'empty' : read.bag.state;
      const put = { Put: { TableName: this.#table, Item: { ...photo, state: 'person_removed' }, ConditionExpression: '#state = :uploaded', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':uploaded': 'uploaded' } } };
      if (await this.#commitBag(read, { ...read.bagItem, state: bagState }, [put])) return true;
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  public async markAnalysed(captureId: string): Promise<boolean> {
    if (!isId(captureId)) return false;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return false;
      const { read } = found;
      if (read.bag.state === 'analysed') return true;
      if (read.bag.state !== 'uploaded') return false;
      if (await this.#commitBag(read, { ...read.bagItem, state: 'analysed' }, [])) return true;
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  // ---- deleting a bag ----

  public async findCapture(captureId: string): Promise<CaptureFound> {
    if (!isId(captureId)) return { kind: 'not_found' };
    const found = await this.#readBag(captureId);
    return found === undefined ? { kind: 'not_found' } : { kind: 'found', visitId: found.visitId, photoIds: found.read.photos.map((photo) => photo.photo_id) };
  }

  public async removeCapture(operator: string, captureId: string): Promise<RemoveCaptureOutcome> {
    if (!isId(captureId)) return { kind: 'not_found' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.#readBag(captureId);
      if (found === undefined) return { kind: 'not_found' };
      const { read, visitId } = found;
      const at = this.#now();
      const audit = AuditRecordSchema.parse({
        audit_id: newUlid(at.getTime()),
        at: at.toISOString(),
        actor: 'operator',
        process_id: 'capture',
        subject_kind: 'capture',
        subject_id: captureId,
        mode: 'decided',
        decision_id: 'capture_deleted',
        reason_id: 'none',
        version: NO_RULE_VERSION,
        // Real photos only: a pending target never held an upload.
        counts: { applied: read.photos.filter((photo) => photo.state !== 'pending').length },
        operator_id: operator,
      });
      const items = [
        { Delete: { TableName: this.#table, Key: captureBagKey(visitId, captureId), ConditionExpression: '#rev = :rev', ExpressionAttributeNames: { '#rev': 'rev' }, ExpressionAttributeValues: { ':rev': read.bag.rev } } },
        { Delete: { TableName: this.#table, Key: capturePointerKey(captureId) } },
        ...read.photos.map((photo) => ({ Delete: { TableName: this.#table, Key: capturePhotoKey(visitId, captureId, photo.photo_id) } })),
        ...auditItemsOf(audit).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } })),
      ];
      try {
        await this.#client.send(new TransactWriteCommand({ TransactItems: items }));
        return { kind: 'ok', auditId: audit.audit_id, visitId, photoIds: read.photos.map((photo) => photo.photo_id) };
      } catch (error) {
        if (!isCancelledByCondition(error)) throw error;
      }
    }
    throw new WriteConflictError('the bag kept changing during the write');
  }

  // ---- reads and writes ----

  async #get(key: { pk: string; sk: string }): Promise<Item | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item;
  }

  /** The bag of `captureId` with its photos, and its visit's id; undefined if the pointer or the bag is missing. */
  async #readBag(captureId: string): Promise<{ read: BagRead; visitId: string } | undefined> {
    const pointer = await this.#get(capturePointerKey(captureId));
    if (pointer === undefined) return undefined;
    const { visit_id: visitId } = parseItem(PointerItem, pointer, 'capture pointer');
    const rows = await this.#queryAll({ pk: captureVisitPartition(visitId), prefix: `CAP#${captureId}` });
    const bagRow = rows.find((row) => row.type === ITEM_TYPE.bag);
    if (bagRow === undefined) return undefined;
    const photos = rows.filter((row) => row.type === ITEM_TYPE.photo && String(row.sk).startsWith(capturePhotoPrefix(captureId))).map((row) => parseItem(PhotoItem, row, 'capture photo'));
    return { read: { bag: parseItem(BagItem, bagRow, 'capture'), bagItem: bagRow, photos }, visitId };
  }

  /** A visit's bags in key order, each with its photos; from after `after` (a bag id), at most `maxBags` of them. */
  async #readVisit(visitId: string, after?: string, maxBags = Number.MAX_SAFE_INTEGER): Promise<{ bags: BagRead[] }> {
    const rows = await this.#queryAll({ pk: captureVisitPartition(visitId), prefix: 'CAP#', ...(after === undefined ? {} : { after }) }, maxBags);
    const bags: BagRead[] = [];
    for (const row of rows) {
      if (row.type === ITEM_TYPE.bag) {
        bags.push({ bag: parseItem(BagItem, row, 'capture'), bagItem: row, photos: [] });
      } else if (row.type === ITEM_TYPE.photo) {
        const current = bags.at(-1);
        if (current === undefined || !String(row.sk).startsWith(capturePhotoPrefix(current.bag.capture_id))) throw new CorruptItemError('a capture photo has no bag');
        (current.photos as Photo[]).push(parseItem(PhotoItem, row, 'capture photo'));
      } else {
        throw new CorruptItemError('an unknown item in a visit');
      }
    }
    return { bags };
  }

  /** Every item of `pk` whose sort key starts with `prefix` (after the bag `after`), all pages; stops once `maxBags` bags and the first item of the next one are read. */
  async #queryAll(range: { pk: string; prefix: string; after?: string }, maxBags = Number.MAX_SAFE_INTEGER): Promise<Item[]> {
    const rows: Item[] = [];
    let bags = 0;
    let start: Record<string, unknown> | undefined;
    for (;;) {
      const names: Record<string, string> = { '#pk': 'pk', '#sk': 'sk' };
      const values: Record<string, unknown> = { ':pk': range.pk };
      let condition = '#pk = :pk AND begins_with(#sk, :prefix)';
      if (range.after === undefined) {
        values[':prefix'] = range.prefix;
      } else {
        // Everything after the last photo of bag `after`: `~` sorts after every id character.
        condition = '#pk = :pk AND #sk BETWEEN :from AND :to';
        values[':from'] = `CAP#${range.after}#~`;
        values[':to'] = 'CAP#~';
      }
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          KeyConditionExpression: condition,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ConsistentRead: true,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      );
      for (const row of result.Items ?? []) {
        if (row.type === ITEM_TYPE.bag) {
          bags += 1;
          if (bags > maxBags) return rows;
        }
        rows.push(row);
      }
      start = result.LastEvaluatedKey;
      if (start === undefined) return rows;
    }
  }

  /** The transaction of one bag change: the bag put with rev + 1 on its read revision, and `others`. False if the bag changed since the read. */
  async #commitBag(read: BagRead, bagItem: Item, others: Item[]): Promise<boolean> {
    const bag = {
      TableName: this.#table,
      Item: { ...bagItem, rev: read.bag.rev + 1 },
      ConditionExpression: '#rev = :rev',
      ExpressionAttributeNames: { '#rev': 'rev' },
      ExpressionAttributeValues: { ':rev': read.bag.rev },
    };
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: [{ Put: bag }, ...others] as never }));
      return true;
    } catch (error) {
      if (isCancelledByCondition(error)) return false;
      throw error;
    }
  }

  async #commit(items: readonly Item[]): Promise<void> {
    await this.#client.send(new TransactWriteCommand({ TransactItems: items as never }));
  }
}

function photoOf(photo: Photo): AdminCapturePhoto {
  return { photo_id: photo.photo_id, ...(photo.angle === undefined ? {} : { angle: photo.angle }), state: photo.state };
}
