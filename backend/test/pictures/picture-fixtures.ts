// Made-up pictures for the tests (M7-T93): pixels made by a formula, encoded
// with the same libraries the tile maker decodes with, and the metadata a
// phone camera would leave in a JPEG. No real picture is in the repository.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { encode as encodeJpeg } from 'jpeg-js';
import { PNG } from 'pngjs';
import encodeWebpImage, { init as initWebpEncoder } from '@jsquash/webp/encode.js';
import { APP1_EXIF, APP1_XMP, APP13_IPTC, APP2_ICC, COM } from '../images/jpeg-fixtures.ts';

export interface Pixels {
  readonly width: number;
  readonly height: number;
  /** width x height x 4. */
  readonly data: Uint8Array;
}

/** A deterministic busy picture (about as hard to compress as a photo: gradients plus noise). */
export function busyPixels(width: number, height: number, alpha = 255): Pixels {
  const data = new Uint8Array(width * height * 4);
  let seed = 0x2545f491;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed >>> 24) % 48;
      const at = (y * width + x) * 4;
      data[at] = (x * 255) / width + noise;
      data[at + 1] = (y * 255) / height + noise;
      data[at + 2] = (((x + y) * 255) / (width + height) + 128 + noise) % 256;
      data[at + 3] = alpha;
    }
  }
  return { width, height, data };
}

export function jpegOf(pixels: Pixels, quality = 92): Uint8Array {
  return new Uint8Array(encodeJpeg({ data: pixels.data, width: pixels.width, height: pixels.height }, quality).data);
}

export function pngOf(pixels: Pixels): Uint8Array {
  const png = new PNG({ width: pixels.width, height: pixels.height });
  png.data = Buffer.from(pixels.data);
  return new Uint8Array(PNG.sync.write(png));
}

/** The picture as a PNG with 16 bits a sample (each 8-bit value repeated in both bytes). */
export function png16Of(pixels: Pixels): Uint8Array {
  const deep = Buffer.alloc(pixels.data.length * 2);
  for (let i = 0; i < pixels.data.length; i += 1) {
    deep[i * 2] = pixels.data[i] ?? 0;
    deep[i * 2 + 1] = pixels.data[i] ?? 0;
  }
  const png = new PNG({ width: pixels.width, height: pixels.height, bitDepth: 16, colorType: 6, inputHasAlpha: true });
  png.data = deep;
  return new Uint8Array(PNG.sync.write(png, { bitDepth: 16, colorType: 6, inputHasAlpha: true }));
}

/**
 * The JPEG with its frame header rewritten to name four components (as a
 * CMYK file does) over the scan of three: the decoder allocates for four and
 * then fails, which is what a measurement of the worst frame needs. No
 * encoder here writes a real four-component JPEG.
 */
export function withFourComponents(jpeg: Uint8Array): Uint8Array {
  const file = Buffer.from(jpeg);
  const sof = file.indexOf(Buffer.from([0xff, 0xc0]));
  const end = sof + 2 + file.readUInt16BE(sof + 2);
  const frame = Buffer.concat([file.subarray(sof, sof + 9), Buffer.from([4, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 4, 0x11, 0])]);
  frame.writeUInt16BE(8 + 4 * 3, 2);
  return new Uint8Array(Buffer.concat([file.subarray(0, sof), frame, file.subarray(end)]));
}

let webpReady: Promise<void> | undefined;

export async function webpOf(pixels: Pixels, quality = 80): Promise<Uint8Array> {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve('@jsquash/webp/package.json'));
  webpReady ??= WebAssembly.compile(readFileSync(join(root, 'codec', 'enc', 'webp_enc.wasm'))).then(
    (module) => (initWebpEncoder as unknown as (module: WebAssembly.Module) => Promise<void>)(module),
  );
  await webpReady;
  const out = await encodeWebpImage({ data: new Uint8ClampedArray(pixels.data), width: pixels.width, height: pixels.height, colorSpace: 'srgb' }, { quality });
  return new Uint8Array(out);
}

/** The JPEG with the metadata a camera leaves right after SOI: EXIF with GPS, XMP, an ICC profile, IPTC and a comment. */
export function withCameraMetadata(jpeg: Uint8Array): Uint8Array {
  const metadata = [...APP1_EXIF, ...APP1_XMP, ...APP2_ICC, ...APP13_IPTC, ...COM];
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), Uint8Array.from(metadata), jpeg.subarray(2)]));
}

export const SECRETS = ['GPSLatitude', 'CAM-SECRET-123', 'XMP-AUTHOR', 'ICC-PROFILE-DATA', 'IPTC-BYLINE', 'COMMENT-SECRET', 'Exif'];
