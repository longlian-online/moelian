import { defineVitestConfig } from '@nuxt/test-utils/config';

export default defineVitestConfig({
  test: {
    // 限定测试目录，避免嵌套工作树中的测试使用当前工作区的模块别名。
    dir: './tests',
  },
});
