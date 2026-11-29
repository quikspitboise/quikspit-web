import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    environment: 'node',
    include: ['test/**/*.postgres-spec.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    // The suites share one database, so run them one file at a time.
    fileParallelism: false,
  },
});
