// One decode in a process of its own (large.test.ts), so that the peak memory
// is the tile maker's and not the test runner's or the fixture's. Prints one
// line of JSON: numbers and a fixed word, never anything of the file.
import { readFileSync } from 'node:fs';
import { makeTile } from '../../../src/pictures/image.ts';

const megabyte = 1024 * 1024;
const bytes = new Uint8Array(readFileSync(process.argv[2] ?? ''));
const baseRssMb = process.memoryUsage().rss / megabyte;
const cpuBefore = process.cpuUsage();
const began = performance.now();
const result = await makeTile(bytes);
const wallMs = performance.now() - began;
const cpu = process.cpuUsage(cpuBefore);
// maxRSS is in kilobytes on every platform (libuv).
const peakRssMb = process.resourceUsage().maxRSS / 1024;
process.stdout.write(
  JSON.stringify({
    outcome: result.kind === 'ok' ? 'ok' : result.reason,
    tileBytes: result.kind === 'ok' ? result.jpeg.byteLength : 0,
    wallMs: Math.round(wallMs),
    cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    baseRssMb: Math.round(baseRssMb),
    peakRssMb: Math.round(peakRssMb),
  }),
);
