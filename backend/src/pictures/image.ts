// Making the small picture (M7-T93; ADR 0072 option A2; ADR 0011 for the
// stripping). The input is a third party's file, so:
//
// - An interlaced PNG is refused (its decoder has no bound on what it inflates).
// - The type is decided by the first bytes, never by a name or a header:
//   JPEG (FF D8 FF), PNG (the 8-byte signature) or WebP (RIFF....WEBP).
//   Anything else is refused.
// - The size is read from the header before anything is decoded; more than
//   MAX_PIXELS (9 million, 3000 x 3000; M7-T109, shops serve pictures of 4 to
//   8 megapixels) is refused, so a small file that claims to be huge cannot
//   exhaust the function's memory.
// - Decoding needs far more memory than the file: measured at 9 megapixels,
//   about 28 bytes a pixel for a PNG, 18 for a WebP and 28 to 45 for a JPEG
//   (by its chroma subsampling), on top of the function's own 110 MB or so.
//   That is up to 400 MB, more than a 256 MB function has. So when the
//   function's memory is known (Lambda's AWS_LAMBDA_FUNCTION_MEMORY_SIZE),
//   a picture whose decode would not fit is refused as `too_big` from its
//   header, before decoding, instead of the function being killed
//   (pixelBudget; ADR 0072 addendum of M7-T109). With enough memory the only
//   limit is MAX_PIXELS.
// - The picture is decoded to pixels, laid on white (a transparent PNG or
//   WebP has no background of its own), shrunk to fit TILE_SIDE pixels on the
//   long side by averaging (never enlarged), and encoded again as a JPEG:
//   only pixels survive, so no EXIF, GPS, ICC profile, XMP or comment can.
//   The encoder writes none; the result is also passed through stripJpeg
//   (images/jpeg.ts), which would drop any and refuses anything odd.
// - The size aims at TARGET_BYTES (about 30 KB) by trying lower qualities.
//
// Libraries: jpeg-js (BSD-3-Clause) and pngjs (MIT), both pure JavaScript, and
// @jsquash/webp (Apache-2.0, WebAssembly; webp.ts). No native code, no
// LGPL/GPL component (sharp's libvips is LGPL and needs a native binary).
import { decode as decodeJpeg, encode as encodeJpeg } from 'jpeg-js';
import { PNG } from 'pngjs';
import { stripJpeg } from '../images/jpeg.ts';
import { decodeWebp } from './webp.ts';
import type { Rgba } from './webp.ts';

export const MAX_PIXELS = 9_000_000;
/** What the function itself holds before a picture is decoded (runtime, bundle, SDK clients), in MB; measured about 85 to 100, rounded up. */
export const MEMORY_RESERVE_MB = 110;
/**
 * Peak memory of a decode in bytes per pixel, over what the function holds
 * anyway; measured with 3000 x 3000 pictures (ADR 0072 addendum, M7-T109).
 * A JPEG costs by its coefficients: `jpegBase + jpegPerLoad x load`, where
 * load is 3 without chroma subsampling (4:4:4), 1.5 for 4:2:0, 1 for grey.
 */
export const DECODE_BYTES_PER_PIXEL = { png: 28, webp: 18, jpegBase: 12, jpegPerLoad: 11 } as const;
/** jpeg-js counts its own big allocations; 9 megapixels at 4:4:4 count about 171 MB, four full components about 216 MB. */
const JPEG_DECODER_MEMORY_MB = 256;
export const TILE_SIDE = 320;
export const TARGET_BYTES = 30 * 1024;
/** Tried in order; the first result within a tolerance of the target wins, else the smallest. */
const QUALITIES = [72, 62, 52, 42, 32] as const;
const TOLERANCE = 1.15;

export type TileFailure = 'not_image' | 'too_big' | 'decode';
export type TileResult = { readonly kind: 'ok'; readonly jpeg: Uint8Array } | { readonly kind: 'failed'; readonly reason: TileFailure };

export type PictureType = 'jpeg' | 'png' | 'webp';

interface Sniffed {
  readonly type: PictureType;
  readonly width: number;
  readonly height: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
  /** JPEG only: coefficients per pixel, summed over the components (3 at 4:4:4, 1.5 at 4:2:0). */
  readonly load?: number;
}

/** The worst a JPEG frame can be: four components, none subsampled. */
const JPEG_WORST_LOAD = 4;

