// The operator shop capture routes (M11-T5; ADR 0088 points 1 to 8; contracts/admin.openapi.yaml
// 0.5.0): the real router and CaptureRepository on an in-memory table that evaluates the
// conditions of the transactions, the real capture photo store on a versioned S3 fake.
// Who may call, visits, bags, the upload target and its cap of 6 (uploaded plus pending,
// retries that reuse their id), completion (strip, new object, retry safe), deletes with every
// version, the audit records, and that no app route returns a capture photo.
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CapturePhotoUploadSchema } from '../../src/generated/admin.ts';
import { PENDING_PHOTO_MS, PHOTOS_PER_BAG } from '../../src/repository/capture-repository.ts';
import { jpegWithMetadata, markersOf, contains, minimalJpeg } from '../images/jpeg-fixtures.ts';
import { harness as appHarness } from '../api/helpers.ts';
import { APP_CLAIMS, OPERATOR_CLAIMS, PHOTO_BUCKET, captureKey, captureVersions, operatorUploadKey, world } from './capture-support.ts';
import type { World } from './capture-support.ts';
import { OPERATOR_SUB } from './support.ts';

const ULID_A = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';
const ULID_B = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';

/** Completes a photo whose raw upload is `bytes`. */
async function completeWith(w: World, captureId: string, photoId: string, bytes: Uint8Array = jpegWithMetadata()): Promise<number> {
  w.upload(photoId, bytes);
  return (await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`)).statusCode ?? 0;
}

/** A bag with `count` uploaded photos. */
async function bagWithPhotos(w: World, count: number): Promise<{ visitId: string; captureId: string; photoIds: string[] }> {
  const visitId = await w.visit();
  const captureId = await w.bag(visitId);
  const photoIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const photoId = await w.target(captureId);
    expect(await completeWith(w, captureId, photoId)).toBe(200);
    photoIds.push(photoId);
  }
  return { visitId, captureId, photoIds };
}

const auditRecords = (w: World): Record<string, unknown>[] =>
  [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#') && !String(item.pk).startsWith('AUDIT_')).map((item) => item);

describe('who may call', () => {
  const routes: readonly [string, string, unknown?][] = [
    ['GET', '/admin/visits'],
    ['POST', '/admin/visits', { shop_kind: 'cafe' }],
    ['GET', `/admin/visits/${ULID_A}/captures`],
    ['POST', `/admin/visits/${ULID_A}/captures`],
    ['POST', `/admin/captures/${ULID_A}/photos`, {}],
    ['POST', `/admin/captures/${ULID_A}/photos/${ULID_B}/complete`],
    ['DELETE', `/admin/captures/${ULID_A}/photos/${ULID_B}`],
    ['DELETE', `/admin/captures/${ULID_A}`],
    ['PUT', `/admin/captures/${ULID_A}/ean`, { ean: '4006381333931' }],
    ['GET', '/admin/barcodes/4006381333931'],
  ];
  const claimsCases: readonly [string, Record<string, string> | undefined][] = [
    ['an app-pool token (the app client)', APP_CLAIMS],
    ['no authorizer context', undefined],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
    ['a token of another client', { ...OPERATOR_CLAIMS, client_id: 'someone-else' }],
    ['a subject that is not an opaque id', { ...OPERATOR_CLAIMS, sub: 'admin' }],
  ];

  for (const [method, path, body] of routes) {
    for (const [name, claims] of claimsCases) {
      it(`${method} ${path.replace(/[0-9A-Z]{26}/g, ':id')} refuses ${name} with 403 and touches nothing`, async () => {
        const w = world();
        const result = await w.call(method, path, { body, claims });
        expect(result.statusCode).toBe(403);
        expect(result.body).toBeUndefined();
        expect(w.table.items.size).toBe(0);
        expect(w.bucket.sent).toEqual([]);
      });
    }
  }

  it('refuses everyone when the operator client id is not configured', async () => {
    const w = world();
    // The harness always configures it; ask the router directly with another configuration.
    const { createAdminCaptureApi } = await import('../../src/admin/capture-api.ts');
    const { CaptureRepository } = await import('../../src/repository/capture-repository.ts');
    const api = createAdminCaptureApi({
      store: new CaptureRepository({ client: w.table.client, tableName: 'cupmark-test-main' }),
      photos: w.photos,
      barcodes: { getBeanByBarcode: () => Promise.resolve(undefined), getOpenFoodFactsCache: () => Promise.resolve(undefined) },
      operatorClientId: undefined,
    });
    const { adminEvent } = await import('./support.ts');
    expect((await api(adminEvent('/admin/visits', '', OPERATOR_CLAIMS))).statusCode).toBe(403);
  });

  it('answers an unknown path or method with 404 and no body', async () => {
    const w = world();
    expect((await w.call('GET', '/admin/captures')).statusCode).toBe(404);
    expect((await w.call('PATCH', `/admin/captures/${ULID_A}`)).statusCode).toBe(404);
    expect((await w.call('GET', `/admin/captures/${ULID_A}`)).statusCode).toBe(404);
  });
});

describe('visits', () => {
  it('starts a visit from a closed shop kind and audits it with the operator id from the token', async () => {
    const w = world();
    const result = await w.call('POST', '/admin/visits', { body: { shop_kind: 'roaster_shop' } });
    expect(result.statusCode).toBe(201);
    const body = w.json(result);
    expect(Object.keys(body).sort()).toEqual(['audit_id', 'started_at', 'visit_id']);
    expect(body.started_at).toBe(w.now.toISOString());
    const [record] = auditRecords(w);
    expect(record).toMatchObject({
      audit_id: body.audit_id,
      actor: 'operator',
      process_id: 'capture',
      subject_kind: 'visit',
      subject_id: body.visit_id,
      decision_id: 'visit_started',
      operator_id: OPERATOR_SUB,
    });
    expect(auditRecords(w)).toHaveLength(1);
  });

  it.each([
    ['an unknown shop kind', { shop_kind: 'kiosk' }],
    ['free text as a shop kind', { shop_kind: 'Migros Bern, Bahnhofstrasse 1' }],
    ['no shop kind', {}],
    ['an unknown property', { shop_kind: 'cafe', name: 'The Corner Shop' }],
    ['an operator id in the body', { shop_kind: 'cafe', operator_id: OPERATOR_SUB }],
    ['a place', { shop_kind: 'cafe', location: { lat: 47.1, lon: 8.2 } }],
    ['a number', { shop_kind: 3 }],
  ])('refuses %s with 400 and writes nothing', async (_name, body) => {
    const w = world();
    expect((await w.call('POST', '/admin/visits', { body })).statusCode).toBe(400);
    expect(w.table.items.size).toBe(0);
  });

  it('refuses a request without a JSON body, a query, or a body that is not JSON', async () => {
    const w = world();
    expect((await w.call('POST', '/admin/visits')).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/visits', { body: '{"shop_kind":', })).statusCode).toBe(400);
    expect((await w.call('POST', '/admin/visits', { body: { shop_kind: 'cafe' }, query: 'operator_id=x' })).statusCode).toBe(400);
  });

  it('lists the visits newest first with the number of bags per state, and pages with a cursor', async () => {
    const w = world();
    const first = await w.visit('supermarket');
    const second = await w.visit('discounter');
    const third = await w.visit('other');
    await w.bag(second);
    const full = await bagWithPhotos(w, 1);
    const page1 = w.json(await w.call('GET', '/admin/visits', { query: 'limit=2' }));
    expect((page1.items as { visit_id: string }[]).map((v) => v.visit_id)).toEqual([full.visitId, third]);
    expect(typeof page1.next_cursor).toBe('string');
    const page2 = w.json(await w.call('GET', '/admin/visits', { query: `limit=2&cursor=${String(page1.next_cursor)}` }));
    const items = page2.items as { visit_id: string; shop_kind: string; captures: Record<string, number> }[];
    expect(items.map((v) => v.visit_id)).toEqual([second, first]);
    expect(page2.next_cursor).toBeUndefined();
    expect(items[0]).toMatchObject({ shop_kind: 'discounter', captures: { empty: 1, uploaded: 0, analysed: 0, failed: 0 } });
    const all = w.json(await w.call('GET', '/admin/visits'));
    expect((all.items as { visit_id: string; captures: Record<string, number> }[]).find((v) => v.visit_id === full.visitId)?.captures).toEqual({ empty: 0, uploaded: 1, analysed: 0, failed: 0 });
  });

  it('refuses a bad limit, an unknown query name and a forged cursor with 400', async () => {
    const w = world();
    for (const query of ['limit=0', 'limit=101', 'limit=x', 'foo=1', 'cursor=!!', `cursor=${Buffer.from('not-an-id').toString('base64url')}`]) {
      expect((await w.call('GET', '/admin/visits', { query })).statusCode, query).toBe(400);
    }
  });

  it('keeps the visit when its last bag is deleted', async () => {
    const w = world();
    const { visitId, captureId } = await bagWithPhotos(w, 1);
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(200);
    const list = w.json(await w.call('GET', '/admin/visits'));
    expect(list.items).toEqual([expect.objectContaining({ visit_id: visitId, captures: { empty: 0, uploaded: 0, analysed: 0, failed: 0 } })]);
    expect(w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items).toEqual([]);
  });
});

describe('bags', () => {
  it('starts an empty bag in a visit and lists it with no photos', async () => {
    const w = world();
    const visitId = await w.visit();
    const captureId = await w.bag(visitId);
    const list = w.json(await w.call('GET', `/admin/visits/${visitId}/captures`));
    expect(list.items).toEqual([{ capture_id: captureId, state: 'empty', created_at: w.now.toISOString(), photos: [] }]);
  });

  it('answers 404 for a visit that does not exist, and 400 for an id that is not one', async () => {
    const w = world();
    expect((await w.call('POST', `/admin/visits/${ULID_A}/captures`)).statusCode).toBe(404);
    expect((await w.call('GET', `/admin/visits/${ULID_A}/captures`)).statusCode).toBe(404);
    expect((await w.call('POST', '/admin/visits/not-an-id/captures')).statusCode).toBe(400);
    expect((await w.call('POST', `/admin/visits/${ULID_A}/captures`, { body: {} })).statusCode).toBe(400);
  });

  it('lists the bags oldest first with their photos, state ids and angles, and pages whole bags', async () => {
    const w = world();
    const visitId = await w.visit();
    const bags: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const captureId = await w.bag(visitId);
      bags.push(captureId);
      const front = await w.target(captureId, { angle: 'front' });
      expect(await completeWith(w, captureId, front)).toBe(200);
      await w.target(captureId, { angle: 'back' });
    }
    const page1 = w.json(await w.call('GET', `/admin/visits/${visitId}/captures`, { query: 'limit=2' }));
    const items1 = page1.items as { capture_id: string; state: string; photos: { state: string; angle?: string }[] }[];
    expect(items1.map((b) => b.capture_id)).toEqual(bags.slice(0, 2));
    expect(items1[0]?.state).toBe('uploaded');
    expect(items1[0]?.photos.map((p) => [p.angle, p.state])).toEqual([
      ['front', 'uploaded'],
      ['back', 'pending'],
    ]);
    const page2 = w.json(await w.call('GET', `/admin/visits/${visitId}/captures`, { query: `limit=2&cursor=${String(page1.next_cursor)}` }));
    expect((page2.items as { capture_id: string; photos: unknown[] }[]).map((b) => [b.capture_id, b.photos.length])).toEqual([[bags[2], 2]]);
    expect(page2.next_cursor).toBeUndefined();
  });

  it('hides a pending target older than 15 minutes from the list', async () => {
    const w = world();
    const { captureId, visitId } = await bagWithPhotos(w, 0);
    await w.target(captureId);
    w.advance(PENDING_PHOTO_MS + 1);
    const list = w.json(await w.call('GET', `/admin/visits/${visitId}/captures`));
    expect((list.items as { photos: unknown[] }[])[0]?.photos).toEqual([]);
  });
});

describe('the upload target and the cap of 6', () => {
  it('returns a server-generated photo id and a presigned POST for exactly uploads/operator/<photo_id>.jpg', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const result = await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { angle: 'side' } });
    expect(result.statusCode).toBe(201);
    const body = CapturePhotoUploadSchema.parse(w.json(result));
    expect(body.upload.fields.key).toBe(operatorUploadKey(body.photo_id));
    expect(body.upload.fields.bucket).toBe(PHOTO_BUCKET);
    expect(body.max_bytes).toBe(8 * 1024 * 1024);
    expect(body.expires_at).toBe(new Date(w.now.getTime() + 10 * 60 * 1000).toISOString());
    // The bag lists it as pending, with the angle.
    const list = w.json(await w.call('GET', `/admin/visits/${String([...w.table.items.values()].find((i) => i.type === 'CAPTURE_BAG')?.visit_id)}/captures`));
    expect((list.items as { photos: unknown[] }[])[0]?.photos).toEqual([{ photo_id: body.photo_id, angle: 'side', state: 'pending' }]);
  });

  it.each([
    ['an unknown angle', { angle: 'top' }],
    ['free text as an angle', { angle: 'the back, with the roast date' }],
    ['an unknown property', { note: 'nice' }],
    ['a photo id that is not an id', { photo_id: 'photo-1' }],
    ['an operator id', { operator_id: OPERATOR_SUB }],
  ])('refuses %s with 400 and issues nothing', async (_name, body) => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const before = w.table.items.size;
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body })).statusCode).toBe(400);
    expect(w.table.items.size).toBe(before);
  });

  it('answers 404 for a bag that does not exist and 500 when no photo bucket is configured', async () => {
    const w = world();
    expect((await w.call('POST', `/admin/captures/${ULID_A}/photos`, { body: {} })).statusCode).toBe(404);
    const noBucket = world({ withPhotos: false });
    const captureId = await noBucket.bag(await noBucket.visit());
    expect((await noBucket.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(500);
    expect(noBucket.logs.at(-1)).toMatchObject({ error: 'PhotoBucketNotConfigured' });
  });

  it('refuses a seventh target with 409: the cap counts uploaded plus pending photos', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    for (let i = 0; i < 4; i += 1) await completeWith(w, captureId, await w.target(captureId));
    await w.target(captureId);
    await w.target(captureId);
    expect(PHOTOS_PER_BAG).toBe(6);
    const seventh = await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} });
    expect(seventh.statusCode).toBe(409);
    expect(seventh.body).toBeUndefined();
    // Nothing was added: still 6 photos in the list.
    const visitId = String([...w.table.items.values()].find((i) => i.type === 'CAPTURE_BAG')?.visit_id);
    expect(((w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { photos: unknown[] }[])[0])?.photos).toHaveLength(6);
  });

  it('refuses a seventh target with 409 when all six are uploaded', async () => {
    const w = world();
    const { captureId } = await bagWithPhotos(w, 6);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
  });

  it('a pending target counts for 15 minutes only, so an abandoned target does not lock the bag', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    for (let i = 0; i < 6; i += 1) await w.target(captureId);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
    w.advance(PENDING_PHOTO_MS + 1);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(201);
  });

  it('a retry of the same photo reuses its photo id and never counts against itself, even on a full bag', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await w.target(captureId, { angle: 'front' }));
    for (let round = 0; round < 3; round += 1) {
      for (const id of ids) {
        w.advance(1000);
        const retry = await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { photo_id: id } });
        expect(retry.statusCode).toBe(201);
        expect(w.json(retry).photo_id).toBe(id);
        expect((w.json(retry).upload as { fields: { key: string } }).fields.key).toBe(operatorUploadKey(id));
      }
    }
    // Still six photos in total, and a seventh new one is still refused.
    expect([...w.table.items.values()].filter((item) => item.type === 'CAPTURE_PHOTO')).toHaveLength(6);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
  });

  it('a retry keeps the angle unless it names a new one, and renews the 15 minutes', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const id = await w.target(captureId, { angle: 'back' });
    w.advance(PENDING_PHOTO_MS - 1000);
    await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { photo_id: id } });
    const item = [...w.table.items.values()].find((i) => i.type === 'CAPTURE_PHOTO');
    expect(item).toMatchObject({ angle: 'back', issued_at_ms: w.now.getTime() });
    await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { photo_id: id, angle: 'other' } });
    expect([...w.table.items.values()].find((i) => i.type === 'CAPTURE_PHOTO')).toMatchObject({ angle: 'other' });
  });

  it('refuses the id of an uploaded photo with 409 and an id this bag never issued with 404', async () => {
    const w = world();
    const { captureId, photoIds } = await bagWithPhotos(w, 1);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { photo_id: photoIds[0] } })).statusCode).toBe(409);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: { photo_id: ULID_A } })).statusCode).toBe(404);
    // Another bag's photo id does not work either.
    const other = await w.bag(await w.visit());
    expect((await w.call('POST', `/admin/captures/${other}/photos`, { body: { photo_id: photoIds[0] } })).statusCode).toBe(404);
  });

  it('keeps the cap when another request changes the bag between the read and the write', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    for (let i = 0; i < 5; i += 1) await w.target(captureId);
    // The first transaction finds the bag changed: a sixth target was issued meanwhile by another request.
    let raced = false;
    w.table.beforeTransaction = () => {
      if (raced) return;
      raced = true;
      const bag = [...w.table.items.values()].find((i) => i.type === 'CAPTURE_BAG');
      if (bag === undefined) throw new Error('no bag');
      w.table.put({ ...bag, rev: Number(bag.rev) + 1 });
      const photo = [...w.table.items.values()].find((i) => i.type === 'CAPTURE_PHOTO');
      if (photo === undefined) throw new Error('no photo');
      const id = '01JDQ8Z6V3W4X5Y6Z7A8B9C0XX';
      w.table.put({ ...photo, sk: `${String(photo.sk).split('#').slice(0, 2).join('#')}#${id}`, photo_id: id, issued_at_ms: w.now.getTime() });
    };
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
    expect([...w.table.items.values()].filter((item) => item.type === 'CAPTURE_PHOTO')).toHaveLength(6);
  });
});

