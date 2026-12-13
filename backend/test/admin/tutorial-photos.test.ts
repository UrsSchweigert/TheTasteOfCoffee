// The admin tutorial photo routes (M10-T16; ADR 0092 point 5): the upload target, `complete` (check, strip, store under
// tutorial/, set in the draft), unlinking, the operator's read of a draft or published photo, who may call.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { s3TutorialPhotoStore } from '../../src/images/tutorial-photo-store.ts';
import { AdminRepository } from '../../src/repository/admin-repository.ts';
import { hasUploadedTutorialPhoto } from '../../src/repository/tutorial-photo-read.ts';
import { seedOf } from '../../src/tutorials/reference.ts';
import { COM, DHT, DQT, EOI, SOI, APP1_EXIF, APP1_XMP, sof, sos } from '../images/jpeg-fixtures.ts';
import { jpegWithMetadata, minimalJpeg } from '../images/jpeg-fixtures.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { fakePresign, PHOTO_BUCKET } from './capture-support.ts';
import { adminEvent, NOW } from './support.ts';
import { APP_CLAIMS, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE, tutorialWorld } from './tutorial-support.ts';
import type { TutorialWorld } from './tutorial-support.ts';

const STEP = seedOf('v60').find((step) => !step.safety)?.stepId ?? '';
const OTHER_STEP = seedOf('v60').filter((step) => !step.safety)[1]?.stepId ?? '';
const FORBIDDEN = ['GPSLatitude', 'CAM-SECRET', 'XMP-AUTHOR', 'COMMENT-SECRET', 'Exif', 'ICC_PROFILE'];

interface PhotoWorld extends TutorialWorld {
  readonly bucket: VersionedBucket;
  /** Asks for a target and returns the photo id (the answer must be 201). */
  target(method: string, body?: Record<string, unknown>): Promise<string>;
  /** Puts a raw upload where the presigned POST would put it. */
  upload(photoId: string, bytes: Uint8Array): void;
  /** The operator's read route over the same table and bucket. */
  read(path: string, ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]): Promise<ApiResult>;
}

function photoWorld(options: { maxBytes?: number } = {}): PhotoWorld {
  const bucket = new VersionedBucket(PHOTO_BUCKET);
  const photos = s3TutorialPhotoStore(bucket.client, PHOTO_BUCKET, { presign: fakePresign, ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }) });
  if (photos === undefined) throw new Error('the test bucket name is not valid');
  const w = tutorialWorld({ photos });
  const reader = createAdminReadApi({
    store: new AdminRepository({ client: w.table.client, tableName: TABLE, now: () => NOW }),
    operatorClientId: OPERATOR_CLIENT,
    curated: { listMakers: () => Promise.reject(new Error('unused')), listEntries: () => Promise.reject(new Error('unused')), listContributions: () => Promise.reject(new Error('unused')), findPhoto: () => Promise.resolve(undefined), listUnverifiedBeans: () => Promise.reject(new Error('unused')) },
    photos: s3AdminPhotoStore(bucket.client, PHOTO_BUCKET),
    tutorials: { hasUploadedPhoto: (photoId) => hasUploadedTutorialPhoto(w.table.client, TABLE, photoId) },
    now: () => NOW,
  });
  return Object.assign(w, {
    bucket,
    target: async (method: string, body: Record<string, unknown> = {}) => {
      w.advance(1000);
      const result = await w.call('POST', `/admin/tutorials/${method}/photos`, { body });
      if (result.statusCode !== 201) throw new Error(`target: ${String(result.statusCode)}`);
      return String(w.json(result).photo_id);
    },
    upload: (photoId: string, bytes: Uint8Array) => {
      bucket.put(`uploads/operator/${photoId}.jpg`, Buffer.from(bytes).toString('latin1'));
    },
    read: (path: string, ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]) => reader(adminEvent(path, '', claims.length === 0 ? OPERATOR_CLAIMS : claims[0])),
  });
}

