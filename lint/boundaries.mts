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
const PARENT_RELATIVE_PREFIXES = RELATIVE_PREFIXES.filter((prefix) => prefix !== './');
// apps/main/{app,shared,server,tests} 下的文件距离 apps/ 至少两级，
// 拦截 ../../{admin,api} 既能堵住兄弟应用越界，又不误伤包内同级子目录（如 ../admin）。
const DEEP_PARENT_RELATIVE_PREFIXES = PARENT_RELATIVE_PREFIXES.filter((prefix) => prefix !== '../');

const expandPrefixedPatterns = (
  prefixes: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
): Array<string> =>
  prefixes.flatMap((prefix) => dirs.flatMap((dir) => [`${prefix}${dir}`, `${prefix}${dir}/**`]));

const expandPrefixedFilePatterns = (
  prefixes: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
): Array<string> =>
  prefixes.flatMap((prefix) =>
    files.flatMap((file) => [`${prefix}${file}`, `${prefix}${file}.ts`]),
  );

const CROSS_PACKAGE_RELATIVE_PATTERNS = expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
  'apps',
  'packages',
]);

const MAIN_SIBLING_APP_RELATIVE_PATTERNS = expandPrefixedPatterns(DEEP_PARENT_RELATIVE_PREFIXES, [
  'admin',
  'api',
]);

const API_SIBLING_APP_RELATIVE_PATTERNS = [
  ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, ['main']),
  ...expandPrefixedPatterns(DEEP_PARENT_RELATIVE_PREFIXES, ['admin']),
];

const ADMIN_SIBLING_APP_RELATIVE_PATTERNS = [
  ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, ['main']),
  ...expandPrefixedPatterns(DEEP_PARENT_RELATIVE_PREFIXES, ['api']),
];

const CONTRACTS_SIBLING_DB_RELATIVE_PATTERNS = expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
  'db',
]);

const DB_SIBLING_CONTRACTS_RELATIVE_PATTERNS = expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
  'contracts',
]);

const DATABASE_IMPORT_PATTERNS = [
  '@moelian/db',
  '@moelian/db/**',
  '@prisma/*',
  '@prisma/*/**',
  'prisma',
  'prisma/**',
  ...expandPrefixedPatterns([...ROOT_ALIAS_PREFIXES, ...RELATIVE_PREFIXES], ['generated/prisma']),
  '**/generated/prisma',
  '**/generated/prisma/**',
];

const CONTRACTS_IMPORT_PATTERNS = ['@moelian/contracts', '@moelian/contracts/**'];
const CONTRACTS_PUBLIC_PATTERNS = ['@moelian/contracts/public', '@moelian/contracts/public/**'];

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

const VUE_NUXT_FRAMEWORK_PATTERNS = [
  'vue',
  'vue/**',
  'nuxt',
  'nuxt/**',
  '#app',
  '#app/**',
  '#components',
];

const FRONTEND_FRAMEWORK_PATTERNS = [
  ...VUE_NUXT_FRAMEWORK_PATTERNS,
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

const MAIN_CLIENT_RESTRICTED_PATTERNS = [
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
    group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...MAIN_SIBLING_APP_RELATIVE_PATTERNS],
    message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
  },
];

const API_BASE_RESTRICTED_PATTERNS = [
  {
    group: [...CLIENT_IMPORT_PATTERNS, ...FRONTEND_FRAMEWORK_PATTERNS],
    message: 'apps/api 后端服务禁止导入前端模块或前端框架。',
  },
  {
    group: NON_API_APP_PACKAGE_PATTERNS,
    message: 'apps/api 禁止导入其他应用包（@moelian/main / @moelian/admin）。',
  },
  {
    group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...API_SIBLING_APP_RELATIVE_PATTERNS],
    message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
  },
];

const API_LAYER_IMPORT_PREFIXES = [...RELATIVE_PREFIXES, '#'];

const API_INFRA_NO_UPPER_PATTERNS = [
  {
    group: expandPrefixedPatterns(API_LAYER_IMPORT_PREFIXES, ['modules', 'jobs']),
    message: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/。',
  },
  {
    group: expandPrefixedFilePatterns(RELATIVE_PREFIXES, ['app.module', 'main']),
    message: 'apps/api/src/infra 禁止反向依赖根装配或引导入口（app.module / main）。',
  },
];

const API_MODULE_NO_UPPER_PATTERNS = [
  {
    group: expandPrefixedPatterns(API_LAYER_IMPORT_PREFIXES, ['jobs']),
    message: 'apps/api/src/modules 业务模块禁止反向依赖 jobs/ 后台任务层。',
  },
  {
    group: expandPrefixedFilePatterns(RELATIVE_PREFIXES, ['app.module', 'main', 'instrumentation']),
    message:
      'apps/api/src/modules 禁止反向依赖根装配或引导入口（app.module / main / instrumentation）。',
  },
];

