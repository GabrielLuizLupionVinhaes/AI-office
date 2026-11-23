import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'app/test/**/*.test.ts', 'tools/acceptance/test/**/*.test.mjs'],
    environment: 'node',
  },
});
