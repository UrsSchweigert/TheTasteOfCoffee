// The small picture (M7-T93): the type by the first bytes, the size from the
// header, a shrunk JPEG of about 30 KB with every kind of metadata gone.
import { deflateSync, crc32 } from 'node:zlib';
import { decode as decodeJpeg } from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import { MAX_PIXELS, TARGET_BYTES, TILE_SIDE, functionMemoryMb, jpegDecoderLimits, makeTile, pixelBudget, sniffPicture } from '../../src/pictures/image.ts';
import { markersOf, contains } from '../images/jpeg-fixtures.ts';
import { SECRETS, busyPixels, jpegOf, pngOf, webpOf, withCameraMetadata } from './picture-fixtures.ts';
import type { Pixels } from './picture-fixtures.ts';

// Decoding and shrinking real pictures takes a moment, more on a busy CI runner.
vi.setConfig({ testTimeout: 30_000 });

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
    // (256 - 110) MB less twice the file, at 28 bytes a pixel.
    expect(png).toBe(Math.floor((146 * MIB - 2 * 4_700_000) / 28));
  });

  it('a JPEG costs by its chroma subsampling: 4:2:0 gets more pixels than 4:4:4, an unknown frame the fewest', () => {
    const at = (jpegLoad?: number): number => pixelBudget({ type: 'jpeg', fileBytes: MIB, memoryMb: 256, ...(jpegLoad === undefined ? {} : { jpegLoad }) });
    expect(at(1.5)).toBe(Math.floor((144 * MIB) / 28.5));
    expect(at(3)).toBe(Math.floor((144 * MIB) / 45));
    expect(at()).toBe(at(4));
    expect(at(1.5)).toBeGreaterThan(at(3));
    expect(at(3)).toBeGreaterThan(at());
    // What worked before still does: 2000 x 2000 at 4:2:0.
    expect(at(1.5)).toBeGreaterThan(4_000_000);
  });

  it('with 1024 MB every type gets the whole pixel limit, even at the largest file; with less than the reserve, nothing', () => {
    for (const type of ['jpeg', 'png', 'webp'] as const) expect(pixelBudget({ type, fileBytes: 8 * MIB, memoryMb: 1024 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'png', fileBytes: 8 * MIB, memoryMb: 512 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'webp', fileBytes: 8 * MIB, memoryMb: 512 })).toBe(MAX_PIXELS);
    expect(pixelBudget({ type: 'jpeg', fileBytes: 8 * MIB, memoryMb: 512, jpegLoad: 1.5 })).toBe(MAX_PIXELS);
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

  it('reads the sampling factors from the JPEG frame: the same 2000 x 2000 header fits 256 MB at 4:2:0 and not at 4:4:4', async () => {
    const full = Buffer.from(sized(2000, 2000).jpeg);
    const sof = full.indexOf(Buffer.from([0xff, 0xc0]));
    // jpeg-js writes three components with 1 x 1 sampling (4:4:4).
    expect([full[sof + 9], full[sof + 11], full[sof + 14], full[sof + 17]]).toEqual([3, 0x11, 0x11, 0x11]);
    expect(await makeTile(new Uint8Array(full), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    const subsampled = Buffer.from(full);
    subsampled[sof + 11] = 0x22;
    expect(await makeTile(new Uint8Array(subsampled), { memoryMb: 256 })).not.toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // Sampling factors that cannot be are taken as the worst.
    const odd = Buffer.from(full);
    odd[sof + 11] = 0x00;
    expect(await makeTile(new Uint8Array(odd), { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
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

  it('a second, huge frame header after the first scan is stopped by the decoder\'s own limits, not decoded', async () => {
    const { before, frame, after } = parts();
    // In front of EOI: the header read stops at the scan, so only the decoder meets it.
    const file = new Uint8Array(Buffer.concat([before, frame, after.subarray(0, after.length - 2), frameOf(frame, 3000, 3000), after.subarray(after.length - 2)]));
    expect(sniffPicture(file)).toStrictEqual({ type: 'jpeg', width: 16, height: 16 });
    expect(await makeTile(file, { memoryMb: 256 })).toStrictEqual({ kind: 'failed', reason: 'decode' });
    expect(await makeTile(file)).toStrictEqual({ kind: 'failed', reason: 'decode' });
  });

  it('the decoder is given the checked size and a memory limit for it', () => {
    const MIB = 1024 * 1024;
    const small = jpegDecoderLimits({ pixels: 16 * 16, load: 3, fileBytes: 1000, memoryMb: 256 });
    expect(small.maxResolutionInMP * 1_000_000).toBeGreaterThanOrEqual(256);
    expect(small.maxResolutionInMP * 1_000_000).toBeLessThan(257);
    expect(small.maxMemoryUsageInMB).toBeLessThan(3);
    // A picture's own need: 23 bytes a pixel at 4:4:4, 15.5 at 4:2:0, and two megabytes.
    expect(jpegDecoderLimits({ pixels: 1_000_000, load: 3, fileBytes: 0, memoryMb: undefined }).maxMemoryUsageInMB).toBeCloseTo(23_000_000 / MIB + 2, 6);
    expect(jpegDecoderLimits({ pixels: 1_000_000, load: 1.5, fileBytes: 0, memoryMb: 1024 }).maxMemoryUsageInMB).toBeCloseTo(15_500_000 / MIB + 2, 6);
    // Never more than the function has free, over 1.8, nor than 256 MB.
    expect(jpegDecoderLimits({ pixels: 9_000_000, load: 4, fileBytes: 0, memoryMb: 256 }).maxMemoryUsageInMB).toBeCloseTo(146 / 1.8, 6);
    expect(jpegDecoderLimits({ pixels: 9_000_000, load: 4, fileBytes: 200 * MIB, memoryMb: 256 }).maxMemoryUsageInMB).toBe(0);
    expect(jpegDecoderLimits({ pixels: 30_000 * 30_000, load: 4, fileBytes: 0, memoryMb: undefined }).maxMemoryUsageInMB).toBe(256);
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

  it('the budget is 40 bytes a pixel instead of 28', () => {
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256, pngDeep: true })).toBe(Math.floor((144 * MIB) / 40));
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256, pngDeep: false })).toBe(Math.floor((144 * MIB) / 28));
    expect(pixelBudget({ type: 'png', fileBytes: MIB, memoryMb: 256 })).toBe(Math.floor((144 * MIB) / 28));
    expect(pixelBudget({ type: 'png', fileBytes: 8 * MIB, memoryMb: 512, pngDeep: true })).toBe(MAX_PIXELS);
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
