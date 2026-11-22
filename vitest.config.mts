import { defineVitestConfig } from '@nuxt/test-utils/config';

export default defineVitestConfig({
  test: {
    // 限定测试目录，避免嵌套工作树中的测试使用当前工作区的模块别名。
    dir: './tests',
    // Node 26 默认启用实验性 WebStorage，Vitest 3 下会阻塞 happy-dom 注入 localStorage（升级 Vitest 5 后可移除）。
    poolOptions: {
      forks: {
        execArgv: ['--no-experimental-webstorage'],
      },
      threads: {
        execArgv: ['--no-experimental-webstorage'],
      },
    },
  },
});