/** The coefficient load of a JPEG frame header at `i` (its marker), from the sampling factors; the worst when they cannot be read. */
function jpegLoad(bytes: Uint8Array, i: number): number {
  const count = bytes[i + 9] ?? 0;
  if (count < 1 || count > 4 || i + 10 + count * 3 > bytes.length) return JPEG_WORST_LOAD;
  let sum = 0;
  let hMax = 1;
  let vMax = 1;
  for (let k = 0; k < count; k += 1) {
    const sampling = bytes[i + 11 + k * 3] ?? 0;
    const h = sampling >> 4;
    const v = sampling & 0x0f;
    if (h < 1 || h > 4 || v < 1 || v > 4) return JPEG_WORST_LOAD;
    sum += h * v;
    hMax = Math.max(hMax, h);
    vMax = Math.max(vMax, v);
  }
  return sum / (hMax * vMax);
}

const u16be = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32be = (b: Uint8Array, i: number): number => (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;
const u24le = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16);
const ascii = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The width, height and coefficient load from the frame header of a JPEG (SOF0 to SOF15 but DHT, JPG and DAC), or undefined. */
function jpegSize(bytes: Uint8Array): Size | undefined {
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return undefined;
    const marker = bytes[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // Markers without a length: stuffed zero, TEM, RSTn, SOI, EOI.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = u16be(bytes, i + 2);
    if (length < 2) return undefined;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (i + 9 > bytes.length) return undefined;
      return { height: u16be(bytes, i + 5), width: u16be(bytes, i + 7), load: jpegLoad(bytes, i) };
    }
    i += 2 + length;
  }
  return undefined;
}

function webpSize(bytes: Uint8Array): Size | undefined {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { width: (bytes[26] ?? 0) | (((bytes[27] ?? 0) & 0x3f) << 8), height: (bytes[28] ?? 0) | (((bytes[29] ?? 0) & 0x3f) << 8) };
  }
  if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = ((bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X' && bytes.length >= 30) return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  return undefined;
}

function sniff(bytes: Uint8Array): (Sniffed & { readonly load?: number }) | undefined {
  let found: { type: PictureType; size: Size | undefined } | undefined;
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    found = { type: 'jpeg', size: jpegSize(bytes) };
  } else if (bytes.length >= 24 && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte) && ascii(bytes, 12, 4) === 'IHDR') {
    // Interlaced PNGs are refused: pngjs inflates them without a bound (a 300 KB file can inflate to 300 MB). The interlace byte is the last of IHDR (file byte 28).
    found = { type: 'png', size: bytes[28] === 0 ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : undefined };
  } else if (bytes.length >= 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    found = { type: 'webp', size: webpSize(bytes) };
  }
  if (found?.size === undefined) return undefined;
  return { type: found.type, ...found.size };
}

/** The type from the first bytes, and the size from the header; undefined when it is none of the three or the header is not readable. */
export function sniffPicture(bytes: Uint8Array): Sniffed | undefined {
  const found = sniff(bytes);
  return found === undefined ? undefined : { type: found.type, width: found.width, height: found.height };
}

/** Lambda's AWS_LAMBDA_FUNCTION_MEMORY_SIZE (whole MB) as a number; undefined when it is absent or not a plain number (a test, a local run). */
export function functionMemoryMb(value: string | undefined): number | undefined {
  return value !== undefined && /^[1-9]\d{1,5}$/.test(value) ? Number(value) : undefined;
}

export interface PixelBudgetInput {
  readonly type: PictureType;
  /** The size of the downloaded file in bytes. */
  readonly fileBytes: number;
  /** The function's memory in MB; undefined when it is not known (no limit but MAX_PIXELS). */
  readonly memoryMb: number | undefined;
  /** JPEG only (see DECODE_BYTES_PER_PIXEL); the worst is assumed when absent. */
  readonly jpegLoad?: number;
}

/**
 * The most pixels a picture of this type may have: MAX_PIXELS, or fewer when
 * the function's memory would not hold its decode. The file is counted twice
 * (the fetch holds its pieces and the joined copy for a moment).
 */
export function pixelBudget(input: PixelBudgetInput): number {
  if (input.memoryMb === undefined) return MAX_PIXELS;
  const perPixel =
    input.type === 'jpeg'
      ? DECODE_BYTES_PER_PIXEL.jpegBase + DECODE_BYTES_PER_PIXEL.jpegPerLoad * (input.jpegLoad ?? JPEG_WORST_LOAD)
      : DECODE_BYTES_PER_PIXEL[input.type];
  const free = (input.memoryMb - MEMORY_RESERVE_MB) * 1024 * 1024 - 2 * input.fileBytes;
  return Math.max(0, Math.min(MAX_PIXELS, Math.floor(free / perPixel)));
}

