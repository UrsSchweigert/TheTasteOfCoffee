// The picture service (M7-T93) over fakes: a fake store (way back and cap), a
// fake bucket, a fake source and the real tile maker. The switch, the 24-hour
// rule, the cap, and that a copy in the bucket makes no fetch.
import { describe, expect, it, vi } from 'vitest';
import { pictureId } from '../../src/coffeedb/ids.ts';
import { MAX_PICTURE_BYTES, createPictureFetcher } from '../../src/pictures/fetcher.ts';
import type { PictureFetcher, PictureFetchResult } from '../../src/pictures/fetcher.ts';
import { COPY_MAX_AGE_MS, DEFAULT_PICTURE_DAILY_CAP, createPictureService } from '../../src/pictures/service.ts';
import type { PictureServiceOptions } from '../../src/pictures/service.ts';
import type { PictureCopy, PictureStorage } from '../../src/pictures/store.ts';
import type { PictureStore, StoredPicture } from '../../src/repository/coffeedb-store.ts';
import { AccountDeletedError } from '../../src/repository/errors.ts';
import { verifiedUserId } from '../events.ts';
import { busyPixels, jpegOf, pngOf, withCameraMetadata } from './picture-fixtures.ts';

// The large pictures of M7-T109 take a moment to make and decode, many seconds when every test file runs at once: no test here may fail for its time.
vi.setConfig({ testTimeout: 180_000 });

const T0 = Date.parse('2026-12-07T10:00:00.000Z');
const HOUR = 3600 * 1000;
const ADDRESS = 'https://shop.example/pictures/coffee.jpg';
const OTHER_ADDRESS = 'https://shop.example/pictures/other.jpg';
const IMAGE_ID = pictureId(ADDRESS);
const OTHER_ID = pictureId(OTHER_ADDRESS);
const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const SOURCE_BYTES = withCameraMetadata(jpegOf(busyPixels(640, 480)));

class FakeStore implements PictureStore {
  public readonly pictures = new Map<string, StoredPicture>();
  public readonly counts = new Map<string, number>();
  public deleted = false;
  public readonly reads: string[] = [];

  public readPicture(imageId: string): Promise<StoredPicture | undefined> {
    this.reads.push(imageId);
    return Promise.resolve(this.pictures.get(imageId));
  }

  public reservePicture(user: { value: string }, cap: number): Promise<'reserved' | 'caller_cap'> {
    if (this.deleted) return Promise.reject(new AccountDeletedError('the account is deleted'));
    const count = this.counts.get(user.value) ?? 0;
    if (count >= cap) return Promise.resolve('caller_cap');
    this.counts.set(user.value, count + 1);
    return Promise.resolve('reserved');
  }
}

class FakeBucket implements PictureStorage {
  public readonly copies = new Map<string, PictureCopy>();
  public failGet = false;
  public failPut = false;
  public readonly puts: string[] = [];

  public get(imageId: string): Promise<PictureCopy | undefined> {
    if (this.failGet) return Promise.reject(new Error('bucket down'));
    return Promise.resolve(this.copies.get(imageId));
  }

  public put(imageId: string, jpeg: Uint8Array): Promise<void> {
    if (this.failPut) return Promise.reject(new Error('bucket down'));
    this.puts.push(imageId);
    this.copies.set(imageId, { bytes: jpeg, storedAt: new Date(clock.now) });
    return Promise.resolve();
  }
}

const clock = { now: T0 };

interface Rig {
  readonly service: ReturnType<typeof createPictureService>;
  readonly store: FakeStore;
  readonly bucket: FakeBucket;
  readonly fetched: string[];
  readonly state: { switchOn: boolean; answer: PictureFetchResult | (() => Promise<PictureFetchResult>) };
}