const API_JOB_NO_ROOT_PATTERNS = [
  {
    group: expandPrefixedFilePatterns(RELATIVE_PREFIXES, ['app.module', 'main', 'instrumentation']),
    message:
      'apps/api/src/jobs 禁止反向依赖根装配或引导入口（app.module / main / instrumentation）。',
  },
];

const API_INFRA_DB_STORAGE_PATTERNS = expandPrefixedPatterns(API_LAYER_IMPORT_PREFIXES, [
  'infra/db',
  'infra/storage',
]);

const API_NEST_EXCEPTION_NAMES = [
  'BadGatewayException',
  'BadRequestException',
  'ConflictException',
  'ForbiddenException',
  'GatewayTimeoutException',
  'GoneException',
  'HttpException',
  'HttpVersionNotSupportedException',
  'ImATeapotException',
  'InternalServerErrorException',
  'IntrinsicException',
  'MethodNotAllowedException',
  'MisdirectedException',
  'NotAcceptableException',
  'NotFoundException',
  'NotImplementedException',
  'PayloadTooLargeException',
  'PreconditionFailedException',
  'RequestTimeoutException',
  'ServiceUnavailableException',
  'UnauthorizedException',
  'UnprocessableEntityException',
  'UnsupportedMediaTypeException',
];

const API_NO_RAW_ERROR_PATHS = [
  {
    name: '@nestjs/common',
    importNames: API_NEST_EXCEPTION_NAMES,
    message: '业务模块与后台任务层禁止导入 NestJS Exception，请统一使用 AppError。',
  },
  {
    name: '@orpc/server',
    importNames: ['ORPCError'],
    message: '业务模块与后台任务层禁止直接构造 ORPCError，请统一使用 AppError。',
  },
  {
    name: '@orpc/client',
    importNames: ['ORPCError'],
    message: '业务模块与后台任务层禁止直接构造 ORPCError，请统一使用 AppError。',
  },
  {
    name: '@orpc/contract',
    importNames: ['ORPCError'],
    message: '业务模块与后台任务层禁止直接构造 ORPCError，请统一使用 AppError。',
  },
  {
    name: '@orpc/nest',
    importNames: ['ORPCHttpException'],
    message: '业务模块与后台任务层禁止直接构造 ORPCHttpException，请统一使用 AppError。',
  },
];

const API_MODULE_NO_RAW_ERROR_PATHS = [
  ...API_NO_RAW_ERROR_PATHS,
  {
    name: '@moelian/db',
    importNames: ['createPrismaClient'],
    message: '业务模块禁止自行创建 Prisma Client，请注入全局 DB_CLIENT。',
  },
];

const ADMIN_RAW_STYLE_HELPER_PATTERNS = [
  'tailwind-variants',
  'tailwind-variants/*',
  'tailwind-merge',
  'tailwind-merge/*',
  'clsx',
  'clsx/*',
  'class-variance-authority',
  'class-variance-authority/*',
];

const ADMIN_BASE_RESTRICTED_PATTERNS = [
  {
    group: DATABASE_IMPORT_PATTERNS,
    message: 'apps/admin 前端禁止导入 @moelian/db 或 Prisma，请改用 @moelian/contracts。',
  },
  {
    group: CONTRACTS_PUBLIC_PATTERNS,
    message: 'apps/admin 管理端禁止导入 @moelian/contracts/public 公开站点契约。',
  },
  {
    group: NON_ADMIN_APP_PACKAGE_PATTERNS,
    message: 'apps/admin 禁止导入其他应用包（@moelian/main / @moelian/api）。',
  },
  {
    group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...ADMIN_SIBLING_APP_RELATIVE_PATTERNS],
    message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
  },
  {
    group: [...VUE_NUXT_FRAMEWORK_PATTERNS, ...BACKEND_FRAMEWORK_PATTERNS],
    message: 'apps/admin 为独立 React 管理端，禁止导入 Vue / Nuxt / NestJS 框架模块。',
  },
];

