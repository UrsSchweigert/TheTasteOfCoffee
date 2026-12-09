// The big-picture tile maker (M7-T109, ADR 0090): the picture function's way
// of turning a CoffeeDB picture of any realistic size into the same small
// JPEG tile as image.ts, with sharp (libvips) instead of the pure-JavaScript
// decoders. libvips shrinks while it loads (a JPEG is decoded at 1/2, 1/4 or
// 1/8 of its size by the DCT scaling; a PNG is read row by row), so a
// 100-megapixel picture needs about 130 MB, not 3 GB.
//
// Only the picture function bundles this (sharp is a native module with a
// LGPL library inside, owner approval of 2026-12-09, ADR 0090); the API
// function and the nightly job keep the pure-JavaScript makeTile.
//
// What stays as in image.ts: the type is decided by the first bytes (JPEG,
// PNG or WebP only, an interlaced PNG refused, a JPEG walked through its
// scans for one frame header), the size is read from the header and refused
// above the bound before anything is decoded, the result is a JPEG of at
// most TILE_SIDE pixels laid on white, nothing but pixels survives, and the
// same quality steps, target size and ADR 0011 stripper (encodeTile). A
// failure is a fixed word and never a message of the library.
import sharp from 'sharp';
import { TILE_SIDE, encodeTile, sniffPicture } from './image.ts';
import type { TileResult } from './image.ts';

/**
 * The most pixels (width x height) of a picture the sharp path accepts,
 * 200 million (14142 x 14142; the largest phone and medium-format cameras are
 * 100 to 150). Measured on a development Mac, one 100-megapixel picture at a
 * time: baseline JPEG 129 MB in all, PNG 138 MB, WebP 76 MB, progressive JPEG
 * 378 MB (libjpeg keeps the coefficients of a progressive picture, about 2.5
 * bytes a pixel); the function has 1024 MB, so 200 megapixels of the
 * costliest kind (about 700 MB) still fit. libvips is given the same bound
 * (limitInputPixels), a second line against a header that lies.
 */
export const SHARP_MAX_PIXELS = 200_000_000;

// No cache between pictures (a picture is made once) and one libvips thread.
sharp.cache(false);
sharp.concurrency(1);

/** The small JPEG tile of a downloaded file of any size up to SHARP_MAX_PIXELS, or the reason it could not be made. Never throws. */
export async function makeTileWithSharp(bytes: Uint8Array): Promise<TileResult> {
  const sniffed = sniffPicture(bytes);
  if (sniffed === undefined) return { kind: 'failed', reason: 'not_image' };
  if (sniffed.width < 1 || sniffed.height < 1 || sniffed.width * sniffed.height > SHARP_MAX_PIXELS) return { kind: 'failed', reason: 'too_big' };
  try {
    const { data, info } = await sharp(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      sequentialRead: true,
      limitInputPixels: SHARP_MAX_PIXELS,
      failOn: 'error',
    })
      .resize({ width: TILE_SIDE, height: TILE_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 4 || info.width < 1 || info.height < 1 || data.length !== info.width * info.height * 4) return { kind: 'failed', reason: 'decode' };
    return encodeTile({ width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  } catch {
    // The library's message may quote the file; it is dropped.
    return { kind: 'failed', reason: 'decode' };
  }
}