describe('stale pending targets', () => {
  it('cannot be completed past the cap: late completions of old targets are refused once 6 new photos are uploaded', async () => {
    const w = world();
    const visitId = await w.visit();
    const captureId = await w.bag(visitId);
    const old: string[] = [];
    for (let i = 0; i < 6; i += 1) old.push(await w.target(captureId));
    w.advance(PENDING_PHOTO_MS + 1000);
    const fresh: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const id = await w.target(captureId);
      fresh.push(id);
      expect(await completeWith(w, captureId, id)).toBe(200);
    }
    for (const id of old) {
      expect(await completeWith(w, captureId, id), id).toBe(409);
    }
    // Still exactly 6 uploaded photos, no copy of an old one, and the list is valid.
    const bag = (w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { photos: { photo_id: string; state: string }[] }[])[0];
    expect(bag?.photos.map((p) => p.photo_id)).toEqual(fresh);
    expect(captureVersions(w.bucket).map((v) => v.key)).toHaveLength(6);
    for (const id of old) expect(w.bucket.keys().some((k) => k.includes(id))).toBe(false);
  });

  it('can still be completed when a place is free (the bag is not full)', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const id = await w.target(captureId);
    w.advance(PENDING_PHOTO_MS + 1000);
    expect(await completeWith(w, captureId, id)).toBe(200);
  });

  it('are deleted when a new target is issued on a bag at the item bound, so they do not block it forever', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    // 5 rounds of 6 abandoned targets reach the bound of 30 items.
    for (let round = 0; round < 5; round += 1) {
      for (let i = 0; i < 6; i += 1) await w.target(captureId);
      w.advance(PENDING_PHOTO_MS + 1000);
    }
    expect([...w.table.items.values()].filter((i) => i.type === 'CAPTURE_PHOTO')).toHaveLength(30);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(201);
    expect([...w.table.items.values()].filter((i) => i.type === 'CAPTURE_PHOTO')).toHaveLength(1);
  });

  it('keep a bag at the item bound closed while they are still inside their window', async () => {
    const w = world();
    const { captureId } = await bagWithPhotos(w, 6);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
  });
});

