// The tile maker the picture function passes to the service (M7-T109, ADR 0090).
import { describe, expect, it } from 'vitest';
import { pictureId } from '../../src/coffeedb/ids.ts';
import { createPictureService } from '../../src/pictures/service.ts';
import type { PictureCopy, PictureStorage } from '../../src/pictures/store.ts';
import type { PictureStore, StoredPicture } from '../../src/repository/coffeedb-store.ts';
import { verifiedUserId } from '../events.ts';
import { busyPixels, pngOf } from './picture-fixtures.ts';

const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const ADDRESS = 'https://shop.example/pictures/big.png';
const IMAGE_ID = pictureId(ADDRESS);
const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');

function rig(makeTile: NonNullable<Parameters<typeof createPictureService>[0]['makeTile']>, bytes: Uint8Array) {
  const puts: string[] = [];
  const store: PictureStore = {
    readPicture: (id: string): Promise<StoredPicture | undefined> => Promise.resolve(id === IMAGE_ID ? { imageUrl: ADDRESS, expiresAtMs: T0 + 3_600_000 } : undefined),
    reservePicture: () => Promise.resolve('reserved'),
  };
  const storage: PictureStorage = {
    get: (): Promise<PictureCopy | undefined> => Promise.resolve(undefined),
    put: (id: string) => {
      puts.push(id);
      return Promise.resolve();
    },
  };
  const service = createPictureService({
    switchOn: () => Promise.resolve(true),
    store,
    storage,
    fetch: () => Promise.resolve({ kind: 'ok', bytes }),
    makeTile,
    // A small function: the pure-JavaScript maker would refuse this header, the passed one is not asked about memory.
    functionMemoryMb: 256,
    now: () => T0,
  });
  return { service, puts };
}

describe('the tile maker the picture function passes', () => {
  it('is used instead of the pure-JavaScript one: a header the small function would refuse gets its tile, and the copy is kept', async () => {
    const png = Buffer.from(pngOf(busyPixels(16, 16)));
    png.writeUInt32BE(4000, 16);
    png.writeUInt32BE(4000, 20);
    const made: number[] = [];
    const r = rig((bytes) => {
      made.push(bytes.byteLength);
      return Promise.resolve({ kind: 'ok', jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });
    }, new Uint8Array(png));
    const result = await r.service.get(ALICE, IMAGE_ID);
    expect(result.kind === 'ok' ? result.source : result).toBe('made');
    expect(made).toEqual([png.byteLength]);
    expect(r.puts).toEqual([IMAGE_ID]);
  });

  it('a refusal of the tile maker is the same 503 word, and nothing is kept', async () => {
    const r = rig(() => Promise.resolve({ kind: 'failed', reason: 'too_big' }), new Uint8Array([1, 2, 3]));
    expect(await r.service.get(ALICE, IMAGE_ID)).toStrictEqual({ kind: 'unavailable', reason: 'image_too_big' });
    expect(r.puts).toEqual([]);
  });
});
