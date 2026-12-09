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
//   up to 32 bytes a pixel for a PNG (68 at 16 bits a sample), 22 for a WebP
//   and 35 to 80 for a JPEG (by its components and chroma subsampling), on
//   top of the function's own 110 MB or so. At 9 megapixels that is 300 to
//   500 MB in all, more than a 256 MB function has. So when the
//   function's memory is known (Lambda's AWS_LAMBDA_FUNCTION_MEMORY_SIZE),
//   a picture whose decode would not fit is refused as `too_big` from its
//   header, before decoding, instead of the function being killed
//   (pixelBudget; ADR 0072 addendum of M7-T109). With enough memory the only
//   limit is MAX_PIXELS.
// - A JPEG must hold exactly one frame header in the whole file (walked to
//   its end, through the scans), before its first scan, with at most four
//   components and sampling factors of 1 to 4; the decoder is also given the
//   checked size and a memory limit for it (jpegDecoderLimits).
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
 * anyway (ADR 0072 addendum, M7-T109). Measured with pictures of 2 to 9
 * megapixels; the smaller ones cost more a pixel (a fixed part of 20 to
 * 30 MB is in it), so the numbers are the highest seen, rounded up:
 * PNG 33, PNG with 16 bits a sample 60, WebP 17, and for a JPEG by its
 * coefficients, `jpegBase + jpegPerLoad x load`, where load is 1 for grey
 * (28 seen), 1.5 for 4:2:0 (36), 2 for 4:2:2 (40), 3 for 4:4:4 (57) and 4
 * for four components (56). The JPEG figures are above what was seen for
 * the decoder's memory limit (JPEG_COUNTED_SHARE).
 */
export const DECODE_BYTES_PER_PIXEL = { png: 32, png16: 68, webp: 22, jpegBase: 20, jpegPerLoad: 15 } as const;
/**
 * jpeg-js counts its own big allocations and stops at a limit it is given.
 * Measured, it counts about 10 bytes a pixel for grey, 14.7 at 4:2:0, 17.3
 * at 4:2:2, 22.3 at 4:4:4 and 28 for four components; the limit for one
 * picture is `8 + 5.5 x load` bytes a pixel of the size its header names
 * (13.5, 16.25, 19, 24.5 and 30).
 */
const JPEG_COUNTED_BYTES_PER_PIXEL = { base: 8, perLoad: 5.5 } as const;
/** The decoder's limit without a known function memory, and its ceiling with one: 9 megapixels with four full components count about 250 MB. */
const JPEG_DECODER_MEMORY_MB = 288;
/**
 * The decoder's limit is also never more than the free memory divided by
 * this. The process takes up to about 2.6 times what the decoder counts
 * (57 against 22 bytes a pixel at 4:4:4), so with 2.8 a decoder that stops
 * at its limit has not taken more than the free memory, as far as that was
 * measured. For every picture the budget lets in to decode under it, the
 * JPEG figures above are at least 2.8 times what the decoder counts for
 * that kind (20 + 15 x load against about 7.4 + 4.9 x load): that, and not
 * a measured cost, is why they are as high as they are.
 */
const JPEG_COUNTED_SHARE = 2.8;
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
  /** PNG only: 16 bits a sample (IHDR's bit depth), which costs more to decode. */
  readonly deep?: boolean;
  /** JPEG only: anything but one interleaved baseline scan (a frame other than SOF0 or SOF1, several scans, or a first scan without every component); libjpeg keeps all coefficients of such a picture in memory. */
  readonly progressive?: boolean;
}

/** The worst a JPEG frame can be: four components, none subsampled. */
const JPEG_WORST_LOAD = 4;

/**
 * The coefficient load of a JPEG frame header at `i` (its marker), from the
 * sampling factors. Undefined for a frame that is refused: no component or
 * more than four (JPEG has grey, three colours or CMYK; the decoder would
 * allocate for every component named), a segment that is not exactly its
 * component list (8 + 3 a component: the decoder reads the list and not the
 * length, so anything more in the segment would be read as the next marker),
 * or a sampling factor that is not 1 to 4 (the format allows no other).
 */
