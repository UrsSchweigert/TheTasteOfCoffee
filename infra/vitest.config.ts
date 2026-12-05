import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Keeps CDK's cdk.out* folders out of the system temporary folder.
    globalSetup: ['test/global-setup.ts'],
    // Synthesising CDK apps takes a few hundred milliseconds each.
    testTimeout: 30_000,
  },
});