const auditItems = (w: TutorialWorld) => [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
const tutorialObjects = (w: PhotoWorld) => [...w.bucket.objects].filter(([key]) => key.startsWith('tutorial/')).flatMap(([key, versions]) => versions.map((version) => ({ key, body: version.body ?? '' })));
const complete = (w: PhotoWorld, method: string, photoId: string) => w.call('POST', `/admin/tutorials/${method}/photos/${photoId}/complete`);

/** A JPEG that is `width` by `height` and carries metadata. */
const jpegOfSize = (width: number, height: number): Uint8Array => Uint8Array.from([...SOI, ...APP1_EXIF, ...APP1_XMP, ...COM, ...DQT, ...sof({ width, height }), ...DHT, ...sos(), ...EOI]);

describe('the upload target', () => {
  it('is a presigned POST for the exact staging key with a new server-generated id, and stores nothing in the bucket', async () => {
    const w = photoWorld();
    const result = await w.call('POST', '/admin/tutorials/v60/photos', { body: { step_id: STEP } });
    expect(result.statusCode).toBe(201);
    const body = w.json(result) as { photo_id: string; upload: { url: string; fields: Record<string, string> }; max_bytes: number; expires_at: string };
    expect(body.photo_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(body.upload.fields).toMatchObject({ key: `uploads/operator/${body.photo_id}.jpg`, content_type: 'image/jpeg', bucket: PHOTO_BUCKET });
    expect(body.max_bytes).toBe(8 * 1024 * 1024);
    expect(w.bucket.keys()).toEqual([]);
    expect(auditItems(w)).toHaveLength(0);
    const second = w.json(await w.call('POST', '/admin/tutorials/v60/photos', { body: { step_id: STEP } }));
    expect(second.photo_id).not.toBe(body.photo_id);
  });

  it('is for the hero when no step is named, and a retry of the same target reuses its id', async () => {
    const w = photoWorld();
    const hero = await w.target('v60');
    expect(await w.store.findUpload('v60', hero)).toEqual({ kind: 'found', target: {}, state: 'pending' });
    const retry = await w.call('POST', '/admin/tutorials/v60/photos', { body: { photo_id: hero } });
    expect(retry.statusCode).toBe(201);
    expect(w.json(retry).photo_id).toBe(hero);
    // The id is the target's: another step, another method, or an id nobody issued is not that target.
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { photo_id: hero, step_id: STEP } })).statusCode).toBe(404);
    expect((await w.call('POST', '/admin/tutorials/chemex/photos', { body: { photo_id: hero } })).statusCode).toBe(404);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { photo_id: '01JABCDEFGHJKMNPQRSTVWXYZ0' } })).statusCode).toBe(404);
  });

  it('is 409 for the id of a photo that is already complete', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    expect((await complete(w, 'v60', id)).statusCode).toBe(200);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { photo_id: id, step_id: STEP } })).statusCode).toBe(409);
  });

  it('is 404 for a method or a step outside the reference file, 400 for a bad body, and 500 without the bucket', async () => {
    const w = photoWorld();
    expect((await w.call('POST', '/admin/tutorials/turkish_coffee/photos', { body: {} })).statusCode).toBe(404);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { step_id: 'invented_step' } })).statusCode).toBe(404);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { step_id: 'Bad Step' } })).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { step_id: STEP, extra: 1 } })).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { body: { photo_id: 'x' } })).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/tutorials/v60/photos', { query: 'a=1', body: {} })).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/tutorials/v60/photos')).statusCode).toBe(400);
    const none = tutorialWorld();
    expect((await none.call('POST', '/admin/tutorials/v60/photos', { body: {} })).statusCode).toBe(500);
    expect(none.logs.at(-1)).toMatchObject({ status: 500, error: 'PhotoBucketNotConfigured' });
    expect(none.table.items.size).toBe(0);
  });
});