function rig(options: Partial<Pick<PictureServiceOptions, 'dailyCap' | 'storage' | 'functionMemoryMb' | 'fetch'>> & { withoutBucket?: boolean } = {}): Rig {
  clock.now = T0;
  const store = new FakeStore();
  store.pictures.set(IMAGE_ID, { imageUrl: ADDRESS, expiresAtMs: T0 + 20 * HOUR });
  const bucket = new FakeBucket();
  const fetched: string[] = [];
  const state: Rig['state'] = { switchOn: true, answer: { kind: 'ok', bytes: SOURCE_BYTES } };
  const fetch: PictureFetcher = (address) => {
    fetched.push(address);
    return typeof state.answer === 'function' ? state.answer() : Promise.resolve(state.answer);
  };
  const service = createPictureService({
    switchOn: () => Promise.resolve(state.switchOn),
    store,
    storage: options.withoutBucket === true ? undefined : bucket,
    fetch: options.fetch ?? fetch,
    now: () => clock.now,
    ...(options.dailyCap === undefined ? {} : { dailyCap: options.dailyCap }),
    ...(options.functionMemoryMb === undefined ? {} : { functionMemoryMb: options.functionMemoryMb }),
  });
  return { service, store, bucket, fetched, state };
}

describe('the switch', () => {
  it('off: not found, with no read of the way back, no fetch, no count', async () => {
    const r = rig();
    r.state.switchOn = false;
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'not_found', reason: 'off' });
    expect(r.store.reads).toEqual([]);
    expect(r.fetched).toEqual([]);
    expect(r.store.counts.size).toBe(0);
    expect(await r.service.enabled()).toBe(false);
  });

  it('on, but no bucket: off', async () => {
    const r = rig({ withoutBucket: true });
    expect(await r.service.enabled()).toBe(false);
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'not_found', reason: 'off' });
    expect(r.fetched).toEqual([]);
  });

  it('on with a bucket: enabled', async () => {
    expect(await rig().service.enabled()).toBe(true);
  });
});

describe('a known id with no copy', () => {
  it('fetches the address once, makes the tile, keeps it and serves it', async () => {
    const r = rig();
    const result = await r.service.get(ALICE, IMAGE_ID);
    expect(result.kind).toBe('ok');
    expect(r.fetched).toEqual([ADDRESS]);
    expect(r.bucket.puts).toEqual([IMAGE_ID]);
    if (result.kind === 'ok') {
      expect(result.source).toBe('made');
      expect(result.jpeg).toStrictEqual(r.bucket.copies.get(IMAGE_ID)?.bytes);
      expect(Array.from(result.jpeg.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
      expect(Buffer.from(result.jpeg).includes(Buffer.from('CAM-SECRET-123'))).toBe(false);
    }
    expect(r.store.counts.get(ALICE.value)).toBe(1);
  });

  it('a second read is the copy: no fetch, no count, whoever asks', async () => {
    const r = rig();
    await r.service.get(ALICE, IMAGE_ID);
    const again = await r.service.get(BOB, IMAGE_ID);
    expect(again.kind === 'ok' ? again.source : again.kind).toBe('copy');
    expect(r.fetched).toHaveLength(1);
    expect(r.store.counts.get(BOB.value)).toBeUndefined();
    expect(r.store.counts.get(ALICE.value)).toBe(1);
  });

  it('a copy that is there makes no fetch and does not even need the cap', async () => {
    const r = rig({ dailyCap: 0 });
    r.bucket.copies.set(IMAGE_ID, { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), storedAt: new Date(T0 - HOUR) });
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'ok', jpeg: Uint8Array.of(0xff, 0xd8, 0xff, 1), source: 'copy' });
    expect(r.fetched).toEqual([]);
  });

  it('the address that is fetched is the one of the way back, never one from the caller', async () => {
    const r = rig();
    r.store.pictures.set(OTHER_ID, { imageUrl: OTHER_ADDRESS, expiresAtMs: T0 + HOUR });
    await r.service.get(ALICE, OTHER_ID);
    expect(r.fetched).toEqual([OTHER_ADDRESS]);
  });
});

