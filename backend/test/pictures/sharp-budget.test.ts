// The memory of a progressive JPEG is checked from the header before sharp
// decodes anything (M7-T109, ADR 0090). libjpeg keeps every coefficient of a
// progressive picture (2 bytes a sample): measured 6.1 bytes a pixel at 4:4:4,
// 3.0 at 4:2:0 and 7.9 for four components, so 196 megapixels of 4:4:4 would
// take 1.2 GB in a 1024 MB function.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { sniffPictureDetail } from '../../src/pictures/image.ts';
import { SHARP_MAX_PIXELS, makeTileWithSharp, sharpPixelBudget } from '../../src/pictures/sharp-tile.ts';

const MB = 1024 * 1024;
const flat = (width: number) => sharp({ create: { width, height: width, channels: 3, background: { r: 200, g: 30, b: 30 } } });
const progressive = async (width: number, chroma: '4:4:4' | '4:2:0'): Promise<Uint8Array> =>
  new Uint8Array(await flat(width).jpeg({ progressive: true, chromaSubsampling: chroma }).toBuffer());

describe('sharpPixelBudget', () => {
  const at = (input: Omit<Parameters<typeof sharpPixelBudget>[0], 'memoryMb'>): number => sharpPixelBudget({ ...input, memoryMb: 1024 });

  it('at 1024 MB: progressive 4:4:4 about 108 million pixels, four components about 81 million, 4:2:0 and every other kind 200 million', () => {
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 3 })).toBeGreaterThan(105_000_000);
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 3 })).toBeLessThan(110_000_000);
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 4 })).toBeGreaterThan(79_000_000);
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 4 })).toBeLessThan(83_000_000);
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 1.5 })).toBe(SHARP_MAX_PIXELS);
    for (const input of [
      { type: 'jpeg', fileBytes: 2 * MB, progressive: false, load: 4 },
      { type: 'png', fileBytes: 50 * MB },
      { type: 'webp', fileBytes: 50 * MB },
    ] as const) {
      expect(at(input)).toBe(SHARP_MAX_PIXELS);
    }
  });

  it('a progressive JPEG with no readable load is counted at four components; the file\'s two copies come off first; nothing left means nothing is accepted', () => {
    expect(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true })).toBe(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 4 }));
    expect(at({ type: 'jpeg', fileBytes: 50 * MB, progressive: true, load: 3 })).toBeLessThan(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 3 }));
    expect(sharpPixelBudget({ type: 'png', fileBytes: 1, memoryMb: 200 })).toBe(0);
  });

  it('fails closed without a known memory: it is taken as 1024 MB', () => {
    for (const load of [1.5, 3, 4]) {
      expect(sharpPixelBudget({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load, memoryMb: undefined })).toBe(at({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load }));
    }
    expect(sharpPixelBudget({ type: 'png', fileBytes: 2 * MB, memoryMb: undefined })).toBe(SHARP_MAX_PIXELS);
  });
});

// Non-interleaved baseline files, as `jpegtran -scans` writes them (16 x 16 pixels, one scan a component): libjpeg keeps the whole
// coefficient buffer of such a file although its frame is SOF0 (a 14000 x 14000 one peaked at 1269 MB). Made once with jpegtran and kept as bytes.
const BASELINE_444 = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8Al0k1IAAB/9k=';
const MULTISCAN_444 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oACAEBAAA/AOXooor/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/2gAIAQIRAD8A+SAAP//aAAgBAxEAPwD9SAAP/9k=';
const MULTISCAN_CMYK =
  '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAGBAUGBQQGBgUGBwcGCAoQCgoJCQoUDg8MEBcUGBgXFBYWGh0lHxobIxwWFiAsICMmJykqKRkfLTAtKDAlKCko/8AAFAgAEAAQBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAAgBQwAAPwD6pooor//aAAgBTQAAPwDwCiiiv//aAAgBWQAAPwD5Uooor//aAAgBSwAAPwD3Wiiiv//Z';

