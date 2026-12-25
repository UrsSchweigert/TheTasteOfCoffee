// The package photo of a curated entry (M8-T42; ADR 0118 point 13): the upload target, `complete` (check, strip, store under
// catalogue/, set in the draft), what the app reads only after publish, removal, who may call. The real routers,
// repositories and stores on the in-memory table and the versioned bucket fake. Nothing reaches AWS.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createCuratedPhotoApi, isCuratedPhotoRequest } from '../../src/admin/curated-photo-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { s3CapturePhotoStore } from '../../src/images/capture-photo-store.ts';
import { s3CuratedPhotoStore } from '../../src/images/curated-photo-store.ts';
import type { CuratedPhotoStore } from '../../src/images/curated-photo-store.ts';
import { s3TutorialPhotoStore } from '../../src/images/tutorial-photo-store.ts';
import { AdminWriteRepository } from '../../src/repository/admin-write-repository.ts';
import { CuratedPhotoRepository, CURATED_UPLOAD_TTL_SECONDS } from '../../src/repository/curated-photo-repository.ts';
import { TutorialStore } from '../../src/repository/tutorial-store.ts';
import { seedOf } from '../../src/tutorials/reference.ts';
import { APP1_EXIF, APP1_XMP, COM, DHT, DQT, EOI, SOI, jpegWithMetadata, sof, sos } from '../images/jpeg-fixtures.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { BEAN_A, MAKER_X, beanDoc, makerDoc } from '../repository/curated-support.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { fakePresign, PHOTO_BUCKET } from './capture-support.ts';
import { adminEvent, ALICE, APP_CLIENT, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';

const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;
const UNKNOWN = '01JEA00000000000000000000Z';
const MIB = 1024 * 1024;
const FORBIDDEN = ['GPSLatitude', 'CAM-SECRET', 'XMP-AUTHOR', 'COMMENT-SECRET', 'Exif', 'ICC_PROFILE'];
const entry = { maker_id: MAKER_X, name: 'Ethiopia Guji', vocabulary_version: 2, attributes: { process: 'natural', roast_level: 'light' } } as const;

type Claims = Record<string, string | number | boolean | string[]> | undefined;
type Json = Record<string, unknown>;

/** A JPEG of this size in pixels, carrying metadata. */
const jpegOfSize = (width: number, height: number): Uint8Array => Uint8Array.from([...SOI, ...APP1_EXIF, ...APP1_XMP, ...COM, ...DQT, ...sof({ width, height }), ...DHT, ...sos(), ...EOI]);

/** A JPEG with metadata whose stripped copy is exactly `bytes` long. */
function jpegStrippedTo(bytes: number): Uint8Array {
  const bare = [...SOI, ...DQT, ...sof(), ...DHT, ...sos(3, []), ...EOI].length;
  const head = Uint8Array.from([...SOI, ...APP1_EXIF, ...DQT, ...sof(), ...DHT, ...sos(3, [])]);
  const result = new Uint8Array(head.length + (bytes - bare) + 2);
  result.set(head);
  result.fill(0x12, head.length, result.length - 2);
  result.set(EOI, result.length - 2);
  return result;
}

interface World {
  readonly table: CuratedTable;
  readonly bucket: VersionedBucket;
  readonly logs: LogEntry[];
  call(path: string, body: unknown, ...claims: [] | [Claims]): Promise<ApiResult>;
  json(result: ApiResult): Json;
  /** Dry run, then the confirmed write. */
  save(path: string, body: Json): Promise<Json>;
  draft(): Promise<string>;
  target(beanId: string, body?: Json): Promise<string>;
  upload(photoId: string, bytes: Uint8Array): void;
  complete(beanId: string, photoId: string, revision: number): Promise<ApiResult>;
  publish(beanId: string, revision: number): Promise<void>;
  entryOf(beanId: string): Json;
  catalogue(): string[];
  audit(): Json[];
  uploadItem(photoId: string): Json | undefined;
}

function world(options: { photos?: boolean; operatorClientId?: string } = {}): World {
  const table = new CuratedTable();
  const bucket = new VersionedBucket(PHOTO_BUCKET);
  const logs: LogEntry[] = [];
  const clock = { now: NOW.getTime() };
  const now = (): Date => new Date((clock.now += 1000));
  const photos: CuratedPhotoStore | undefined = options.photos === false ? undefined : s3CuratedPhotoStore(bucket.client, PHOTO_BUCKET, { presign: fakePresign });
  const operatorClientId = options.operatorClientId ?? OPERATOR_CLIENT;
  const log = (line: LogEntry): void => void logs.push(line);
  const writes = createAdminWriteApi({ store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now }), operatorClientId, log });
  const uploads = createCuratedPhotoApi({ records: new CuratedPhotoRepository({ client: table.client, tableName: TABLE, now }), photos, operatorClientId, log });
  const eventFor = (path: string, body: unknown, claims: Claims): APIGatewayProxyEventV2WithJWTAuthorizer =>
    ({
      ...adminEvent(path, '', claims, 'POST'),
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
  const json = (result: ApiResult): Json => JSON.parse(result.body ?? '{}') as Json;
  table.put(makerDoc(MAKER_X, 'Maker One'));
  const w: World = {
    table,
    bucket,
    logs,
    json,
    call: (path, body, ...claims) => {
      const event = eventFor(path, body, claims.length === 0 ? OPERATOR_CLAIMS : claims[0]);
      // As the admin write Lambda dispatches.
      return isCuratedPhotoRequest(event) ? uploads(event) : writes(event);
    },
    save: async (path, body) => {
      const dry = await w.call(`${path}/dry_run`, body);
      expect(dry.statusCode, JSON.stringify(logs.at(-1))).toBe(200);
      const result = await w.call(path, { ...body, confirmation_id: json(dry).confirmation_id });
      expect(result.statusCode, JSON.stringify(logs.at(-1))).toBe(200);
      return json(result);
    },
    draft: async () => String((await w.save('/admin/curated_entries', { ...entry })).created_id),
    target: async (beanId, body = {}) => {
      const result = await w.call(`/admin/curated_entries/${beanId}/photos`, body);
      expect(result.statusCode, JSON.stringify(logs.at(-1))).toBe(201);
      return String(json(result).photo_id);
    },
    upload: (photoId, bytes) => {
      bucket.put(`uploads/operator/${photoId}.jpg`, Buffer.from(bytes).toString('latin1'));
    },
    complete: (beanId, photoId, revision) => w.call(`/admin/curated_entries/${beanId}/photos/${photoId}/complete`, { expected_revision: revision }),
    publish: async (beanId, revision) => {
      await w.save('/admin/curated_publications', { bean_id: beanId, publish: true, expected_revision: revision, reason_id: 'owner_decision' });
    },
    entryOf: (beanId) => table.get('CURATED_ENTRIES', beanId) ?? {},
    catalogue: () => bucket.keys().filter((key) => key.startsWith('catalogue/')),
    audit: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#') && item.decision_id === 'curated_picture_uploaded'),
    uploadItem: (photoId) => table.get(`CURATED_UPLOAD#${photoId}`, 'META'),
  };
  return w;
}

/** A draft with one completed photo: revision 2. */
async function withPicture(w: World): Promise<{ beanId: string; photoId: string; imageId: string }> {
  const beanId = await w.draft();
  const photoId = await w.target(beanId);
  w.upload(photoId, jpegWithMetadata());
  const result = await w.complete(beanId, photoId, 1);
  expect(result.statusCode).toBe(200);
  return { beanId, photoId, imageId: String(w.json(result).image_id) };
}

const published = (w: World, beanId: string): Json => (w.table.get(`BEAN#${beanId}`, 'META')?.curated ?? {}) as Json;

describe('the upload target (POST /admin/curated_entries/{entry_id}/photos)', () => {
  it('is a presigned POST for the exact staging key with a new id, remembers the entry and changes nothing else', async () => {
    const w = world();
    const beanId = await w.draft();
    const before = w.entryOf(beanId);
    const result = await w.call(`/admin/curated_entries/${beanId}/photos`, {});
    expect(result.statusCode).toBe(201);
    const body = w.json(result) as { photo_id: string; upload: { fields: Record<string, string> }; max_bytes: number };
    expect(body.upload.fields).toMatchObject({ key: `uploads/operator/${body.photo_id}.jpg`, content_type: 'image/jpeg', bucket: PHOTO_BUCKET });
    expect(body.max_bytes).toBe(8 * MIB);
    const item = w.uploadItem(body.photo_id);
    expect(item).toMatchObject({ bean_id: beanId, state: 'pending' });
    expect(item?.expires_at).toBeGreaterThanOrEqual(Math.floor(NOW.getTime() / 1000) + CURATED_UPLOAD_TTL_SECONDS);
    expect(JSON.stringify(item)).not.toContain(OPERATOR_SUB);
    expect(w.entryOf(beanId)).toEqual(before);
    expect(w.bucket.keys()).toEqual([]);
    // A retry gets a new target for the same id.
    const retry = await w.call(`/admin/curated_entries/${beanId}/photos`, { photo_id: body.photo_id });
    expect([retry.statusCode, w.json(retry).photo_id]).toEqual([201, body.photo_id]);
    expect(await w.target(beanId)).not.toBe(body.photo_id);
  });

  it('is 404 without a saved draft (a plain bean, a CoffeeDB coffee, an unknown id), 409 for a completed id, 400 for a bad input', async () => {
    const w = world();
    w.table.put(beanDoc(BEAN_A, { catalogueCoffee: 'x' }));
    expect((await w.call(`/admin/curated_entries/${BEAN_A}/photos`, {})).statusCode).toBe(404);
    expect((await w.call(`/admin/curated_entries/${UNKNOWN}/photos`, {})).statusCode).toBe(404);
    const done = await withPicture(w);
    expect((await w.call(`/admin/curated_entries/${done.beanId}/photos`, { photo_id: done.photoId })).statusCode).toBe(409);
    expect((await w.call(`/admin/curated_entries/${done.beanId}/photos`, { photo_id: 'x' })).statusCode).toBe(400);
    expect((await w.call(`/admin/curated_entries/${done.beanId}/photos`, { extra: 1 })).statusCode).toBe(400);
    expect((await w.call(`/admin/curated_entries/nope/photos`, {})).statusCode).toBe(400);
    expect((await w.call(`/admin/curated_entries/${done.beanId}/photos`, undefined)).statusCode).toBe(400);
  });
});

describe('complete', () => {
  it('writes only the stripped copy (no GPS) under catalogue/<new id>, sets it in the draft, raises the revision by one and audits it', async () => {
    const w = world();
    const beanId = await w.draft();
    const photoId = await w.target(beanId);
    const raw = jpegWithMetadata();
    expect(Buffer.from(raw).toString('latin1')).toContain('GPSLatitude');
    w.upload(photoId, raw);
    const result = await w.complete(beanId, photoId, 1);
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { image_id: string; revision: number };
    expect(body.image_id).not.toBe(photoId);
    expect(body.revision).toBe(2);
    expect(body).toEqual(expect.objectContaining({ bean_id: beanId, name: 'Ethiopia Guji' }));
    expect(w.entryOf(beanId)).toMatchObject({ imageId: body.image_id, revision: 2 });
    expect(w.catalogue()).toEqual([`catalogue/${body.image_id}.jpg`]);
    const stored = w.bucket.objects.get(`catalogue/${body.image_id}.jpg`) ?? [];
    expect(stored).toHaveLength(1);
    for (const word of FORBIDDEN) expect(stored[0]?.body, word).not.toContain(word);
    expect(w.bucket.sent.filter((command) => command.name === 'DeleteObject')).toEqual([]);
    expect(w.uploadItem(photoId)).toMatchObject({ state: 'complete', image_id: body.image_id });
    expect(w.uploadItem(photoId)).not.toHaveProperty('expires_at');
    expect(w.audit()).toEqual([expect.objectContaining({ subject_kind: 'bean', subject_id: beanId, operator_id: OPERATOR_SUB, reason_id: 'owner_decision' })]);
    expect(JSON.stringify(w.logs)).not.toContain(photoId);
    expect(JSON.stringify(w.logs)).not.toContain(beanId);
  });

  it('accepts 1600 pixels and 1 MiB after stripping, and refuses 1601 pixels and one byte more', async () => {
    for (const bytes of [jpegOfSize(1600, 10), jpegOfSize(10, 1600), jpegStrippedTo(MIB)]) {
      const w = world();
      const beanId = await w.draft();
      const photoId = await w.target(beanId);
      w.upload(photoId, bytes);
      const result = await w.complete(beanId, photoId, 1);
      expect(result.statusCode, JSON.stringify(w.logs.at(-1))).toBe(200);
    }
    const refused: [Uint8Array, string][] = [
      [jpegOfSize(1601, 10), 'UploadTooBig'],
      [jpegOfSize(10, 1601), 'UploadTooBig'],
      [jpegStrippedTo(MIB + 1), 'UploadTooLarge'],
      [new Uint8Array(8 * MIB + 1), 'UploadTooLarge'],
      [new TextEncoder().encode('<html>not a picture</html>'), 'UploadNotJpeg'],
      [Uint8Array.of(0x89, 0x50, 0x4e, 0x47), 'UploadNotJpeg'],
    ];
    for (const [bytes, error] of refused) {
      const w = world();
      const beanId = await w.draft();
      const photoId = await w.target(beanId);
      w.upload(photoId, bytes);
      const before = w.entryOf(beanId);
      const result = await w.complete(beanId, photoId, 1);
      expect([result.statusCode, w.logs.at(-1)?.error]).toEqual([409, error]);
      expect(result.body).toBeUndefined();
      expect(w.catalogue()).toEqual([]);
      expect(w.entryOf(beanId)).toEqual(before);
      expect(w.uploadItem(photoId)).toMatchObject({ state: 'pending' });
      expect(w.audit()).toEqual([]);
    }
  });

  it('refuses a missing upload and a stale revision, storing nothing', async () => {
    const w = world();
    const beanId = await w.draft();
    const photoId = await w.target(beanId);
    const before = w.entryOf(beanId);
    expect([(await w.complete(beanId, photoId, 1)).statusCode, w.logs.at(-1)?.error]).toEqual([409, 'UploadMissing']);
    w.upload(photoId, jpegWithMetadata());
    expect([(await w.complete(beanId, photoId, 2)).statusCode, w.logs.at(-1)?.error]).toEqual([409, 'RevisionStale']);
    expect(w.catalogue()).toEqual([]);
    expect(w.entryOf(beanId)).toEqual(before);
    expect(w.audit()).toEqual([]);
  });

  it('a draft that moves between the check and the write is 409: the entry, the record and the audit log stay as the other write left them', async () => {
    const w = world();
    const beanId = await w.draft();
    const photoId = await w.target(beanId);
    w.upload(photoId, jpegWithMetadata());
    w.table.beforeTransaction = () => {
      w.table.put({ ...w.entryOf(beanId), revision: 2 });
    };
    expect((await w.complete(beanId, photoId, 1)).statusCode).toBe(409);
    expect(w.entryOf(beanId)).not.toHaveProperty('imageId');
    expect(w.uploadItem(photoId)).toMatchObject({ state: 'pending' });
    expect(w.audit()).toEqual([]);
  });

  it('is 404 for a photo id not issued for this entry at both routes: another entry, a capture, a tutorial, an unknown id', async () => {
    const w = world();
    const first = await w.draft();
    const second = await w.draft();
    const other = await w.target(first);
    const capture = s3CapturePhotoStore(w.bucket.client, PHOTO_BUCKET, { presign: fakePresign });
    const tutorials = new TutorialStore({ client: w.table.client, tableName: TABLE, now: () => NOW });
    const tutorialPhotos = s3TutorialPhotoStore(w.bucket.client, PHOTO_BUCKET, { presign: fakePresign });
    if (capture === undefined || tutorialPhotos === undefined) throw new Error('bucket');
    const captureId = '01JED00000000000000000000A';
    await capture.presignUpload(captureId, NOW);
    w.table.put({ pk: `CAPTURE_PHOTO#${captureId}`, sk: 'META', photo_id: captureId });
    const tutorial = await tutorials.issueUpload('v60', { stepId: seedOf('v60')[0]?.stepId }, (id, at) => tutorialPhotos.presignUpload(id, at));
    if (tutorial.kind !== 'ok') throw new Error('tutorial target');
    for (const photoId of [other, captureId, tutorial.photoId, UNKNOWN]) {
      w.upload(photoId, jpegWithMetadata());
      expect((await w.call(`/admin/curated_entries/${second}/photos`, { photo_id: photoId })).statusCode, photoId).toBe(404);
      expect((await w.complete(second, photoId, 1)).statusCode, photoId).toBe(404);
    }
    expect((await w.complete(UNKNOWN, other, 1)).statusCode).toBe(404);
    expect(w.catalogue()).toEqual([]);
    expect(w.entryOf(second)).not.toHaveProperty('imageId');
    expect(w.audit()).toEqual([]);
  });

  it('a repeat changes nothing and answers the entry as it is, also after the picture was removed or replaced', async () => {
    const w = world();
    const { beanId, photoId, imageId } = await withPicture(w);
    const repeat = await w.complete(beanId, photoId, 99);
    expect([repeat.statusCode, w.json(repeat).image_id, w.json(repeat).revision]).toEqual([200, imageId, 2]);
    expect(w.catalogue()).toHaveLength(1);
    expect(w.audit()).toHaveLength(1);

    const next = await w.target(beanId);
    w.upload(next, jpegWithMetadata());
    const replaced = w.json(await w.complete(beanId, next, 2));
    expect(replaced.image_id).not.toBe(imageId);
    expect(w.json(await w.complete(beanId, photoId, 1))).toEqual(replaced);

    await w.save('/admin/curated_entries', { ...entry, bean_id: beanId, expected_revision: 3, remove_picture: true });
    const after = await w.complete(beanId, photoId, 1);
    expect(after.statusCode).toBe(200);
    expect(w.json(after)).not.toHaveProperty('image_id');
    expect(w.entryOf(beanId)).not.toHaveProperty('imageId');
    expect(w.catalogue()).toHaveLength(2);
    expect(w.audit()).toHaveLength(2);
  });

  it('changes the published picture only on publish; remove_picture then publish removes it', async () => {
    const w = world();
    const { beanId, imageId } = await withPicture(w);
    expect(published(w, beanId)).not.toHaveProperty('imageId');
    await w.publish(beanId, 2);
    expect(published(w, beanId)).toMatchObject({ imageId });

    const current = w.entryOf(beanId).revision as number;
    const next = await w.target(beanId);
    w.upload(next, jpegWithMetadata());
    const replaced = w.json(await w.complete(beanId, next, current)) as { image_id: string; revision: number };
    expect(published(w, beanId)).toMatchObject({ imageId });
    await w.publish(beanId, replaced.revision);
    expect(published(w, beanId)).toMatchObject({ imageId: replaced.image_id });

    await w.save('/admin/curated_entries', { ...entry, bean_id: beanId, expected_revision: w.entryOf(beanId).revision, remove_picture: true });
    expect(published(w, beanId)).toMatchObject({ imageId: replaced.image_id });
    await w.publish(beanId, w.entryOf(beanId).revision as number);
    expect(published(w, beanId)).not.toHaveProperty('imageId');
  });

  it('writes nothing when the copy cannot be stored (500)', async () => {
    const w = world();
    const beanId = await w.draft();
    const photoId = await w.target(beanId);
    w.upload(photoId, jpegWithMetadata());
    w.bucket.failWith = (command) => (command.name === 'PutObject' ? new Error('no') : undefined);
    const before = w.entryOf(beanId);
    expect((await w.complete(beanId, photoId, 1)).statusCode).toBe(500);
    expect(w.entryOf(beanId)).toEqual(before);
    expect(w.uploadItem(photoId)).toMatchObject({ state: 'pending' });
    expect(w.audit()).toEqual([]);
  });

  it('takes expected_revision only', async () => {
    const w = world();
    const beanId = await w.draft();
    const photoId = await w.target(beanId);
    const path = `/admin/curated_entries/${beanId}/photos/${photoId}/complete`;
    for (const body of [undefined, {}, { expected_revision: 0 }, { expected_revision: '1' }, { expected_revision: 1, image_id: UNKNOWN }]) {
      expect((await w.call(path, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await w.call(`/admin/curated_entries/${beanId}/photos/x/complete`, { expected_revision: 1 })).statusCode).toBe(400);
  });
});

describe('who may call', () => {
  it('is 403 for an app token, no token and an unset client id, and reads or writes nothing', async () => {
    for (const [claims, clientId] of [[APP_CLAIMS, OPERATOR_CLIENT], [undefined, OPERATOR_CLIENT], [OPERATOR_CLAIMS, '']] as const) {
      const w = world({ operatorClientId: clientId });
      for (const path of [`/admin/curated_entries/${BEAN_A}/photos`, `/admin/curated_entries/${BEAN_A}/photos/${UNKNOWN}/complete`]) {
        expect((await w.call(path, { expected_revision: 1 }, claims)).statusCode).toBe(403);
      }
      expect(w.bucket.sent).toEqual([]);
      expect(w.table.items.size).toBe(1);
    }
  });

  it('is 500 without the bucket', async () => {
    const w = world({ photos: false });
    expect((await w.call(`/admin/curated_entries/${BEAN_A}/photos`, {})).statusCode).toBe(500);
    expect(w.logs.at(-1)).toMatchObject({ status: 500, error: 'PhotoBucketNotConfigured' });
  });

  it('has no store for a bucket that is not one of this project', () => {
    const w = world();
    expect(s3CuratedPhotoStore(w.bucket.client, 'someone-elses-bucket')).toBeUndefined();
  });
});
