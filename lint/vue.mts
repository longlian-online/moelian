import type { DummyRuleMap, OxlintConfig, OxlintOverride } from 'oxlint';
import { configs as vizeConfigs } from 'oxlint-plugin-vize';

import { toErrorRules } from './utils.mts';

export const VUE_SETTINGS: NonNullable<OxlintConfig['settings']> = {
  vize: {
    preset: 'incremental',
    helpLevel: 'short',
  },
};

const VIZE_CUSTOM_RULES: DummyRuleMap = {
  // Moelian 使用 Vue 3 VDOM + Vuetify 4，不启用 Vapor 模式规则
  'vize/vapor/no-inline-template': 'off',
  'vize/vapor/prefer-static-class': 'off',
  'vize/vapor/require-vapor-attribute': 'off',
  // Vuetify 内置 v-ripple / v-touch 指令，仅放行已注册指令
  'vize/vue/warn-custom-directive': ['error', { ignore: ['ripple', 'touch'] }],
  'vize/vue/sfc-element-order': ['error', { order: ['script', 'template', 'style'] }],
  // 默认 registeredComponentsOnly: true 会放过 Nuxt/Vuetify 自动导入组件，关闭以全量约束 PascalCase
  'vize/vue/component-name-in-template-casing': [
    'error',
    'PascalCase',
    { registeredComponentsOnly: false },
  ],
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
  'vize/vue/v-on-handler-style': 'off',
  // Vize 启发式规则会将 PascalCase 组件上的原生 DOM 透传事件（如 @contextmenu）误报为未加作用域事件且无白名单选项
  'vize/vue/scoped-event-names': 'off',
  'vize/script/define-props-destructuring': 'off',
  // Nuxt 4 默认开启模板自动导入（vueTemplate），Vize 单文件分析不读取 .nuxt/types/imports.d.ts；
  // 模板未定义标识符由 vue-tsc（含 ComponentCustomProperties）严格校验。
  'vize/vue/no-undefined-refs': 'off',
};

const VIZE_NUXT_RULES: DummyRuleMap = {
  ...toErrorRules(vizeConfigs.nuxt),
  ...VIZE_CUSTOM_RULES,
};

export const VUE_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/main/**/*.vue'],
    env: { browser: true },
    rules: {
      ...VIZE_NUXT_RULES,
    },
  },
  {
    files: [
      'apps/main/**/*.client.vue',
      'apps/main/**/*.server.vue',
      'apps/main/app/components/OgImage/*.takumi.vue',
    ],
    rules: {
      // Vize 仅按文件名主干（含 .client/.server/.takumi 后缀）校验并忽略 defineOptions({ name })
      'vize/vue/component-definition-name-casing': 'off',
      'vize/vue/component-file-name-casing': 'off',
    },
  },
  {
    files: ['apps/main/app/components/**/*.vue'],
    rules: {
      'unicorn/filename-case': ['error', { case: 'pascalCase' }],
    },
  },
  {
    files: ['apps/main/app/**/*.{ts,vue}'],
    rules: {
      'moelian/main-ssr-safety': 'error',
    },
  },
  {
    files: ['apps/main/app/layouts/**/*.vue', 'apps/main/app/pages/**/*.vue'],
    rules: {
      // 动态路由参数段 [param].vue / [...slug].vue 允许 camelCase（对应 route.params）
      'unicorn/filename-case': [
        'error',
        { case: 'kebabCase', ignore: ['^\\[(\\.\\.\\.)?[a-z][a-zA-Z0-9]*\\]\\.vue$'] },
      ],
    },
  },
];