describe('never past the record cache, never older than a day', () => {
  it('an id whose record has expired is not found: no copy served, no fetch', async () => {
    const r = rig();
    r.bucket.copies.set(IMAGE_ID, { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), storedAt: new Date(T0) });
    clock.now = T0 + 20 * HOUR;
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'not_found', reason: 'unknown' });
    clock.now = T0 + 21 * HOUR;
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'not_found', reason: 'unknown' });
    expect(r.fetched).toEqual([]);
  });

  it('the store forgetting the id (it expired there) is not found', async () => {
    const r = rig();
    r.store.pictures.clear();
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'not_found', reason: 'unknown' });
  });

  it('a copy that has outlived its record is not served even if the store still names the id', async () => {
    const r = rig();
    // The record is live by the store's clock but its own time has run out by this one.
    r.store.pictures.set(IMAGE_ID, { imageUrl: ADDRESS, expiresAtMs: T0 + HOUR });
    r.bucket.copies.set(IMAGE_ID, { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), storedAt: new Date(T0) });
    clock.now = T0 + HOUR - 1;
    expect((await r.service.get(ALICE, IMAGE_ID)).kind).toBe('ok');
    clock.now = T0 + HOUR;
    expect((await r.service.get(ALICE, IMAGE_ID)).kind).toBe('not_found');
  });

  it('a copy of 24 hours or more is made again (the record was refreshed meanwhile)', async () => {
    const r = rig();
    r.bucket.copies.set(IMAGE_ID, { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), storedAt: new Date(T0) });
    r.store.pictures.set(IMAGE_ID, { imageUrl: ADDRESS, expiresAtMs: T0 + 40 * HOUR });
    clock.now = T0 + COPY_MAX_AGE_MS - 1;
    expect((await r.service.get(ALICE, IMAGE_ID)).kind === 'ok' && r.fetched.length === 0).toBe(true);
    clock.now = T0 + COPY_MAX_AGE_MS;
    const made = await r.service.get(ALICE, IMAGE_ID);
    expect(made.kind === 'ok' ? made.source : made.kind).toBe('made');
    expect(r.fetched).toEqual([ADDRESS]);
  });
});

describe('the caller\'s daily picture cap', () => {
  it('is its own count (a default of 200) and stops the fetches past it, with 429 semantics', async () => {
    expect(DEFAULT_PICTURE_DAILY_CAP).toBe(200);
    const r = rig({ dailyCap: 2 });
    for (const n of [1, 2, 3]) {
      const id = pictureId(`https://shop.example/${String(n)}.jpg`);
      r.store.pictures.set(id, { imageUrl: `https://shop.example/${String(n)}.jpg`, expiresAtMs: T0 + HOUR });
    }
    const results = [];
    for (const n of [1, 2, 3]) results.push(await r.service.get(ALICE, pictureId(`https://shop.example/${String(n)}.jpg`)));
    expect(results.map((result) => result.kind)).toEqual(['ok', 'ok', 'cap']);
    expect(r.fetched).toHaveLength(2);
    // Another caller has its own count.
    expect((await r.service.get(BOB, pictureId('https://shop.example/3.jpg'))).kind).toBe('ok');
  });

  it('counts a fetch that failed (it was outbound work) and one that returned a bad picture', async () => {
    const r = rig({ dailyCap: 5 });
    r.state.answer = { kind: 'failed', reason: 'timeout' };
    await r.service.get(ALICE, IMAGE_ID);
    r.state.answer = { kind: 'ok', bytes: Uint8Array.from(Buffer.from('<html>not a picture</html>')) };
    await r.service.get(ALICE, IMAGE_ID);
    expect(r.store.counts.get(ALICE.value)).toBe(2);
  });

  it('a cap of 0 serves copies only', async () => {
    const r = rig({ dailyCap: 0 });
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'cap' });
    expect(r.fetched).toEqual([]);
  });

  it('a deleted account is an error, not a count or a fetch', async () => {
    const r = rig();
    r.store.deleted = true;
    await expect(r.service.get(ALICE, IMAGE_ID)).rejects.toBeInstanceOf(AccountDeletedError);
    expect(r.fetched).toEqual([]);
  });
});

