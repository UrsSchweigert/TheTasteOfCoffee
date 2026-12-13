// The sharp tile maker of the picture function (M7-T109, ADR 0090): a big
// picture of every kind becomes the same small JPEG tile, a corrupt or
// oversized file is a fixed word and never a crash. The big pictures are made
// with sharp itself (a flat colour with a gradient, so they are small files).
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { TARGET_BYTES, TILE_SIDE } from '../../src/pictures/image.ts';
import { SHARP_MAX_PIXELS, makeTileWithSharp } from '../../src/pictures/sharp-tile.ts';
import { stripJpeg } from '../../src/images/jpeg.ts';
import { SECRETS, busyPixels, jpegOf, pngOf, webpOf, withCameraMetadata } from './picture-fixtures.ts';

const flat = (width: number, height: number, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background: channels === 4 ? { r: 200, g: 30, b: 30, alpha: 0.5 } : { r: 200, g: 30, b: 30 } } });

/** The tile's size, read back. */
async function sizeOf(jpeg: Uint8Array): Promise<{ width: number; height: number; format: string | undefined; hasExif: boolean; hasIcc: boolean }> {
  const meta = await sharp(jpeg).metadata();
  return { width: meta.width, height: meta.height, format: meta.format, hasExif: meta.exif !== undefined, hasIcc: meta.icc !== undefined };
}

async function expectTile(bytes: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const result = await makeTileWithSharp(bytes);
  if (result.kind !== 'ok') throw new Error(`expected a tile, got ${result.reason}`);
  expect(await sizeOf(result.jpeg)).toMatchObject({ width, height, format: 'jpeg', hasExif: false, hasIcc: false });
  expect(result.jpeg.byteLength).toBeLessThan(TARGET_BYTES * 1.5);
  expect(stripJpeg(result.jpeg)).toBeDefined();
  return result.jpeg;
}

describe('big pictures of every kind give the same small tile', () => {
  it('a 100-megapixel JPEG (10000 x 10000, a baseline file)', async () => {
    const file = new Uint8Array(await flat(10_000, 10_000).jpeg({ quality: 80 }).toBuffer());
    await expectTile(file, TILE_SIDE, TILE_SIDE);
  }, 60_000);

  it('a 100-megapixel PNG, a wide one at 12000 x 8000 (96 megapixels), long side 320', async () => {
    const file = new Uint8Array(await flat(12_000, 8_000).png({ compressionLevel: 1 }).toBuffer());
    await expectTile(file, TILE_SIDE, Math.round((8_000 * TILE_SIDE) / 12_000));
  }, 60_000);

  it('a progressive JPEG of 50 megapixels', async () => {
    const file = new Uint8Array(await flat(7_000, 7_000).jpeg({ progressive: true }).toBuffer());
    await expectTile(file, TILE_SIDE, TILE_SIDE);
  }, 60_000);

  it('a large WebP', async () => {
    const file = new Uint8Array(await flat(9_000, 6_000).webp().toBuffer());
    await expectTile(file, TILE_SIDE, Math.round((6_000 * TILE_SIDE) / 9_000));
  }, 60_000);

  it('a busy photo-like JPEG with a camera\'s EXIF, GPS, XMP, ICC, IPTC and comment: the tile holds none of it', async () => {
    const file = withCameraMetadata(jpegOf(busyPixels(2_400, 1_600), 90));
    const jpeg = await expectTile(file, TILE_SIDE, Math.round((1_600 * TILE_SIDE) / 2_400));
    const text = Buffer.from(jpeg).toString('latin1');
    for (const secret of SECRETS) expect(text).not.toContain(secret);
  }, 60_000);

  it('a PNG with 16 bits a sample and a transparent PNG (laid on white)', async () => {
    const deep = new Uint8Array(await sharp(Buffer.from(busyPixels(1_000, 800).data), { raw: { width: 1_000, height: 800, channels: 4 } }).toColourspace('rgb16').png().toBuffer());
    await expectTile(deep, TILE_SIDE, 256);
    const clear = new Uint8Array(await flat(2_000, 2_000, 4).png().toBuffer());
    const jpeg = await expectTile(clear, TILE_SIDE, TILE_SIDE);
    // 50 % red on white is a light red: the green channel is far above the 30 of the source.
    const { data } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(data[1] ?? 0).toBeGreaterThan(100);
  }, 60_000);

  it('a small picture is not enlarged', async () => {
    await expectTile(pngOf(busyPixels(100, 60)), 100, 60);
    await expectTile(await webpOf(busyPixels(64, 64)), 64, 64);
  });
});