describe('complete', () => {
  it('strips every kind of metadata, writes only the stripped copy to tutorial/, and sets the id in the draft only', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    const raw = jpegWithMetadata();
    expect(Buffer.from(raw).toString('latin1')).toContain('GPSLatitude');
    w.upload(id, raw);
    const result = await complete(w, 'v60', id);
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { draft: { steps: { step_id: string; photo_id?: string }[] }; published?: unknown };
    expect(body.draft.steps.find((step) => step.step_id === STEP)?.photo_id).toBe(id);
    expect(body.published).toBeUndefined();
    // Every stored version under tutorial/ is the stripped copy: no GPS, no maker note, no author, no comment, no profile.
    const stored = tutorialObjects(w);
    expect(stored.map((object) => object.key)).toEqual([`tutorial/${id}.jpg`]);
    for (const object of stored) for (const word of FORBIDDEN) expect(object.body, word).not.toContain(word);
    // The raw object is still only in staging; it was never copied.
    expect(w.bucket.keys().sort()).toEqual([`tutorial/${id}.jpg`, `uploads/operator/${id}.jpg`]);
    expect(Buffer.from(w.bucket.objects.get(`uploads/operator/${id}.jpg`)?.[0]?.body ?? '', 'latin1').toString('latin1')).toContain('GPSLatitude');
    expect(auditItems(w).map((item) => item.decision_id)).toEqual(['tutorial_photo_set']);
    expect(JSON.stringify(auditItems(w))).not.toContain(id);
  });

  it('refuses a file that is not a JPEG, one over 2048 pixels a side, one over the size limit and a missing object, writing nothing', async () => {
    const w = photoWorld({ maxBytes: 4096 });
    const notJpeg = await w.target('v60', { step_id: STEP });
    w.upload(notJpeg, new TextEncoder().encode('<html>not a picture</html>'));
    const wide = await w.target('v60', { step_id: STEP });
    w.upload(wide, jpegOfSize(2049, 100));
    const tall = await w.target('v60', { step_id: STEP });
    w.upload(tall, jpegOfSize(100, 2049));
    const big = await w.target('v60', { step_id: STEP });
    w.upload(big, new Uint8Array(5000).fill(0xff));
    const missing = await w.target('v60', { step_id: STEP });
    for (const id of [notJpeg, wide, tall, big, missing]) {
      const result = await complete(w, 'v60', id);
      expect(result.statusCode, id).toBe(409);
      expect(result.body).toBeUndefined();
    }
    expect(w.logs.filter((entry) => entry.status === 409).map((entry) => entry.error)).toEqual(['UploadNotJpeg', 'UploadTooBig', 'UploadTooBig', 'UploadTooLarge', 'UploadMissing']);
    expect(tutorialObjects(w)).toEqual([]);
    expect(w.table.get('TUTORIAL#v60', 'DRAFT')).toBeUndefined();
    expect(auditItems(w)).toHaveLength(0);
    // 2048 on a side is accepted.
    const edge = await w.target('v60', { step_id: STEP });
    w.upload(edge, jpegOfSize(2048, 100));
    expect((await complete(w, 'v60', edge)).statusCode).toBe(200);
  });

  it('is 404 for an id nobody issued, an id issued for another method, and 400 for a bad id, a body or a query', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, minimalJpeg());
    expect((await complete(w, 'v60', '01JABCDEFGHJKMNPQRSTVWXYZ0')).statusCode).toBe(404);
    expect((await complete(w, 'chemex', id)).statusCode).toBe(404);
    expect((await complete(w, 'v60', 'not-an-id')).statusCode).toBe(400);
    expect((await w.call('POST', `/admin/tutorials/v60/photos/${id}/complete`, { body: {} })).statusCode).toBe(400);
    expect((await w.call('POST', `/admin/tutorials/v60/photos/${id}/complete`, { query: 'a=1' })).statusCode).toBe(400);
    expect(tutorialObjects(w)).toEqual([]);
  });

  it('a repeat of complete changes nothing: one audit record, one write to the bucket', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    const first = await complete(w, 'v60', id);
    const writes = w.bucket.sent.filter((sent) => sent.name === 'PutObject').length;
    const again = await complete(w, 'v60', id);
    expect(again.statusCode).toBe(200);
    expect(again.body).toBe(first.body);
    expect(w.bucket.sent.filter((sent) => sent.name === 'PutObject')).toHaveLength(writes);
    expect(auditItems(w)).toHaveLength(1);
  });

  it('a second photo for a step replaces the first only in the draft; the published picture stays until publish', async () => {
    const w = photoWorld();
    const one = await w.target('v60', { step_id: STEP });
    w.upload(one, jpegWithMetadata());
    await complete(w, 'v60', one);
    await w.edit('v60');
    const dry = w.json(await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 0 } }));
    expect(dry.effect).toMatchObject({ photos_changed: 1 });
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 0, confirmation_id: dry.confirmation_id } })).statusCode).toBe(200);
    const two = await w.target('v60', { step_id: STEP });
    w.upload(two, jpegWithMetadata());
    const result = w.json(await complete(w, 'v60', two)) as { draft: { steps: { step_id: string; photo_id?: string }[] }; published: { steps: { step_id: string; photo_id?: string }[] } };
    expect(result.draft.steps.find((step) => step.step_id === STEP)?.photo_id).toBe(two);
    expect(result.published.steps.find((step) => step.step_id === STEP)?.photo_id).toBe(one);
    // Both objects stay; nothing was deleted.
    expect(tutorialObjects(w).map((object) => object.key).sort()).toEqual([`tutorial/${one}.jpg`, `tutorial/${two}.jpg`].sort());
    expect(w.bucket.sent.some((sent) => sent.name === 'DeleteObject')).toBe(false);
  });

  it('is 409 when the draft is based on an older revision, and nothing is set', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    w.table.put({ pk: 'TUTORIAL#v60', sk: 'PUBLISHED', type: 'TUTORIAL_PUBLISHED', method_id: 'v60', revision: 3, published_at: '2026-12-14T10:00:00.000Z', steps: seedOf('v60').map((step) => ({ step_id: step.stepId, text_en: step.textEn, text_de: step.textDe })) });
    w.table.put({ pk: 'TUTORIAL#v60', sk: 'DRAFT', type: 'TUTORIAL_DRAFT', method_id: 'v60', base_revision: 1, version: 1, steps: seedOf('v60').map((step) => ({ step_id: step.stepId, text_en: step.textEn, text_de: step.textDe })) });
    expect((await complete(w, 'v60', id)).statusCode).toBe(409);
    expect(JSON.stringify(w.table.get('TUTORIAL#v60', 'DRAFT'))).not.toContain(id);
    expect(await w.store.findUpload('v60', id)).toMatchObject({ state: 'pending' });
  });
});

