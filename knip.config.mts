import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  ignore: ['_notes/**', 'packages/db/migrations/**'],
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
      entry: ['contract/*.prisma', 'tests/**/*.spec.ts'],
      includeEntryExports: true,
      includeSubpathExports: true,
      ignoreIssues: {
        // Prisma 8 自动生成的契约声明含完整内部类型映射，跳过未引用导出检查
        'src/generated/**': ['exports', 'types'],
      },
    },
    'packages/upload-engine': {
      entry: ['src/client/media/workers/**/*.worker.ts', 'tests/**/*.spec.ts'],
    },
  },
};

export default config;
