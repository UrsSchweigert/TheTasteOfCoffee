// GET /tutorial_pictures/{picture_id} (M10-T17; ADR 0092 point 9): the stripped picture of a published revision, nothing else.
import { describe, expect, it } from 'vitest';
import { createTutorialsReadApi, getTutorialPicture } from '../../src/api/tutorials.ts';
import type { TutorialsDependencies } from '../../src/api/tutorials.ts';
import { s3TutorialPictureReader } from '../../src/images/tutorial-photo-store.ts';
import { photoWorld } from '../admin/tutorial-support.ts';
import type { PhotoWorld } from '../admin/tutorial-support.ts';
import { PHOTO_BUCKET } from '../admin/capture-support.ts';
import { minimalJpeg } from '../images/jpeg-fixtures.ts';
import { apiEvent } from './helpers.ts';

const UNKNOWN = '01JABCDEFGHJKMNPQRSTVWXYZ0';

/** Sets a hero photo in the draft of `method` and returns its id. */
async function heroPhoto(w: PhotoWorld, method: string): Promise<string> {
  const id = await w.target(method);
  w.upload(id, minimalJpeg());
  const done = await w.call('POST', `/admin/tutorials/${method}/photos/${id}/complete`);
  if (done.statusCode !== 200) throw new Error(`complete ${String(done.statusCode)}`);
  return id;
}

async function publish(w: PhotoWorld, method: string, expected: number): Promise<void> {
  await w.edit(method, expected);
  const dry = w.json(await w.call('POST', `/admin/tutorials/${method}/publication/dry_run`, { body: { expected_revision: expected } }));
  const done = await w.call('POST', `/admin/tutorials/${method}/publication`, { body: { expected_revision: expected, confirmation_id: dry.confirmation_id } });
  if (done.statusCode !== 200) throw new Error(`publish ${String(done.statusCode)}`);
}

function deps(w: PhotoWorld, on = true, bucket: string | null = PHOTO_BUCKET): TutorialsDependencies {
  return { store: w.store, enabled: () => Promise.resolve(on), pictures: s3TutorialPictureReader(w.bucket.client, bucket ?? undefined) };
}

describe('the picture route', () => {
  it('answers a published picture with the stripped JPEG and the pinned immutable headers', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    const result = (await getTutorialPicture(deps(w), id)).result;
    expect(result.statusCode).toBe(200);
    expect(result.isBase64Encoded).toBe(true);
    expect(result.headers).toMatchObject({ 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable' });
    const bytes = Buffer.from(result.body ?? '', 'base64');
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });

  it('is 404 for a draft-only picture, even though the stripped copy exists in the bucket', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    expect([...w.bucket.keys()].some((key) => key === `tutorial/${id}.jpg`)).toBe(true);
    expect((await getTutorialPicture(deps(w), id)).result.statusCode).toBe(404);
  });

  it('is 404 for a picture that was replaced in the draft and not published, 200 for the published one', async () => {
    const w = photoWorld();
    const first = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    const second = await heroPhoto(w, 'v60');
    expect((await getTutorialPicture(deps(w), first)).result.statusCode).toBe(200);
    expect((await getTutorialPicture(deps(w), second)).result.statusCode).toBe(404);
  });

  it('keeps answering a picture that a later revision dropped (the pointer stays until the operator withdraws it, M10-T26a)', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    expect((await w.call('DELETE', '/admin/tutorials/v60/hero_photo')).statusCode).toBeLessThan(300);
    await publish(w, 'v60', 1);
    expect((await getTutorialPicture(deps(w), id)).result.statusCode).toBe(200);
  });

  it('is 404 for an unknown id and 400 for a malformed one', async () => {
    const w = photoWorld();
    expect((await getTutorialPicture(deps(w), UNKNOWN)).result.statusCode).toBe(404);
    for (const bad of ['x', 'bad id', '01jabcdefghjkmnpqrstvwxyz0', '../etc']) expect((await getTutorialPicture(deps(w), bad)).result.statusCode, bad).toBe(400);
  });

  it('is 404 without a bucket, without the feature and while the switch is off', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    expect((await getTutorialPicture(deps(w, true, null), id)).result.statusCode).toBe(404);
    expect((await getTutorialPicture(deps(w, true, 'someone-elses-bucket'), id)).result.statusCode).toBe(404);
    expect((await getTutorialPicture(undefined, id)).result.statusCode).toBe(404);
    expect((await getTutorialPicture(deps(w, false), id)).result.statusCode).toBe(404);
  });

  it('is 404 when the object is gone and 500 when it is not a JPEG', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    w.bucket.put(`tutorial/${id}.jpg`, 'not a jpeg at all');
    const bad = await getTutorialPicture(deps(w), id);
    expect(bad.result.statusCode).toBe(500);
    expect(bad.error).toBe('TutorialPictureNotJpeg');
    w.bucket.objects.delete(`tutorial/${id}.jpg`);
    expect((await getTutorialPicture(deps(w), id)).result.statusCode).toBe(404);
  });

  it('reads only under tutorial/ and logs the operation, status and request id only', async () => {
    const w = photoWorld();
    const id = await heroPhoto(w, 'v60');
    await publish(w, 'v60', 0);
    const logs: object[] = [];
    const api = createTutorialsReadApi({ tutorials: deps(w), log: (entry) => logs.push(entry) });
    const event = (path: string, query = '') => ({ ...apiEvent('GET', path), rawPath: path, rawQueryString: query });
    const ok = await api(event(`/tutorial_pictures/${id}`));
    expect(ok.statusCode).toBe(200);
    expect((await api(event(`/tutorial_pictures/${id}`, 'a=1'))).statusCode).toBe(400);
    expect((await api(event(`/tutorial_pictures/${UNKNOWN}`))).statusCode).toBe(404);
    expect(logs).toHaveLength(3);
    for (const entry of logs) {
      expect(Object.keys(entry).sort()).toEqual(expect.arrayContaining(['operation', 'request_id', 'status']));
      expect(JSON.stringify(entry)).not.toContain(id);
      expect((entry as { operation: string }).operation).toBe('getTutorialPicture');
    }
  });
});
