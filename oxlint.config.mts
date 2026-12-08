import { defineConfig } from 'oxlint';

import { BASE_RULES } from './lint/base.mts';
import { BOUNDARY_OVERRIDES } from './lint/boundaries.mts';
import { ENVIRONMENT_OVERRIDES } from './lint/environments.mts';
import { NEST_OVERRIDES } from './lint/nest.mts';
import { REACT_OVERRIDES, REACT_SETTINGS } from './lint/react.mts';
import { TYPESCRIPT_RULES } from './lint/typescript.mts';
import { VUE_OVERRIDES, VUE_SETTINGS } from './lint/vue.mts';

export default defineConfig({
  ignorePatterns: [
    '**/.nuxt/**',
    '**/.output/**',
    '**/dist/**',
    '**/generated/**',
    '**/routeTree.gen.ts',
    'packages/db/prisma/migrations/**',
    '.agents/**',
    'oxlint-vize-original-*.mts',
    '**/*.tsbuildinfo',
    // TODO(MOE-45-phase4): 阶段 4 恢复 apps/main lint 门禁与 package.json lint (oxlint-vize)
    'apps/main/**',
  ],
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'vue', 'import', 'promise', 'node'],
  jsPlugins: [
    'oxlint-plugin-vize',
    '@e18e/eslint-plugin',
    'eslint-plugin-regexp',
    { name: 'better-tailwindcss', specifier: 'eslint-plugin-better-tailwindcss' },
    { name: 'moelian', specifier: './lint/rules/index.mts' },
  ],
  env: {
    builtin: true,
    es2026: true,
  },
  settings: {
    ...VUE_SETTINGS,
    ...REACT_SETTINGS,
  },
  categories: {
    correctness: 'error',
    suspicious: 'error',
    perf: 'error',
    pedantic: 'off',
    style: 'off',
    nursery: 'off',
  },
  options: {
    typeAware: true,
    reportUnusedDisableDirectives: 'error',
  },
  rules: {
    ...BASE_RULES,
    ...TYPESCRIPT_RULES,
  },
  overrides: [
    ...VUE_OVERRIDES,
    ...REACT_OVERRIDES,
    ...BOUNDARY_OVERRIDES,
    ...ENVIRONMENT_OVERRIDES,
    ...NEST_OVERRIDES,
  ],
});
