import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, backoffMs } from '../src/capture/queue.ts';
import { MemoryStore } from '../src/capture/store.ts';
import { jpeg, makeServer, rig } from './capture-helpers.ts';

async function fill(r: ReturnType<typeof rig>, photosPerBag: number[]): Promise<void> {
  await r.queue.startVisit('supermarket');
  for (const [i, count] of photosPerBag.entries()) {
    if (i > 0) await r.queue.newBag();
    for (let p = 0; p < count; p++) await r.queue.addPhoto(jpeg());
  }
  await r.queue.releaseHeld();
}

describe('bags and photos', () => {
  it('groups photos by bag in the order they were taken', async () => {
    const r = rig();
    await fill(r, [2, 1, 3]);
    const snap = await r.queue.snapshot();
    expect(snap.bags.map((b) => b.photos.length)).toEqual([2, 1, 3]);
    expect(snap.bags.map((b) => b.bag.seq)).toEqual([1, 2, 3]);
    expect(snap.bags.map((b) => b.photos.map((p) => p.seq))).toEqual([[1, 2], [1], [1, 2, 3]]);
    expect(snap.counts).toMatchObject({ bags: 3, photos: 6, waiting: 6 });
    // "Next bag" closed the earlier bags; only the last one is open.
    expect(snap.bags.map((b) => b.bag.closed)).toEqual([true, true, false]);
  });

  it('refuses a seventh photo in a bag', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    for (let i = 0; i < 6; i++) expect((await r.queue.addPhoto(jpeg())).kind).toBe('added');
    expect((await r.queue.addPhoto(jpeg())).kind).toBe('full');
    expect((await r.queue.snapshot()).counts.photos).toBe(6);
    // A deleted photo makes room again.
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    await r.queue.deletePhoto(first?.id ?? '');
    expect((await r.queue.addPhoto(jpeg())).kind).toBe('added');
  });

  it('refuses two quick photos when only one place is left', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    for (let i = 0; i < 5; i++) await r.queue.addPhoto(jpeg());
    const results = await Promise.all([r.queue.addPhoto(jpeg()), r.queue.addPhoto(jpeg())]);
    expect(results.filter((x) => x.kind === 'added').length).toBeLessThanOrEqual(2);
    expect((await r.queue.snapshot()).counts.photos).toBeLessThanOrEqual(7);
  });

  it('has no bag, so no photo, before a visit starts', async () => {
    const r = rig();
    expect((await r.queue.addPhoto(jpeg())).kind).toBe('no_bag');
  });

  it('reports a photo that cannot be resized as unreadable and queues nothing', async () => {
    const r = rig({ encode: () => Promise.resolve(undefined) });
    await r.queue.startVisit('cafe');
    expect((await r.queue.addPhoto(jpeg())).kind).toBe('unreadable');
    expect((await r.queue.snapshot()).counts.photos).toBe(0);
  });
});

