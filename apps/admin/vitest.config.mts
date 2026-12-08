import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const ADMIN_DIR = fileURLToPath(new URL('.', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  oxc: {
    jsx: {
      runtime: 'automatic',
    },
  },
  resolve: {
    alias: {
      '@': SRC_DIR,
    },
  },
  test: {
    name: 'admin',
    root: ADMIN_DIR,
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    environment: 'happy-dom',
    setupFiles: ['./tests/setup.ts'],
  },
});
