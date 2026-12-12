import { fileURLToPath } from 'node:url';

import { getDefaultSelectors } from 'eslint-plugin-better-tailwindcss/defaults';
import { MatcherType, SelectorKind } from 'eslint-plugin-better-tailwindcss/types';
import type { Selector } from 'eslint-plugin-better-tailwindcss/types';
import type { DummyRuleMap, OxlintConfig, OxlintOverride } from 'oxlint';

const ADMIN_CWD = fileURLToPath(new URL('../apps/admin/', import.meta.url));

const ADMIN_TAILWIND_SELECTORS: Array<Selector> = [
  ...getDefaultSelectors(),
  {
    kind: SelectorKind.Attribute,
    name: '^[a-z][A-Za-z0-9]*ClassName$',
  },
  {
    kind: SelectorKind.Attribute,
    name: '^[a-z][A-Za-z0-9]*ClassName$',
    match: [{ type: MatcherType.String }],
  },
  {
    kind: SelectorKind.Callee,
    name: '^[a-z][A-Za-z0-9]*Variants$',
    match: [{ type: MatcherType.ObjectValue, path: '^(?:class|className)$' }],
  },
  {
    kind: SelectorKind.Variable,
    name: '^(?:[a-z][A-Za-z0-9]*Columns|columns)$',
    match: [{ type: MatcherType.ObjectValue, path: '^.*(?:headerClassName|cellClassName)$' }],
  },
];

export const REACT_SETTINGS: NonNullable<OxlintConfig['settings']> = {
  react: {
    version: '19',
    linkComponents: [{ name: 'Link', attribute: 'to' }],
  },
  'better-tailwindcss': {
    cwd: ADMIN_CWD,
    entryPoint: 'src/styles/app.css',
    rootFontSize: 16,
    selectors: ADMIN_TAILWIND_SELECTORS,
    strictness: 'loose',
  },
};

const BETTER_TAILWIND_RULES: DummyRuleMap = {
  'better-tailwindcss/enforce-canonical-classes': 'warn',
  'better-tailwindcss/enforce-consistent-class-order': 'warn',
  'better-tailwindcss/enforce-consistent-line-wrapping': [
    'warn',
    { printWidth: 100, strictness: 'loose' },
  ],
  'better-tailwindcss/no-concatenated-classes': 'error',
  'better-tailwindcss/no-conflicting-classes': 'error',
  'better-tailwindcss/no-deprecated-classes': 'warn',
  'better-tailwindcss/no-duplicate-classes': 'warn',
  'better-tailwindcss/no-restricted-classes': [
    'error',
    {
      restrict: [
        {
          message: '禁止 arbitrary 色值，请使用 HeroUI 语义色或 scrim / on-scrim Token',
          pattern:
            '^(?:.*:)?(?:bg|text|border(?:-(?:t|r|b|l|x|y|s|e))?|ring(?:-offset)?|outline|fill|stroke|accent|caret|decoration|divide|from|via|to|placeholder|shadow)-\\[(?:#|rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color\\()',
        },
        {
          message:
            '禁止使用 Tailwind 默认色板（含 white / black），请使用 HeroUI 语义色或 scrim / on-scrim Token',
          pattern:
            '^(?:.*:)?(?:bg|text|border(?:-(?:t|r|b|l|x|y|s|e))?|ring(?:-offset)?|outline|fill|stroke|accent|caret|decoration|divide|from|via|to|placeholder|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\\d+)?(?:\\/[^\\s]+)?$',
        },
        {
          message: '禁止手写字号/行高/字距/字体/圆角/阴影/动效任意值，请使用系统语义 Token 刻度',
          pattern:
            '^(?:.*:)?(?:text|font|leading|tracking|rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|ee|es))?|shadow|duration|delay|ease)-\\[',
        },
        {
          message:
            '禁止数字 duration-/delay-，请使用语义动效时长 Token（duration-press / duration-state / duration-size / duration-drawer）',
          pattern: '^(?:.*:)?(?:duration|delay)-\\d+$',
        },
      ],
    },
  ],
  'better-tailwindcss/no-unknown-classes': 'error',
  'better-tailwindcss/no-unnecessary-whitespace': 'warn',
};

export const REACT_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/admin/**/*.{ts,tsx}'],
    plugins: ['react', 'jsx-a11y'],
    rules: {
      // React 19 自动 JSX 运行时无需显式导入 React，覆盖 Suspicious 分类默认报错
      'react/react-in-jsx-scope': 'off',
      // 显式开启 Pedantic 分类下的经典 Hooks 规则
      'react/rules-of-hooks': 'error',
      'react/jsx-no-target-blank': 'error',
      'react/self-closing-comp': 'error',
      'react/button-has-type': 'error',
    },
  },
  {
    files: ['apps/admin/src/**/*.{ts,tsx}'],
    rules: {
      ...BETTER_TAILWIND_RULES,
      'moelian/admin-architecture': 'error',
      'moelian/no-flex-scroll-container': 'error',
      'moelian/no-unsafe-dnd': 'error',
      'moelian/no-unsafe-overlay-close': 'error',
    },
  },
];