export const BOUNDARY_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/main/app/**/*.{ts,mts,vue}'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': ['error', { patterns: MAIN_CLIENT_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['apps/main/tests/unit/client/**/*.{ts,mts}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: MAIN_CLIENT_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['apps/main/shared/**/*.{ts,mts}', 'apps/main/tests/unit/shared/**/*.{ts,mts}'],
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
              group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...MAIN_SIBLING_APP_RELATIVE_PATTERNS],
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },

  // TODO(MOE-45-phase4): 阶段 4 移除 apps/main/server 与 apps/main/tests/{unit/server,integration} 后，
  // 连同此处的 @moelian/db 过渡豁免及 apps/main/package.json 中的 @moelian/db 依赖一并删除。
  {
    files: [
      'apps/main/server/**/*.{ts,mts}',
      'apps/main/tests/unit/server/**/*.{ts,mts}',
      'apps/main/tests/integration/**/*.{ts,mts}',
    ],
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
              group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...MAIN_SIBLING_APP_RELATIVE_PATTERNS],
              message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
            },
          ],
        },
      ],
    },
  },

  {
    files: ['packages/**/*.{ts,mts}'],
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

  {
    files: ['packages/contracts/**/*.{ts,mts}'],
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
              group: [...DATABASE_IMPORT_PATTERNS, ...CONTRACTS_SIBLING_DB_RELATIVE_PATTERNS],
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
    files: ['packages/db/**/*.{ts,mts}'],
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
              group: [...CONTRACTS_IMPORT_PATTERNS, ...DB_SIBLING_CONTRACTS_RELATIVE_PATTERNS],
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

  {
    files: ['apps/api/**/*.{ts,mts}'],
    env: { node: true },
    rules: {
      'no-restricted-imports': ['error', { patterns: API_BASE_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['apps/api/src/infra/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...API_BASE_RESTRICTED_PATTERNS,
            ...API_INFRA_NO_UPPER_PATTERNS,
            {
              group: DATABASE_IMPORT_PATTERNS,
              message:
                'apps/api/src/infra 除 infra/db 与 infra/health 外禁止导入 @moelian/db 或 Prisma。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/infra/db/**/*.ts', 'apps/api/src/infra/health/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [...API_BASE_RESTRICTED_PATTERNS, ...API_INFRA_NO_UPPER_PATTERNS],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: API_MODULE_NO_RAW_ERROR_PATHS,
          patterns: [...API_BASE_RESTRICTED_PATTERNS, ...API_MODULE_NO_UPPER_PATTERNS],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/modules/**/*.controller.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: API_MODULE_NO_RAW_ERROR_PATHS,
          patterns: [
            ...API_BASE_RESTRICTED_PATTERNS,
            ...API_MODULE_NO_UPPER_PATTERNS,
            {
              group: DATABASE_IMPORT_PATTERNS,
              message:
                'Controller 禁止直接导入 @moelian/db 或 Prisma，请经由本模块 Service 访问数据。',
            },
            {
              group: API_INFRA_DB_STORAGE_PATTERNS,
              message:
                'Controller 禁止直接导入 infra/db 或 infra/storage，请经由本模块 Service 编排。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/modules/**/*.mapper.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: API_MODULE_NO_RAW_ERROR_PATHS,
          patterns: [
            ...API_BASE_RESTRICTED_PATTERNS,
            ...API_MODULE_NO_UPPER_PATTERNS,
            {
              group: API_INFRA_DB_STORAGE_PATTERNS,
              message: 'Mapper 禁止直接导入 infra/db 或 infra/storage，保持纯数据映射职责。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/jobs/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: API_NO_RAW_ERROR_PATHS,
          patterns: [
            ...API_BASE_RESTRICTED_PATTERNS,
            ...API_JOB_NO_ROOT_PATTERNS,
            {
              group: DATABASE_IMPORT_PATTERNS,
              message:
                'jobs 后台任务层禁止直接导入 @moelian/db 或 Prisma，请调用业务模块 Service。',
            },
            {
              group: API_INFRA_DB_STORAGE_PATTERNS,
              message:
                'jobs 后台任务层禁止直接导入 infra/db 或 infra/storage，请调用业务模块 Service。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/**/*.{ts,tsx,mts}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ADMIN_BASE_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['apps/admin/src/**/*.{ts,tsx}'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...ADMIN_BASE_RESTRICTED_PATTERNS,
            {
              group: NODE_BUILTIN_PATTERNS,
              message: 'apps/admin/src 浏览器源码禁止导入 Node 内置模块。',
            },
            {
              group: ADMIN_RAW_STYLE_HELPER_PATTERNS,
              message: '禁止绕过 @/lib/tv 直接导入样式工具库，请统一从 @/lib/tv 导入 tv / cn。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/src/lib/tv.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...ADMIN_BASE_RESTRICTED_PATTERNS,
            {
              group: NODE_BUILTIN_PATTERNS,
              message: 'apps/admin/src 浏览器源码禁止导入 Node 内置模块。',
            },
          ],
        },
      ],
    },
  },
];