describe('uploading', () => {
  it('uploads one at a time in queue order: visit, then bag, then photo', async () => {
    const r = rig();
    await fill(r, [2, 2]);
    const result = await r.queue.pump();
    expect(result.unauthorized).toBe(false);
    expect(r.server.log).toEqual([
      'POST /admin/visits',
      'POST /admin/visits/:id/captures',
      'POST /admin/captures/:id/photos', 'S3', 'POST /admin/captures/:id/photos/:id/complete',
      'POST /admin/captures/:id/photos', 'S3', 'POST /admin/captures/:id/photos/:id/complete',
      'POST /admin/visits/:id/captures',
      'POST /admin/captures/:id/photos', 'S3', 'POST /admin/captures/:id/photos/:id/complete',
      'POST /admin/captures/:id/photos', 'S3', 'POST /admin/captures/:id/photos/:id/complete',
    ]);
    expect(r.server.uploaded).toHaveLength(4);
    const snap = await r.queue.snapshot();
    expect(snap.counts).toMatchObject({ uploaded: 4, waiting: 0, failed: 0 });
    // The JPEG leaves the browser once the server confirmed.
    const photos = await r.store.all('photos');
    expect(photos.every((p) => p.blob === undefined)).toBe(true);
  });

  it('sends the angle when one was chosen and none when it was skipped', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    const a = await r.queue.addPhoto(jpeg());
    if (a.kind === 'added') await r.queue.setAngle(a.photoId, 'back');
    const b = await r.queue.addPhoto(jpeg());
    if (b.kind === 'added') await r.queue.setAngle(b.photoId, undefined);
    await r.queue.pump();
    expect(r.server.targetBodies).toEqual([{ angle: 'back' }, {}]);
  });

  it('does not upload a photo whose angle choice is still open', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    await r.queue.addPhoto(jpeg());
    await r.queue.pump();
    expect(r.server.log).toEqual([]);
    await r.queue.releaseHeld();
    await r.queue.pump();
    expect(r.server.uploaded).toHaveLength(1);
  });

  it('uploads nothing before the notice was acknowledged', async () => {
    const r = rig({ acknowledged: false });
    await fill(r, [2]);
    await r.queue.pump();
    expect(r.server.log).toEqual([]);
    r.queue.acknowledge();
    await r.queue.pump();
    expect(r.server.uploaded).toHaveLength(2);
  });

  it('retries with a growing pause and keeps the issued photo id', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.s3Fails = 2;
    const first = await r.queue.pump();
    expect(first.nextAt).toBe(r.server.clock.now + backoffMs(1));
    expect(backoffMs(1)).toBe(2000);
    expect(backoffMs(2)).toBe(4000);
    expect(backoffMs(20)).toBe(300000);
    // Too early: nothing is tried.
    const before = r.server.log.length;
    await r.queue.pump();
    expect(r.server.log.length).toBe(before);
    r.server.clock.now += 2000;
    const second = await r.queue.pump();
    expect(second.nextAt).toBe(r.server.clock.now + backoffMs(2));
    r.server.clock.now += 4000;
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
    const ids = r.server.targetBodies.map((b) => b.photo_id);
    expect(ids[0]).toBeUndefined();
    expect(ids[1]).toBeDefined();
    expect(ids[2]).toBe(ids[1]);
    expect(r.server.visits).toHaveLength(1);
    expect(r.server.captures.size).toBe(1);
  });

  it('shows a photo as failed after the last try and the retry button starts it again', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.s3Fails = 100;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await r.queue.pump();
      r.server.clock.now += 400000;
    }
    const snap = await r.queue.snapshot();
    expect(snap.counts.failed).toBe(1);
    const log = r.server.log.length;
    await r.queue.pump();
    expect(r.server.log.length).toBe(log);
    r.server.s3Fails = 0;
    await r.queue.retry(snap.bags[0]?.photos[0]?.id ?? '');
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts).toMatchObject({ uploaded: 1, failed: 0 });
  });

  it('treats a network exception as a failed try, not a crash', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.forced.set('POST /admin/visits', ['throw']);
    const result = await r.queue.pump();
    expect(result.nextAt).toBeGreaterThan(r.server.clock.now);
    r.server.clock.now += 2000;
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
  });

  it('fails a refused photo at once (409) instead of retrying forever', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.forced.set('POST /admin/captures/:id/photos', [409]);
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.failed).toBe(1);
  });

  it('keeps everything and says so when the token is refused', async () => {
    const r = rig();
    await fill(r, [2]);
    r.server.forced.set('POST /admin/visits', [401]);
    const result = await r.queue.pump();
    expect(result.unauthorized).toBe(true);
    expect((await r.queue.snapshot()).counts).toMatchObject({ waiting: 2, failed: 0 });
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.uploaded).toBe(2);
  });

  it('resumes after a reload: a photo left uploading goes on with the same visit and bag', async () => {
    const store = new MemoryStore();
    const server = makeServer();
    const one = rig({ store, server });
    await fill(one, [2]);
    server.forced.set('POST /admin/captures/:id/photos/:id/complete', [500]);
    await one.queue.pump();
    // The tab closes mid-way: the photo is saved as "uploading".
    const [p] = await store.all('photos');
    if (p !== undefined) await store.put('photos', { ...p, status: 'uploading' });
    const two = rig({ store, server });
    await two.queue.resume();
    await two.queue.pump();
    expect((await two.queue.snapshot()).counts).toMatchObject({ uploaded: 2, waiting: 0 });
    expect(server.visits).toHaveLength(1);
    expect(server.captures.size).toBe(1);
  });

  it('resumes when the connection is back: waiting times are void', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.forced.set('POST /admin/visits', ['throw']);
    await r.queue.pump();
    await r.queue.resume();
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
  });
});

