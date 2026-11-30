import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const API_DIR = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  oxc: {
    decorator: {
      legacy: true,
      emitDecoratorMetadata: true,
    },
    assumptions: {
      setPublicClassFields: true,
    },
    typescript: {
      removeClassFieldsWithoutInitializer: true,
    },
  },
  test: {
    name: 'api',
    root: API_DIR,
    include: ['tests/**/*.spec.ts'],
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: !process.env.API_TEST_DATABASE_URL,
  },
});
