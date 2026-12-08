import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: !process.env.API_TEST_DATABASE_URL,
    projects: [
      // TODO(MOE-45-phase4): 阶段 4 恢复 apps/main/vitest.config.mts 测试项目
      'apps/api/vitest.config.mts',
      'apps/admin/vitest.config.mts',
      'packages/upload-engine/vitest.config.mts',
      {
        extends: false,
        test: {
          name: 'contracts',
          root: fileURLToPath(new URL('./packages/contracts', import.meta.url)),
          include: ['tests/**/*.spec.ts'],
          environment: 'node',
        },
      },
      {
        extends: false,
        test: {
          name: 'db',
          root: fileURLToPath(new URL('./packages/db', import.meta.url)),
          include: ['tests/**/*.spec.ts'],
          environment: 'node',
        },
      },
      {
        extends: false,
        test: {
          name: 'boundaries',
          root: fileURLToPath(new URL('.', import.meta.url)),
          include: ['tests/lint/**/*.spec.ts'],
          environment: 'node',
        },
      },
      {
        extends: false,
        test: {
          name: 'scripts',
          root: fileURLToPath(new URL('.', import.meta.url)),
          include: ['tests/scripts/**/*.spec.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
