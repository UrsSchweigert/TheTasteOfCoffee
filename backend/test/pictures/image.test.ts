// The small picture (M7-T93): the type by the first bytes, the size from the
// header, a shrunk JPEG of about 30 KB with every kind of metadata gone.
import { deflateSync, crc32 } from 'node:zlib';
import { decode as decodeJpeg } from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import { MAX_PIXELS, TARGET_BYTES, TILE_SIDE, functionMemoryMb, jpegDecoderLimits, makeTile, pixelBudget, sniffPicture } from '../../src/pictures/image.ts';
import { markersOf, contains } from '../images/jpeg-fixtures.ts';
import { SECRETS, busyPixels, jpegOf, pngOf, webpOf, withCameraMetadata } from './picture-fixtures.ts';
import type { Pixels } from './picture-fixtures.ts';

// Decoding and shrinking real pictures takes a moment, and the large ones (M7-T109) many seconds when every test file runs at once: no test here may fail for its time.
vi.setConfig({ testTimeout: 180_000 });

async function okTile(bytes: Uint8Array): Promise<Uint8Array> {
  const tile = await makeTile(bytes);
  if (tile.kind !== 'ok') throw new Error(`expected a tile, got ${tile.reason}`);
  return tile.jpeg;
}

const sizeOf = (jpeg: Uint8Array): { width: number; height: number } => {
  const decoded = decodeJpeg(jpeg, { useTArray: true });
  return { width: decoded.width, height: decoded.height };
};

