// @vitest-environment node
// The bundled ZXing reader, on pictures drawn here from the EAN-13 and EAN-8 bar patterns (no
// photo files in the repository). The browser's BarcodeDetector path needs a browser and is
// tested by the owner's phone check (M11-T27).
import { describe, expect, it } from 'vitest';
import { decodeGrey } from '../src/capture/decoder.ts';

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = L.map((p) => [...p].map((c) => (c === '0' ? '1' : '0')).join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

function bits13(code: string): string {
  const parity = PARITY[Number(code[0])] ?? '';
  let out = '101';
  for (let i = 0; i < 6; i++) out += (parity[i] === 'L' ? L : G)[Number(code[i + 1])] ?? '';
  out += '01010';
  for (let i = 7; i < 13; i++) out += R[Number(code[i])] ?? '';
  return `${out}101`;
}

function bits8(code: string): string {
  let out = '101';
  for (let i = 0; i < 4; i++) out += L[Number(code[i])] ?? '';
  out += '01010';
  for (let i = 4; i < 8; i++) out += R[Number(code[i])] ?? '';
  return `${out}101`;
}

/** A grey picture: white quiet zone, the bars `scale` px wide and `bars` px tall. */
function picture(bits: string, scale: number, bars = 120): { grey: Uint8ClampedArray; width: number; height: number } {
  const quiet = 12 * scale;
  const width = bits.length * scale + 2 * quiet;
  const height = bars + 2 * quiet;
  const grey = new Uint8ClampedArray(width * height).fill(255);
  for (let y = quiet; y < quiet + bars; y++) {
    for (let x = 0; x < bits.length; x++) {
      if (bits[x] === '1') for (let s = 0; s < scale; s++) grey[y * width + quiet + x * scale + s] = 10;
    }
  }
  return { grey, width, height };
}

function turned(p: { grey: Uint8ClampedArray; width: number; height: number }): { grey: Uint8ClampedArray; width: number; height: number } {
  const out = new Uint8ClampedArray(p.grey.length);
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) out[x * p.height + (p.height - 1 - y)] = p.grey[y * p.width + x] ?? 0;
  return { grey: out, width: p.height, height: p.width };
}

describe('the bundled decoder', () => {
  it('reads an EAN-13', () => {
    const p = picture(bits13('4006381333931'), 3);
    expect(decodeGrey(p.grey, p.width, p.height)).toBe('4006381333931');
  });
  it('reads an EAN-8', () => {
    const p = picture(bits8('73513537'), 3);
    expect(decodeGrey(p.grey, p.width, p.height)).toBe('73513537');
  });
  it('reads a code on a photo turned a quarter', () => {
    const p = turned(picture(bits13('4006381333931'), 3));
    expect(decodeGrey(p.grey, p.width, p.height)).toBe('4006381333931');
  });
  it('finds nothing in a blank picture', () => {
    expect(decodeGrey(new Uint8ClampedArray(100 * 100).fill(200), 100, 100)).toBeUndefined();
  });
  it('does not read a code with a wrong check digit as valid (ZXing checks the digit itself)', () => {
    const p = picture(bits13('4006381333932'), 3);
    expect(decodeGrey(p.grey, p.width, p.height)).toBeUndefined();
  });
});