describe('removing a photo', () => {
  it('only unlinks it in the draft: no object is deleted, the published state is unchanged, a second remove is a plain 200', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    await complete(w, 'v60', id);
    const result = await w.call('DELETE', `/admin/tutorials/v60/steps/${STEP}/photo`);
    expect(result.statusCode).toBe(200);
    expect((w.json(result) as { draft: { steps: { photo_id?: string }[] } }).draft.steps.every((step) => step.photo_id === undefined)).toBe(true);
    expect(tutorialObjects(w)).toHaveLength(1);
    expect(w.bucket.sent.some((sent) => sent.name === 'DeleteObject')).toBe(false);
    const records = auditItems(w).length;
    expect((await w.call('DELETE', `/admin/tutorials/v60/steps/${STEP}/photo`)).statusCode).toBe(200);
    expect(auditItems(w)).toHaveLength(records);
    expect(auditItems(w).map((item) => item.decision_id).sort()).toEqual(['tutorial_photo_removed', 'tutorial_photo_set']);
  });

  it('unlinks the hero picture the same way, and is 404 for an unknown step or method', async () => {
    const w = photoWorld();
    const hero = await w.target('v60');
    w.upload(hero, jpegWithMetadata());
    expect(((w.json(await complete(w, 'v60', hero)) as { draft: { hero_photo_id?: string } }).draft).hero_photo_id).toBe(hero);
    const result = await w.call('DELETE', '/admin/tutorials/v60/hero_photo');
    expect(result.statusCode).toBe(200);
    expect((w.json(result) as { draft: { hero_photo_id?: string } }).draft.hero_photo_id).toBeUndefined();
    expect((await w.call('DELETE', '/admin/tutorials/v60/steps/invented_step/photo')).statusCode).toBe(404);
    expect((await w.call('DELETE', `/admin/tutorials/turkish_coffee/steps/${STEP}/photo`)).statusCode).toBe(404);
    expect((await w.call('DELETE', '/admin/tutorials/turkish_coffee/hero_photo')).statusCode).toBe(404);
    expect((await w.call('DELETE', `/admin/tutorials/v60/steps/${OTHER_STEP}/photo`, { body: {} })).statusCode).toBe(400);
    // Removing when there is no draft writes no draft.
    expect((await w.call('DELETE', `/admin/tutorials/chemex/steps/${seedOf('chemex')[0]?.stepId ?? ''}/photo`)).statusCode).toBe(200);
    expect(w.table.get('TUTORIAL#chemex', 'DRAFT')).toBeUndefined();
  });
});