function jpegLoad(bytes: Uint8Array, i: number, length: number): number | undefined {
  const count = bytes[i + 9] ?? 0;
  if (count < 1 || count > 4 || length !== 8 + count * 3) return undefined;
  let sum = 0;
  let hMax = 1;
  let vMax = 1;
  for (let k = 0; k < count; k += 1) {
    const sampling = bytes[i + 11 + k * 3] ?? 0;
    const h = sampling >> 4;
    const v = sampling & 0x0f;
    if (h < 1 || h > 4 || v < 1 || v > 4) return undefined;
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

const isFrameMarker = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Whether the tables of a DQT segment (its content from `start` to `end`) end exactly at its end: a table is its Pq/Tq byte and 64 values of one byte (Pq 0) or two (Pq 1). */
function wholeQuantizationTables(bytes: Uint8Array, start: number, end: number): boolean {
  let at = start;
  while (at < end) {
    const precision = (bytes[at] ?? 0xff) >> 4;
    if (precision > 1) return false;
    at += precision === 0 ? 65 : 129;
  }
  return at === end;
}

/** Whether the tables of a DHT segment end exactly at its end: a table is its class and id byte, 16 counts and as many values as the counts add up to. */
function wholeHuffmanTables(bytes: Uint8Array, start: number, end: number): boolean {
  let at = start;
  while (at < end) {
    if (at + 17 > end) return false;
    let values = 0;
    for (let k = 1; k <= 16; k += 1) values += bytes[at + k] ?? 0;
    at += 17 + values;
  }
  return at === end;
}

/**
 * Whether the segment at `i` (its marker, `length` its declared length) is
 * as long as the decoder reads it. jpeg-js skips APPn and COM by their
 * length, but reads the others by their content and takes what follows as
 * the next marker, whatever the length says; a length that differs would
 * let a frame header sit where this walk steps over it and the decoder does
 * not. So: a scan header is exactly 6 + 2 a component, DRI and DNL exactly
 * 4, DQT and DHT whole tables ending at the length. (The frame header's own
 * length is checked with its components, jpegLoad.)
 */
function lengthAsDecoded(bytes: Uint8Array, i: number, marker: number, length: number): boolean {
  if (marker === 0xda) return length === 6 + 2 * (bytes[i + 4] ?? 0);
  if (marker === 0xdd || marker === 0xdc) return length === 4;
  if (marker === 0xdb) return wholeQuantizationTables(bytes, i + 4, i + 2 + length);
  if (marker === 0xc4) return wholeHuffmanTables(bytes, i + 4, i + 2 + length);
  return true;
}

/**
 * Whether FF and a frame-header code stand next to each other anywhere in
 * `bytes` from `start` up to `end`, whatever they are part of (a segment's
 * content included).
 */
function frameCodeWithin(bytes: Uint8Array, start: number, end: number): boolean {
  for (let at = start; at + 1 < end; at += 1) {
    if (bytes[at] === 0xff && isFrameMarker(bytes[at + 1] ?? 0)) return true;
  }
  return false;
}

/**
 * The width, height and coefficient load from the frame header of a JPEG
 * (SOF0 to SOF15 but DHT, JPG and DAC), or undefined.
 *
 * The whole file is walked, not only its header, and it must hold exactly
 * one frame header: the decoder takes every one it meets and allocates for
 * each, so with a second one (before the first scan, or after it) the
 * picture checked here would not be the only one decoded. The frame header
 * must come before the first scan, name one to four components and sampling
 * factors of 1 to 4.
 *
 * The walk has to step where the decoder steps. Where a marker is due there
 * must be one (FF and a code; FF FF is fill); most carry a length, which
 * must be inside the file and, for the segments the decoder reads by their
 * content, the length of that content (lengthAsDecoded). After a scan
 * header (SOS) comes entropy-coded data, which is searched for the next
 * marker: FF 00 (a stuffed FF) and FF D0 to FF D7 (restarts) are data, any
 * other FF and code is a marker, so nothing in it that looks like a frame
 * header is stepped over. The walk ends at EOI (the decoder reads nothing
 * after it) or at the end of the file.
 *
 * After the first scan the decoder can leave the path of this walk: it ends
 * a scan by its own count of blocks, and it recovers from some malformed
 * markers by jumping ahead by a length it reads there, which can land it
 * inside a segment this walk skips. So from the first scan's data to the
 * walk's end, FF and a frame-header code next to each other are refused
 * wherever they stand, inside a segment's content too. Real files do not
 * have them there: in entropy-coded data an FF is followed by 00 or a
 * restart code, and a second picture (a thumbnail in EXIF) comes before the
 * frame header. Bytes after EOI are not looked at: phones append a second
 * picture there, and the decoder stops at EOI.
 */
function jpegSize(bytes: Uint8Array): Size | undefined {
  let i = 2;
  let frame: Size | undefined;
  let scanned = false;
  let inScan = false;
  /** Where the first scan's data begins. */
  let firstScan = bytes.length;
  /** Scan headers seen, the components of the frame and of the first scan: libjpeg buffers every coefficient of the picture unless one scan holds all the components (M7-T109, ADR 0090). */
  let scans = 0;
  let frameComponents = 0;
  let firstScanComponents = 0;
  /**
   * The picture at the walk's end (`end`: its EOI, or the end of the file), unless something after the first scan looks like a frame header.
   * `progressive` is true for anything that is not one interleaved baseline scan: a frame that is not SOF0 or SOF1, more than one scan header,
   * or a first scan that does not hold every component (a non-interleaved baseline file). Only the walk's own bytes are looked at; the walk
   * covers the file up to EOI, where the decoder stops, so no scan it could read is out of sight.
   */
  const found = (end: number): Size | undefined => {
    if (frame === undefined || frameCodeWithin(bytes, firstScan, end)) return undefined;
    return { ...frame, progressive: frame.progressive === true || scans > 1 || firstScanComponents < frameComponents };
  };
  while (i + 1 < bytes.length) {
    const marker = bytes[i + 1] ?? 0;
    if (inScan) {
      // Entropy-coded data up to the next marker.
      if (bytes[i] !== 0xff || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 1;
        continue;
      }
      inScan = false;
    }
    // A marker is due.
    if (bytes[i] !== 0xff) return undefined;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // Markers without a length: stuffed zero, TEM, RSTn, SOI.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2;
      continue;
    }
    // EOI: the end of what the decoder reads.
    if (marker === 0xd9) return found(i);
    if (i + 4 > bytes.length) return undefined;
    const length = u16be(bytes, i + 2);
    if (length < 2 || i + 2 + length > bytes.length) return undefined;
    if (isFrameMarker(marker)) {
      // A second frame header anywhere, or one after a scan has begun.
      if (frame !== undefined || scanned) return undefined;
      const load = jpegLoad(bytes, i, length);
      if (load === undefined) return undefined;
      frame = { height: u16be(bytes, i + 5), width: u16be(bytes, i + 7), load, progressive: marker !== 0xc0 && marker !== 0xc1 };
      frameComponents = bytes[i + 9] ?? 0;
    } else if (!lengthAsDecoded(bytes, i, marker, length)) {
      return undefined;
    }
    if (marker === 0xda) {
      // A scan with no frame header before it is no picture.
      if (frame === undefined) return undefined;
      if (!scanned) {
        firstScan = i + 2 + length;
        firstScanComponents = bytes[i + 4] ?? 0;
      }
      scans += 1;
      scanned = true;
      inScan = true;
    }
    i += 2 + length;
  }
  // No EOI: what was found is still a size (the decoder then decides about the file).
  return found(bytes.length);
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

function sniff(bytes: Uint8Array): (Sniffed & Pick<Size, 'load' | 'deep' | 'progressive'>) | undefined {
  let found: { type: PictureType; size: Size | undefined } | undefined;
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    found = { type: 'jpeg', size: jpegSize(bytes) };
  } else if (bytes.length >= 24 && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte) && ascii(bytes, 12, 4) === 'IHDR') {
    // Interlaced PNGs are refused: pngjs inflates them without a bound (a 300 KB file can inflate to 300 MB). The interlace byte is the last of IHDR (file byte 28).
    // The bit depth is IHDR's fifth field (file byte 24): 1, 2, 4, 8 or 16.
    found = { type: 'png', size: bytes[28] === 0 ? { width: u32be(bytes, 16), height: u32be(bytes, 20), deep: (bytes[24] ?? 0) > 8 } : undefined };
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

/** `sniffPicture` with what the memory of a decode depends on: a JPEG's coefficient load (components, by their sampling) and whether it is progressive (M7-T109, ADR 0090). */
export function sniffPictureDetail(bytes: Uint8Array): (Sniffed & Pick<Size, 'load' | 'progressive'>) | undefined {
  const found = sniff(bytes);
  if (found === undefined) return undefined;
  return {
    type: found.type,
    width: found.width,
    height: found.height,
    ...(found.load === undefined ? {} : { load: found.load }),
    ...(found.progressive === undefined ? {} : { progressive: found.progressive }),
  };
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
  readonly jpegLoad?: number | undefined;
  /** PNG only: 16 bits a sample. */
  readonly pngDeep?: boolean | undefined;
}

const MEGABYTE = 1024 * 1024;

/** The memory a decode may take, in bytes: the function's, less its own reserve, less twice the file (the fetch holds its pieces and the joined copy for a moment). */
const freeBytes = (memoryMb: number, fileBytes: number): number => Math.max(0, (memoryMb - MEMORY_RESERVE_MB) * MEGABYTE - 2 * fileBytes);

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
      : input.type === 'png' && input.pngDeep === true
        ? DECODE_BYTES_PER_PIXEL.png16
        : DECODE_BYTES_PER_PIXEL[input.type];
  return Math.min(MAX_PIXELS, Math.floor(freeBytes(input.memoryMb, input.fileBytes) / perPixel));
}

/**
 * The limits jpeg-js is given for the one picture that was checked: no
 * frame of more pixels than the checked header names, and no more counted
 * memory than a picture of that size and load needs, nor than the free
 * memory over JPEG_COUNTED_SHARE. The header read (jpegSize) is the first
 * line: it refuses a second frame header, a segment whose length is not what
 * the decoder reads, and anything after the first scan that looks like a
 * frame header. These limits are the second line, for a path through the
 * file that the walk did not foresee: on it the decoder can allocate once
 * more for a frame of the checked size, and stops at the memory limit.
 */
export function jpegDecoderLimits(input: { readonly pixels: number; readonly load: number; readonly fileBytes: number; readonly memoryMb: number | undefined }): {
  readonly maxResolutionInMP: number;
  readonly maxMemoryUsageInMB: number;
} {
  const forPicture = (input.pixels * (JPEG_COUNTED_BYTES_PER_PIXEL.base + JPEG_COUNTED_BYTES_PER_PIXEL.perLoad * input.load)) / MEGABYTE + 2;
  const forFunction = input.memoryMb === undefined ? JPEG_DECODER_MEMORY_MB : freeBytes(input.memoryMb, input.fileBytes) / MEGABYTE / JPEG_COUNTED_SHARE;
  return {
    // Half a pixel more, so that rounding never refuses the size that was checked.
    maxResolutionInMP: (input.pixels + 0.5) / 1_000_000,
    maxMemoryUsageInMB: Math.min(JPEG_DECODER_MEMORY_MB, forPicture, forFunction),
  };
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

async function pixelsOf(bytes: Uint8Array, sniffed: Sniffed & Pick<Size, 'load'>, memoryMb: number | undefined): Promise<Rgba> {
  const type = sniffed.type;
  if (type === 'jpeg') {
    const limits = jpegDecoderLimits({ pixels: sniffed.width * sniffed.height, load: sniffed.load ?? JPEG_WORST_LOAD, fileBytes: bytes.byteLength, memoryMb });
    const image = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, ...limits });
    return { width: image.width, height: image.height, data: image.data };
  }
  if (type === 'png') {
    const image = PNG.sync.read(Buffer.from(bytes));
    // A view of the decoder's buffer, not a second copy of the pixels.
    return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength) };
  }
  return decodeWebp(bytes);
}

