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
import { TILE_SIDE, encodeTile, sniffPictureDetail } from './image.ts';
import type { TileResult } from './image.ts';

/**
 * The most pixels (width x height) of a picture the sharp path accepts at
 * all, 200 million (14142 x 14142; the largest phone and medium-format
 * cameras are 100 to 150). libvips is given the same bound
 * (limitInputPixels), a second line against a header that lies.
 *
 * Memory of a decode (development Mac, one picture a process, peak resident
 * memory of the whole process, ADR 0090). Most kinds do not depend on the
 * size: a baseline JPEG (shrunk while it is read, any sampling, CMYK too) 86
 * MB at 196 megapixels, an 8-bit PNG 149 MB, a PNG with 16 bits a sample 228
 * MB, a WebP 77 MB at the 16383 x 16383 the format allows. Only an
 * interleaved single-scan baseline JPEG is size independent. A JPEG that is
 * not (progressive, several scans, or a first scan without every component,
 * as `jpegtran -scans '0;1;2;'` writes: sniffPictureDetail's `progressive`)
 * is the exception: libjpeg keeps every coefficient (2 bytes a sample)
 * until the last scan, so it costs 2 bytes a pixel for every unit of load
 * (components counted by their sampling: 3 at 4:4:4, 1.5 at 4:2:0, 4 for
 * four components): measured 6.1 bytes a pixel at 4:4:4 (651 MB at 100
 * megapixels, 1208 MB at 196), 3.0 at 4:2:0 (646 MB at 196 megapixels), 7.9
 * for four components (849 MB at 100 megapixels). The budget takes
 * PROGRESSIVE_BYTES_PER_LOAD (2.5) a pixel and unit of load, with 250 MB for
 * the function itself (measured 60 to 140 MB) and two copies of the file.
 */
export const SHARP_MAX_PIXELS = 200_000_000;
export const PROGRESSIVE_BYTES_PER_LOAD = 2.5;
export const SHARP_RESERVE_MB = 250;
/** The memory taken when it is not known: the picture function's (infra/src/api.ts, PICTURES_MEMORY_MB). */
export const SHARP_DEFAULT_MEMORY_MB = 1024;
const MEGABYTE = 1024 * 1024;

export interface SharpBudgetInput {
  readonly type: 'jpeg' | 'png' | 'webp';
  readonly fileBytes: number;
  /** The function's memory in MB (Lambda's AWS_LAMBDA_FUNCTION_MEMORY_SIZE); undefined: SHARP_DEFAULT_MEMORY_MB (fail closed). */
  readonly memoryMb: number | undefined;
  /** JPEG only: the coefficient load; the worst (4) when absent. */
  readonly load?: number | undefined;
  /** JPEG only: not baseline (the header's frame type). */
  readonly progressive?: boolean | undefined;
}

/**
 * The most pixels a picture may have for this function's memory: SHARP_MAX_PIXELS,
 * or fewer for a progressive JPEG whose coefficients would not fit. At 1024 MB
 * (the picture function), with a file of 2 MB: progressive 4:4:4 about 108
 * million pixels, 4:2:0 more than the 200 million, four components about 81
 * million; every other kind 200 million. 0 when not even the function's own
 * memory and the file's two copies fit.
 */
export function sharpPixelBudget(input: SharpBudgetInput): number {
  // Fail closed: an unknown memory is taken as the picture function's own (the runtime always sets it).
  const memoryMb = input.memoryMb ?? SHARP_DEFAULT_MEMORY_MB;
  const free = memoryMb * MEGABYTE - SHARP_RESERVE_MB * MEGABYTE - 2 * input.fileBytes;
  if (free <= 0) return 0;
  if (input.type !== 'jpeg' || input.progressive !== true) return SHARP_MAX_PIXELS;
  return Math.min(SHARP_MAX_PIXELS, Math.floor(free / (PROGRESSIVE_BYTES_PER_LOAD * (input.load ?? 4))));
}

export interface SharpTileOptions {
  /** The function's memory in MB (image.ts `functionMemoryMb`); undefined: SHARP_DEFAULT_MEMORY_MB (fail closed). */
  readonly memoryMb?: number | undefined;
}

// No cache between pictures (a picture is made once) and one libvips thread.
sharp.cache(false);
sharp.concurrency(1);

/** The small JPEG tile of a downloaded file within the budget above, or the reason it could not be made. Never throws. */
export async function makeTileWithSharp(bytes: Uint8Array, options: SharpTileOptions = {}): Promise<TileResult> {
  const sniffed = sniffPictureDetail(bytes);
  if (sniffed === undefined) return { kind: 'failed', reason: 'not_image' };
  const budget = sharpPixelBudget({ type: sniffed.type, fileBytes: bytes.byteLength, memoryMb: options.memoryMb, load: sniffed.load, progressive: sniffed.progressive });
  if (sniffed.width < 1 || sniffed.height < 1 || sniffed.width * sniffed.height > budget) return { kind: 'failed', reason: 'too_big' };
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
