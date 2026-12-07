import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** A `.wasm` import is its bytes, as esbuild's `binary` loader makes it in scripts/build.ts. */
export const wasmBinary: Plugin = {
  name: 'wasm-binary',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('.wasm')) return undefined;
    return `export default new Uint8Array(Buffer.from(${JSON.stringify(readFileSync(id).toString('base64'))}, 'base64'));`;
  },
};