/** The file with its frame header's size rewritten (SOF0 is FF C0, length, precision, height, width). */
function resized(base64: string, side: number): Uint8Array {
  const file = Buffer.from(base64, 'base64');
  const sof = file.indexOf(Buffer.from([0xff, 0xc0]));
  file.writeUInt16BE(side, sof + 5);
  file.writeUInt16BE(side, sof + 7);
  return new Uint8Array(file);
}

describe('a baseline JPEG that is not one interleaved scan is counted as fully buffered (ADR 0090)', () => {
  it('the header read flags several scans and a first scan without every component, and not one interleaved scan', () => {
    expect(sniffPictureDetail(new Uint8Array(Buffer.from(BASELINE_444, 'base64')))).toMatchObject({ type: 'jpeg', load: 3, progressive: false });
    expect(sniffPictureDetail(new Uint8Array(Buffer.from(MULTISCAN_444, 'base64')))).toMatchObject({ load: 3, progressive: true });
    expect(sniffPictureDetail(new Uint8Array(Buffer.from(MULTISCAN_CMYK, 'base64')))).toMatchObject({ load: 4, progressive: true });
  });

  it('14000 x 14000 of 4:4:4 (196 MP) in three scans is refused from the header at 1024 MB, and when the memory is not known; 7000 x 7000 passes the guard', async () => {
    const big = resized(MULTISCAN_444, 14_000);
    expect(await makeTileWithSharp(big, { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTileWithSharp(big, { memoryMb: undefined })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect(await makeTileWithSharp(big)).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // The same header on a single interleaved scan is not counted as buffered: the guard lets it go to sharp (which finds the data is not that size).
    expect(await makeTileWithSharp(resized(BASELINE_444, 14_000), { memoryMb: 1024 })).not.toStrictEqual({ kind: 'failed', reason: 'too_big' });
    // The real small file is made into a tile.
    expect((await makeTileWithSharp(new Uint8Array(Buffer.from(MULTISCAN_444, 'base64')), { memoryMb: 1024 })).kind).toBe('ok');
  });

  it('four components in four scans: 100 megapixels refused, the real file given a tile', async () => {
    expect(await makeTileWithSharp(resized(MULTISCAN_CMYK, 10_000), { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect((await makeTileWithSharp(new Uint8Array(Buffer.from(MULTISCAN_CMYK, 'base64')), { memoryMb: 1024 })).kind).toBe('ok');
  });

  it('the progressive 144-megapixel file is refused with no memory known too (end to end)', async () => {
    expect(await makeTileWithSharp(await progressive(12_000, '4:4:4'))).toStrictEqual({ kind: 'failed', reason: 'too_big' });
  }, 60_000);
});

describe('a progressive JPEG against the budget', () => {
  it('4:4:4 over the limit (144 megapixels) is refused from the header with the fixed word; one below it (81 megapixels) gives a tile', async () => {
    const over = await progressive(12_000, '4:4:4');
    expect(await makeTileWithSharp(over, { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect((await makeTileWithSharp(await progressive(9_000, '4:4:4'), { memoryMb: 1024 })).kind).toBe('ok');
    // The same 144 megapixels are fine where the memory is there (a function of 2048 MB).
    expect((await makeTileWithSharp(over, { memoryMb: 2048 })).kind).toBe('ok');
  }, 120_000);

  it('4:2:0 of 196 megapixels and a baseline 4:4:4 of 196 megapixels pass at 1024 MB', async () => {
    expect((await makeTileWithSharp(await progressive(14_000, '4:2:0'), { memoryMb: 1024 })).kind).toBe('ok');
    const baseline = new Uint8Array(await flat(14_000).jpeg({ chromaSubsampling: '4:4:4' }).toBuffer());
    expect((await makeTileWithSharp(baseline, { memoryMb: 1024 })).kind).toBe('ok');
  }, 120_000);

  it('four components (CMYK) are counted at four: 100 megapixels refused, 64 megapixels given a tile', async () => {
    const cmyk = async (width: number): Promise<Uint8Array> => new Uint8Array(await flat(width).toColourspace('cmyk').jpeg({ progressive: true }).toBuffer());
    expect(await makeTileWithSharp(await cmyk(10_000), { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect((await makeTileWithSharp(await cmyk(8_000), { memoryMb: 1024 })).kind).toBe('ok');
  }, 120_000);
});