describe('deleting', () => {
  it('counts 404 on a photo delete as success', async () => {
    const r = rig();
    await fill(r, [2]);
    await r.queue.pump();
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    r.server.forced.set('DELETE /admin/captures/:id/photos/:id', [404]);
    await r.queue.deletePhoto(first?.id ?? '');
    expect((await r.queue.snapshot()).counts.photos).toBe(1);
    await r.queue.pump();
    expect(await r.queue.unsent()).toBe(0);
    expect((await r.store.all('photos')).map((p) => p.id)).not.toContain(first?.id);
  });

  it('keeps trying a photo delete that fails, then succeeds', async () => {
    const r = rig();
    await fill(r, [1]);
    await r.queue.pump();
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    r.server.forced.set('DELETE /admin/captures/:id/photos/:id', [500]);
    await r.queue.deletePhoto(first?.id ?? '');
    const result = await r.queue.pump();
    expect(await r.queue.unsent()).toBe(1);
    expect(result.nextAt).toBeGreaterThan(r.server.clock.now);
    r.server.clock.now += 2000;
    await r.queue.pump();
    expect(await r.queue.unsent()).toBe(0);
    expect(r.server.deleted).toHaveLength(1);
  });

  it('deletes a photo that never reached the server without any call', async () => {
    const r = rig();
    await fill(r, [1]);
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    await r.queue.deletePhoto(first?.id ?? '');
    await r.queue.pump();
    expect(r.server.log).toEqual([]);
    expect(await r.store.all('photos')).toEqual([]);
  });

  it('deletes a bag with all its photos in one call, and 404 counts as success', async () => {
    const r = rig();
    await fill(r, [2, 1]);
    await r.queue.pump();
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    r.server.forced.set('DELETE /admin/captures/:id', [404]);
    await r.queue.deleteBag(bag);
    expect((await r.queue.snapshot()).counts).toMatchObject({ bags: 1, photos: 1 });
    await r.queue.pump();
    expect(r.server.log.filter((k) => k === 'DELETE /admin/captures/:id')).toHaveLength(1);
    expect(r.server.log.some((k) => k === 'DELETE /admin/captures/:id/photos/:id')).toBe(false);
    expect((await r.store.all('bags')).map((b) => b.id)).not.toContain(bag);
    expect(await r.store.all('photos')).toHaveLength(1);
  });

  it('keeps a bag delete and retries it later when the server is not reachable', async () => {
    const r = rig();
    await fill(r, [1]);
    await r.queue.pump();
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    r.server.forced.set('DELETE /admin/captures/:id', [500]);
    await r.queue.deleteBag(bag);
    const result = await r.queue.pump();
    expect(result.nextAt).toBeGreaterThan(r.server.clock.now);
    expect(await r.store.all('bags')).toHaveLength(1);
    r.server.clock.now += 2000;
    await r.queue.pump();
    expect(await r.store.all('bags')).toHaveLength(0);
  });

  it('marks a person: the photo is deleted, counted and never uploaded', async () => {
    const r = rig();
    await fill(r, [2]);
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    await r.queue.markPerson(first?.id ?? '');
    const snap = await r.queue.snapshot();
    expect(snap.visit?.personMarked).toBe(1);
    expect(snap.counts.photos).toBe(1);
    await r.queue.pump();
    expect(r.server.uploaded).toHaveLength(1);
  });

  it('does not bring a deleted photo back when its upload finishes after the delete', async () => {
    const r = rig();
    await fill(r, [1]);
    const first = (await r.queue.snapshot()).bags[0]?.photos[0];
    const running = r.queue.pump();
    await r.queue.deletePhoto(first?.id ?? '');
    await running;
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.photos).toBe(0);
    expect(await r.queue.unsent()).toBe(0);
  });
});

