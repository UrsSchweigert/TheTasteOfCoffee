import { defineConfig } from 'vitest/config';
import { wasmBinary } from './vitest.wasm.ts';

// `npm run test:integration`: the repository against DynamoDB Local. Skips with a
// message when DynamoDB Local is not reachable, unless REQUIRE_DYNAMODB_LOCAL=1.
export default defineConfig({
  plugins: [wasmBinary],
  test: {
    // The WebP decoder's WebAssembly import is turned into bytes by the wasmBinary plugin, so it must go through vite, not be imported natively.
    server: { deps: { inline: [/@jsquash/] } },
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    // Show the skip message even though no test ran.
    silent: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
