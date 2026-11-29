import { fileURLToPath } from 'node:url';

import { defineVitestConfig } from '@nuxt/test-utils/config';
import { defineConfig } from 'vitest/config';

const mainConfigFactory = defineVitestConfig({
  test: {
    // 限定测试目录，避免嵌套工作树中的测试使用当前工作区的模块别名。
    dir: fileURLToPath(new URL('./tests', import.meta.url)),
  },
});

export default defineConfig(async (env) => {
  const mainConfig = await mainConfigFactory(env);
  const mainProjects = mainConfig.test?.projects ?? [];

  return {
    test: {
      projects: [
        ...mainProjects,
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
      ],
    },
  };
});
