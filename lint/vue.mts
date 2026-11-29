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
    files: ['apps/main/**/*.client.vue', 'apps/main/**/*.server.vue'],
    rules: {
      // Vize 该规则仅按文件名主干（含 .client/.server 后缀）校验并忽略 defineOptions({ name })
      'vize/vue/component-definition-name-casing': 'off',
    },
  },
  {
    files: ['apps/main/app/components/**/*.vue'],
    rules: {
      // 组件文件统一使用 PascalCase
      'unicorn/filename-case': ['error', { case: 'pascalCase' }],
    },
  },
  {
    files: ['apps/main/app/layouts/**/*.vue', 'apps/main/app/pages/**/*.vue'],
    rules: {
      // 路由页面与布局文件统一使用 kebab-case；动态路由参数段 [param].vue / [...slug].vue 允许 camelCase（对应 route.params）
      'unicorn/filename-case': [
        'error',
        { case: 'kebabCase', ignore: ['^\\[(\\.\\.\\.)?[a-z][a-zA-Z0-9]*\\]\\.vue$'] },
      ],
    },
  },
];
