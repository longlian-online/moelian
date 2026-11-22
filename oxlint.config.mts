import e18e from '@e18e/eslint-plugin';
import * as regexpPlugin from 'eslint-plugin-regexp';
import { defineConfig } from 'oxlint';
import type { DummyRuleMap } from 'oxlint';
import { configs as vizeConfigs } from 'oxlint-plugin-vize';

const toErrorRules = (rules: Record<string, unknown> | undefined): DummyRuleMap => {
  if (!rules) return {};
  const result: DummyRuleMap = {};
  for (const [name, entry] of Object.entries(rules)) {
    if (entry === 'off' || entry === 0) {
      result[name] = 'off';
    } else if (entry === 'warn' || entry === 1) {
      result[name] = 'error';
    } else if (entry === 'error' || entry === 2) {
      result[name] = 'error';
    } else if (Array.isArray(entry)) {
      const items: ReadonlyArray<unknown> = entry;
      const [level, ...rest] = items;
      if (level === 'off' || level === 0) {
        result[name] = 'off';
      } else {
        result[name] = ['error', ...rest];
      }
    }
  }
  return result;
};

const VIZE_DISABLED_RULES: DummyRuleMap = {
  // Moelian 使用 Vue 3 VDOM + Vuetify 3，不启用 Vapor 模式规则
  'vize/vapor/no-inline-template': 'off',
  'vize/vapor/prefer-static-class': 'off',
  'vize/vapor/require-vapor-attribute': 'off',
  // 全局 Nuxt 插件与 Vuetify 已注册 v-copy / v-tooltip / v-ripple / v-touch 指令，仅放行已注册指令
  'vize/vue/warn-custom-directive': ['error', { ignore: ['copy', 'tooltip', 'ripple', 'touch'] }],
  // 统一单文件组件顶层块顺序为 <script> -> <template> -> <style>
  'vize/vue/sfc-element-order': ['error', { order: ['script', 'template', 'style'] }],
  // 与 oxfmt 保持一致：HTML void 元素（<img>/<input>/<br>）统一使用自闭合语法，避免格式化与 Lint 冲突
  'vize/vue/html-self-closing': [
    'error',
    {
      html: {
        void: 'always',
        normal: 'always',
        component: 'always',
      },
      svg: 'always',
      math: 'always',
    },
  ],
  // MOE-38 冻结视觉样式，不重写存量 scoped CSS / Vuetify !important 覆写与内联样式
  'vize/css/no-display-none': 'off',
  'vize/css/no-hardcoded-values': 'off',
  'vize/css/no-id-selectors': 'off',
  'vize/css/no-important': 'off',
  'vize/css/no-utility-classes': 'off',
  'vize/css/no-v-bind-performance': 'off',
  'vize/css/prefer-logical-properties': 'off',
  'vize/css/prefer-nested-selectors': 'off',
  'vize/css/prefer-slotted': 'off',
  'vize/css/require-font-display': 'off',
  'vize/vue/no-inline-style': 'off',
  // 模板中允许内联赋值/传参（如 @click="open = false"、@click="fn(item)"），保持惯用 Vue 风格
  'vize/vue/v-on-handler-style': 'off',
  // 保持 const props = defineProps(...) 的响应式语义，不强制全仓改写为解构 props
  'vize/script/define-props-destructuring': 'off',
};

const E18E_RULES: DummyRuleMap = {
  ...toErrorRules(e18e.configs.recommended.rules),
  // bcrypt / axios 等业务依赖替换属于后续阶段，不在 MOE-38 范围
  'e18e/ban-dependencies': 'off',
};
const REGEXP_RULES = toErrorRules(regexpPlugin.configs['flat/recommended'].rules);
const VIZE_NUXT_RULES: DummyRuleMap = {
  ...toErrorRules(vizeConfigs.nuxt),
  ...VIZE_DISABLED_RULES,
};

