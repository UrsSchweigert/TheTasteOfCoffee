// The tutorial photo store (M10-T16, M10-T17; ADR 0092 points 5 and 8): keys from ULIDs only, the presigned POST signed for real
// (locally, no request is sent) and pinned to the exact staging key, image/jpeg, 1 byte to 8 MiB and 10 minutes, the write of the
// stripped copy under tutorial/ only, and the read of it.
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { InvalidPhotoIdError } from '../../src/images/label-photo-store.ts';
import { MAX_TUTORIAL_PICTURE_BYTES, TUTORIAL_PREFIX, s3TutorialPhotoStore, s3TutorialPictureReader, tutorialPhotoKey } from '../../src/images/tutorial-photo-store.ts';
import { VersionedBucket } from '../s3-fakes.ts';

const BUCKET = 'cupmark-dev-photos-000000000000';
const PHOTO = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';
const FAKE_CREDENTIALS = { accessKeyId: 'TESTACCESSKEYID00000', secretAccessKey: 'not-a-real-secret', sessionToken: 'bm90LWEtcmVhbC10b2tlbg==' };

function signingOnlyClient(): S3Client {
  return new S3Client({ region: 'eu-central-1', credentials: FAKE_CREDENTIALS, requestHandler: { handle: () => Promise.reject(new Error('no request may be sent')) } });
}

describe('keys', () => {
  it('are built from ULIDs only, under tutorial/', () => {
    expect(tutorialPhotoKey(PHOTO)).toBe(`${TUTORIAL_PREFIX}${PHOTO}.jpg`);
    expect(TUTORIAL_PREFIX).toBe('tutorial/');
    for (const bad of ['', 'x', `${PHOTO}/../x`, `${PHOTO}.jpg`, PHOTO.toLowerCase(), `${PHOTO}#`, '../etc']) expect(() => tutorialPhotoKey(bad), bad).toThrow(InvalidPhotoIdError);
  });

  it('the stored key is outside uploads/, whose lifecycle rule expires the raw upload', () => {
    expect(tutorialPhotoKey(PHOTO).startsWith('uploads/')).toBe(false);
  });
});

describe('the presigned POST (the upload policy of ADR 0092 point 5)', () => {
  it('is signed for the exact staging key, image/jpeg, 1 byte to 8 MiB and 10 minutes', async () => {
    const store = s3TutorialPhotoStore(signingOnlyClient(), BUCKET);
    const issuedAt = new Date('2026-12-14T12:00:00.000Z');
    const upload = await store?.presignUpload(PHOTO, issuedAt);
    expect(upload).toBeDefined();
    expect(upload?.upload.url).toBe(`https://${BUCKET}.s3.eu-central-1.amazonaws.com/`);
    expect(upload?.upload.fields).toMatchObject({ key: `uploads/operator/${PHOTO}.jpg`, bucket: BUCKET, content_type: 'image/jpeg' });
    expect(upload?.expires_at).toBe('2026-12-14T12:10:00.000Z');
    expect(upload?.max_bytes).toBe(8 * 1024 * 1024);
    const policy = JSON.parse(Buffer.from(upload?.upload.fields.policy ?? '', 'base64').toString('utf8')) as { conditions: unknown[]; expiration: string };
    expect(policy.conditions).toEqual(
      expect.arrayContaining([['eq', '$key', `uploads/operator/${PHOTO}.jpg`], ['content-length-range', 1, 8 * 1024 * 1024], ['eq', '$Content-Type', 'image/jpeg'], ['eq', '$bucket', BUCKET]]),
    );
    // Nothing in the policy names the tutorial prefix: a raw upload can never land there.
    expect(JSON.stringify(policy)).not.toContain('tutorial/');
    expect(Date.parse(policy.expiration) - Date.now()).toBeLessThanOrEqual(600_000);
  });

  it('has no store for a missing or foreign bucket name', () => {
    expect(s3TutorialPhotoStore(signingOnlyClient(), undefined)).toBeUndefined();
    expect(s3TutorialPhotoStore(signingOnlyClient(), 'someone-elses-bucket')).toBeUndefined();
    expect(s3TutorialPictureReader(new VersionedBucket(BUCKET).client, undefined)).toBeUndefined();
    expect(s3TutorialPictureReader(new VersionedBucket(BUCKET).client, 'someone-elses-bucket')).toBeUndefined();
  });
});

describe('writing and reading the stripped copy', () => {
  it('writes the bytes to tutorial/<id>.jpg as image/jpeg with no other attribute, and the reader gets exactly them', async () => {
    const bucket = new VersionedBucket(BUCKET);
    const store = s3TutorialPhotoStore(bucket.client, BUCKET);
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    await store?.putTutorialPhoto(PHOTO, bytes);
    expect(bucket.keys()).toEqual([`tutorial/${PHOTO}.jpg`]);
    const put = bucket.sent.find((sent) => sent.name === 'PutObject');
    expect(put?.input).toMatchObject({ Bucket: BUCKET, Key: `tutorial/${PHOTO}.jpg`, ContentType: 'image/jpeg' });
    expect(Object.keys(put?.input ?? {}).sort()).toEqual(['Body', 'Bucket', 'ContentLength', 'ContentType', 'Key']);
    expect(await s3TutorialPictureReader(bucket.client, BUCKET)?.getTutorialPhoto(PHOTO)).toEqual(bytes);
  });

  it('reads only under tutorial/, answers undefined for a missing object, an over-size one and a denied key, and sends no write', async () => {
    const bucket = new VersionedBucket(BUCKET);
    const reader = s3TutorialPictureReader(bucket.client, BUCKET);
    expect(await reader?.getTutorialPhoto(PHOTO)).toBeUndefined();
    bucket.put(`uploads/operator/${PHOTO}.jpg`, 'raw');
    bucket.put(`catalogue/${PHOTO}.jpg`, 'other');
    expect(await reader?.getTutorialPhoto(PHOTO)).toBeUndefined();
    bucket.putBytes(`tutorial/${PHOTO}.jpg`, new Uint8Array(MAX_TUTORIAL_PICTURE_BYTES + 1));
    expect(await reader?.getTutorialPhoto(PHOTO)).toBeUndefined();
    bucket.failWith = () => Object.assign(new Error('denied'), { name: 'AccessDenied' });
    expect(await reader?.getTutorialPhoto(PHOTO)).toBeUndefined();
    bucket.failWith = () => Object.assign(new Error('down'), { name: 'InternalError' });
    await expect(reader?.getTutorialPhoto(PHOTO)).rejects.toThrow();
    const keys = bucket.sent.filter((sent) => sent.name === 'GetObject').map((sent) => String(sent.input.Key));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((key) => key === `tutorial/${PHOTO}.jpg`)).toBe(true);
    expect(bucket.sent.filter((sent) => sent.name !== 'GetObject')).toEqual([]);
    await expect(reader?.getTutorialPhoto('../x')).rejects.toThrow(InvalidPhotoIdError);
  });
});
