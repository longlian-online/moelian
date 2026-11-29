import type { OxlintOverride } from 'oxlint';

const ROOT_ALIAS_PREFIXES = ['~~/', '@@/'];
const RELATIVE_PREFIXES = [
  './',
  '../',
  '../../',
  '../../../',
  '../../../../',
  '../../../../../',
  '../../../../../../',
  '../../../../../../../',
];

const expandPrefixedPatterns = (
  prefixes: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
): Array<string> =>
  prefixes.flatMap((prefix) => dirs.flatMap((dir) => [`${prefix}${dir}`, `${prefix}${dir}/**`]));

// Nuxt 4 app/ 结构下，~/ 与 @/ 专指前端 srcDir（app/），
// 服务端与 shared/ 禁止通过别名、相对路径或 Nuxt 前端虚拟模块导入任何前端实现。
const CLIENT_IMPORT_PATTERNS = [
  '~',
  '~/**',
  '@',
  '@/**',
  ...expandPrefixedPatterns(ROOT_ALIAS_PREFIXES, ['app']),
  ...expandPrefixedPatterns(RELATIVE_PREFIXES, ['app']),
  '#app',
  '#app/**',
  'nuxt/app',
  'nuxt/app/**',
  '#components',
];

const SERVER_IMPORT_PATTERNS = [
  ...expandPrefixedPatterns([...ROOT_ALIAS_PREFIXES, '#'], ['server']),
  ...expandPrefixedPatterns(RELATIVE_PREFIXES, ['server']),
];

const SHARED_FORBIDDEN_PATTERNS = [...CLIENT_IMPORT_PATTERNS, ...SERVER_IMPORT_PATTERNS];

const PRISMA_SERVER_ONLY_PATTERNS = [
  ...expandPrefixedPatterns(
    [...ROOT_ALIAS_PREFIXES, ...RELATIVE_PREFIXES],
    ['generated/prisma/client', 'generated/prisma/client.ts'],
  ),
  '**/generated/prisma/client',
  '**/generated/prisma/client.ts',
];

export const BOUNDARY_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/main/app/**/*.{ts,vue}'],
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
            {
              group: PRISMA_SERVER_ONLY_PATTERNS,
              message:
                '客户端代码禁止导入服务端 generated/prisma/client，请改用 @moelian/contracts/common。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/main/server/**/*.ts'],
    env: { node: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: CLIENT_IMPORT_PATTERNS,
              message: '服务端代码禁止导入前端模块。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/main/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: SHARED_FORBIDDEN_PATTERNS,
              message: 'shared/ 跨端模块禁止导入客户端或服务端专属实现。',
            },
            {
              group: PRISMA_SERVER_ONLY_PATTERNS,
              message:
                'shared/ 跨端模块禁止导入服务端 generated/prisma/client，请改用 @moelian/contracts/common。',
            },
          ],
        },
      ],
    },
  },
];