const CLIENT_IMPORT_PATTERNS = [
  '~/components',
  '~/components/**',
  '~/composables',
  '~/composables/**',
  '~/layouts',
  '~/layouts/**',
  '~/middleware',
  '~/middleware/**',
  '~/pages',
  '~/pages/**',
  '~/plugins',
  '~/plugins/**',
  '~/stores',
  '~/stores/**',
  '~/utils',
  '~/utils/**',
  '~/workers',
  '~/workers/**',
  '@/components',
  '@/components/**',
  '@/composables',
  '@/composables/**',
  '@/layouts',
  '@/layouts/**',
  '@/middleware',
  '@/middleware/**',
  '@/pages',
  '@/pages/**',
  '@/plugins',
  '@/plugins/**',
  '@/stores',
  '@/stores/**',
  '@/utils',
  '@/utils/**',
  '@/workers',
  '@/workers/**',
  '~~/components',
  '~~/components/**',
  '~~/composables',
  '~~/composables/**',
  '~~/layouts',
  '~~/layouts/**',
  '~~/middleware',
  '~~/middleware/**',
  '~~/pages',
  '~~/pages/**',
  '~~/plugins',
  '~~/plugins/**',
  '~~/stores',
  '~~/stores/**',
  '~~/utils',
  '~~/utils/**',
  '~~/workers',
  '~~/workers/**',
  '@@/components',
  '@@/components/**',
  '@@/composables',
  '@@/composables/**',
  '@@/layouts',
  '@@/layouts/**',
  '@@/middleware',
  '@@/middleware/**',
  '@@/pages',
  '@@/pages/**',
  '@@/plugins',
  '@@/plugins/**',
  '@@/stores',
  '@@/stores/**',
  '@@/utils',
  '@@/utils/**',
  '@@/workers',
  '@@/workers/**',
  '#components',
];

const RELATIVE_PREFIXES = ['./', '../', '../../', '../../../', '../../../../', '../../../../../'];

const expandRelativePatterns = (dirs: ReadonlyArray<string>): Array<string> =>
  RELATIVE_PREFIXES.flatMap((prefix) =>
    dirs.flatMap((dir) => [`${prefix}${dir}`, `${prefix}${dir}/**`]),
  );

const CLIENT_ONLY_DIRS = ['components', 'composables', 'layouts', 'pages', 'stores', 'workers'];
const SHARED_FORBIDDEN_CLIENT_DIRS = [...CLIENT_ONLY_DIRS, 'middleware', 'plugins', 'utils'];

const SERVER_IMPORT_PATTERNS = [
  '~/server',
  '~/server/**',
  '@/server',
  '@/server/**',
  '~~/server',
  '~~/server/**',
  '@@/server',
  '@@/server/**',
  '#server',
  '#server/**',
  ...expandRelativePatterns(['server']),
];

const SERVER_FORBIDDEN_CLIENT_PATTERNS = [
  ...CLIENT_IMPORT_PATTERNS,
  ...expandRelativePatterns(CLIENT_ONLY_DIRS),
];

const SHARED_FORBIDDEN_PATTERNS = [
  ...CLIENT_IMPORT_PATTERNS,
  ...expandRelativePatterns(SHARED_FORBIDDEN_CLIENT_DIRS),
  ...SERVER_IMPORT_PATTERNS,
];

