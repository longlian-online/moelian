import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const ENGINE_DIR = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  test: {
    name: 'upload-engine',
    root: ENGINE_DIR,
    include: ['tests/**/*.{test,spec}.ts'],
    environment: 'node',
    // 门禁 2 含真实 1000x20000 WASM 编解码用例，串行执行避免全仓并发测试时挤占子进程 CPU
    fileParallelism: false,
  },
});
