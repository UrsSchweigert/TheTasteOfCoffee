import { defineConfig } from 'vitest/config';
import { wasmBinary } from './vitest.wasm.ts';

// `npm test`: unit tests only, fast and without Docker. The DynamoDB Local suite
// in test/integration/ runs with `npm run test:integration` (vitest.integration.config.ts).
export default defineConfig({
  plugins: [wasmBinary],
  test: {
    // The WebP decoder's WebAssembly import is turned into bytes by the wasmBinary plugin, so it must go through vite, not be imported natively.
    server: { deps: { inline: [/@jsquash/] } },
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**', 'test/replay/**', 'node_modules/**'],
    environment: 'node',
  },
});
