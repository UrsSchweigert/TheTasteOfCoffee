// Only for test/leftovers.test.ts: the real config (with its global setup), but running
// the one fixture that fails on purpose.
import { defineConfig } from 'vitest/config';
import base from '../../vitest.config.ts';

export default defineConfig({
  ...base,
  test: { ...base.test, include: ['test/leftovers/failing.fixture.ts'] },
});
