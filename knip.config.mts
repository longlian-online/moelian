import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  workspaces: {
    '.': {
      // 根工作区不再直接托管 Nuxt 应用，显式关闭以避免旧分支残留的根 .nuxt/ 污染全仓自动导入解析
      nuxt: false,
      entry: [
        // 跨包边界红线负向回归测试（scripts/prepare.mts 与 scripts/lint-staged.mts 分别由 package.json 与 lefthook 插件自动识别）
        'tests/lint/**/*.spec.ts',
      ],
      ignoreBinaries: [
        // .github/workflows/ 在阶段 1 暂不改动，对应 CLI 已迁入子工作区
        'nuxi',
        'nuxt',
        'prisma',
      ],
    },
    'apps/main': {
      entry: [
        // Dockerfile CMD 预加载及兼容入口（同时被子进程遥测测试动态导入）
        'observability/telemetry.mjs',
        'observability/logs.mjs',
        'observability/telemetry.d.mts',
        // nuxt-auth-utils 模块类型增强声明
        'shared/types/auth.d.ts',
        // 独立生产构建遥测冒烟脚本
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
      entry: [
        // 独立生产构建启动冒烟脚本（不经 vitest 执行）
        'tests/smoke/**/*.mjs',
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
  },
};

export default config;