describe('failures are "unavailable", with a fixed word', () => {
  it.each(['timeout', 'blocked_address', 'dns', 'redirect', 'too_large', 'status', 'network', 'invalid_url'] as const)('a fetch that fails with %s', async (reason) => {
    const r = rig();
    r.state.answer = { kind: 'failed', reason };
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: `fetch_${reason}` });
    expect(r.bucket.puts).toEqual([]);
  });

  it('a body that is no picture (an HTML page, a GIF) is refused by its bytes', async () => {
    const r = rig();
    r.state.answer = { kind: 'ok', bytes: Uint8Array.from(Buffer.from('<!doctype html><html></html>')) };
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_not_image' });
    r.state.answer = { kind: 'ok', bytes: Uint8Array.from(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1')) };
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_not_image' });
    expect(r.bucket.puts).toEqual([]);
  });

  it('a bucket that cannot be read is unavailable, and nothing is fetched', async () => {
    const r = rig();
    r.bucket.failGet = true;
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'storage' });
    expect(r.fetched).toEqual([]);
  });

  it('a bucket that cannot be written still serves the picture it made, and says so', async () => {
    const r = rig();
    r.bucket.failPut = true;
    const result = await r.service.get(ALICE, IMAGE_ID);
    expect(result.kind === 'ok' ? result.source : result.kind).toBe('not_kept');
  });

  it('no result or reason carries the address', async () => {
    const r = rig();
    const results = [];
    for (const answer of [{ kind: 'failed', reason: 'network' }, { kind: 'ok', bytes: Uint8Array.of(1, 2, 3, 4) }, { kind: 'ok', bytes: SOURCE_BYTES }] as const) {
      r.state.answer = answer;
      results.push(await r.service.get(ALICE, IMAGE_ID));
    }
    expect(JSON.stringify(results.map((result) => (result.kind === 'ok' ? { ...result, jpeg: undefined } : result)))).not.toMatch(/shop\.example|coffee\.jpg/);
  });
});

describe('the larger pictures real shops serve (M7-T109)', () => {
  /** The real fetcher (its limits) over a fake host that serves `bytes` in pieces. */
  const serving = (bytes: Uint8Array): PictureFetcher =>
    createPictureFetcher({
      resolve: () => Promise.resolve(['93.184.216.34']),
      transport: () =>
        Promise.resolve({
          status: 200,
          location: undefined,
          contentLength: bytes.byteLength,
          body: (async function* () {
            await Promise.resolve();
            for (let at = 0; at < bytes.byteLength; at += 65536) yield bytes.subarray(at, at + 65536);
          })(),
          close: () => undefined,
        }),
    });

  it('a picture of more than 5 MB is fetched and gives a tile', async () => {
    const png = pngOf(busyPixels(1400, 1400));
    expect(png.byteLength).toBeGreaterThan(5_000_000);
    expect(png.byteLength).toBeLessThanOrEqual(MAX_PICTURE_BYTES);
    const r = rig({ fetch: serving(png) });
    const result = await r.service.get(ALICE, IMAGE_ID);
    expect(result.kind === 'ok' ? result.source : result).toBe('made');
    expect(r.bucket.puts).toEqual([IMAGE_ID]);
  });

  it('a 2500 x 3000 picture gives a tile', async () => {
    const r = rig();
    r.state.answer = { kind: 'ok', bytes: jpegOf(busyPixels(2500, 3000), 80) };
    const result = await r.service.get(ALICE, IMAGE_ID);
    expect(result.kind === 'ok' ? result.source : result).toBe('made');
  });

  it('a file over 8 MiB is still refused by the fetch, and nothing is kept', async () => {
    const r = rig({ fetch: serving(new Uint8Array(MAX_PICTURE_BYTES + 1)) });
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'fetch_too_large' });
    expect(r.bucket.puts).toEqual([]);
  });

  it('a picture over 9 million pixels is still refused by its header, and nothing is kept', async () => {
    const png = Buffer.from(pngOf(busyPixels(16, 16)));
    png.writeUInt32BE(3001, 16);
    png.writeUInt32BE(3000, 20);
    const r = rig();
    r.state.answer = { kind: 'ok', bytes: new Uint8Array(png) };
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_too_big' });
    expect(r.bucket.puts).toEqual([]);
  });

  it('a function too small for the decode refuses the picture instead of trying it', async () => {
    const png = Buffer.from(pngOf(busyPixels(16, 16)));
    png.writeUInt32BE(2500, 16);
    png.writeUInt32BE(3000, 20);
    const small = rig({ functionMemoryMb: 256 });
    small.state.answer = { kind: 'ok', bytes: new Uint8Array(png) };
    expect(await small.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_too_big' });
    // With the memory, the same header passes the size check (and the file fails as the fake it is).
    const large = rig({ functionMemoryMb: 1024 });
    large.state.answer = { kind: 'ok', bytes: new Uint8Array(png) };
    expect(await large.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_decode' });
    // An ordinary picture is made at 256 MB as before.
    const ordinary = rig({ functionMemoryMb: 256 });
    expect((await ordinary.service.get(ALICE, IMAGE_ID)).kind).toBe('ok');
  });
});

