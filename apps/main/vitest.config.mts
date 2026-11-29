import { fileURLToPath } from 'node:url';

import { defineVitestConfig } from '@nuxt/test-utils/config';

const MAIN_DIR = fileURLToPath(new URL('.', import.meta.url));

export default defineVitestConfig({
  test: {
    // 限定测试目录，避免嵌套工作树中的测试使用当前工作区的模块别名。
    dir: fileURLToPath(new URL('./tests', import.meta.url)),
    environmentOptions: {
      nuxt: {
        rootDir: MAIN_DIR,
      },
    },
  },
});
