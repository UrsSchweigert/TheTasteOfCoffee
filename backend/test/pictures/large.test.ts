// Large pictures (M7-T109; ADR 0072 addendum): what a decode at the pixel
// limit costs in memory and time, measured in a process of its own, and that
// the numbers the memory guard works with (image.ts, DECODE_BYTES_PER_PIXEL)
// cover what is measured. The pictures are made here by a formula.
//
// Not part of `npm test`: resident memory differs between machines and runs,
// so the numbers would make the suite flaky. Run it with `npm run
// test:measure` (CUPMARK_MEASURE=1) when the limits, the decoders or the
// guard's numbers change, and put the table in the ADR.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DECODE_BYTES_PER_PIXEL, MAX_PIXELS, MEMORY_RESERVE_MB, pixelBudget } from '../../src/pictures/image.ts';
import { busyPixels, jpegOf, png16Of, pngOf, webpOf, withFourComponents } from './picture-fixtures.ts';

// Making three 9-megapixel fixtures and decoding each in a child takes a while on a busy CI runner.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const run = promisify(execFile);
const HOOKS = fileURLToPath(new URL('./measure/wasm-hooks.ts', import.meta.url));
const CHILD = fileURLToPath(new URL('./measure/decode-child.ts', import.meta.url));
const SIDE = 3000;
const MEGABYTE = 1024 * 1024;

interface Measured {
  readonly outcome: string;
  readonly tileBytes: number;
  readonly wallMs: number;
  readonly cpuMs: number;
  readonly baseRssMb: number;
  readonly peakRssMb: number;
}

const isMeasured = (value: unknown): value is Measured =>
  typeof value === 'object' &&
  value !== null &&
  ['tileBytes', 'wallMs', 'cpuMs', 'baseRssMb', 'peakRssMb'].every((key) => typeof (value as Record<string, unknown>)[key] === 'number') &&
  typeof (value as Record<string, unknown>).outcome === 'string';

let folder = '';

async function measure(name: string, bytes: Uint8Array): Promise<Measured> {
  const file = join(folder, name);
  writeFileSync(file, bytes);
  const { stdout } = await run(process.execPath, ['--import', HOOKS, CHILD, file], { maxBuffer: MEGABYTE });
  const parsed: unknown = JSON.parse(stdout);
  if (!isMeasured(parsed)) throw new Error('the measuring child printed something else');
  return parsed;
}

/** What the guard assumes a decode of `pixels` adds, in MB. */
const assumedMb = (bytesPerPixel: number, pixels: number): number => (bytesPerPixel * pixels) / MEGABYTE;

interface Case {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly pixels: number;
  /** What the guard assumes for this kind, in bytes a pixel. */
  readonly bytesPerPixel: number;
  /** `ok`, or `decode` for the crafted four-component file (allocated for, then refused). */
  readonly outcome: 'ok' | 'decode';
}

const jpegBytesPerPixel = (load: number): number => DECODE_BYTES_PER_PIXEL.jpegBase + DECODE_BYTES_PER_PIXEL.jpegPerLoad * load;