export interface TileOptions {
  /** The function's memory in MB (functionMemoryMb); undefined: only MAX_PIXELS limits a picture. */
  readonly memoryMb?: number | undefined;
}

/** Straight RGBA pixels laid on white and shrunk by averaging so that the long side is at most TILE_SIDE. Alpha of the result is 255. */
function shrink(source: Rgba): Rgba {
  const { width, height, data } = source;
  const scale = Math.min(1, TILE_SIDE / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outWidth * outHeight * 4);
  const xStep = width / outWidth;
  const yStep = height / outHeight;
  for (let oy = 0; oy < outHeight; oy += 1) {
    const y0 = oy * yStep;
    const y1 = y0 + yStep;
    for (let ox = 0; ox < outWidth; ox += 1) {
      const x0 = ox * xStep;
      const x1 = x0 + xStep;
      let red = 0;
      let green = 0;
      let blue = 0;
      let weight = 0;
      for (let y = Math.floor(y0); y < Math.min(height, Math.ceil(y1)); y += 1) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.min(width, Math.ceil(x1)); x += 1) {
          const w = wy * (Math.min(x + 1, x1) - Math.max(x, x0));
          const at = (y * width + x) * 4;
          const alpha = data[at + 3] ?? 255;
          // On white: c * a + 255 * (1 - a).
          red += w * (((data[at] ?? 0) * alpha + 255 * (255 - alpha)) / 255);
          green += w * (((data[at + 1] ?? 0) * alpha + 255 * (255 - alpha)) / 255);
          blue += w * (((data[at + 2] ?? 0) * alpha + 255 * (255 - alpha)) / 255);
          weight += w;
        }
      }
      const to = (oy * outWidth + ox) * 4;
      out[to] = Math.round(red / weight);
      out[to + 1] = Math.round(green / weight);
      out[to + 2] = Math.round(blue / weight);
      out[to + 3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

async function pixelsOf(bytes: Uint8Array, type: PictureType): Promise<Rgba> {
  if (type === 'jpeg') {
    const image = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1_000_000 + 0.1, maxMemoryUsageInMB: JPEG_DECODER_MEMORY_MB });
    return { width: image.width, height: image.height, data: image.data };
  }
  if (type === 'png') {
    const image = PNG.sync.read(Buffer.from(bytes));
    // A view of the decoder's buffer, not a second copy of the pixels.
    return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength) };
  }
  return decodeWebp(bytes);
}

/** The small JPEG tile of a downloaded file, or the reason it could not be made. Never throws. */
export async function makeTile(bytes: Uint8Array, options: TileOptions = {}): Promise<TileResult> {
  const sniffed = sniff(bytes);
  if (sniffed === undefined) return { kind: 'failed', reason: 'not_image' };
  const budget = pixelBudget({ type: sniffed.type, fileBytes: bytes.byteLength, memoryMb: options.memoryMb, ...(sniffed.load === undefined ? {} : { jpegLoad: sniffed.load }) });
  if (sniffed.width < 1 || sniffed.height < 1 || sniffed.width * sniffed.height > budget) return { kind: 'failed', reason: 'too_big' };
  try {
    const pixels = await pixelsOf(bytes, sniffed.type);
    // The decoder's own size must be the header's: a file that says one size and holds another is refused.
    if (pixels.width !== sniffed.width || pixels.height !== sniffed.height || pixels.data.length !== pixels.width * pixels.height * 4) {
      return { kind: 'failed', reason: 'decode' };
    }
    const tile = shrink(pixels);
    let best: Uint8Array | undefined;
    for (const quality of QUALITIES) {
      const encoded = encodeJpeg({ data: tile.data, width: tile.width, height: tile.height }, quality).data;
      const stripped = stripJpeg(new Uint8Array(encoded));
      if (stripped === undefined) return { kind: 'failed', reason: 'decode' };
      if (best === undefined || stripped.byteLength < best.byteLength) best = stripped;
      if (stripped.byteLength <= TARGET_BYTES * TOLERANCE) break;
    }
    return best === undefined ? { kind: 'failed', reason: 'decode' } : { kind: 'ok', jpeg: best };
  } catch {
    // The decoder's message may quote the file; it is dropped.
    return { kind: 'failed', reason: 'decode' };
  }
}