describe('what is refused, by a fixed word and without a crash', () => {
  /** A PNG header that names a size; nothing after it is a picture. */
  function pngHeaderOf(width: number, height: number, interlace = 0): Uint8Array {
    const bytes = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
    bytes.writeUInt32BE(13, 8);
    bytes.write('IHDR', 12, 'latin1');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    bytes[24] = 8;
    bytes[25] = 2;
    bytes[28] = interlace;
    return new Uint8Array(bytes);
  }

  it('above the bound, from the header, before any decode', async () => {
    expect(SHARP_MAX_PIXELS).toBe(200_000_000);
    expect(await makeTileWithSharp(pngHeaderOf(15_000, 15_000))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTileWithSharp(pngHeaderOf(0xffff_ffff, 0xffff_ffff))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTileWithSharp(pngHeaderOf(0, 100))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // A real JPEG over the bound: 15000 x 15000 is 225 megapixels.
    const huge = new Uint8Array(await flat(15_000, 15_000).jpeg().toBuffer());
    expect(await makeTileWithSharp(huge)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
  }, 60_000);

  it('exactly at the bound is accepted (14142 x 14142 is under it)', async () => {
    const file = new Uint8Array(await flat(14_142, 14_142).jpeg().toBuffer());
    expect(14_142 * 14_142).toBeLessThanOrEqual(SHARP_MAX_PIXELS);
    await expectTile(file, TILE_SIDE, TILE_SIDE);
  }, 120_000);

  it('an interlaced PNG, and files that are no picture', async () => {
    expect(await makeTileWithSharp(pngHeaderOf(100, 100, 1))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
    expect(await makeTileWithSharp(new TextEncoder().encode('<html>not a picture</html>'))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
    expect(await makeTileWithSharp(new Uint8Array(0))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
    // A GIF is a picture, but not one of the three types.
    expect(await makeTileWithSharp(new Uint8Array(await flat(10, 10).gif().toBuffer()))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
  });

  it('corrupt files give "decode", never an exception', async () => {
    const good = new Uint8Array(await flat(3_000, 2_000).jpeg().toBuffer());
    // Cut off in the middle of the data.
    expect(await makeTileWithSharp(good.subarray(0, Math.floor(good.length / 2)))).toMatchObject({ kind: 'failed' });
    // Valid header, garbage after it.
    const garbage = new Uint8Array(good);
    for (let at = 700; at < garbage.length; at += 1) garbage[at] = (at * 7919) & 0xff;
    const result = await makeTileWithSharp(garbage);
    expect(result.kind === 'failed' ? ['decode', 'not_image'].includes(result.reason) : true).toBe(true);
    // A PNG header with a bad body.
    const png = pngHeaderOf(500, 500);
    expect(await makeTileWithSharp(png)).toStrictEqual({ kind: 'failed', reason: 'decode' });
    const truncated = new Uint8Array(await flat(2_000, 2_000).png().toBuffer());
    expect(await makeTileWithSharp(truncated.subarray(0, 200))).toStrictEqual({ kind: 'failed', reason: 'decode' });
  }, 60_000);

  it('never puts the library\'s message in the result', async () => {
    const result = await makeTileWithSharp(pngHeaderOf(500, 500));
    expect(JSON.stringify(result)).not.toMatch(/vips|sharp|png|libpng/i);
  });
});