describe('warm: the copies of the "New today" build (M7-T100)', () => {
  function warmRig(cap?: number): Rig & { readonly job: { count: number } } {
    const r = rig();
    const job = { count: 0 };
    const service = createPictureService({
      switchOn: () => Promise.resolve(r.state.switchOn),
      store: r.store,
      storage: r.bucket,
      fetch: (address) => {
        r.fetched.push(address);
        return Promise.resolve({ kind: 'ok', bytes: SOURCE_BYTES });
      },
      now: () => clock.now,
      jobStore: {
        reserveJobPicture: (limit) => {
          if (job.count >= limit) return Promise.resolve('job_cap');
          job.count += 1;
          return Promise.resolve('reserved');
        },
      },
      ...(cap === undefined ? {} : { jobCap: cap }),
    });
    return { ...r, service, job };
  }

  it('makes the copy and keeps it, counted for the job, never for a user', async () => {
    const r = warmRig();
    expect(await r.service.warm(IMAGE_ID)).toBe('made');
    expect(r.fetched).toEqual([ADDRESS]);
    expect(r.bucket.puts).toEqual([IMAGE_ID]);
    expect(r.job.count).toBe(1);
    expect(r.store.counts.size).toBe(0);
    // A live copy makes no second fetch and no count.
    expect(await r.service.warm(IMAGE_ID)).toBe('copy');
    expect(r.fetched).toHaveLength(1);
    expect(r.job.count).toBe(1);
  });

  it('is off without a job store, with the switch off, or without a bucket; unknown ids and the job cap fetch nothing', async () => {
    const plain = rig();
    expect(await plain.service.warm(IMAGE_ID)).toBe('off');
    const r = warmRig();
    r.state.switchOn = false;
    expect(await r.service.warm(IMAGE_ID)).toBe('off');
    r.state.switchOn = true;
    expect(await r.service.warm(OTHER_ID)).toBe('unknown');
    const capped = warmRig(0);
    expect(await capped.service.warm(IMAGE_ID)).toBe('cap');
    expect(capped.fetched).toEqual([]);
  });

  it('never throws: a failed fetch is "failed"', async () => {
    const r = warmRig();
    r.store.readPicture = () => Promise.reject(new Error('table down'));
    expect(await r.service.warm(IMAGE_ID)).toBe('failed');
  });
});