describe('completing a photo', () => {
  it('strips every kind of metadata and writes the copy as a new object under operator-captures/, never the raw object', async () => {
    const w = world();
    const visitId = await w.visit();
    const captureId = await w.bag(visitId);
    const photoId = await w.target(captureId, { angle: 'front' });
    const raw = jpegWithMetadata();
    expect(contains(raw, 'GPSLatitude')).toBe(true);
    w.upload(photoId, raw);
    const result = await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`);
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ photo_id: photoId, angle: 'front', state: 'uploaded' });
    // Every version of every object under operator-captures/ holds no metadata (GPS fixture).
    const versions = captureVersions(w.bucket);
    expect(versions.map((v) => v.key)).toEqual([captureKey(visitId, captureId, photoId)]);
    for (const version of versions) {
      const bytes = Buffer.from(version.body, 'latin1');
      for (const secret of ['GPSLatitude', 'GPSLongitude', 'Exif', 'CAM-SECRET', 'XMP-AUTHOR', 'ICC-PROFILE', 'IPTC', 'COMMENT-SECRET', 'TRAILING-SECRET', 'THUMBNAIL']) {
        expect(contains(bytes, secret), secret).toBe(false);
      }
      expect(markersOf(bytes)).not.toContain(0xe1);
      expect(bytes.byteLength).toBeLessThan(raw.byteLength);
    }
    // The raw object is only where it was put; the stripped copy was the only write.
    expect(w.bucket.sent.filter((c) => c.name === 'PutObject')).toHaveLength(1);
    expect(w.bucket.sent.find((c) => c.name === 'PutObject')?.input.Key).toBe(captureKey(visitId, captureId, photoId));
    expect(w.bucket.objects.get(operatorUploadKey(photoId))).toHaveLength(1);
    expect((w.bucket.objects.get(captureKey(visitId, captureId, photoId)) ?? [])[0]?.contentType).toBe('image/jpeg');
  });

  it('marks the bag uploaded with the first completed photo', async () => {
    const w = world();
    const visitId = await w.visit();
    const captureId = await w.bag(visitId);
    const photoId = await w.target(captureId);
    const state = async (): Promise<unknown> => ((w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string }[])[0])?.state;
    expect(await state()).toBe('empty');
    await completeWith(w, captureId, photoId, minimalJpeg());
    expect(await state()).toBe('uploaded');
  });

  it('a second completion of the same photo is a no-op that answers the same', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const photoId = await w.target(captureId);
    w.upload(photoId, jpegWithMetadata());
    const first = await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`);
    const sentBefore = w.bucket.sent.length;
    const itemsBefore = JSON.stringify([...w.table.items.values()]);
    const second = await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`);
    expect(second.statusCode).toBe(200);
    expect(second.body).toBe(first.body);
    expect(w.bucket.sent).toHaveLength(sentBefore);
    expect(JSON.stringify([...w.table.items.values()])).toBe(itemsBefore);
  });

  it('a retry after a failed first attempt (nothing uploaded yet) then succeeds', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const photoId = await w.target(captureId);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`)).statusCode).toBe(409);
    expect(await completeWith(w, captureId, photoId)).toBe(200);
  });

  it('refuses with 409 and writes nothing when there is no uploaded object', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const photoId = await w.target(captureId);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`)).statusCode).toBe(409);
    expect(captureVersions(w.bucket)).toEqual([]);
    expect(w.bucket.sent.some((c) => c.name === 'PutObject')).toBe(false);
  });

  it.each([
    ['a PNG', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
    ['text', new TextEncoder().encode('not an image at all')],
    ['a truncated JPEG', Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00])],
    ['an empty file', new Uint8Array(0)],
  ])('refuses %s with 409, writes nothing under operator-captures/ and keeps the photo pending', async (_name, bytes) => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    const photoId = await w.target(captureId);
    expect(await completeWith(w, captureId, photoId, bytes)).toBe(409);
    expect(captureVersions(w.bucket)).toEqual([]);
    expect([...w.table.items.values()].find((i) => i.type === 'CAPTURE_PHOTO')).toMatchObject({ state: 'pending' });
  });

  it('refuses a file over the size limit with 409', async () => {
    const w = world({ maxBytes: 64 });
    const captureId = await w.bag(await w.visit());
    const photoId = await w.target(captureId);
    const big = Uint8Array.from([...minimalJpeg(), ...new Array<number>(200).fill(0)]);
    expect(big.byteLength).toBeGreaterThan(64);
    expect(await completeWith(w, captureId, photoId, big)).toBe(409);
    expect(captureVersions(w.bucket)).toEqual([]);
  });

  it('answers 404 for a photo or a bag that does not exist, and 400 for a body', async () => {
    const w = world();
    const captureId = await w.bag(await w.visit());
    expect((await w.call('POST', `/admin/captures/${captureId}/photos/${ULID_A}/complete`)).statusCode).toBe(404);
    expect((await w.call('POST', `/admin/captures/${ULID_A}/photos/${ULID_B}/complete`)).statusCode).toBe(404);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos/${ULID_A}/complete`, { body: {} })).statusCode).toBe(400);
  });

  it('cannot complete the photo of another bag', async () => {
    const w = world();
    const visitId = await w.visit();
    const one = await w.bag(visitId);
    const two = await w.bag(visitId);
    const photoId = await w.target(one);
    w.upload(photoId, minimalJpeg());
    expect((await w.call('POST', `/admin/captures/${two}/photos/${photoId}/complete`)).statusCode).toBe(404);
    expect(captureVersions(w.bucket)).toEqual([]);
  });

  it('takes back the copy it wrote when the photo was deleted while it ran', async () => {
    const w = world();
    const visitId = await w.visit();
    const captureId = await w.bag(visitId);
    const photoId = await w.target(captureId);
    w.upload(photoId, minimalJpeg());
    // The delete lands between the check and the write of the completion: at the put of the copy.
    let deleted = false;
    w.bucket.failWith = (command) => {
      if (command.name === 'PutObject' && !deleted) {
        deleted = true;
        for (const [key, item] of [...w.table.items]) if (item.type === 'CAPTURE_PHOTO') w.table.items.delete(key);
      }
      return undefined;
    };
    const result = await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`);
    expect(result.statusCode).toBe(404);
    expect(captureVersions(w.bucket)).toEqual([]);
  });
});

describe('deleting a photo', () => {
  it('deletes every version of both objects and the item, and leaves an empty bag when it was the last', async () => {
    const w = world();
    const { visitId, captureId, photoIds } = await bagWithPhotos(w, 1);
    const photoId = photoIds[0] ?? '';
    // More versions of the same keys, and a delete marker, as a versioned bucket would hold.
    w.bucket.put(captureKey(visitId, captureId, photoId), 'older');
    w.bucket.put(captureKey(visitId, captureId, photoId), '', true);
    w.bucket.put(operatorUploadKey(photoId), 'raw 2');
    const result = await w.call('DELETE', `/admin/captures/${captureId}/photos/${photoId}`);
    expect(result.statusCode).toBe(204);
    expect(w.bucket.keys()).toEqual([]);
    expect([...w.table.items.values()].filter((item) => item.type === 'CAPTURE_PHOTO')).toEqual([]);
    const bag = (w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string; photos: unknown[] }[])[0];
    expect(bag).toMatchObject({ state: 'empty', photos: [] });
  });

  it('deletes a pending photo too, and keeps the bag uploaded while another photo is uploaded', async () => {
    const w = world();
    const { visitId, captureId } = await bagWithPhotos(w, 1);
    const pending = await w.target(captureId);
    expect((await w.call('DELETE', `/admin/captures/${captureId}/photos/${pending}`)).statusCode).toBe(204);
    const bag = (w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string; photos: unknown[] }[])[0];
    expect(bag).toMatchObject({ state: 'uploaded' });
    expect(bag?.photos).toHaveLength(1);
  });

  it('is idempotent: a photo that is already gone is 204, an unknown bag is 404', async () => {
    const w = world();
    const { captureId, photoIds } = await bagWithPhotos(w, 1);
    const photoId = photoIds[0] ?? '';
    expect((await w.call('DELETE', `/admin/captures/${captureId}/photos/${photoId}`)).statusCode).toBe(204);
    expect((await w.call('DELETE', `/admin/captures/${captureId}/photos/${photoId}`)).statusCode).toBe(204);
    expect((await w.call('DELETE', `/admin/captures/${captureId}/photos/${ULID_A}`)).statusCode).toBe(204);
    expect((await w.call('DELETE', `/admin/captures/${ULID_A}/photos/${photoId}`)).statusCode).toBe(404);
  });

  it('cannot delete the photo of another bag', async () => {
    const w = world();
    const one = await bagWithPhotos(w, 1);
    const two = await w.bag(one.visitId);
    expect((await w.call('DELETE', `/admin/captures/${two}/photos/${one.photoIds[0] ?? ''}`)).statusCode).toBe(204);
    expect(captureVersions(w.bucket)).toHaveLength(1);
    expect([...w.table.items.values()].filter((item) => item.type === 'CAPTURE_PHOTO')).toHaveLength(1);
  });

  it('a delete frees a place under the cap', async () => {
    const w = world();
    const { captureId, photoIds } = await bagWithPhotos(w, 6);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(409);
    await w.call('DELETE', `/admin/captures/${captureId}/photos/${photoIds[0] ?? ''}`);
    expect((await w.call('POST', `/admin/captures/${captureId}/photos`, { body: {} })).statusCode).toBe(201);
  });
});

describe('deleting a bag', () => {
  it('deletes the bag, every photo and every version of their objects, and audits capture_deleted', async () => {
    const w = world();
    const { visitId, captureId, photoIds } = await bagWithPhotos(w, 3);
    const keep = await bagWithPhotos(w, 1);
    for (const photoId of photoIds) w.bucket.put(captureKey(visitId, captureId, photoId), 'older version');
    await w.target(captureId);
    const result = await w.call('DELETE', `/admin/captures/${captureId}`);
    expect(result.statusCode).toBe(200);
    const body = w.json(result);
    expect(Object.keys(body)).toEqual(['audit_id']);
    // Only the other bag's objects are left.
    expect(w.bucket.keys()).toEqual([captureKey(keep.visitId, keep.captureId, keep.photoIds[0] ?? ''), operatorUploadKey(keep.photoIds[0] ?? '')].sort());
    expect([...w.table.items.values()].filter((i) => String(i.sk).includes(captureId) || String(i.pk).includes(captureId))).toEqual([]);
    expect(auditRecords(w).filter((r) => r.decision_id === 'capture_deleted')).toEqual([
      expect.objectContaining({ audit_id: body.audit_id, actor: 'operator', process_id: 'capture', subject_kind: 'capture', subject_id: captureId, operator_id: OPERATOR_SUB, counts: { applied: 3 } }),
    ]);
    // The visit and the other bag stay.
    expect(((w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items) as unknown[])).toEqual([]);
    expect(((w.json(await w.call('GET', `/admin/visits/${keep.visitId}/captures`)).items) as unknown[])).toHaveLength(1);
  });

  it('answers 404 for a bag that does not exist or is deleted already, and 400 for an id that is not one', async () => {
    const w = world();
    const { captureId } = await bagWithPhotos(w, 1);
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(200);
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(404);
    expect((await w.call('DELETE', '/admin/captures/x')).statusCode).toBe(400);
    expect((await w.call('DELETE', `/admin/captures/${ULID_A}`, { body: {} })).statusCode).toBe(400);
  });

  it('deletes again the objects of a photo whose completion wrote between the first pass and the removal', async () => {
    const w = world();
    const { visitId, captureId, photoIds } = await bagWithPhotos(w, 1);
    // A completion lands its copy just before the transaction.
    w.table.beforeTransaction = () => {
      w.bucket.put(captureKey(visitId, captureId, photoIds[0] ?? ''), 'late copy');
    };
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(200);
    expect(w.bucket.keys()).toEqual([]);
  });

  it('leaves the bag in place when an object cannot be deleted, so the delete can be repeated', async () => {
    const w = world();
    const { captureId } = await bagWithPhotos(w, 2);
    w.bucket.failWith = (command) => (command.name === 'DeleteObject' ? new Error('s3 is down') : undefined);
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(500);
    expect([...w.table.items.values()].some((i) => i.type === 'CAPTURE_BAG')).toBe(true);
    expect(auditRecords(w).filter((r) => r.decision_id === 'capture_deleted')).toEqual([]);
    w.bucket.failWith = undefined;
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(200);
    expect(w.bucket.keys()).toEqual([]);
  });

  it('deletes the objects of a photo again after removing its item', async () => {
    const w = world();
    const { visitId, captureId, photoIds } = await bagWithPhotos(w, 2);
    const photoId = photoIds[0] ?? '';
    w.table.beforeTransaction = () => {
      w.bucket.put(captureKey(visitId, captureId, photoId), 'late copy');
    };
    expect((await w.call('DELETE', `/admin/captures/${captureId}/photos/${photoId}`)).statusCode).toBe(204);
    expect(w.bucket.keys().filter((k) => k.includes(photoId))).toEqual([]);
  });

  it('deletes nothing when the one transaction fails: no item goes without its audit record', async () => {
    const w = world();
    const { captureId } = await bagWithPhotos(w, 1);
    // The audit put is part of the transaction: if it fails, the bag and the photo stay.
    w.table.beforeTransaction = () => {
      throw Object.assign(new Error('table is down'), { name: 'InternalServerError' });
    };
    expect((await w.call('DELETE', `/admin/captures/${captureId}`)).statusCode).toBe(500);
    expect([...w.table.items.values()].filter((i) => i.type === 'CAPTURE_BAG' || i.type === 'CAPTURE_PHOTO')).toHaveLength(2);
    expect(auditRecords(w).filter((r) => r.decision_id === 'capture_deleted')).toEqual([]);
  });
});

describe('the operator id and the logs', () => {
  it('takes the operator id from the token only: another operator is another actor in the audit record', async () => {
    const w = world();
    const other = '5a6b7c8d-1e2f-4a3b-9c4d-0e1f2a3b4c5d';
    const result = await w.call('POST', '/admin/visits', { body: { shop_kind: 'cafe' }, claims: { ...OPERATOR_CLAIMS, sub: other } });
    expect(result.statusCode).toBe(201);
    expect(auditRecords(w)[0]).toMatchObject({ operator_id: other });
  });

  it('logs the operation, the status and the request id, never an id, a key or a body', async () => {
    const w = world();
    const { visitId, captureId, photoIds } = await bagWithPhotos(w, 1);
    await w.call('POST', '/admin/visits', { body: { shop_kind: 'cafe' } });
    await w.call('DELETE', `/admin/captures/${captureId}`);
    const text = JSON.stringify(w.logs);
    for (const secret of [visitId, captureId, photoIds[0] ?? '', OPERATOR_SUB, PHOTO_BUCKET, 'operator-captures', 'uploads/operator', 'cafe']) {
      expect(text, secret).not.toContain(secret);
    }
    expect(w.logs.every((entry) => Object.keys(entry).every((key) => ['operation', 'status', 'request_id', 'error'].includes(key)))).toBe(true);
    expect(w.logs.map((entry) => entry.operation)).toContain('adminDeleteCapture');
  });

  it('answers a stored item that does not fit its contract with 500 and no body', async () => {
    const w = world();
    const visitId = await w.visit();
    await w.bag(visitId);
    const bag = [...w.table.items.values()].find((i) => i.type === 'CAPTURE_BAG');
    w.table.put({ ...bag, state: 'half-done' });
    const result = await w.call('GET', `/admin/visits/${visitId}/captures`);
    expect(result.statusCode).toBe(500);
    expect(result.body).toBeUndefined();
  });
});

describe('capture photos are never reachable by an app route', () => {
  it('the app router answers every capture and admin path with 404 and no photo', async () => {
    const app = appHarness();
    const { visitId, captureId, photoIds } = await (async () => bagWithPhotos(world(), 1))();
    for (const path of ['/admin/visits', `/admin/visits/${visitId}/captures`, `/admin/captures/${captureId}/photos`, `/admin/photos/${photoIds[0] ?? ''}`, '/operator-captures/x.jpg']) {
      for (const method of ['GET', 'POST']) {
        const response = await app.call(method, path, { sub: OPERATOR_SUB });
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    }
  });
});

describe('the S3 fake is the real command surface', () => {
  it('writes exactly one PutObject command class per completion', async () => {
    const w = world();
    const { photoIds } = await bagWithPhotos(w, 2);
    expect(photoIds).toHaveLength(2);
    expect(w.bucket.sent.filter((c) => c.name === 'PutObject')).toHaveLength(2);
    expect(PutObjectCommand.name).toBe('PutObjectCommand');
  });
});