describe('who may call', () => {
  const calls: [string, string, unknown?][] = [
    ['POST', '/admin/tutorials/v60/photos', {}],
    ['POST', '/admin/tutorials/v60/photos/01JABCDEFGHJKMNPQRSTVWXYZ0/complete'],
    ['DELETE', `/admin/tutorials/v60/steps/${STEP}/photo`],
    ['DELETE', '/admin/tutorials/v60/hero_photo'],
  ];

  it.each([
    ['no authorizer context', undefined],
    ['a token of the app client', APP_CLAIMS],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
  ])('refuses %s with 403 and writes nothing', async (_name, claims) => {
    const w = photoWorld();
    for (const [method, path, body] of calls) {
      const result = await w.call(method, path, { claims, ...(body === undefined ? {} : { body }) });
      expect(result.statusCode, `${method} ${path}`).toBe(403);
    }
    expect(w.table.items.size).toBe(0);
    expect(w.bucket.sent).toEqual([]);
  });
});

describe('the operator\'s read of a tutorial photo (GET /admin/photos/{photo_id})', () => {
  it('serves the stripped copy of a draft photo and of a published one, not cached, to the operator only', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    await complete(w, 'v60', id);
    const draft = await w.read(`/admin/photos/${id}`);
    expect(draft.statusCode).toBe(200);
    expect(draft.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
    const served = Buffer.from(draft.body ?? '', 'base64').toString('latin1');
    for (const word of FORBIDDEN) expect(served).not.toContain(word);
    // Published: the same read still works.
    await w.edit('v60');
    const dry = w.json(await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 0 } }));
    await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 0, confirmation_id: dry.confirmation_id } });
    expect((await w.read(`/admin/photos/${id}`)).statusCode).toBe(200);
    expect((await w.read(`/admin/photos/${id}`, APP_CLAIMS)).statusCode).toBe(403);
    expect((await w.read(`/admin/photos/${id}`, undefined)).statusCode).toBe(403);
  });

  it('is 404 for a target that was issued but not completed, for an unknown id, and does not read the staging object', async () => {
    const w = photoWorld();
    const id = await w.target('v60', { step_id: STEP });
    w.upload(id, jpegWithMetadata());
    expect((await w.read(`/admin/photos/${id}`)).statusCode).toBe(404);
    expect((await w.read('/admin/photos/01JABCDEFGHJKMNPQRSTVWXYZ0')).statusCode).toBe(404);
    expect((await w.read('/admin/photos/not-an-id')).statusCode).toBe(400);
    expect(w.bucket.sent.filter((sent) => sent.name === 'GetObject')).toEqual([]);
  });
});