describe.runIf(process.env.CUPMARK_MEASURE === '1')('decodes measured in a process of their own', () => {
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'cupmark-pictures-'));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  /** One process at a time: the numbers are of one decode. */
  async function check(cases: readonly Case[], peakBelowMb: number): Promise<void> {
    const report: Record<string, unknown>[] = [];
    const rows: { readonly measured: Measured; readonly addedMb: number; readonly item: Case }[] = [];
    for (const item of cases) {
      const measured = await measure(item.name, item.bytes);
      const addedMb = measured.peakRssMb - measured.baseRssMb;
      rows.push({ measured, addedMb, item });
      report.push({
        name: item.name,
        megapixels: Number((item.pixels / 1_000_000).toFixed(2)),
        fileMb: Number((item.bytes.byteLength / MEGABYTE).toFixed(1)),
        ...measured,
        addedMb,
        addedPerPixel: Number(((addedMb * MEGABYTE) / item.pixels).toFixed(1)),
        assumedMb: Math.round(assumedMb(item.bytesPerPixel, item.pixels)),
      });
    }
    // The table first, so that a failed run still shows every number.
    console.table(report);
    for (const { measured, addedMb, item } of rows) {
      expect(measured.outcome, item.name).toBe(item.outcome);
      // What the guard assumes covers what the decode added (the process's own start is in the reserve).
      expect(addedMb, item.name).toBeLessThanOrEqual(assumedMb(item.bytesPerPixel, item.pixels));
      // The process before the decode (runtime, modules, the file read and copied once) is within the reserve plus twice the file, as the guard counts it.
      expect(measured.baseRssMb, item.name).toBeLessThanOrEqual(MEMORY_RESERVE_MB + (2 * item.bytes.byteLength) / MEGABYTE);
      expect(measured.peakRssMb, item.name).toBeLessThan(peakBelowMb);
      // Of a full core. The API function has 10 s and, at 256 MB, about a seventh of a core: see the ADR.
      expect(measured.cpuMs, item.name).toBeLessThan(8000);
    }
  }

  it('at the pixel limit (9 megapixels): a PNG, a JPEG (4:4:4, the costliest kind) and a WebP give a tile within the memory the guard assumes; a whole decode fits a 512 MB function', async () => {
    expect(SIDE * SIDE).toBe(MAX_PIXELS);
    const pixels = busyPixels(SIDE, SIDE);
    await check(
      [
        { name: 'limit.png', bytes: pngOf(pixels), pixels: MAX_PIXELS, bytesPerPixel: DECODE_BYTES_PER_PIXEL.png, outcome: 'ok' },
        // jpeg-js writes 4:4:4: three full components, a coefficient load of 3.
        { name: 'limit.jpg', bytes: jpegOf(pixels, 85), pixels: MAX_PIXELS, bytesPerPixel: jpegBytesPerPixel(3), outcome: 'ok' },
        { name: 'limit.webp', bytes: await webpOf(pixels, 100), pixels: MAX_PIXELS, bytesPerPixel: DECODE_BYTES_PER_PIXEL.webp, outcome: 'ok' },
      ],
      560,
    );
  });

  it('at the edge of a 256 MB function: the largest pictures its budget lets in stay under 256 MB in all', async () => {
    const budgetOf = (input: Omit<Parameters<typeof pixelBudget>[0], 'memoryMb'>): number => pixelBudget({ ...input, memoryMb: 256 });
    /** The largest picture of this shape (width to height) within `budget` pixels. */
    const within = (budget: number, ratio: number): { width: number; height: number } => {
      const height = Math.floor(Math.sqrt(budget / ratio));
      return { width: Math.floor(height * ratio), height };
    };
    /** The largest picture the 256 MB budget lets in: the file's size is part of the budget and known only once it is made, so it is made again smaller until it fits. */
    const largest = (ratio: number, make: (width: number, height: number) => Uint8Array, budgetFor: (fileBytes: number) => number): { bytes: Uint8Array; pixels: number } => {
      let guess = 2 * MEGABYTE;
      for (;;) {
        const size = within(budgetFor(guess), ratio);
        const bytes = make(size.width, size.height);
        if (size.width * size.height <= budgetFor(bytes.byteLength)) return { bytes, pixels: size.width * size.height };
        guess = Math.ceil(bytes.byteLength * 1.05);
      }
    };
    const made: Case[] = [];
    // A 4:4:4 JPEG, as jpeg-js writes it.
    made.push({
      name: 'edge-444.jpg',
      ...largest(1, (width, height) => jpegOf(busyPixels(width, height), 85), (fileBytes) => budgetOf({ type: 'jpeg', fileBytes, jpegLoad: 3 })),
      bytesPerPixel: jpegBytesPerPixel(3),
      outcome: 'ok',
    });
    // Four components (as CMYK): the worst frame the header read lets through.
    made.push({
      name: 'edge-four.jpg',
      ...largest(1, (width, height) => withFourComponents(jpegOf(busyPixels(width, height), 85)), (fileBytes) => budgetOf({ type: 'jpeg', fileBytes, jpegLoad: 4 })),
      bytesPerPixel: jpegBytesPerPixel(4),
      outcome: 'decode',
    });
    // A PNG with 16 bits a sample, 4 to 5 as 2000 x 2500 is.
    made.push({
      name: 'edge-16bit.png',
      ...largest(0.8, (width, height) => png16Of(busyPixels(width, height)), (fileBytes) => budgetOf({ type: 'png', fileBytes, pngDeep: true })),
      bytesPerPixel: DECODE_BYTES_PER_PIXEL.png16,
      outcome: 'ok',
    });
    {
      // The picture of the report: a PNG of 1705 x 2557 and about 5 MB (a calmer picture than the others, as a product photo is).
      const calm = busyPixels(1705, 2557);
      const data = new Uint8Array(calm.data);
      for (let at = 0; at < data.length; at += 1) data[at] = (data[at] ?? 0) & 0xe0;
      const bytes = pngOf({ width: calm.width, height: calm.height, data });
      const pixels = calm.width * calm.height;
      expect(bytes.byteLength).toBeGreaterThan(4 * MEGABYTE);
      expect(bytes.byteLength).toBeLessThan(8 * MEGABYTE);
      expect(pixels).toBeLessThanOrEqual(budgetOf({ type: 'png', fileBytes: bytes.byteLength }));
      made.push({ name: 'report.png', bytes, pixels, bytesPerPixel: DECODE_BYTES_PER_PIXEL.png, outcome: 'ok' });
    }
    await check(made, 256);
  });
});
