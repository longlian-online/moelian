import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const ENGINE_DIR = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  test: {
    name: 'upload-engine',
    root: ENGINE_DIR,
    include: ['tests/**/*.{test,spec}.ts'],
    environment: 'node',
  },
});
