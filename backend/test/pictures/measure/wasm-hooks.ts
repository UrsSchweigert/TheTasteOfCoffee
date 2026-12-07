// For the measuring child process (large.test.ts): a `.wasm` import is its
// bytes, as esbuild's `binary` loader makes it in the bundle and vitest.wasm.ts
// does in the tests. Loaded with `node --import`.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.wasm')) return nextLoad(url, context);
    const encoded = readFileSync(fileURLToPath(url)).toString('base64');
    return { format: 'module', shortCircuit: true, source: `export default new Uint8Array(Buffer.from(${JSON.stringify(encoded)}, 'base64'));` };
  },
});