/** The small JPEG of pixels already at most TILE_SIDE on the long side: the quality is stepped down until the size is near TARGET_BYTES; the result is passed through the ADR 0011 stripper. Shared by the pure-JavaScript path (makeTile) and the sharp path (sharp-tile.ts). */
export function encodeTile(tile: Rgba): TileResult {
  let best: Uint8Array | undefined;
  for (const quality of QUALITIES) {
    const encoded = encodeJpeg({ data: tile.data, width: tile.width, height: tile.height }, quality).data;
    const stripped = stripJpeg(new Uint8Array(encoded));
    if (stripped === undefined) return { kind: 'failed', reason: 'decode' };
    if (best === undefined || stripped.byteLength < best.byteLength) best = stripped;
    if (stripped.byteLength <= TARGET_BYTES * TOLERANCE) break;
  }
  return best === undefined ? { kind: 'failed', reason: 'decode' } : { kind: 'ok', jpeg: best };
}

/** The small JPEG tile of a downloaded file, or the reason it could not be made. Never throws. */
export async function makeTile(bytes: Uint8Array, options: TileOptions = {}): Promise<TileResult> {
  const sniffed = sniff(bytes);
  if (sniffed === undefined) return { kind: 'failed', reason: 'not_image' };
  const budget = pixelBudget({ type: sniffed.type, fileBytes: bytes.byteLength, memoryMb: options.memoryMb, jpegLoad: sniffed.load, pngDeep: sniffed.deep });
  if (sniffed.width < 1 || sniffed.height < 1 || sniffed.width * sniffed.height > budget) return { kind: 'failed', reason: 'too_big' };
  try {
    const pixels = await pixelsOf(bytes, sniffed, options.memoryMb);
    // The decoder's own size must be the header's: a file that says one size and holds another is refused.
    if (pixels.width !== sniffed.width || pixels.height !== sniffed.height || pixels.data.length !== pixels.width * pixels.height * 4) {
      return { kind: 'failed', reason: 'decode' };
    }
    return encodeTile(shrink(pixels));
  } catch {
    // The decoder's message may quote the file; it is dropped.
    return { kind: 'failed', reason: 'decode' };
  }
}
