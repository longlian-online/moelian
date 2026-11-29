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

// 禁止任何跨工作区包边界的相对路径导入（例如 ../../packages/** 或 ../../apps/**）
const CROSS_PACKAGE_RELATIVE_PATTERNS = expandPrefixedPatterns(
  RELATIVE_PREFIXES.filter((prefix) => prefix !== './'),
  ['apps', 'packages'],
);

const DATABASE_IMPORT_PATTERNS = [
  '@moelian/db',
  '@moelian/db/**',
  '@prisma/*',
  '@prisma/*/**',
  'prisma',
  'prisma/**',
  ...expandPrefixedPatterns(
    [...ROOT_ALIAS_PREFIXES, ...RELATIVE_PREFIXES],
    ['generated/prisma', 'generated/prisma/**'],
  ),
  '**/generated/prisma',
  '**/generated/prisma/**',
];

const CONTRACTS_IMPORT_PATTERNS = ['@moelian/contracts', '@moelian/contracts/**'];

const APP_PACKAGE_IMPORT_PATTERNS = [
  '@moelian/main',
  '@moelian/main/**',
  '@moelian/api',
  '@moelian/api/**',
  '@moelian/admin',
  '@moelian/admin/**',
];

const NON_MAIN_APP_PACKAGE_PATTERNS = [
  '@moelian/api',
  '@moelian/api/**',
  '@moelian/admin',
  '@moelian/admin/**',
];

const NON_API_APP_PACKAGE_PATTERNS = [
  '@moelian/main',
  '@moelian/main/**',
  '@moelian/admin',
  '@moelian/admin/**',
];

const NON_ADMIN_APP_PACKAGE_PATTERNS = [
  '@moelian/main',
  '@moelian/main/**',
  '@moelian/api',
  '@moelian/api/**',
];

// Nuxt 4 app/ 结构下，~/ 与 @/ 专指前端 srcDir（apps/main/app/），
// 服务端、shared/ 与独立后端禁止导入任何前端实现。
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

const FRONTEND_FRAMEWORK_PATTERNS = [
  'vue',
  'vue/**',
  'nuxt',
  'nuxt/**',
  '#app',
  '#app/**',
  '#components',
  'react',
  'react/**',
  'react-dom',
  'react-dom/**',
];

const BACKEND_FRAMEWORK_PATTERNS = ['@nestjs/*', '@nestjs/*/**'];

const NODE_BUILTIN_PATTERNS = [
  'node:*',
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'events',
  'fs',
  'fs/*',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'path/*',
  'perf_hooks',
  'process',
  'readline',
  'stream',
  'stream/*',
  'timers',
  'timers/*',
  'tls',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'worker_threads',
  'zlib',
];

export const BOUNDARY_OVERRIDES: Array<OxlintOverride> = [
  // 规则组 1：主站前端与 shared/ 禁止碰数据库、旧服务端、其他应用及跨包相对路径
  {
    files: ['apps/main/app/**/*.{ts,vue}'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: DATABASE_IMPORT_PATTERNS,
              message: '前端代码禁止导入 @moelian/db 或 Prisma，请改用 @moelian/contracts。',
            },
            {
              group: SERVER_IMPORT_PATTERNS,
              message: '前端代码禁止导入 apps/main/server 模块。',
            },
            {
              group: NON_MAIN_APP_PACKAGE_PATTERNS,
              message: 'apps/main 前端禁止直接导入其他应用包（@moelian/api / @moelian/admin）。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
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
              group: DATABASE_IMPORT_PATTERNS,
              message:
                'shared/ 跨端模块禁止导入 @moelian/db 或 Prisma，请改用 @moelian/contracts。',
            },
            {
              group: [...CLIENT_IMPORT_PATTERNS, ...SERVER_IMPORT_PATTERNS],
              message: 'shared/ 跨端模块禁止导入客户端或服务端专属实现。',
            },
            {
              group: NON_MAIN_APP_PACKAGE_PATTERNS,
              message: 'apps/main/shared 禁止直接导入其他应用包。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },

  // 规则组 2：主站服务端过渡隔离
  // TODO(MOE-45-phase4): 阶段 4 移除 apps/main/server 与 apps/main/tests/{unit/server,integration}
  // 后，连同此处的 @moelian/db 过渡豁免及 apps/main/package.json 中的 @moelian/db 依赖一并删除。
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
            {
              group: NON_MAIN_APP_PACKAGE_PATTERNS,
              message: 'apps/main 服务端禁止直接导入其他应用包。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },

  // 规则组 3：所有共享包默认禁止反向依赖任何应用包或使用跨包相对路径
  {
    files: ['packages/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: APP_PACKAGE_IMPORT_PATTERNS,
              message: 'packages/* 共享包禁止反向依赖 apps/* 应用包。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: 'packages/* 共享包禁止使用跨工作区相对路径。',
            },
          ],
        },
      ],
    },
  },

  // 规则组 4：契约包与数据库包双向隔离 + 契约包纯同构约束
  {
    files: ['packages/contracts/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: APP_PACKAGE_IMPORT_PATTERNS,
              message: 'packages/contracts 禁止反向依赖 apps/* 应用包。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: 'packages/contracts 禁止使用跨工作区相对路径。',
            },
            {
              group: DATABASE_IMPORT_PATTERNS,
              message: 'packages/contracts 必须与数据库完全隔离，禁止导入 @moelian/db 或 Prisma。',
            },
            {
              group: NODE_BUILTIN_PATTERNS,
              message: 'packages/contracts 必须保持纯同构，禁止导入 Node 内置模块。',
            },
            {
              group: [...FRONTEND_FRAMEWORK_PATTERNS, ...BACKEND_FRAMEWORK_PATTERNS],
              message: 'packages/contracts 禁止耦合 Vue / Nuxt / React / NestJS 等运行期框架。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/db/**/*.ts'],
    env: { node: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: APP_PACKAGE_IMPORT_PATTERNS,
              message: 'packages/db 禁止反向依赖 apps/* 应用包。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: 'packages/db 禁止使用跨工作区相对路径。',
            },
            {
              group: CONTRACTS_IMPORT_PATTERNS,
              message: 'packages/db 与 packages/contracts 双向隔离，禁止导入 @moelian/contracts。',
            },
            {
              group: FRONTEND_FRAMEWORK_PATTERNS,
              message: 'packages/db 为纯服务端数据库包，禁止导入前端框架。',
            },
          ],
        },
      ],
    },
  },

  // 规则组 5：预留 apps/api 与 apps/admin 边界规则（阶段 2 / 阶段 3 启用即刻生效）
  {
    files: ['apps/api/**/*.ts'],
    env: { node: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [...CLIENT_IMPORT_PATTERNS, ...FRONTEND_FRAMEWORK_PATTERNS],
              message: 'apps/api 后端服务禁止导入前端模块或前端框架。',
            },
            {
              group: NON_API_APP_PACKAGE_PATTERNS,
              message: 'apps/api 禁止导入其他应用包（@moelian/main / @moelian/admin）。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/**/*.{ts,tsx}'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: DATABASE_IMPORT_PATTERNS,
              message: 'apps/admin 前端禁止导入 @moelian/db 或 Prisma，请改用 @moelian/contracts。',
            },
            {
              group: NON_ADMIN_APP_PACKAGE_PATTERNS,
              message: 'apps/admin 禁止导入其他应用包（@moelian/main / @moelian/api）。',
            },
            {
              group: CROSS_PACKAGE_RELATIVE_PATTERNS,
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },
];
