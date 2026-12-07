// The pictures bucket (M7-T93) against a fake S3 client: the key, the bucket
// name rule, what is written, and what a missing or odd object does.
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { MAX_COPY_BYTES, InvalidPictureIdError, PictureCopyTooLargeError, pictureObjectKey, s3PictureStorage } from '../../src/pictures/store.ts';

const BUCKET = 'cupmark-catalogue-pictures-dev';
const ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';
const LAST_MODIFIED = new Date('2026-12-07T09:00:00.000Z');

interface Sent {
  readonly name: string;
  readonly input: Record<string, unknown>;
}

function fakeS3(handle: (command: unknown) => unknown): { client: Pick<S3Client, 'send'>; sent: Sent[] } {
  const sent: Sent[] = [];
  const client = {
    send: (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      try {
        return Promise.resolve(handle(command));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('failed'));
      }
    },
  } as unknown as Pick<S3Client, 'send'>;
  return { client, sent };
}

const awsError = (name: string): Error => Object.assign(new Error('the service said no'), { name });

const body = (bytes: Uint8Array): { transformToByteArray: () => Promise<Uint8Array> } => ({ transformToByteArray: () => Promise.resolve(bytes) });

describe('the key and the bucket', () => {
  it('is <id>.jpg, from a valid id only', () => {
    expect(pictureObjectKey(ID)).toBe(`${ID}.jpg`);
    for (const bad of ['', '../x', `${ID}/../x`, 'abc', ID.toLowerCase(), `${ID}.jpg`, 'https://shop.example/a.jpg']) {
      expect(() => pictureObjectKey(bad)).toThrow(InvalidPictureIdError);
    }
  });

  it('is only this project\'s bucket: cupmark- names, nothing else, nothing missing', () => {
    const { client } = fakeS3(() => ({}));
    expect(s3PictureStorage(client, BUCKET)).toBeDefined();
    for (const bad of [undefined, '', 'dersschweigert-assets', 'other-bucket', 'cupmark-', 'CUPMARK-x', 'cupmark-a--b']) {
      expect(s3PictureStorage(client, bad)).toBeUndefined();
    }
  });
});

describe('put', () => {
  it('writes the bytes under the key with the image type, with no metadata and no tags', async () => {
    const { client, sent } = fakeS3(() => ({}));
    await s3PictureStorage(client, BUCKET)?.put(ID, Uint8Array.of(0xff, 0xd8, 0xff, 1));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.name).toBe(PutObjectCommand.name);
    expect(sent[0]?.input).toStrictEqual({ Bucket: BUCKET, Key: `${ID}.jpg`, Body: Uint8Array.of(0xff, 0xd8, 0xff, 1), ContentType: 'image/jpeg', ContentLength: 4 });
  });

  it('refuses a copy over the limit, and an S3 failure is thrown (no id, key or bucket in it)', async () => {
    const { client } = fakeS3(() => {
      throw awsError('InternalError');
    });
    await expect(s3PictureStorage(client, BUCKET)?.put(ID, new Uint8Array(MAX_COPY_BYTES + 1))).rejects.toBeInstanceOf(PictureCopyTooLargeError);
    await expect(s3PictureStorage(client, BUCKET)?.put(ID, Uint8Array.of(1))).rejects.toMatchObject({ name: 'InternalError', message: 'the service said no' });
  });
});

describe('get', () => {
  it('reads the copy and its time', async () => {
    const { client, sent } = fakeS3(() => ({ Body: body(Uint8Array.of(0xff, 0xd8, 0xff, 1)), ContentLength: 4, LastModified: LAST_MODIFIED }));
    expect(await s3PictureStorage(client, BUCKET)?.get(ID)).toStrictEqual({ bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), storedAt: LAST_MODIFIED });
    expect(sent[0]?.name).toBe(GetObjectCommand.name);
    expect(sent[0]?.input).toStrictEqual({ Bucket: BUCKET, Key: `${ID}.jpg` });
  });

  it.each(['NoSuchKey', 'NotFound', 'AccessDenied'])('%s is "no copy" (S3 says AccessDenied without s3:ListBucket)', async (name) => {
    const { client } = fakeS3(() => {
      throw awsError(name);
    });
    expect(await s3PictureStorage(client, BUCKET)?.get(ID)).toBeUndefined();
  });

  it('another failure is thrown', async () => {
    const { client } = fakeS3(() => {
      throw awsError('InternalError');
    });
    await expect(s3PictureStorage(client, BUCKET)?.get(ID)).rejects.toMatchObject({ name: 'InternalError' });
  });

  it.each([
    ['over the limit', { Body: body(new Uint8Array(1)), ContentLength: MAX_COPY_BYTES + 1, LastModified: LAST_MODIFIED }],
    ['of unknown size', { Body: body(new Uint8Array(1)), LastModified: LAST_MODIFIED }],
    ['with no time', { Body: body(new Uint8Array(1)), ContentLength: 1 }],
    ['with no body', { ContentLength: 1, LastModified: LAST_MODIFIED }],
  ])('a stored object %s is not ours: refused', async (_name, answer) => {
    const { client } = fakeS3(() => answer);
    await expect(s3PictureStorage(client, BUCKET)?.get(ID)).rejects.toBeInstanceOf(PictureCopyTooLargeError);
  });

  it('a body that is longer than it said is refused', async () => {
    const { client } = fakeS3(() => ({ Body: body(new Uint8Array(MAX_COPY_BYTES + 1)), ContentLength: 10, LastModified: LAST_MODIFIED }));
    await expect(s3PictureStorage(client, BUCKET)?.get(ID)).rejects.toBeInstanceOf(PictureCopyTooLargeError);
  });

  it('refuses a bad id before any call', async () => {
    const { client, sent } = fakeS3(() => ({}));
    await expect(s3PictureStorage(client, BUCKET)?.get('../x')).rejects.toBeInstanceOf(InvalidPictureIdError);
    expect(sent).toEqual([]);
  });
});
