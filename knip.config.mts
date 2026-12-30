import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  workspaces: {
    '.': {
      // 根工作区不再直接托管 Nuxt 应用，显式关闭以避免旧分支残留的根 .nuxt/ 污染全仓自动导入解析
      nuxt: false,
      entry: ['tests/lint/**/*.spec.ts', 'scripts/backfill-*.mts'],
      ignoreBinaries: ['orb'],
    },
    'apps/main': {
      ignoreDependencies: [
        // 由 @nuxt/icon 构建期按 mdi 图标集静态读取并内联
        '@iconify-json/mdi',
      ],
    },
    'apps/api': {
      entry: ['tests/smoke/**/*.mjs'],
    },
    'apps/admin': {
      entry: ['src/routes/**/*.{ts,tsx}'],
    },
    'packages/contracts': {
      entry: ['tests/**/*.spec.ts'],
    },
    'packages/db': {
      entry: ['tests/**/*.spec.ts'],
      ignoreDependencies: [
        // src/generated/prisma 运行期依赖，静态分析跳过生成目录
        '@prisma/client',
      ],
    },
    'packages/upload-engine': {
      entry: ['src/client/media/workers/**/*.worker.ts', 'tests/**/*.spec.ts'],
    },
  },
};

export default config;
