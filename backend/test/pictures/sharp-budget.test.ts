// The memory of a progressive JPEG is checked from the header before sharp
// decodes anything (M7-T109, ADR 0090). libjpeg keeps every coefficient of a
// progressive picture (2 bytes a sample): measured 6.1 bytes a pixel at 4:4:4,
// 3.0 at 4:2:0 and 7.9 for four components, so 196 megapixels of 4:4:4 would
// take 1.2 GB in a 1024 MB function.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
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

  it('without a known memory only the 200 million pixel bound counts', () => {
    expect(sharpPixelBudget({ type: 'jpeg', fileBytes: 2 * MB, progressive: true, load: 4, memoryMb: undefined })).toBe(SHARP_MAX_PIXELS);
  });
});

describe('a progressive JPEG against the budget', () => {
  it('4:4:4 over the limit (144 megapixels) is refused from the header with the fixed word; one below it (81 megapixels) gives a tile', async () => {
    const over = await progressive(12_000, '4:4:4');
    expect(await makeTileWithSharp(over, { memoryMb: 1024 })).toStrictEqual({ kind: 'failed', reason: 'too_big' });
    expect((await makeTileWithSharp(await progressive(9_000, '4:4:4'), { memoryMb: 1024 })).kind).toBe('ok');
    // The same 144 megapixels are fine where the memory is there (a function of 2048 MB, or none known).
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
