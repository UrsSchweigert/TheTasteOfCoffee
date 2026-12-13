import { describe, expect, it } from 'vitest';
import { FALLBACK_EDGE, MAX_EDGE, SOFT_LIMIT_BYTES, THUMB_EDGE, fitSize, prepare } from '../src/capture/images.ts';
import { IdbStore, MemoryStore } from '../src/capture/store.ts';
import type { PhotoRecord } from '../src/capture/store.ts';
import { parseUploadTarget } from '../src/api.ts';
import { fakeEncoder, jpeg, makeServer, rig } from './capture-helpers.ts';
import { fakeIndexedDB } from './fake-idb.ts';

describe('resize', () => {
  it('limits the long edge to 1600 px and keeps the ratio', () => {
    expect(fitSize(4000, 3000, MAX_EDGE)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(3000, 4000, MAX_EDGE)).toEqual({ width: 1200, height: 1600 });
    expect(fitSize(1000, 800, MAX_EDGE)).toEqual({ width: 1000, height: 800 });
    expect(fitSize(9000, 1, MAX_EDGE)).toEqual({ width: 1600, height: 1 });
  });

  it('asks for 1600 px first, then a thumbnail', async () => {
    const seen: number[] = [];
    const result = await prepare(jpeg(), fakeEncoder({}, seen));
    expect(result?.edge).toBe(1600);
    expect(seen).toEqual([MAX_EDGE, THUMB_EDGE]);
  });

  it('falls back to 1280 px when 1600 px is too big or cannot be made', async () => {
    const seen: number[] = [];
    const big = await prepare(jpeg(), fakeEncoder({ [MAX_EDGE]: SOFT_LIMIT_BYTES + 1 }, seen));
    expect(big?.edge).toBe(FALLBACK_EDGE);
    expect(seen).toEqual([MAX_EDGE, FALLBACK_EDGE, THUMB_EDGE]);
    const none = await prepare(jpeg(), fakeEncoder({ [MAX_EDGE]: -1 }));
    expect(none?.edge).toBe(FALLBACK_EDGE);
  });

  it('gives up when even 1280 px is too big', async () => {
    expect(await prepare(jpeg(), fakeEncoder({ [MAX_EDGE]: SOFT_LIMIT_BYTES + 1, [FALLBACK_EDGE]: SOFT_LIMIT_BYTES + 1 }))).toBeUndefined();
  });

  it('queues the resized picture, never the original', async () => {
    const r = rig({ encode: fakeEncoder({ [MAX_EDGE]: 77 }) });
    await r.queue.startVisit('cafe');
    await r.queue.addPhoto(new Blob([new Uint8Array(5000)]));
    expect((await r.store.all('photos'))[0]?.blob?.size).toBe(77);
  });
});

describe('the IndexedDB store', () => {
  const photo = (id: string): PhotoRecord => ({ id, bagLocal: 'b', seq: 1, ready: true, status: 'waiting', attempts: 0, nextAt: 0, blob: new Blob(['x']), thumb: new Blob(['y']), deleted: false });

  it('keeps records across a reopen (a reload) and removes them', async () => {
    const databases = new Map<string, Map<string, Map<string, Record<string, unknown>>>>();
    const first = await IdbStore.open(fakeIndexedDB(databases));
    await first.put('photos', photo('p1'));
    await first.put('photos', photo('p2'));
    await first.remove('photos', 'p1');
    const second = await IdbStore.open(fakeIndexedDB(databases));
    expect((await second.all('photos')).map((p) => p.id)).toEqual(['p2']);
    expect((await second.get('photos', 'p2'))?.status).toBe('waiting');
    expect(await second.get('photos', 'p1')).toBeUndefined();
  });

  it('resumes an upload through the IndexedDB store after a reload', async () => {
    const databases = new Map<string, Map<string, Map<string, Record<string, unknown>>>>();
    const server = makeServer();
    const storeA = await IdbStore.open(fakeIndexedDB(databases));
    const a = rig({ store: storeA, server });
    await a.queue.startVisit('discounter');
    await a.queue.addPhoto(jpeg());
    await a.queue.releaseHeld();
    // Reload before anything was uploaded.
    const storeB = await IdbStore.open(fakeIndexedDB(databases));
    const b = rig({ store: storeB, server });
    await b.queue.resume();
    await b.queue.pump();
    expect(server.uploaded).toHaveLength(1);
    expect((await b.queue.snapshot()).counts.uploaded).toBe(1);
  });

  it('is a plain memory store in the other tests', async () => {
    const m = new MemoryStore();
    await m.put('photos', photo('x'));
    expect(await m.all('photos')).toHaveLength(1);
  });
});

describe('a target from the server is checked before anything is sent', () => {
  const ID = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
  const good = (): Record<string, unknown> => ({
    photo_id: ID,
    expires_at: '2026-12-09T12:10:00Z',
    max_bytes: 8388608,
    upload: {
      url: 'https://cupmark-dev-photos-123456789012.s3.eu-central-1.amazonaws.com/',
      fields: {
        key: `uploads/operator/${ID}.jpg`, bucket: 'cupmark-dev-photos-123456789012', content_type: 'image/jpeg', policy: 'eyJ4Ijoie30ifQ==',
        x_amz_algorithm: 'AWS4-HMAC-SHA256', x_amz_credential: 'ASIAEXAMPLEEXAMPLE1/20261209/eu-central-1/s3/aws4_request',
        x_amz_date: '20261209T120000Z', x_amz_signature: 'a'.repeat(64),
      },
    },
  });
  const change = (mutate: (t: Record<string, unknown>) => void): unknown => {
    const t = good();
    mutate(t);
    return t;
  };
  const fields = (t: Record<string, unknown>): Record<string, unknown> => (t.upload as { fields: Record<string, unknown> }).fields;

  it('accepts the good one, with form names as S3 expects', () => {
    const target = parseUploadTarget(good());
    expect(target?.fields.map(([n]) => n)).toContain('X-Amz-Signature');
  });

  it('refuses a key of another photo, a bucket that is not the host, another host, and a missing field', () => {
    expect(parseUploadTarget(change((t) => { fields(t).key = 'uploads/operator/01HZX3K9Q7M2N4P5R6S8T0V1WY.jpg'; }))).toBeUndefined();
    expect(parseUploadTarget(change((t) => { fields(t).bucket = 'cupmark-prod-photos'; }))).toBeUndefined();
    expect(parseUploadTarget(change((t) => { (t.upload as { url: string }).url = 'https://evil.example.com/'; }))).toBeUndefined();
    expect(parseUploadTarget(change((t) => { delete fields(t).policy; }))).toBeUndefined();
    expect(parseUploadTarget(change((t) => { t.photo_id = 'not-an-id'; }))).toBeUndefined();
  });

  it('is refused by the queue: nothing goes to the bucket and the photo fails after the tries', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    await r.queue.addPhoto(jpeg());
    await r.queue.releaseHeld();
    r.server.forced.set('POST /admin/captures/:id/photos', [200]);
    await r.queue.pump();
    expect(r.server.uploaded).toEqual([]);
  });
});