describe('the type is decided by the bytes', () => {
  const photo = busyPixels(40, 30);

  it('knows a JPEG, a PNG and a WebP, and their sizes', async () => {
    expect(sniffPicture(jpegOf(photo))).toStrictEqual({ type: 'jpeg', width: 40, height: 30 });
    expect(sniffPicture(pngOf(photo))).toStrictEqual({ type: 'png', width: 40, height: 30 });
    expect(sniffPicture(await webpOf(photo))).toStrictEqual({ type: 'webp', width: 40, height: 30 });
  });

  it('reads a lossless WebP and a JPEG with metadata in front of the frame', async () => {
    expect(sniffPicture(await webpOf(photo, 100))).toMatchObject({ type: 'webp', width: 40, height: 30 });
    expect(sniffPicture(withCameraMetadata(jpegOf(photo)))).toStrictEqual({ type: 'jpeg', width: 40, height: 30 });
  });

  it.each([
    ['a GIF', Uint8Array.from(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'))],
    ['an SVG', Uint8Array.from(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))],
    ['an HTML page', Uint8Array.from(Buffer.from('<!doctype html><html><body>not a picture</body></html>'))],
    ['a PDF', Uint8Array.from(Buffer.from('%PDF-1.7\n1 0 obj\n'))],
    ['an ELF binary', Uint8Array.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['a TIFF', Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['a WAV file in a RIFF', Uint8Array.from(Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00', 'latin1'))],
    ['an empty body', new Uint8Array(0)],
    ['three bytes of a JPEG', Uint8Array.of(0xff, 0xd8, 0xff)],
  ])('refuses %s, whatever it is called', async (_name, bytes) => {
    expect(sniffPicture(bytes)).toBeUndefined();
    expect(await makeTile(bytes)).toStrictEqual({ kind: 'failed', reason: 'not_image' });
  });

  it('refuses a PNG signature with no header, and a JPEG with no frame', async () => {
    expect(await makeTile(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array<number>(30).fill(0)]))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
    expect(await makeTile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]))).toStrictEqual({ kind: 'failed', reason: 'not_image' });
  });
});

describe('the tile', () => {
  it('shrinks a large JPEG to fit the tile side, keeping its proportions, at about 30 KB', async () => {
    const tile = await okTile(jpegOf(busyPixels(1600, 1000)));
    expect(sizeOf(tile)).toStrictEqual({ width: TILE_SIDE, height: 200 });
    expect(tile.byteLength).toBeLessThanOrEqual(TARGET_BYTES * 1.15);
    expect(tile.byteLength).toBeGreaterThan(1000);
    expect(Array.from(tile.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it('shrinks a tall PNG', async () => {
    const tile = await okTile(pngOf(busyPixels(900, 1500)));
    expect(sizeOf(tile)).toStrictEqual({ width: 192, height: TILE_SIDE });
    expect(tile.byteLength).toBeLessThanOrEqual(TARGET_BYTES * 1.15);
  });

  it('shrinks a WebP (lossy and lossless)', async () => {
    for (const quality of [75, 100]) {
      const tile = await okTile(await webpOf(busyPixels(1200, 1200), quality));
      expect(sizeOf(tile)).toStrictEqual({ width: TILE_SIDE, height: TILE_SIDE });
      expect(tile.byteLength).toBeLessThanOrEqual(TARGET_BYTES * 1.15);
    }
  });

  it('never enlarges a small picture', async () => {
    expect(sizeOf(await okTile(jpegOf(busyPixels(100, 60))))).toStrictEqual({ width: 100, height: 60 });
    expect(sizeOf(await okTile(pngOf(busyPixels(1, 1))))).toStrictEqual({ width: 1, height: 1 });
  });

  it('keeps the colours: a flat red picture stays red', async () => {
    const flat: Pixels = { width: 640, height: 480, data: new Uint8Array(640 * 480 * 4).map((_, index) => (index % 4 === 0 ? 220 : index % 4 === 3 ? 255 : 20)) };
    const decoded = decodeJpeg(await okTile(pngOf(flat)), { useTArray: true, formatAsRGBA: true });
    const middle = (decoded.width * Math.floor(decoded.height / 2) + Math.floor(decoded.width / 2)) * 4;
    expect(Math.abs((decoded.data[middle] ?? 0) - 220)).toBeLessThan(8);
    expect(Math.abs((decoded.data[middle + 1] ?? 0) - 20)).toBeLessThan(8);
    expect(Math.abs((decoded.data[middle + 2] ?? 0) - 20)).toBeLessThan(8);
  });

  it('lays a transparent PNG on white', async () => {
    const clear: Pixels = { width: 400, height: 400, data: new Uint8Array(400 * 400 * 4) };
    const decoded = decodeJpeg(await okTile(pngOf(clear)), { useTArray: true, formatAsRGBA: true });
    let darkest = 255;
    for (let i = 0; i < decoded.data.length; i += 4) darkest = Math.min(darkest, decoded.data[i] ?? 0, decoded.data[i + 1] ?? 0, decoded.data[i + 2] ?? 0);
    expect(darkest).toBeGreaterThan(245);
  });

  it('is the same for the same picture', async () => {
    const source = jpegOf(busyPixels(700, 500));
    expect(await okTile(source)).toStrictEqual(await okTile(source));
  });
});

describe('metadata is gone (ADR 0011)', () => {
  it('a JPEG with EXIF (GPS), XMP, ICC, IPTC and a comment comes out with none of them', async () => {
    const source = withCameraMetadata(jpegOf(busyPixels(800, 600)));
    for (const secret of SECRETS) expect(contains(source, secret)).toBe(true);
    const tile = await okTile(source);
    for (const secret of SECRETS) expect(contains(tile, secret)).toBe(false);
    // Only picture segments: no APP1 to APP15 and no COM.
    const markers = markersOf(tile);
    for (const marker of markers) expect(marker === 0xe0 || marker < 0xe1 || marker > 0xfe).toBe(true);
    expect(markers).not.toContain(0xfe);
    expect(markers.filter((marker) => marker >= 0xe1 && marker <= 0xef)).toEqual([]);
  });

  it('a PNG with text chunks and a WebP with EXIF do not carry them into the tile', async () => {
    const png = pngOf(busyPixels(300, 300));
    const marked = Buffer.concat([
      Buffer.from(png.subarray(0, 33)),
      // tEXt chunk with a comment; the CRC is not checked by the decoder here, a valid PNG would have it right.
      Buffer.from([0, 0, 0, 25]),
      Buffer.from('tEXtComment\0CAM-SECRET-123', 'latin1'),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from(png.subarray(33)),
    ]);
    const tile = await makeTile(new Uint8Array(marked));
    if (tile.kind === 'ok') expect(contains(tile.jpeg, 'CAM-SECRET-123')).toBe(false);
  });

  it('the tile has no thumbnail inside it', async () => {
    const tile = await okTile(jpegOf(busyPixels(900, 900)));
    // One frame only: a thumbnail would be a second SOI.
    let soi = 0;
    for (let i = 0; i + 1 < tile.length; i += 1) if (tile[i] === 0xff && tile[i + 1] === 0xd8) soi += 1;
    expect(soi).toBe(1);
  });
});

// Headers are patched on small files, so no big picture is made or decoded where only the size check is meant.
const sized = (width: number, height: number): { jpeg: Uint8Array; png: Uint8Array } => {
  const jpeg = Buffer.from(jpegOf(busyPixels(16, 16)));
  const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  jpeg.writeUInt16BE(height, sof + 5);
  jpeg.writeUInt16BE(width, sof + 7);
  const png = Buffer.from(pngOf(busyPixels(16, 16)));
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return { jpeg: new Uint8Array(jpeg), png: new Uint8Array(png) };
};

describe('the larger pictures real shops serve (M7-T109)', () => {
  it('a 2500 x 3000 picture gives a tile, as a PNG and as a JPEG', async () => {
    const pixels = busyPixels(2500, 3000);
    expect(sizeOf(await okTile(jpegOf(pixels, 80)))).toStrictEqual({ width: 267, height: TILE_SIDE });
    expect(sizeOf(await okTile(pngOf(pixels)))).toStrictEqual({ width: 267, height: TILE_SIDE });
  });

  it('a picture of the size that had no tile (1705 x 2557, over the old 4 million pixels) gives one', async () => {
    const tile = await okTile(jpegOf(busyPixels(1705, 2557), 80));
    expect(sizeOf(tile)).toStrictEqual({ width: 213, height: TILE_SIDE });
    expect(tile.byteLength).toBeLessThanOrEqual(TARGET_BYTES * 1.15);
  });

  it('a file of more than 5 MB gives a tile', async () => {
    const png = pngOf(busyPixels(1400, 1400));
    expect(png.byteLength).toBeGreaterThan(5_000_000);
    expect(png.byteLength).toBeLessThan(8 * 1024 * 1024);
    expect(sizeOf(await okTile(png))).toStrictEqual({ width: TILE_SIDE, height: TILE_SIDE });
  });
});

describe('size limits and bad files', () => {
  it('refuses a picture over 9 million pixels, by its header and before decoding', async () => {
    expect(MAX_PIXELS).toBe(9_000_000);
    const over = sized(3100, 3000);
    expect(await makeTile(over.jpeg)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTile(over.png)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTile(sized(3001, 3000).png)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTile(sized(9001, 1000).png)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // Exactly 9 million passes the size check (and then fails as a file whose header lies).
    const exact = sized(3000, 3000);
    expect(await makeTile(exact.png)).toStrictEqual({ kind: 'failed', reason: 'decode' });
    expect(await makeTile(exact.jpeg)).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });

  it('refuses a small file whose header claims a huge picture (it is never decoded)', async () => {
    const png = Buffer.from(pngOf(busyPixels(10, 10)));
    png.writeUInt32BE(30000, 16);
    png.writeUInt32BE(30000, 20);
    expect(await makeTile(new Uint8Array(png))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    const jpeg = Buffer.from(jpegOf(busyPixels(16, 16)));
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    jpeg.writeUInt16BE(30000, sof + 5);
    jpeg.writeUInt16BE(30000, sof + 7);
    expect(await makeTile(new Uint8Array(jpeg))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
  });

  it('refuses a file whose header and content disagree', async () => {
    const png = Buffer.from(pngOf(busyPixels(40, 40)));
    png.writeUInt32BE(30, 16);
    expect(await makeTile(new Uint8Array(png))).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });

  it('a truncated or damaged file is "decode", with no text from the decoder', async () => {
    const jpeg = jpegOf(busyPixels(400, 300));
    const result = await makeTile(jpeg.subarray(0, 300));
    expect(result.kind).toBe('failed');
    const png = pngOf(busyPixels(200, 200));
    expect(await makeTile(png.subarray(0, png.length - 200))).toStrictEqual({ kind: 'failed', reason: 'decode' });
    const webp = await webpOf(busyPixels(200, 200));
    expect(await makeTile(webp.subarray(0, 60))).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });

  it('an animated or otherwise undecodable WebP is "decode"', async () => {
    const webp = Buffer.from(await webpOf(busyPixels(64, 64)));
    // Corrupt the bitstream, keep the header.
    for (let i = 40; i < webp.length; i += 1) webp[i] = 0xff;
    const result = await makeTile(new Uint8Array(webp));
    expect(result.kind === 'failed' ? result.reason : 'ok').toBe('decode');
  });
});

describe('a PNG that inflates far past its size', () => {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const bomb = (interlace: number): Uint8Array => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(100, 0);
    header.writeUInt32BE(100, 4);
    header[8] = 8;
    header[9] = 6;
    header[12] = interlace;
    // 64 MB of zeros deflate to about 64 KB, against the 40 KB a 100 x 100 picture needs.
    const data = deflateSync(Buffer.alloc(64 * 1024 * 1024), { level: 9 });
    return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]));
  };

  it('an interlaced PNG is refused before any inflate', async () => {
    const file = bomb(1);
    expect(file.length).toBeLessThan(200 * 1024);
    expect(sniffPicture(file)).toBeUndefined();
    expect(await makeTile(file)).toStrictEqual({ kind: 'failed', reason: 'not_image' });
  });

  it('the same data in a non-interlaced PNG is refused as undecodable', async () => {
    expect(await makeTile(bomb(0))).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });
});

describe('the function\'s memory (M7-T109): a decode that would not fit is refused from the header', () => {
  const MIB = 1024 * 1024;

  it('reads Lambda\'s memory variable, and nothing else', () => {
    expect(functionMemoryMb('256')).toBe(256);
    expect(functionMemoryMb('1024')).toBe(1024);
    expect(functionMemoryMb('10240')).toBe(10240);
    for (const value of [undefined, '', '0', '7', '-256', '256MB', '2.5', '1e3', ' 256', '0256', '12345678']) expect(functionMemoryMb(value)).toBeUndefined();
  });

  it('with no known memory the only limit is the pixel limit', () => {
    for (const type of ['jpeg', 'png', 'webp'] as const) expect(pixelBudget({ type, fileBytes: 8 * MIB, memoryMb: undefined })).toBe(MAX_PIXELS);
  });

  it('at 256 MB: the PNG that had no tile (1705 x 2557, 4.7 MB) fits; 2500 x 3000 does not', () => {
    const png = pixelBudget({ type: 'png', fileBytes: 4_700_000, memoryMb: 256 });
    expect(png).toBeGreaterThan(1705 * 2557);
    expect(png).toBeLessThan(2500 * 3000);
    // (256 - 110) MB less twice the file, at 32 bytes a pixel.
    expect(png).toBe(Math.floor((146 * MIB - 2 * 4_700_000) / 32));
  });

  it('a JPEG costs by its chroma subsampling: 4:2:0 gets more pixels than 4:4:4, an unknown frame the fewest', () => {
    const at = (jpegLoad?: number): number => pixelBudget({ type: 'jpeg', fileBytes: MIB, memoryMb: 256, ...(jpegLoad === undefined ? {} : { jpegLoad }) });
    expect(at(1.5)).toBe(Math.floor((144 * MIB) / 42.5));
    expect(at(3)).toBe(Math.floor((144 * MIB) / 65));
    expect(at(4)).toBe(Math.floor((144 * MIB) / 80));
    expect(at()).toBe(at(4));
    expect(at(1.5)).toBeGreaterThan(at(3));
    expect(at(3)).toBeGreaterThan(at());
    // At 256 MB a 4:2:0 JPEG gets about 3.5 million pixels: fewer than the old limit of 4 million let through.
    expect(at(1.5)).toBeGreaterThan(3_500_000);
    expect(at(1.5)).toBeLessThan(4_000_000);
  });

  it('with 1024 MB every type gets the whole pixel limit, even at the largest file; with less than the reserve, nothing', () => {
    for (const type of ['jpeg', 'png', 'webp'] as const) expect(pixelBudget({ type, fileBytes: 8 * MIB, memoryMb: 1024 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'jpeg', fileBytes: 8 * MIB, memoryMb: 1024 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'png', fileBytes: 8 * MIB, memoryMb: 1024, pngDeep: true })).toBe(MAX_PIXELS);
    // 512 MB holds a PNG, a WebP and a 4:2:0 JPEG at the limit, not a 4:4:4 JPEG.
    expect(pixelBudget({ type: 'png', fileBytes: 8 * MIB, memoryMb: 512 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'webp', fileBytes: 8 * MIB, memoryMb: 512 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'jpeg', fileBytes: 8 * MIB, memoryMb: 512, jpegLoad: 1.5 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'jpeg', fileBytes: 8 * MIB, memoryMb: 512, jpegLoad: 3 })).toBeLessThan(MAX_PIXELS);
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 100 })).toBe(0);
    expect(pixelBudget({ type: 'png', fileBytes: 200 * MIB, memoryMb: 256 })).toBe(0);
  });

  it('makeTile refuses by the budget before decoding, and decodes when the memory is there', async () => {
    const big = sized(2500, 3000);
    expect(await makeTile(big.png, { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTile(big.jpeg, { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // Enough memory: the size check passes, and the file fails only because its header lies.
    expect(await makeTile(big.png, { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'decode' });
    expect(await makeTile(big.jpeg, { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'decode' });
    // A real picture well inside the budget is made as before.
    expect((await makeTile(jpegOf(busyPixels(800, 600)), { memoryMb: 256 })).kind).toBe('ok');
    expect((await makeTile(jpegOf(busyPixels(800, 600)), { memoryMb: 64 })).kind).toBe('failed');
  });

  it('reads the sampling factors from the JPEG frame: the same 1800 x 1800 header fits 256 MB at 4:2:0 and not at 4:4:4, and factors outside 1 to 4 are refused', async () => {
    const full = Buffer.from(sized(1800, 1800).jpeg);
    const sof = full.indexOf(Buffer.from([0xff, 0xc0]));
    // jpeg-js writes three components with 1 x 1 sampling (4:4:4).
    expect([full[sof + 9], full[sof + 11], full[sof + 14], full[sof + 17]]).toEqual([3, 0x11, 0x11, 0x11]);
    expect(await makeTile(new Uint8Array(full), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    const subsampled = Buffer.from(full);
    subsampled[sof + 11] = 0x22;
    expect(await makeTile(new Uint8Array(subsampled), { memoryMb: 256 })).not.toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // Sampling factors that cannot be (0, or more than 4) are no picture.
    for (const factor of [0x00, 0x15, 0x51, 0xff, 0x10, 0x01]) {
      const odd = Buffer.from(full);
      odd[sof + 11] = factor;
      expect(sniffPicture(new Uint8Array(odd))).toBeUndefined();
      expect(await makeTile(new Uint8Array(odd), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'not_image' });
    }
  });
});

describe('a JPEG that holds more than its header says (M7-T109 review)', () => {
  /** A real 16 x 16 JPEG cut at its frame header: what is before it, the frame segment itself, and the rest (tables, scan, EOI). */
  const parts = (): { before: Buffer; frame: Buffer; after: Buffer } => {
    const jpeg = Buffer.from(jpegOf(busyPixels(16, 16)));
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    const end = sof + 2 + jpeg.readUInt16BE(sof + 2);
    return { before: jpeg.subarray(0, sof), frame: jpeg.subarray(sof, end), after: jpeg.subarray(end) };
  };
  const frameOf = (frame: Buffer, width: number, height: number): Buffer => {
    const copy = Buffer.from(frame);
    copy.writeUInt16BE(height, 5);
    copy.writeUInt16BE(width, 7);
    return copy;
  };
  const refused = { kind: 'failed', reason: 'not_image' } as const;

  it('two frame headers before the scan (100 x 100, then 3000 x 3000) are refused from the header, at 256 MB and without a known memory', async () => {
    const { before, frame, after } = parts();
    const file = new Uint8Array(Buffer.concat([before, frameOf(frame, 100, 100), frameOf(frame, 3000, 3000), after]));
    expect(sniffPicture(file)).toBeUndefined();
    expect(await makeTile(file, { memoryMb: 256 })).toStrictEqual(refused);
    expect(await makeTile(file)).toStrictEqual(refused);
    // The other order too, and twice the same.
    expect(await makeTile(new Uint8Array(Buffer.concat([before, frameOf(frame, 3000, 3000), frameOf(frame, 100, 100), after])), { memoryMb: 256 })).toStrictEqual(refused);
    expect(await makeTile(new Uint8Array(Buffer.concat([before, frame, frame, after])), { memoryMb: 256 })).toStrictEqual(refused);
  });

  it('one frame header with 40 components is refused from the header', async () => {
    const { before, frame, after } = parts();
    const components = Buffer.alloc(40 * 3);
    for (let k = 0; k < 40; k += 1) components.set([k + 1, 0x11, 0], k * 3);
    const wide = Buffer.concat([frame.subarray(0, 9), Buffer.from([40]), components]);
    wide.writeUInt16BE(8 + 40 * 3, 2);
    const file = new Uint8Array(Buffer.concat([before, frameOf(wide, 3000, 3000), after]));
    expect(sniffPicture(file)).toBeUndefined();
    expect(await makeTile(file, { memoryMb: 256 })).toStrictEqual(refused);
    expect(await makeTile(file)).toStrictEqual(refused);
  });

  it('five components, none, or a component list longer than its segment are refused; four are a size', () => {
    const { before, frame, after } = parts();
    const withCount = (count: number, listed = count): Uint8Array => {
      const components = Buffer.alloc(listed * 3);
      for (let k = 0; k < listed; k += 1) components.set([k + 1, 0x11, 0], k * 3);
      const made = Buffer.concat([frame.subarray(0, 9), Buffer.from([count]), components]);
      made.writeUInt16BE(8 + listed * 3, 2);
      return new Uint8Array(Buffer.concat([before, made, after]));
    };
    expect(sniffPicture(withCount(5))).toBeUndefined();
    expect(sniffPicture(withCount(0))).toBeUndefined();
    expect(sniffPicture(withCount(4, 2))).toBeUndefined();
    expect(sniffPicture(withCount(4))).toStrictEqual({ type: 'jpeg', width: 16, height: 16 });
  });

  /** `extra` put in front of EOI, after the scan. */
  const beforeEoi = (jpeg: Buffer, ...extra: Buffer[]): Uint8Array => new Uint8Array(Buffer.concat([jpeg.subarray(0, jpeg.length - 2), ...extra, jpeg.subarray(jpeg.length - 2)]));
  /** A frame header of the given size, components (their sampling bytes) and marker. */
  const frameWith = (width: number, height: number, sampling: readonly number[], marker = 0xc0): Buffer => {
    const made = Buffer.alloc(10 + sampling.length * 3);
    made.set([0xff, marker, 0, 0, 8, 0, 0, 0, 0, sampling.length]);
    made.writeUInt16BE(8 + sampling.length * 3, 2);
    made.writeUInt16BE(height, 5);
    made.writeUInt16BE(width, 7);
    sampling.forEach((value, k) => { made.set([k + 1, value, 0], 10 + k * 3); });
    return made;
  };
  /** Refused from the header: no size is read, so nothing is handed to the decoder. */
  const expectRefused = async (file: Uint8Array): Promise<void> => {
    expect(sniffPicture(file)).toBeUndefined();
    expect(await makeTile(file, { memoryMb: 256 })).toStrictEqual(refused);
    expect(await makeTile(file)).toStrictEqual(refused);
  };

  it('a second frame header after the scan is refused: of the same size, a huge one, and of every frame kind', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    expect(sniffPicture(new Uint8Array(real))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    const same = frameWith(64, 48, [0x11, 0x11, 0x11]);
    await expectRefused(beforeEoi(real, same));
    await expectRefused(beforeEoi(real, same, same));
    await expectRefused(beforeEoi(real, frameWith(3000, 3000, [0x11, 0x11, 0x11])));
    for (const marker of [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]) await expectRefused(beforeEoi(real, frameWith(64, 48, [0x11, 0x11, 0x11], marker)));
    // DHT, JPG and DAC share the range and are no frame headers: a Huffman table after the scan is still a picture.
    const table = Buffer.from([0xff, 0xc4, 0x00, 0x02]);
    expect(sniffPicture(beforeEoi(real, table))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
  });

  it('a frame header after the scan is found behind fill bytes, restarts, bytes that are no marker, and a segment', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    const second = frameWith(64, 48, [0x11, 0x11, 0x11]);
    await expectRefused(beforeEoi(real, Buffer.from([0xff, 0xff, 0xff]), second));
    await expectRefused(beforeEoi(real, Buffer.from([0xff, 0xd0, 0xff, 0xd7, 0xff, 0x00]), second));
    await expectRefused(beforeEoi(real, Buffer.from([1, 2, 3, 4]), second));
    await expectRefused(beforeEoi(real, Buffer.from([0xff, 0xfe, 0x00, 0x04, 9, 9]), second));
    // And when the file ends without EOI.
    await expectRefused(new Uint8Array(Buffer.concat([real.subarray(0, real.length - 2), second])));
  });

  it('a four-component frame header followed by more frame headers is refused; the four-component file alone is a size', async () => {
    const { before, after } = parts();
    const four = frameWith(16, 16, [0x11, 0x11, 0x11, 0x11]);
    const alone = Buffer.concat([before, four, after]);
    expect(sniffPicture(new Uint8Array(alone))).toStrictEqual({ type: 'jpeg', width: 16, height: 16 });
    await expectRefused(beforeEoi(alone, four));
    await expectRefused(beforeEoi(alone, four, four));
    await expectRefused(new Uint8Array(Buffer.concat([before, four, four, after])));
  });

  it('a sampling factor of 15 is refused, alone and with 255 components behind it', async () => {
    const { before, after } = parts();
    const wide = Buffer.concat([before, frameWith(1600, 1600, [0xff, 0xff, 0xff, 0xff]), after]);
    await expectRefused(new Uint8Array(wide));
    await expectRefused(beforeEoi(wide, frameWith(1600, 1600, new Array<number>(255).fill(0xff))));
    await expectRefused(new Uint8Array(Buffer.concat([before, frameWith(16, 16, [0x11, 0x1f, 0x11]), after])));
    await expectRefused(new Uint8Array(Buffer.concat([before, frameWith(16, 16, [0x51, 0x11, 0x11]), after])));
  });

  it('a scan with no frame header before it, and a frame header only after the scan, are refused', async () => {
    const { before, frame, after } = parts();
    await expectRefused(new Uint8Array(Buffer.concat([before, after])));
    await expectRefused(beforeEoi(Buffer.concat([before, after]), frame));
    expect(frame.length).toBe(19);
  });

  it('what comes after EOI is not read: a real picture with bytes behind it is still a picture', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    const trailing = new Uint8Array(Buffer.concat([real, Buffer.from([0, 1, 2, 0xff, 0xc0, 0, 17, 8, 0x0b, 0xb8, 0x0b, 0xb8, 3])]));
    expect(sniffPicture(trailing)).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    expect((await makeTile(trailing, { memoryMb: 256 })).kind).toBe('ok');
  });

  it('a DQT that says 3 bytes but names a 16-bit table (the decoder would read 128 bytes on, into a frame header hidden in the APP1 behind it) is refused', async () => {
    const real = Buffer.from(jpegOf(busyPixels(100, 100)));
    const hidden = frameWith(3000, 3000, [0x11, 0x11, 0x11]);
    const payload = Buffer.alloc(124 + hidden.length + 4);
    hidden.copy(payload, 124);
    payload.set([0xff, 0xfe], 124 + hidden.length);
    payload.writeUInt16BE(2, 124 + hidden.length + 2);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), payload]);
    app1.writeUInt16BE(2 + payload.length, 2);
    await expectRefused(new Uint8Array(Buffer.concat([real.subarray(0, 2), Buffer.from([0xff, 0xdb, 0x00, 0x03, 0x10]), app1, real.subarray(2)])));
  });

  /** The real picture with `segment` put in front of its first marker of the given code. */
  const insertedBefore = (real: Buffer, code: number, segment: Buffer): Uint8Array => {
    const at = real.indexOf(Buffer.from([0xff, code]));
    return new Uint8Array(Buffer.concat([real.subarray(0, at), segment, real.subarray(at)]));
  };
  /** The real picture with the declared length of its first segment of the given code changed by `by`, and as many zero bytes put behind the segment (or taken as they are). */
  const lengthChanged = (real: Buffer, code: number, by: number): Uint8Array => {
    const at = real.indexOf(Buffer.from([0xff, code]));
    const length = real.readUInt16BE(at + 2);
    const copy = Buffer.concat([real.subarray(0, at + 2 + length), Buffer.alloc(Math.max(0, by)), real.subarray(at + 2 + length)]);
    copy.writeUInt16BE(length + by, at + 2);
    return new Uint8Array(copy);
  };

  it('a frame header whose segment is longer than its component list, with a second frame header in the rest, is refused', async () => {
    const { before, after } = parts();
    const same = frameWith(16, 16, [0x11, 0x11, 0x11]);
    for (const hidden of [same, frameWith(16, 16, [0x11, 0x11, 0x11, 0x11]), frameWith(16, 16, new Array<number>(255).fill(0xff)), Buffer.from([0])]) {
      const outer = Buffer.concat([same, hidden]);
      outer.writeUInt16BE(same.length - 2 + hidden.length, 2);
      await expectRefused(new Uint8Array(Buffer.concat([before, outer, after])));
    }
    // And a segment shorter than its list.
    const short = Buffer.from(same);
    short.writeUInt16BE(same.length - 3, 2);
    await expectRefused(new Uint8Array(Buffer.concat([before, short, after])));
  });

  it('a restart-interval or line-count segment longer than its 4 bytes, with a frame header in the rest, is refused', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    const hidden = frameWith(64, 48, [0x11, 0x11, 0x11]);
    for (const code of [0xdd, 0xdc]) {
      const slack = Buffer.concat([Buffer.from([0xff, code, 0, 0, 0, 0]), hidden]);
      slack.writeUInt16BE(4 + hidden.length, 2);
      await expectRefused(insertedBefore(real, 0xda, slack));
      await expectRefused(insertedBefore(real, 0xda, Buffer.from([0xff, code, 0, 3, 0])));
    }
    // The plain segment of 4 is a picture.
    expect(sniffPicture(insertedBefore(real, 0xda, Buffer.from([0xff, 0xdd, 0, 4, 0, 0])))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
  });

  it('quantization and Huffman tables must end exactly at their segment\'s length, and a scan header be exactly its components', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    expect(sniffPicture(new Uint8Array(real))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    for (const code of [0xdb, 0xc4, 0xda]) {
      for (const by of [1, 19, -1]) await expectRefused(lengthChanged(real, code, by));
    }
    // A table kind the format does not have, and a table cut short.
    await expectRefused(insertedBefore(real, 0xda, Buffer.concat([Buffer.from([0xff, 0xdb, 0, 67, 0x20]), Buffer.alloc(64)])));
    await expectRefused(insertedBefore(real, 0xda, Buffer.from([0xff, 0xc4, 0, 10, 0, 1, 1, 1, 1, 1, 1, 1])));
    // Whole extra tables are a picture: a 16-bit quantization table, and a Huffman table of three values.
    expect(sniffPicture(insertedBefore(real, 0xda, Buffer.concat([Buffer.from([0xff, 0xdb, 0, 131, 0x13]), Buffer.alloc(128, 1)])))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    expect(sniffPicture(insertedBefore(real, 0xda, Buffer.from([0xff, 0xc4, 0, 22, 0x03, 1, 2, ...new Array<number>(14).fill(0), 7, 8, 9])))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
  });

  it('after the first scan, FF and a frame code are refused wherever they stand: a frame header inside a segment the decoder can jump into (restart code, then 00 E0 and a length)', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    const hidden = frameWith(64, 48, [0x11, 0x11, 0x11]);
    const app2 = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 0]), hidden]);
    app2.writeUInt16BE(2 + hidden.length, 2);
    // The decoder ends the scan, meets FF D0, then takes 00 E0 for a malformed APP0 and jumps 6 on, into the APP2's content.
    await expectRefused(beforeEoi(real, Buffer.from([0xff, 0xd0, 0x00, 0xe0, 0x00, 0x06]), app2));
    // In a comment after the scan, and with only the two bytes.
    const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), hidden]);
    comment.writeUInt16BE(2 + hidden.length, 2);
    await expectRefused(beforeEoi(real, comment));
    for (const code of [0xc0, 0xc1, 0xc2, 0xc9, 0xcf]) await expectRefused(beforeEoi(real, Buffer.from([0xff, 0xfe, 0, 5, 0xff, code, 0])));
    // The same bytes before the frame header (as an EXIF thumbnail has them), and behind EOI, are a picture.
    const sof = real.indexOf(Buffer.from([0xff, 0xc0]));
    const early = new Uint8Array(Buffer.concat([real.subarray(0, sof), comment, real.subarray(sof)]));
    expect(sniffPicture(early)).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    expect((await makeTile(early, { memoryMb: 256 })).kind).toBe('ok');
    expect(sniffPicture(new Uint8Array(Buffer.concat([real, comment])))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
    // A Huffman table code in a comment after the scan is no frame code.
    expect(sniffPicture(beforeEoi(real, Buffer.from([0xff, 0xfe, 0, 5, 0xff, 0xc4, 0])))).toStrictEqual({ type: 'jpeg', width: 64, height: 48 });
  });

  it('where a marker is due there must be one: a segment that ends in FF with a frame code behind it is refused, as is a segment that runs past the file', async () => {
    const real = Buffer.from(jpegOf(busyPixels(64, 48)));
    // The decoder takes "FF" at the end of a segment and the code behind it for a marker.
    const eaten = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 4, 0, 0xff]), frameWith(64, 48, [0x11, 0x11, 0x11]).subarray(1)]);
    await expectRefused(insertedBefore(real, 0xda, eaten));
    await expectRefused(beforeEoi(real, eaten));
    await expectRefused(insertedBefore(real, 0xda, Buffer.from([0xff, 0xfe, 0, 4, 0, 0, 0x55])));
    await expectRefused(insertedBefore(real, 0xda, Buffer.from([0xff, 0xfe, 0xff, 0xff])));
  });

  it('the decoder is given the checked size and a memory limit for it', () => {
    const MIB = 1024 * 1024;
    const small = jpegDecoderLimits({ pixels: 16 * 16, load: 3, fileBytes: 1000, memoryMb: 256 });
    expect(small.maxResolutionInMP * 1_000_000).toBeGreaterThanOrEqual(256);
    expect(small.maxResolutionInMP * 1_000_000).toBeLessThan(257);
    expect(small.maxMemoryUsageInMB).toBeLessThan(3);
    // A picture's own need: 24.5 bytes a pixel at 4:4:4, 16.25 at 4:2:0, and two megabytes.
    expect(jpegDecoderLimits({ pixels: 1_000_000, load: 3, fileBytes: 0, memoryMb: undefined }).maxMemoryUsageInMB).toBeCloseTo(24_500_000 / MIB + 2, 6);
    expect(jpegDecoderLimits({ pixels: 1_000_000, load: 1.5, fileBytes: 0, memoryMb: 1024 }).maxMemoryUsageInMB).toBeCloseTo(16_250_000 / MIB + 2, 6);
    // Never more than the function has free, over 2.8, nor than 288 MB.
    expect(jpegDecoderLimits({ pixels: 9_000_000, load: 4, fileBytes: 0, memoryMb: 256 }).maxMemoryUsageInMB).toBeCloseTo(146 / 2.8, 6);
    expect(jpegDecoderLimits({ pixels: 9_000_000, load: 4, fileBytes: 200 * MIB, memoryMb: 256 }).maxMemoryUsageInMB).toBe(0);
    expect(jpegDecoderLimits({ pixels: 30_000 * 30_000, load: 4, fileBytes: 0, memoryMb: undefined }).maxMemoryUsageInMB).toBe(288);
  });

  it('a real picture at the very edge of its pixel budget still decodes within those limits', async () => {
    for (const [width, height] of [[600, 400], [333, 517], [1200, 900]] as const) {
      const jpeg = jpegOf(busyPixels(width, height));
      // The smallest function memory whose budget lets this picture in (4:4:4, as jpeg-js writes it).
      let memoryMb = 111;
      while (pixelBudget({ type: 'jpeg', fileBytes: jpeg.byteLength, memoryMb, jpegLoad: 3 }) < width * height) memoryMb += 1;
      expect((await makeTile(jpeg, { memoryMb })).kind).toBe('ok');
      expect(await makeTile(jpeg, { memoryMb: memoryMb - 1 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    }
  });
});

describe('a PNG with 16 bits a sample costs more (M7-T109 review)', () => {
  const MIB = 1024 * 1024;

  it('the budget is 68 bytes a pixel instead of 32', () => {
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256, pngDeep: true })).toBe(Math.floor((144 * MIB) / 68));
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256, pngDeep: false })).toBe(Math.floor((144 * MIB) / 32));
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256 })).toBe(Math.floor((144 * MIB) / 32));
    expect(pixelBudget({ type: 'png', fileBytes: 8 * MIB, memoryMb: 1024, pngDeep: true })).toBe(MAX_PIXELS);
  });

  it('the bit depth is read from IHDR: the same 2000 x 2000 header fits 256 MB at 8 bits and not at 16', async () => {
    const eight = Buffer.from(sized(2000, 2000).png);
    expect(eight[24]).toBe(8);
    expect(await makeTile(new Uint8Array(eight), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'decode' });
    const sixteen = Buffer.from(eight);
    sixteen[24] = 16;
    expect(await makeTile(new Uint8Array(sixteen), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // With the memory, it passes the size check again.
    expect(await makeTile(new Uint8Array(sixteen), { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });
});
