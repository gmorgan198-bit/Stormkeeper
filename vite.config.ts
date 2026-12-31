import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the build works under any GitHub Pages sub-path.
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
