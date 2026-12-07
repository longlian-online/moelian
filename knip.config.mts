import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // TODO(MOE-45-phase4): 阶段 4 移除 ignoreWorkspaces 恢复 apps/main 检查
  ignoreWorkspaces: ['apps/main'],
  // TODO(upload-engine, MOE-45-phase4): catalogs.upload 按 Slice 0/2/3 渐进消费，且 apps/main 阶段 4 恢复纳检后一并移除
  ignoreIssues: {
    'pnpm-workspace.yaml': ['catalog'],
  },
  workspaces: {
    '.': {
      // 根工作区不再直接托管 Nuxt 应用，显式关闭以避免旧分支残留的根 .nuxt/ 污染全仓自动导入解析
      nuxt: false,
      entry: ['tests/lint/**/*.spec.ts'],
      ignoreBinaries: ['nuxi', 'nuxt', 'orb', 'prisma'],
    },
    'apps/main': {
      entry: [
        // Dockerfile CMD 预加载及兼容入口（同时被子进程遥测测试动态导入）
        'observability/telemetry.mjs',
        'observability/logs.mjs',
        'observability/telemetry.d.mts',
        'shared/types/auth.d.ts',
        'tests/smoke/otel-production.mjs',
      ],
      ignoreDependencies: [
        // 由 vuetify-nuxt-module 按 icons.defaultSet: 'mdi' 配置动态加载
        '@mdi/font',
        // 由 Nuxt 内置导出并映射于 .nuxt/tsconfig.*.json，无需直接声明 nitropack 依赖
        'nitropack',
      ],
    },
    'apps/api': {
      entry: ['tests/smoke/**/*.mjs'],
    },
    'apps/admin': {
      entry: ['src/routes/**/*.{ts,tsx}', 'src/workers/**/*.ts'],
      ignore: [
        'src/routeTree.gen.ts',
        // TODO(upload-engine, Slice 7): 过渡期暂留旧上传内核与单图工具，Slice 7 统一物理删除
        'src/features/upload/kernel/**',
        'src/features/upload/{blob-url-registry,types,upload-batch-executor,upload-center.store,upload-recovery,upload-runner,upload-worker-driver}.ts',
        'src/features/media/upload-resource.ts',
      ],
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
      entry: ['src/client/workers/**/*.worker.ts', 'tests/**/*.spec.ts'],
    },
  },
};

export default config;