export default defineConfig({
  ignorePatterns: [
    '.nuxt/**',
    '.output/**',
    'dist/**',
    'generated/**',
    'prisma/migrations/**',
    '.agents/**',
    'oxlint-vize-original-*.mts',
  ],
  plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'vue', 'import', 'promise', 'node'],
  jsPlugins: ['oxlint-plugin-vize', '@e18e/eslint-plugin', 'eslint-plugin-regexp'],
  env: {
    builtin: true,
    es2026: true,
  },
  settings: {
    vize: {
      preset: 'incremental',
      helpLevel: 'short',
    },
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
    ...E18E_RULES,
    ...REGEXP_RULES,

    'arrow-body-style': ['error', 'as-needed'],
    eqeqeq: 'error',
    'func-style': ['error', 'expression'],
    'no-console': 'error',
    'no-underscore-dangle': 'off',
    'no-var': 'error',
    'object-shorthand': 'error',
    'prefer-arrow-callback': 'error',
    'prefer-const': 'error',
    'prefer-object-spread': 'error',
    'no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],

    // Oxfmt owns declaration ordering; Oxlint sorts named members only.
    'sort-imports': [
      'error',
      {
        allowSeparatedGroups: true,
        ignoreCase: true,
        ignoreDeclarationSort: true,
        ignoreMemberSort: false,
      },
    ],
    'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
    'import/first': 'error',
    'import/newline-after-import': 'error',
    'import/no-absolute-path': 'error',
    'import/no-amd': 'error',
    'import/no-commonjs': 'error',
    'import/no-cycle': [
      'error',
      {
        ignoreExternal: true,
        ignoreTypes: true,
      },
    ],
    'import/no-duplicates': ['error', { preferInline: false }],
    'import/no-dynamic-require': 'error',
    'import/no-empty-named-blocks': 'error',
    'import/no-mutable-exports': 'error',
    'import/no-self-import': 'error',
    'import/no-unassigned-import': ['error', { allow: ['**/*.css', '**/*.sass', '**/*.scss'] }],
    'import/no-webpack-loader-syntax': 'error',

    // TypeScript
    'typescript/array-type': [
      'error',
      {
        default: 'generic',
        readonly: 'generic',
      },
    ],
    'typescript/ban-ts-comment': ['error', { minimumDescriptionLength: 10 }],
    'typescript/consistent-type-definitions': ['error', 'interface'],
    'typescript/consistent-type-exports': 'error',
    'typescript/consistent-type-imports': [
      'error',
      {
        fixStyle: 'separate-type-imports',
        prefer: 'type-imports',
      },
    ],
    'typescript/no-deprecated': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-floating-promises': 'error',
    'typescript/no-import-type-side-effects': 'error',
    'typescript/no-misused-promises': 'error',
    'typescript/no-non-null-asserted-nullish-coalescing': 'error',
    'typescript/no-non-null-asserted-optional-chain': 'error',
    'typescript/no-non-null-assertion': 'error',
    'typescript/no-unnecessary-boolean-literal-compare': 'error',
    'typescript/no-unnecessary-condition': 'error',
    'typescript/no-unnecessary-type-assertion': 'error',
    'typescript/no-unnecessary-type-constraint': 'error',
    'typescript/no-unsafe-argument': 'error',
    'typescript/no-unsafe-assignment': 'error',
    'typescript/no-unsafe-call': 'error',
    'typescript/no-unsafe-member-access': 'error',
    'typescript/no-unsafe-return': 'error',
    'typescript/no-unsafe-type-assertion': 'off',
    'typescript/only-throw-error': 'error',
    'typescript/prefer-nullish-coalescing': 'error',
    'typescript/prefer-optional-chain': 'error',
    'typescript/switch-exhaustiveness-check': 'error',

    // Unicorn
    'unicorn/no-abusive-eslint-disable': 'error',
    'unicorn/no-accessor-recursion': 'error',
    'unicorn/prefer-array-flat-map': 'error',
    'unicorn/prefer-module': 'error',
    'unicorn/prefer-node-protocol': 'error',
    'unicorn/prefer-top-level-await': 'error',
  },
  overrides: [
    {
      files: ['**/*.vue'],
      env: { browser: true },
      rules: {
        ...VIZE_NUXT_RULES,
      },
    },
    {
      files: ['**/*.client.vue', '**/*.server.vue'],
      rules: {
        // Vize 该规则仅按文件名主干（含 .client/.server 后缀）校验并忽略 defineOptions({ name })
        'vize/vue/component-definition-name-casing': 'off',
      },
    },
    {
      files: ['components/**/*.vue'],
      rules: {
        // 组件文件统一使用 PascalCase
        'unicorn/filename-case': ['error', { case: 'pascalCase' }],
      },
    },
    {
      files: ['layouts/**/*.vue', 'pages/**/*.vue'],
      rules: {
        // 路由页面与布局文件统一使用 kebab-case；动态路由参数段 [param].vue / [...slug].vue 允许 camelCase（对应 route.params）
        'unicorn/filename-case': [
          'error',
          { case: 'kebabCase', ignore: ['^\\[(\\.\\.\\.)?[a-z][a-zA-Z0-9]*\\]\\.vue$'] },
        ],
      },
    },
    {
      files: [
        'components/**/*.{ts,vue}',
        'composables/**/*.ts',
        'layouts/**/*.{ts,vue}',
        'middleware/**/*.ts',
        'pages/**/*.{ts,vue}',
        'plugins/**/*.ts',
        'stores/**/*.ts',
        'utils/**/*.ts',
        'workers/**/*.ts',
        'app.vue',
        'error.vue',
      ],
      env: { browser: true },
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: SERVER_IMPORT_PATTERNS,
                message: '客户端代码禁止导入 server/ 模块。',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['server/**/*.ts'],
      env: { node: true },
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: SERVER_FORBIDDEN_CLIENT_PATTERNS,
                message: '服务端代码禁止导入前端模块。',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['shared/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: SHARED_FORBIDDEN_PATTERNS,
                message: 'shared/ 跨端模块禁止导入客户端或服务端专属实现。',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['workers/**/*.ts'],
      rules: {
        // DedicatedWorkerGlobalScope.postMessage(message, transfer?) 不存在 targetOrigin 参数
        'unicorn/require-post-message-target-origin': 'off',
      },
    },
    {
      files: ['observability/**/*.mjs'],
      env: { node: true },
      rules: {
        // 纯 JS ESM 预加载脚本不经 TypeScript 编译，未标注参数与动态全局符号会推断为 any
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
      },
    },
    {
      files: ['tests/smoke/**/*.mjs'],
      env: { node: true },
      rules: {
        // 独立 CLI 冒烟脚本直接向 stdout 输出校验摘要，且为纯 JS ESM 脚本
        'no-console': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
      },
    },
    {
      files: ['tests/**/*.{ts,mjs}'],
      plugins: ['vitest'],
      env: { node: true },
      rules: {
        'no-await-in-loop': 'off',
      },
    },
  ],
});
