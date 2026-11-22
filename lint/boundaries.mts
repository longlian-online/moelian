import type { OxlintOverride } from 'oxlint';

const ALIAS_PREFIXES = ['~/', '@/', '~~/', '@@/'];
const RELATIVE_PREFIXES = ['./', '../', '../../', '../../../', '../../../../', '../../../../../'];

const ALL_CLIENT_DIRS = [
  'components',
  'composables',
  'layouts',
  'middleware',
  'pages',
  'plugins',
  'stores',
  'utils',
  'workers',
];
const CLIENT_ONLY_DIRS = ['components', 'composables', 'layouts', 'pages', 'stores', 'workers'];
const SHARED_FORBIDDEN_CLIENT_DIRS = [...CLIENT_ONLY_DIRS, 'middleware', 'plugins', 'utils'];

const expandPrefixedPatterns = (
  prefixes: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
): Array<string> =>
  prefixes.flatMap((prefix) => dirs.flatMap((dir) => [`${prefix}${dir}`, `${prefix}${dir}/**`]));

const CLIENT_IMPORT_PATTERNS = [
  ...expandPrefixedPatterns(ALIAS_PREFIXES, ALL_CLIENT_DIRS),
  '#components',
];

const SERVER_IMPORT_PATTERNS = [
  ...expandPrefixedPatterns([...ALIAS_PREFIXES, '#'], ['server']),
  ...expandPrefixedPatterns(RELATIVE_PREFIXES, ['server']),
];

const SERVER_FORBIDDEN_CLIENT_PATTERNS = [
  ...CLIENT_IMPORT_PATTERNS,
  ...expandPrefixedPatterns(RELATIVE_PREFIXES, CLIENT_ONLY_DIRS),
];

const SHARED_FORBIDDEN_PATTERNS = [
  ...CLIENT_IMPORT_PATTERNS,
  ...expandPrefixedPatterns(RELATIVE_PREFIXES, SHARED_FORBIDDEN_CLIENT_DIRS),
  ...SERVER_IMPORT_PATTERNS,
];

const PRISMA_SERVER_ONLY_PATTERNS = [
  ...expandPrefixedPatterns(
    [...ALIAS_PREFIXES, ...RELATIVE_PREFIXES],
    ['generated/prisma/client', 'generated/prisma/client.ts'],
  ),
  '**/generated/prisma/client',
  '**/generated/prisma/client.ts',
];

export const BOUNDARY_OVERRIDES: Array<OxlintOverride> = [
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
            {
              group: PRISMA_SERVER_ONLY_PATTERNS,
              message:
                '客户端代码禁止导入服务端 generated/prisma/client，请改用 ~~/generated/prisma/browser。',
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
            {
              group: PRISMA_SERVER_ONLY_PATTERNS,
              message:
                'shared/ 跨端模块禁止导入服务端 generated/prisma/client，请改用 ~~/generated/prisma/browser。',
            },
          ],
        },
      ],
    },
  },
];
