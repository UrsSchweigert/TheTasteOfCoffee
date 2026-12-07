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
import { DECODE_BYTES_PER_PIXEL, MAX_PIXELS, MEMORY_RESERVE_MB } from '../../src/pictures/image.ts';
import { busyPixels, jpegOf, pngOf, webpOf } from './picture-fixtures.ts';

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

describe.runIf(process.env.CUPMARK_MEASURE === '1')('a decode at the pixel limit (9 megapixels), in a process of its own', () => {
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'cupmark-pictures-'));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  // One process at a time: the numbers are of one decode.
  it('a PNG, a JPEG (4:4:4, the costliest kind) and a WebP give a tile within the memory the guard assumes and a few seconds of CPU', async () => {
    expect(SIDE * SIDE).toBe(MAX_PIXELS);
    const pixels = busyPixels(SIDE, SIDE);
    const cases: readonly (readonly [string, Uint8Array, number])[] = [
      ['limit.png', pngOf(pixels), DECODE_BYTES_PER_PIXEL.png],
      // jpeg-js writes 4:4:4: three full components, a coefficient load of 3.
      ['limit.jpg', jpegOf(pixels, 85), DECODE_BYTES_PER_PIXEL.jpegBase + DECODE_BYTES_PER_PIXEL.jpegPerLoad * 3],
      ['limit.webp', await webpOf(pixels, 100), DECODE_BYTES_PER_PIXEL.webp],
    ];
    const report: Record<string, unknown>[] = [];
    for (const [name, bytes, bytesPerPixel] of cases) {
      const measured = await measure(name, bytes);
      const addedMb = measured.peakRssMb - measured.baseRssMb;
      report.push({ name, fileMb: Number((bytes.byteLength / MEGABYTE).toFixed(1)), ...measured, addedMb, assumedMb: Math.round(assumedMb(bytesPerPixel, MAX_PIXELS)) });
      expect(measured.outcome).toBe('ok');
      expect(measured.tileBytes).toBeGreaterThan(1000);
      // What the guard assumes covers what the decode added (the process's own start is in the reserve).
      expect(addedMb).toBeLessThanOrEqual(assumedMb(bytesPerPixel, MAX_PIXELS) * 1.1);
      // The process before the decode (runtime, modules, the file read and copied once) is within the reserve plus twice the file, as the guard counts it.
      expect(measured.baseRssMb).toBeLessThanOrEqual(MEMORY_RESERVE_MB + (2 * bytes.byteLength) / MEGABYTE);
      // A whole decode fits a 512 MB function; at 256 MB the guard refuses it (image.test.ts).
      expect(measured.peakRssMb).toBeLessThan(512);
      // Of a full core. The API function has 10 s and, at 256 MB, about a seventh of a core: see the ADR.
      expect(measured.cpuMs).toBeLessThan(8000);
    }
    console.table(report);
  });
});
