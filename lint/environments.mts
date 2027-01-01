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
    files: ['packages/upload-engine/src/**/*.ts'],
    rules: {
      // @moelian/upload-engine 作为跨端 SDK 深模块，允许撰写多段 TSDoc；// 行注释仍受 2 行上限约束
      'moelian/max-comment-lines': ['error', { allowMultilineJsdoc: true }],
    },
  },
  {
    files: ['packages/upload-engine/src/client/media/workers/**/*.ts'],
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
    files: ['apps/api/tests/smoke/**/*.mjs'],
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
