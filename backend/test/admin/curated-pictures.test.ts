// The curated picture (M8-T11; ADR 0069 point 6, ADR 0011): an admin sets an entry's picture only by promoting a photo of a
// contributor's submission. The real routers, AdminWriteRepository and CuratedStore on an in-memory table, and the versioned
// bucket fake. One size only (a long edge over 1600 px is 409, read from the JPEG header), a label photo is 404, dry run then
// confirm then audit as for any entry write, GET /catalogue_images serves the copy, and nothing of Open Food Facts is copied.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import { CATALOGUE_IMAGE_HEADERS, getCatalogueImage } from '../../src/api/catalogue-images.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { s3CatalogueImageStore } from '../../src/images/catalogue-store.ts';
import { jpegDimensions, stripJpeg } from '../../src/images/jpeg.ts';
import { MAX_CATALOGUE_IMAGE_BYTES } from '../../src/images/limits.ts';
import { AdminRepository, AdminWriteRepository, Repository } from '../../src/repository/index.ts';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import { beanLabelPhotoIndexKey } from '../../src/repository/keys.ts';
import { listUnverifiedBeans } from '../../src/repository/unverified-beans-read.ts';
import { APP1_EXIF, DHT, DQT, EOI, SOI, app14Adobe, minimalJpeg, sof, sos } from '../images/jpeg-fixtures.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { BARCODE, BEAN_A, CONTRIBUTION_1, MAKER_X, PHOTO_1, PHOTO_2, beanDoc, makerDoc } from '../repository/curated-support.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { adminEvent, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';

const BUCKET = 'cupmark-test-photos';
const CONTRIBUTION_2 = '01JEC00000000000000000000B';
const ENTRY = { maker_id: MAKER_X, name: 'Ethiopia Guji', vocabulary_version: 2, attributes: { process: 'natural', roast_level: 'light' } } as const;
type Json = Record<string, unknown>;

const jpegOf = (width: number, height: number, extra: number[] = []): Uint8Array => Uint8Array.from([...SOI, ...extra, ...DQT, ...sof({ width, height }), ...DHT, ...sos(), ...EOI]);

function world(options: { pictures?: boolean } = {}) {
  const table = new CuratedTable();
  const bucket = new VersionedBucket(BUCKET);
  const store = new CuratedStore({ client: table.client, tableName: TABLE, now: () => NOW });
  const photos = s3AdminPhotoStore(bucket.client, BUCKET);
  const write = createAdminWriteApi({
    store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now: () => NOW, photos, ...(options.pictures === false ? {} : { pictures: photos }) }),
    operatorClientId: OPERATOR_CLIENT,
    log: () => undefined,
  });
  const read = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE, now: () => NOW }),
    operatorClientId: OPERATOR_CLIENT,
    now: () => NOW,
    curated: {
      listMakers: (o) => store.listMakers(o),
      listEntries: (o) => store.listEntries(o),
      listContributions: (o) => store.listContributions(o),
      findPhoto: (id) => store.findPhoto(id),
      listUnverifiedBeans: (o) => listUnverifiedBeans(table.client, TABLE, o),
    },
    photos,
    log: () => undefined,
  });
  table.put(makerDoc(MAKER_X, 'Maker One'));
  const eventFor = (path: string, body: unknown): APIGatewayProxyEventV2WithJWTAuthorizer => ({
    ...adminEvent(path, '', OPERATOR_CLAIMS, 'POST'),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (result: ApiResult): Json => JSON.parse(result.body ?? '{}') as Json;
  return {
    table,
    bucket,
    store,
    repository: new Repository({ client: table.client, tableName: TABLE }),
    json,
    post: (path: string, body: unknown) => write(eventFor(path, body)),
    async save(body: Json): Promise<ApiResult> {
      const dry = await write(eventFor('/admin/curated_entries/dry_run', body));
      if (dry.statusCode !== 200) return dry;
      return write(eventFor('/admin/curated_entries', { ...body, confirmation_id: json(dry).confirmation_id }));
    },
    audit: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')),
    entries: async (): Promise<Json[]> => (json(await read(adminEvent('/admin/curated_entries', '', OPERATOR_CLAIMS))).items ?? []) as Json[],
    /** A pending submission holding `photoId`; its object is in the bucket when `bytes` is given. */
    seed(photoId: string, bytes: Uint8Array | undefined, contributionId = CONTRIBUTION_1): void {
      for (const item of store.newContributionItems({ contributionId, createdAt: '2026-12-06T09:00:00.000Z', contributorCode: 'ABCD234567', vocabularyVersion: 2, attributes: { process: 'washed' }, photoIds: [photoId], expiresAt: 2000000000 })) table.put(item);
      if (bytes !== undefined) bucket.putBytes(`contributions/${photoId}.jpg`, bytes);
    },
    catalogueKeys: (): string[] => bucket.keys().filter((key) => key.startsWith('catalogue/')),
    /** The catalogue objects a GET still answers: not those under a delete marker. */
    liveCatalogueKeys: (): string[] => bucket.keys().filter((key) => key.startsWith('catalogue/') && bucket.objects.get(key)?.[0]?.deleteMarker === false),
  };
}

describe('jpegDimensions', () => {
  it('reads a progressive frame (SOF2) too, and answers undefined for a truncated length chain', () => {
    const progressive = Uint8Array.from([...SOI, ...DQT, ...sof({ marker: 0xc2, width: 1200, height: 800 }), ...DHT, ...sos(), ...EOI]);
    expect(jpegDimensions(progressive)).toEqual({ width: 1200, height: 800 });
    const whole = jpegOf(100, 100);
    for (const cut of [3, 4, 5, 40, 70]) expect(jpegDimensions(whole.subarray(0, cut)), String(cut)).toBeUndefined();
    // A segment whose length runs past the end of the buffer.
    expect(jpegDimensions(Uint8Array.from([...SOI, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3]))).toBeUndefined();
  });

  it('reads the frame header and nothing else', () => {
    expect(jpegDimensions(jpegOf(1600, 900))).toEqual({ width: 1600, height: 900 });
    expect(jpegDimensions(minimalJpeg())).toEqual({ width: 16, height: 8 });
    expect(jpegDimensions(Uint8Array.of(0xff, 0xd8, 0xff))).toBeUndefined();
    expect(jpegDimensions(Uint8Array.of(1, 2, 3))).toBeUndefined();
    expect(jpegDimensions(Uint8Array.from([...SOI, ...DQT, ...sos(), ...EOI]))).toBeUndefined();
  });
});

describe('promoting a contributor photo (POST /admin/curated_entries)', () => {
  it('copies the stripped photo under a new image id to catalogue/, then names it on the entry, one audit record, and deletes the submission photo', async () => {
    const w = world();
    const original = jpegOf(1600, 1200, [...APP1_EXIF, ...app14Adobe(1)]);
    w.seed(PHOTO_1, original);
    const result = await w.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    expect(result.statusCode).toBe(200);
    const beanId = String(w.json(result).created_id);
    const keys = w.catalogueKeys();
    expect(keys).toHaveLength(1);
    const imageId = (keys[0] ?? '').replace('catalogue/', '').replace('.jpg', '');
    expect(imageId).not.toBe(PHOTO_1);
    const stored = w.bucket.objects.get(keys[0] ?? '')?.[0]?.bytes;
    expect(stored).toEqual(stripJpeg(original));
    expect(Buffer.from(stored ?? []).includes(Buffer.from('GPSLatitude'))).toBe(false);
    expect(await w.entries()).toEqual([expect.objectContaining({ bean_id: beanId, image_id: imageId, revision: 1 })]);
    expect(w.audit()).toHaveLength(1);
    expect(w.audit()[0]).toMatchObject({ decision_id: 'curated_entry_saved', operator_id: OPERATOR_SUB });
    expect(JSON.stringify(w.audit()[0])).not.toContain(imageId);
    expect(w.bucket.keys().filter((key) => key.startsWith('contributions/'))).toEqual([]);
  });

  it('a second promotion gets another new image id and raises the revision; the first copy stays', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(800, 600));
    const beanId = String(w.json(await w.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).created_id);
    const [first] = await w.entries();
    w.seed(PHOTO_2, jpegOf(900, 600), CONTRIBUTION_2);
    expect((await w.save({ ...ENTRY, bean_id: beanId, expected_revision: 1, picture_photo_id: PHOTO_2, contribution_id: CONTRIBUTION_2 })).statusCode).toBe(200);
    const [second] = await w.entries();
    expect(second).toMatchObject({ revision: 2 });
    expect(second?.image_id).not.toBe(first?.image_id);
    expect(w.catalogueKeys()).toHaveLength(2);
  });

  it('saving again without a picture keeps the image id; remove_picture drops it', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(800, 600));
    const beanId = String(w.json(await w.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).created_id);
    const [first] = await w.entries();
    expect((await w.save({ ...ENTRY, bean_id: beanId, expected_revision: 1, name: 'Ethiopia Guji Two' })).statusCode).toBe(200);
    expect((await w.entries())[0]).toMatchObject({ image_id: first?.image_id, revision: 2 });
    expect((await w.save({ ...ENTRY, bean_id: beanId, expected_revision: 2, remove_picture: true })).statusCode).toBe(200);
    expect((await w.entries())[0]).not.toHaveProperty('image_id');
  });

  it('a dry run copies nothing and writes only its confirmation', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(800, 600));
    const before = w.table.items.size;
    const dry = await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    expect(dry.statusCode).toBe(200);
    expect(w.catalogueKeys()).toEqual([]);
    expect(w.table.items.size).toBe(before + 1);
    expect(w.audit()).toEqual([]);
  });

  it('a confirmation made for one photo is refused for another, and nothing is copied', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(800, 600));
    w.seed(PHOTO_2, jpegOf(800, 600), CONTRIBUTION_2);
    const dry = await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    const result = await w.post('/admin/curated_entries', { ...ENTRY, picture_photo_id: PHOTO_2, contribution_id: CONTRIBUTION_2, confirmation_id: w.json(dry).confirmation_id });
    expect(result.statusCode).toBe(409);
    expect(w.catalogueKeys()).toEqual([]);
    expect(w.audit()).toEqual([]);
  });

  it('a long edge of 1600 is accepted; 1601 in either direction is 409, with nothing copied or written', async () => {
    const ok = world();
    ok.seed(PHOTO_1, jpegOf(1600, 1600));
    expect((await ok.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(200);
    for (const [width, height] of [[1601, 100], [100, 1601], [4000, 3000]] as const) {
      const w = world();
      w.seed(PHOTO_1, jpegOf(width, height));
      const result = await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
      expect(result.statusCode, `${String(width)}x${String(height)}`).toBe(409);
      expect(w.catalogueKeys()).toEqual([]);
      expect(await w.entries()).toEqual([]);
    }
  });

  it('bytes that are not an accepted JPEG, and a photo over the catalogue size limit, are 409', async () => {
    const notJpeg = world();
    notJpeg.seed(PHOTO_1, Uint8Array.from([1, 2, 3, 4]));
    expect((await notJpeg.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(409);
    const big = world();
    big.seed(PHOTO_1, Uint8Array.from([...SOI, ...DQT, ...sof({ width: 1000, height: 1000 }), ...DHT, ...sos(3, new Array<number>(MAX_CATALOGUE_IMAGE_BYTES).fill(0x11)), ...EOI]));
    expect((await big.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(409);
    expect(big.catalogueKeys()).toEqual([]);
  });

  it('a label photo of an unverified bean is 404 even with its object in the bucket; so are an unknown id and the id of a curated picture', async () => {
    const w = world();
    w.table.put(beanDoc(BEAN_A));
    w.table.put({ pk: `BEAN#${BEAN_A}`, sk: `PHOTO#${PHOTO_1}`, type: 'LABEL_PHOTO', photoId: PHOTO_1, ...beanLabelPhotoIndexKey(PHOTO_1, '2026-11-01T10:00:00.000Z') });
    w.bucket.putBytes(`labels/${PHOTO_1}.jpg`, jpegOf(100, 100));
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(404);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_2, contribution_id: CONTRIBUTION_2 })).statusCode).toBe(404);
    expect(w.catalogueKeys()).toEqual([]);
    w.seed(PHOTO_2, jpegOf(100, 100), CONTRIBUTION_2);
    const created = String(w.json(await w.save({ ...ENTRY, picture_photo_id: PHOTO_2, contribution_id: CONTRIBUTION_2 })).created_id);
    const imageId = String((await w.entries())[0]?.image_id);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, bean_id: created, expected_revision: 1, picture_photo_id: imageId, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(404);
  });

  it('a picture without contribution_id is 400, and so is a photo of another submission; nothing is copied', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    w.seed(PHOTO_2, jpegOf(100, 100), CONTRIBUTION_2);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1 })).statusCode).toBe(400);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_2 })).statusCode).toBe(400);
    expect((await w.post('/admin/curated_entries', { ...ENTRY, picture_photo_id: PHOTO_2, contribution_id: CONTRIBUTION_1, confirmation_id: '01JEC00000000000000000000C' })).statusCode).toBe(400);
    expect(w.catalogueKeys()).toEqual([]);
    expect(w.audit()).toEqual([]);
  });

  it('the source rejected between the dry run and the confirm is 409 and writes no entry', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    const body = { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 };
    const dry = await w.post('/admin/curated_entries/dry_run', body);
    expect((await w.save({ ...ENTRY, name: 'Other Entry', contribution_id: CONTRIBUTION_1 })).statusCode).toBe(200); // accepted by another save
    const result = await w.post('/admin/curated_entries', { ...body, confirmation_id: w.json(dry).confirmation_id });
    expect(result.statusCode).toBe(409);
    expect(w.catalogueKeys()).toEqual([]);
    expect(await w.entries()).toHaveLength(1);
    expect(w.audit()).toHaveLength(1);
  });

  it('the source rejected inside the window between the check and the commit fails the transaction: 409, no entry, no audit record', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    const body = { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 };
    const dry = await w.post('/admin/curated_entries/dry_run', body);
    w.table.beforeTransaction = () => {
      for (const item of w.table.items.values()) if (item.type === 'CONTRIBUTION') Object.assign(item, { state: 'rejected', photoIds: [] });
    };
    const result = await w.post('/admin/curated_entries', { ...body, confirmation_id: w.json(dry).confirmation_id });
    expect(result.statusCode).toBe(409);
    expect(await w.entries()).toEqual([]);
    expect(w.audit()).toEqual([]);
    // The copy made before the refused commit is removed again.
    expect(w.catalogueKeys()).toHaveLength(1);
    expect(w.liveCatalogueKeys()).toEqual([]);
  });

  it('the photo withdrawn from the submission inside the window fails the transaction too', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    const body = { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 };
    const dry = await w.post('/admin/curated_entries/dry_run', body);
    w.table.beforeTransaction = () => {
      for (const item of w.table.items.values()) if (item.type === 'CONTRIBUTION') Object.assign(item, { photoIds: [] });
    };
    expect((await w.post('/admin/curated_entries', { ...body, confirmation_id: w.json(dry).confirmation_id })).statusCode).toBe(409);
    expect(await w.entries()).toEqual([]);
    expect(w.audit()).toEqual([]);
    // The copy made before the refused commit is removed again.
    expect(w.catalogueKeys()).toHaveLength(1);
    expect(w.liveCatalogueKeys()).toEqual([]);
  });

  it('a commit of unknown outcome keeps the copy (the entry may name it); a failed removal still answers 409', async () => {
    for (const [failure, status, kept] of [['commit', 500, 1], ['removal', 409, 1]] as const) {
      const w = world();
      w.seed(PHOTO_1, jpegOf(100, 100));
      const body = { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 };
      const dry = await w.post('/admin/curated_entries/dry_run', body);
      w.table.beforeTransaction = () => {
        if (failure === 'commit') throw new Error('timeout');
        for (const item of w.table.items.values()) if (item.type === 'CONTRIBUTION') Object.assign(item, { photoIds: [] });
      };
      if (failure === 'removal') w.bucket.failWith = (command) => (command.name === 'DeleteObject' ? new Error('s3 down') : undefined);
      const result = await w.post('/admin/curated_entries', { ...body, confirmation_id: w.json(dry).confirmation_id });
      expect(result.statusCode, failure).toBe(status);
      expect(w.liveCatalogueKeys(), failure).toHaveLength(kept);
    }
  });

  it('a photo listed on the submission but missing from the bucket is 404', async () => {
    const w = world();
    w.seed(PHOTO_1, undefined);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(404);
  });

  it('a decided submission is no longer a source (409)', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    expect((await w.save({ ...ENTRY, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(200);
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, name: 'Other Name', picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(409);
  });

  it('with no picture store the save is 500; a failed copy is 500 and writes nothing', async () => {
    const none = world({ pictures: false });
    none.seed(PHOTO_1, jpegOf(100, 100));
    expect((await none.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(500);
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    const dry = await w.post('/admin/curated_entries/dry_run', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    w.bucket.failWith = (command) => (command.name === 'PutObject' ? new Error('s3 down') : undefined);
    const items = w.table.items.size;
    const result = await w.post('/admin/curated_entries', { ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1, confirmation_id: w.json(dry).confirmation_id });
    expect(result.statusCode).toBe(500);
    expect(w.table.items.size).toBe(items);
    expect(w.audit()).toEqual([]);
    expect(await w.entries()).toEqual([]);
  });

  it('only a photo of a submission is ever read: no other prefix of the bucket is asked for', async () => {
    const w = world();
    w.seed(PHOTO_1, jpegOf(100, 100));
    await w.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    const reads = w.bucket.sent.filter((command) => command.name === 'GetObject').map((command) => String(command.input.Key));
    expect(reads.length).toBeGreaterThan(0);
    for (const key of reads) expect(key.startsWith('contributions/')).toBe(true);
  });
});

describe('Open Food Facts pictures stay out of curated', () => {
  it('a bean whose Open Food Facts image is in catalogue/ gets no curated image from a save, and that image cannot be named as a source', async () => {
    const w = world();
    const offImage = '01JEQ00000000000000000000A';
    w.table.put(beanDoc(BEAN_A, { barcode: BARCODE }));
    w.bucket.putBytes(`catalogue/${offImage}.jpg`, jpegOf(400, 300));
    expect((await w.post('/admin/curated_entries/dry_run', { ...ENTRY, bean_id: BEAN_A, picture_photo_id: offImage, contribution_id: CONTRIBUTION_1 })).statusCode).toBe(404);
    expect((await w.save({ ...ENTRY, bean_id: BEAN_A })).statusCode).toBe(200);
    expect((await w.entries())[0]).not.toHaveProperty('image_id');
    expect(w.catalogueKeys()).toEqual([`catalogue/${offImage}.jpg`]);
  });
});

describe('GET /catalogue_images/{image_id} serves the promoted copy', () => {
  it('with the existing headers and the stripped bytes', async () => {
    const w = world();
    const original = jpegOf(640, 480, APP1_EXIF);
    w.seed(PHOTO_1, original);
    await w.save({ ...ENTRY, picture_photo_id: PHOTO_1, contribution_id: CONTRIBUTION_1 });
    const imageId = String((await w.entries())[0]?.image_id);
    const outcome = await getCatalogueImage(s3CatalogueImageStore(w.bucket.client, BUCKET), imageId);
    expect(outcome.result.statusCode).toBe(200);
    expect(outcome.result.headers).toEqual(CATALOGUE_IMAGE_HEADERS);
    expect(outcome.result.isBase64Encoded).toBe(true);
    expect(Buffer.from(outcome.result.body ?? '', 'base64')).toEqual(Buffer.from(stripJpeg(original) ?? []));
  });
});
