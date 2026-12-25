import { defineConfig } from 'vitest/config';

export default defineConfig({
  css: {
    postcss: {
      plugins: [],
    },
  },
  test: {
    include: ['server/tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
  },
});