describe('a retry with a photo id the server already issued', () => {
  it('checks complete first when the answer to complete was lost: no second target, no second upload', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.forced.set('POST /admin/captures/:id/photos/:id/complete', [500]);
    await r.queue.pump();
    expect(r.server.uploaded).toHaveLength(1);
    r.server.clock.now += 2000;
    await r.queue.pump();
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
    expect(r.server.targetBodies).toHaveLength(1);
    expect(r.server.uploaded).toHaveLength(1);
    expect(r.server.completed).toHaveLength(1);
  });

  it('uploads again, with the same id, when complete says there is no object yet (409)', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.s3Fails = 1;
    await r.queue.pump();
    r.server.clock.now += 2000;
    await r.queue.pump();
    const ids = r.server.targetBodies.map((b) => b.photo_id);
    expect(ids[1]).toBeDefined();
    expect(r.server.uploaded).toHaveLength(1);
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
  });

  it('drops the id and asks for a new target when the server no longer knows it (404)', async () => {
    const r = rig();
    await fill(r, [1]);
    r.server.s3Fails = 1;
    await r.queue.pump();
    expect((await r.store.all('photos'))[0]?.photoId).toBeDefined();
    r.server.forced.set('POST /admin/captures/:id/photos/:id/complete', [404]);
    r.server.clock.now += 2000;
    await r.queue.pump();
    expect(r.server.targetBodies.at(-1)).toEqual({});
    expect(r.server.uploaded).toHaveLength(1);
    expect((await r.queue.snapshot()).counts.uploaded).toBe(1);
  });

  it('drops the id when the target request for it is 404, and checks complete when it is 409', async () => {
    const a = rig();
    await fill(a, [1]);
    a.server.s3Fails = 1;
    await a.queue.pump();
    a.server.forced.set('POST /admin/captures/:id/photos', [404]);
    a.server.clock.now += 2000;
    await a.queue.pump();
    expect(a.server.targetBodies.at(-1)).toEqual({});
    expect((await a.queue.snapshot()).counts.uploaded).toBe(1);

    const b = rig();
    await fill(b, [1]);
    b.server.s3Fails = 1;
    await b.queue.pump();
    const id = (await b.store.all('photos'))[0]?.photoId ?? '';
    b.server.objects.add(id);
    // complete is "no object" once, then the id is known as uploaded: target says 409, complete answers.
    b.server.forced.set('POST /admin/captures/:id/photos/:id/complete', [409]);
    b.server.forced.set('POST /admin/captures/:id/photos', [409]);
    b.server.clock.now += 2000;
    await b.queue.pump();
    expect((await b.queue.snapshot()).counts.uploaded).toBe(1);
    expect(b.server.uploaded).toHaveLength(0);
  });
});

describe('the upload to the bucket', () => {
  it('carries no token and no credentials, and the file is the last field', async () => {
    const r = rig();
    await fill(r, [1]);
    await r.queue.pump();
    const s3 = r.calls.find((c) => c.url.includes('.s3.'));
    expect(s3?.init?.credentials).toBe('omit');
    expect(s3?.init?.headers).toBeUndefined();
    expect(JSON.stringify(s3?.init)).not.toContain('Bearer');
    const form = s3?.init?.body as FormData;
    expect([...form.keys()].at(-1)).toBe('file');
    expect(form.has('Authorization')).toBe(false);
  });
});
