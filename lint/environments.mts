import type { DummyRuleMap, OxlintOverride } from 'oxlint';

// 纯 JS ESM 脚本不经 TypeScript 编译，未标注参数与动态全局符号会推断为 any
const PLAIN_JS_UNSAFE_RULES: DummyRuleMap = {
  'typescript/no-unsafe-argument': 'off',
  'typescript/no-unsafe-assignment': 'off',
  'typescript/no-unsafe-call': 'off',
  'typescript/no-unsafe-member-access': 'off',
  'typescript/no-unsafe-return': 'off',
};

export const ENVIRONMENT_OVERRIDES: Array<OxlintOverride> = [
  {
    files: [
      'apps/main/app/workers/**/*.ts',
      'apps/admin/src/workers/**/*.ts',
      'packages/upload-engine/src/client/workers/**/*.ts',
    ],
    rules: {
      // DedicatedWorkerGlobalScope.postMessage(message, transfer?) 不存在 targetOrigin 参数
      'unicorn/require-post-message-target-origin': 'off',
    },
  },
  {
    files: ['apps/admin/vite.config.ts', 'apps/admin/*.mts', 'packages/upload-engine/*.mts'],
    env: { node: true },
  },
  {
    files: ['scripts/**/*.mts'],
    env: { node: true },
  },
  {
    files: ['apps/main/observability/**/*.mjs'],
    env: { node: true },
    rules: {
      ...PLAIN_JS_UNSAFE_RULES,
    },
  },
  {
    files: ['apps/main/tests/smoke/**/*.mjs', 'apps/api/tests/smoke/**/*.mjs'],
    env: { node: true },
    rules: {
      // 独立 CLI 冒烟脚本直接向 stdout 输出校验摘要
      'no-console': 'off',
      ...PLAIN_JS_UNSAFE_RULES,
    },
  },
  {
    files: ['tests/**/*.ts', '{apps,packages}/*/tests/**/*.{ts,tsx,mjs}'],
    plugins: ['vitest'],
    env: { node: true },
    rules: {
      'no-await-in-loop': 'off',
    },
  },
];
