import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Loads .env and points the suite at the test database before any import
    // of src/config/env.js evaluates.
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
    // Integration tests share one MongoDB and Redis, so they must not interleave.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      exclude: ['src/seed/**'],
      reporter: ['text', 'html'],
    },
  },
});
