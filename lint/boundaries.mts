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

const expandPrefixedPatterns = (prefixes: Array<string>, dirs: Array<string>): Array<string> =>
  prefixes.flatMap((prefix) => dirs.flatMap((dir) => [`${prefix}${dir}`, `${prefix}${dir}/**`]));

const expandPrefixedFilePatterns = (prefixes: Array<string>, files: Array<string>): Array<string> =>
  prefixes.flatMap((prefix) =>
    files.flatMap((file) => [`${prefix}${file}`, `${prefix}${file}.ts`]),
  );

const expandPackagePatterns = (packages: Array<string>): Array<string> =>
  packages.flatMap((pkg) => [pkg, `${pkg}/**`]);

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

const SIBLING_UPLOAD_ENGINE_RELATIVE_PATTERNS = expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
  'upload-engine',
]);

const UPLOAD_ENGINE_SIBLING_PACKAGE_RELATIVE_PATTERNS = expandPrefixedPatterns(
  PARENT_RELATIVE_PREFIXES,
  ['db', 'contracts', 'upload-engine'],
);

const UPLOAD_ENGINE_INTERNAL_CLIENT_RELATIVE_PATTERNS = expandPrefixedPatterns(
  PARENT_RELATIVE_PREFIXES,
  ['client', 'src/client'],
);

const UPLOAD_ENGINE_INTERNAL_SERVER_RELATIVE_PATTERNS = expandPrefixedPatterns(
  PARENT_RELATIVE_PREFIXES,
  ['server', 'src/server'],
);

const UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS = expandPrefixedPatterns(RELATIVE_PREFIXES, [
  'workers',
  'media/workers',
  'client/media/workers',
  'src/client/media/workers',
]);

const UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS = expandPrefixedPatterns(RELATIVE_PREFIXES, [
  'importer',
  'client/importer',
  'src/client/importer',
]);

const UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS = [
  ...expandPrefixedFilePatterns(RELATIVE_PREFIXES, [
    'shared',
    'shared/index',
    'client/shared',
    'client/shared/index',
    'src/client/shared',
    'src/client/shared/index',
  ]),
];

const UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS = [
  ...expandPackagePatterns(['@zip.js/zip.js', 'chardet', 'fast-xml-parser', 'file-selector']),
  ...UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS,
  ...expandPrefixedFilePatterns(RELATIVE_PREFIXES, [
    'shared/encoding',
    'shared/zip-container',
    'client/shared/encoding',
    'client/shared/zip-container',
    'src/client/shared/encoding',
    'src/client/shared/zip-container',
    'encoding',
    'zip-container',
  ]),
];

const UPLOAD_ENGINE_CLIENT_SHARED_UPPER_PATTERNS = [
  ...UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
  ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
  ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
    'transport',
    'media',
    'queue',
    'workflows',
    'client/transport',
    'client/media',
    'client/queue',
    'client/workflows',
  ]),
  ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
    'engine',
    'index',
    'types',
    'client/engine',
    'client/index',
    'client/types',
  ]),
];

const UPLOAD_ENGINE_CLIENT_HEAVY_RUNTIME_PATTERNS = expandPackagePatterns([
  '@jsquash/*',
  'comlink',
  'p-queue',
  'p-retry',
]);

const DATABASE_IMPORT_PATTERNS = [
  '@moelian/db',
  '@moelian/db/**',
  '@prisma/*',
  '@prisma/*/**',
  'prisma',
  'prisma/**',
  ...expandPrefixedPatterns(
    [...ROOT_ALIAS_PREFIXES, ...RELATIVE_PREFIXES],
    ['generated/prisma', 'generated/prisma8'],
  ),
  '**/generated/prisma',
  '**/generated/prisma/**',
  '**/generated/prisma8',
  '**/generated/prisma8/**',
];

const CONTRACTS_IMPORT_PATTERNS = ['@moelian/contracts', '@moelian/contracts/**'];
const CONTRACTS_PUBLIC_PATTERNS = ['@moelian/contracts/public', '@moelian/contracts/public/**'];
const CONTRACTS_USER_PATTERNS = ['@moelian/contracts/user', '@moelian/contracts/user/**'];
const CONTRACTS_ADMIN_AUTH_PATTERNS = [
  '@moelian/contracts/admin',
  '@moelian/contracts/admin/**',
  '@moelian/contracts/auth',
  '@moelian/contracts/auth/**',
];
const UPLOAD_ENGINE_IMPORT_PATTERNS = expandPackagePatterns(['@moelian/upload-engine']);
const UPLOAD_ENGINE_CLIENT_PATTERNS = expandPackagePatterns(['@moelian/upload-engine/client']);
const UPLOAD_ENGINE_SERVER_PATTERNS = expandPackagePatterns(['@moelian/upload-engine/server']);
const UPLOAD_CLIENT_ONLY_PATTERNS = expandPackagePatterns([
  '@zip.js/zip.js',
  'chardet',
  'file-selector',
  '@jsquash/*',
  'fast-xml-parser',
  'comlink',
]);
const UPLOAD_RUNTIME_CONCURRENCY_PATTERNS = expandPackagePatterns(['p-queue', 'p-retry']);
const UPLOAD_ENGINE_FORBIDDEN_VENDOR_PATTERNS = expandPackagePatterns([
  'cos-nodejs-sdk-v5',
  'zustand',
]);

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

const MAIN_BASE_RESTRICTED_PATTERNS = [
  {
    group: DATABASE_IMPORT_PATTERNS,
    message:
      'apps/main 禁止导入 @moelian/db 或 Prisma，请通过 @moelian/contracts/public 调用后端 API。',
  },
  {
    group: CONTRACTS_ADMIN_AUTH_PATTERNS,
    message: 'apps/main 公开主站禁止导入 @moelian/contracts/{admin,auth} 管理或鉴权契约。',
  },
  {
    group: UPLOAD_ENGINE_IMPORT_PATTERNS,
    message: 'apps/main 公开主站禁止导入 @moelian/upload-engine 上传引擎。',
  },
  {
    group: NON_MAIN_APP_PACKAGE_PATTERNS,
    message: 'apps/main 禁止直接导入其他应用包（@moelian/api / @moelian/admin）。',
  },
  {
    group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...MAIN_SIBLING_APP_RELATIVE_PATTERNS],
    message: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
  },
];

const MAIN_CLIENT_RESTRICTED_PATTERNS = [
  ...MAIN_BASE_RESTRICTED_PATTERNS,
  {
    group: SERVER_IMPORT_PATTERNS,
    message: '前端代码禁止导入 apps/main/server 模块。',
  },
];

const MAIN_SERVER_RESTRICTED_PATTERNS = [
  ...MAIN_BASE_RESTRICTED_PATTERNS,
  {
    group: CONTRACTS_USER_PATTERNS,
    message:
      'apps/main/server 仅承担公开 SEO 路由，禁止导入 @moelian/contracts/user 读者认证契约。',
  },
  {
    group: CLIENT_IMPORT_PATTERNS,
    message: '服务端代码禁止导入前端模块。',
  },
];

const MAIN_SHARED_RESTRICTED_PATTERNS = [
  ...MAIN_BASE_RESTRICTED_PATTERNS,
  {
    group: CLIENT_IMPORT_PATTERNS,
    message: 'apps/main/shared 同构代码禁止导入前端模块。',
  },
  {
    group: SERVER_IMPORT_PATTERNS,
    message: 'apps/main/shared 同构代码禁止导入服务端模块。',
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
  {
    group: UPLOAD_ENGINE_CLIENT_PATTERNS,
    message: 'apps/api 后端服务禁止导入 @moelian/upload-engine/client 浏览器子入口。',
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

const API_NO_NEST_LOGGER_PATHS = [
  {
    name: '@nestjs/common',
    importNames: ['Logger'],
    message: 'apps/api 禁止直接导入 NestJS Logger，请注入全局 AppLoggerService。',
  },
];

const API_NO_RAW_ERROR_PATHS = [
  ...API_NO_NEST_LOGGER_PATHS,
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

const ADMIN_RAW_DND_PATTERNS = ['@dnd-kit/*', '@dnd-kit/*/**'];

const ADMIN_LAYER_IMPORT_PREFIXES = ['@/', ...PARENT_RELATIVE_PREFIXES];
const ADMIN_PRIMITIVE_INTERNAL_PREFIXES = ['@/', ...RELATIVE_PREFIXES];

const ADMIN_PRIMITIVE_INTERNAL_PATTERNS = [
  {
    group: expandPrefixedFilePatterns(ADMIN_PRIMITIVE_INTERNAL_PREFIXES, [
      'components/chart/chart-surface-context',
      'chart/chart-surface-context',
    ]),
    message:
      'chart-surface-context 为 components/chart 私有内部上下文，禁止从目录外直接导入，请通过 ChartContainer / ChartTooltip 接入。',
  },
  {
    group: expandPrefixedFilePatterns(ADMIN_PRIMITIVE_INTERNAL_PREFIXES, [
      'components/dnd/sortable-order',
      'dnd/sortable-order',
    ]),
    message:
      'sortable-order 为 components/dnd 私有排序算法，禁止从目录外直接导入；通用数组位移请改用 @/lib/array，排序类型请从 @/components/dnd/SortableProvider 导入。',
  },
  {
    group: expandPrefixedFilePatterns(ADMIN_PRIMITIVE_INTERNAL_PREFIXES, [
      'components/resize/useEdgeResize',
      'resize/useEdgeResize',
    ]),
    message:
      'useEdgeResize 为 components/resize 私有交互状态机，禁止从目录外直接导入，请统一使用 ResizeHandle。',
  },
];

const ADMIN_REACT_UI_PATTERNS = [
  'react',
  'react/**',
  'react-dom',
  'react-dom/**',
  '@heroui/react',
  '@heroui/react/**',
  'lucide-react',
  'lucide-react/**',
  'motion',
  'motion/**',
];

const ADMIN_ROOT_ENTRY_PATTERNS = [
  ...expandPrefixedFilePatterns(ADMIN_LAYER_IMPORT_PREFIXES, ['main', 'routeTree.gen']),
  ...ADMIN_LAYER_IMPORT_PREFIXES.map((prefix) => `${prefix}main.tsx`),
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
    group: CONTRACTS_USER_PATTERNS,
    message: 'apps/admin 管理端禁止导入 @moelian/contracts/user 读者认证契约。',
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
  {
    group: UPLOAD_ENGINE_SERVER_PATTERNS,
    message: 'apps/admin 前端禁止导入 @moelian/upload-engine/server 服务端子入口。',
  },
];

const ADMIN_SRC_COMMON_PATTERNS = [
  ...ADMIN_BASE_RESTRICTED_PATTERNS,
  ...ADMIN_PRIMITIVE_INTERNAL_PATTERNS,
  {
    group: NODE_BUILTIN_PATTERNS,
    message: 'apps/admin/src 浏览器源码禁止导入 Node 内置模块。',
  },
];

const ADMIN_RAW_STYLE_RESTRICTED_PATTERN = {
  group: ADMIN_RAW_STYLE_HELPER_PATTERNS,
  message: '禁止绕过 @/lib/tv 直接导入样式工具库，请统一从 @/lib/tv 导入 tv / cn。',
};

const ADMIN_RAW_DND_RESTRICTED_PATTERN = {
  group: ADMIN_RAW_DND_PATTERNS,
  message:
    '禁止绕过 @/components/dnd 直接导入 @dnd-kit/*，请统一使用 SortableProvider / useSortableItem。',
};

const ADMIN_SRC_DEFAULT_PATTERNS = [
  ...ADMIN_SRC_COMMON_PATTERNS,
  ADMIN_RAW_STYLE_RESTRICTED_PATTERN,
  ADMIN_RAW_DND_RESTRICTED_PATTERN,
];

const ADMIN_LIB_DAG_PATTERNS = [
  {
    group: ADMIN_REACT_UI_PATTERNS,
    message: 'apps/admin/src/lib 为纯非 React 基础设施叶子，禁止导入 React 或 UI 视图库。',
  },
  {
    group: [
      ...expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, [
        'features',
        'app',
        'routes',
        'components',
        'hooks',
        'stores',
      ]),
      ...ADMIN_ROOT_ENTRY_PATTERNS,
    ],
    message:
      'apps/admin/src/lib 禁止反向依赖上层模块（features / app / routes / components / hooks / stores / 入口）。',
  },
];

const ADMIN_STORES_DAG_PATTERNS = [
  {
    group: ADMIN_REACT_UI_PATTERNS,
    message: 'apps/admin/src/stores 为纯客户端状态层，禁止导入 React 或 UI 视图库。',
  },
  {
    group: [
      ...expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, [
        'features',
        'app',
        'routes',
        'components',
        'hooks',
      ]),
      ...ADMIN_ROOT_ENTRY_PATTERNS,
    ],
    message:
      'apps/admin/src/stores 禁止反向依赖上层模块（features / app / routes / components / hooks / 入口）。',
  },
];

const ADMIN_HOOKS_DAG_PATTERNS = [
  {
    group: [
      ...expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, [
        'features',
        'app',
        'routes',
        'components',
      ]),
      ...ADMIN_ROOT_ENTRY_PATTERNS,
    ],
    message:
      'apps/admin/src/hooks 为跨业务域通用 Hook 层，禁止反向依赖 features / app / routes / components 或入口。',
  },
];

const ADMIN_COMPONENTS_DAG_PATTERNS = [
  {
    group: [
      ...expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, ['features', 'app', 'routes']),
      ...ADMIN_ROOT_ENTRY_PATTERNS,
    ],
    message:
      'apps/admin/src/components 为领域无关设计系统原语，禁止反向依赖 features / app / routes 或入口。',
  },
];

const ADMIN_FEATURES_DAG_PATTERNS = [
  {
    group: [
      ...expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, ['app', 'routes']),
      ...ADMIN_ROOT_ENTRY_PATTERNS,
    ],
    message: 'apps/admin/src/features 业务域层禁止反向依赖 app / routes 或应用入口。',
  },
];

const ADMIN_FEATURES_NO_RAW_ORPC_ERROR_PATHS = [
  {
    name: '@orpc/client',
    importNames: ['ORPCError', 'isDefinedError'],
    message:
      '业务域禁止直接导入 ORPCError / isDefinedError 拼装平行错误解析，请统一复用 @/lib/orpc/error。',
  },
];

const ADMIN_FEATURES_NO_GLOBAL_QUERY_CLIENT_PATTERN = {
  group: expandPrefixedFilePatterns(ADMIN_LAYER_IMPORT_PREFIXES, ['lib/query-client']),
  message:
    '业务域禁止直接导入全局 queryClient 单例，React 视图请使用 useQueryClient()，非 React 动作请显式传入 QueryClient 参数。',
};

const ADMIN_NO_WORKS_FEATURE_PATTERNS = [
  {
    group: expandPrefixedPatterns(ADMIN_LAYER_IMPORT_PREFIXES, ['features/works', 'works']),
    message:
      'features/upload 与 features/chapters 禁止反向依赖 features/works 以防跨业务域循环依赖，共享缓存失效请走 @/lib/query-keys。',
  },
];

const ADMIN_ROUTES_GUARD_PATTERNS = [
  {
    group: expandPrefixedFilePatterns(ADMIN_LAYER_IMPORT_PREFIXES, [
      'features/auth/auth-refresh',
      'features/auth/auth.store',
    ]),
    message:
      '路由文件禁止直接导入 auth-refresh 或 auth.store 拼装鉴权守卫，请统一复用 @/features/auth/auth-guards。',
  },
];

const UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS = [
  {
    group: APP_PACKAGE_IMPORT_PATTERNS,
    message: 'packages/upload-engine 禁止反向依赖 apps/* 应用包。',
  },
  {
    group: [...CROSS_PACKAGE_RELATIVE_PATTERNS, ...UPLOAD_ENGINE_SIBLING_PACKAGE_RELATIVE_PATTERNS],
    message: 'packages/upload-engine 禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入。',
  },
  {
    group: DATABASE_IMPORT_PATTERNS,
    message: 'packages/upload-engine 禁止导入 @moelian/db 或 Prisma。',
  },
  {
    group: [...FRONTEND_FRAMEWORK_PATTERNS, ...BACKEND_FRAMEWORK_PATTERNS],
    message: 'packages/upload-engine 必须保持框架无关，禁止导入 Vue / Nuxt / React / NestJS。',
  },
  {
    group: CONTRACTS_PUBLIC_PATTERNS,
    message: 'packages/upload-engine 禁止导入 @moelian/contracts/public 公开站点契约。',
  },
  {
    group: CONTRACTS_USER_PATTERNS,
    message: 'packages/upload-engine 禁止导入 @moelian/contracts/user 读者认证契约。',
  },
  {
    group: UPLOAD_ENGINE_FORBIDDEN_VENDOR_PATTERNS,
    message: 'packages/upload-engine 禁止直接耦合云厂商 SDK（cos-nodejs-sdk-v5）或 zustand。',
  },
];

const UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS = [
  ...UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS,
  {
    group: NODE_BUILTIN_PATTERNS,
    message: 'packages/upload-engine/src/client 浏览器源码禁止导入 Node 内置模块。',
  },
  {
    group: [...UPLOAD_ENGINE_SERVER_PATTERNS, ...UPLOAD_ENGINE_INTERNAL_SERVER_RELATIVE_PATTERNS],
    message: 'packages/upload-engine/src/client 禁止导入 server 子入口。',
  },
  {
    group: UPLOAD_ENGINE_CLIENT_PATTERNS,
    message:
      'packages/upload-engine/src/client 内部禁止经自身包路径自引用子入口，请使用合法的单向相对路径。',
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
    files: ['apps/main/server/**/*.{ts,mts}', 'apps/main/tests/unit/server/**/*.{ts,mts}'],
    env: { node: true },
    rules: {
      'no-restricted-imports': ['error', { patterns: MAIN_SERVER_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['apps/main/shared/**/*.{ts,mts}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: MAIN_SHARED_RESTRICTED_PATTERNS }],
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
            {
              group: [...UPLOAD_ENGINE_IMPORT_PATTERNS, ...SIBLING_UPLOAD_ENGINE_RELATIVE_PATTERNS],
              message:
                'packages/contracts 为底层静态契约真源，禁止反向依赖 @moelian/upload-engine。',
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
            {
              group: [...UPLOAD_ENGINE_IMPORT_PATTERNS, ...SIBLING_UPLOAD_ENGINE_RELATIVE_PATTERNS],
              message: 'packages/db 为纯数据库包，禁止反向依赖 @moelian/upload-engine。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/**/*.{ts,mts}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS }],
    },
  },
  {
    files: ['packages/upload-engine/src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS,
            {
              group: NODE_BUILTIN_PATTERNS,
              message: 'packages/upload-engine/src/core 必须保持纯同构，禁止导入 Node 内置模块。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_PATTERNS,
                ...UPLOAD_ENGINE_SERVER_PATTERNS,
                ...UPLOAD_ENGINE_INTERNAL_CLIENT_RELATIVE_PATTERNS,
                ...UPLOAD_ENGINE_INTERNAL_SERVER_RELATIVE_PATTERNS,
              ],
              message: 'packages/upload-engine/src/core 禁止反向依赖 client 或 server 子入口。',
            },
            {
              group: [...UPLOAD_CLIENT_ONLY_PATTERNS, ...UPLOAD_RUNTIME_CONCURRENCY_PATTERNS],
              message:
                'packages/upload-engine/src/core 禁止导入客户端专属上传依赖或运行时并发调度依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
              message:
                'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块，请经由 media/worker-types.ts 隔离 DOM 与 WebWorker 编译域。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
              message: 'packages/upload-engine/src/client 主引擎禁止依赖 importer/ 懒加载导入层。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
              message:
                'packages/upload-engine/src/client 主上传引擎禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖，以守卫后台首屏与主引擎分包边界。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/shared/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_SHARED_UPPER_PATTERNS,
              message:
                'packages/upload-engine/src/client/shared 为浏览器底层共享叶子，禁止反向依赖上层 client 子域。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
                ...UPLOAD_ENGINE_CLIENT_HEAVY_RUNTIME_PATTERNS,
              ],
              message:
                'packages/upload-engine/src/client/shared 急加载叶子禁止导入懒加载依赖（encoding / zip-container / chardet / zip.js）或编解码与队列运行时。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/shared/encoding.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_SHARED_UPPER_PATTERNS,
              message:
                'packages/upload-engine/src/client/shared 为浏览器底层共享叶子，禁止反向依赖上层 client 子域。',
            },
            {
              group: [
                ...expandPackagePatterns(['@zip.js/zip.js', 'fast-xml-parser', 'file-selector']),
                ...UPLOAD_ENGINE_CLIENT_HEAVY_RUNTIME_PATTERNS,
                ...UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS,
                ...expandPrefixedFilePatterns(RELATIVE_PREFIXES, [
                  'zip-container',
                  'shared/zip-container',
                  'client/shared/zip-container',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/shared/encoding.ts 仅允许依赖 core/ 与 chardet，禁止引入 zip/XML/队列等其余依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/shared/zip-container.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_SHARED_UPPER_PATTERNS,
              message:
                'packages/upload-engine/src/client/shared 为浏览器底层共享叶子，禁止反向依赖上层 client 子域。',
            },
            {
              group: [
                ...expandPackagePatterns(['chardet', 'fast-xml-parser', 'file-selector']),
                ...UPLOAD_ENGINE_CLIENT_HEAVY_RUNTIME_PATTERNS,
                ...UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS,
              ],
              message:
                'packages/upload-engine/src/client/shared/zip-container.ts 仅允许依赖 core/、./encoding.ts 与 @zip.js/zip.js。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/transport/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
              message:
                'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块，请经由 media/worker-types.ts 隔离 DOM 与 WebWorker 编译域。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
                  'media',
                  'queue',
                  'workflows',
                  'client/media',
                  'client/queue',
                  'client/workflows',
                ]),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'engine',
                  'index',
                  'types',
                  'client/engine',
                  'client/index',
                  'client/types',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/transport 禁止反向依赖 media / queue / workflows / importer 或引擎入口。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
              message:
                'packages/upload-engine/src/client/transport 禁止导入 ZIP / 编码 / XML / 拖拽等懒加载依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/media/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
              message:
                'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块，请经由 media/worker-types.ts 隔离 DOM 与 WebWorker 编译域。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
                  'transport',
                  'queue',
                  'workflows',
                  'client/transport',
                  'client/queue',
                  'client/workflows',
                ]),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'engine',
                  'index',
                  'types',
                  'client/engine',
                  'client/index',
                  'client/types',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/media 调度层禁止反向依赖 transport / queue / workflows / importer 或引擎入口。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
              message:
                'packages/upload-engine/src/client/media 主线程调度层禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/media/workers/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
                ...UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
                  'transport',
                  'queue',
                  'workflows',
                  'client/transport',
                  'client/queue',
                  'client/workflows',
                ]),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'worker-pool',
                  'media/worker-pool',
                  'client/media/worker-pool',
                  'engine',
                  'index',
                  'types',
                  'client/engine',
                  'client/index',
                  'client/types',
                ]),
                ...expandPackagePatterns(['file-selector', 'p-queue', 'p-retry']),
              ],
              message:
                'packages/upload-engine/src/client/media/workers 为独立 WebWorker 编译域，禁止反向依赖 importer / transport / queue / workflows 或主线程模块。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/queue/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
              message:
                'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块，请经由 media/worker-types.ts 隔离 DOM 与 WebWorker 编译域。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
                  'workflows',
                  'client/workflows',
                ]),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'engine',
                  'index',
                  'client/engine',
                  'client/index',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/queue 禁止耦合 workflows / importer 或反向依赖 engine 组合根。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
              message:
                'packages/upload-engine/src/client/queue 禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/workflows/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
              message:
                'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块，请经由 media/worker-types.ts 隔离 DOM 与 WebWorker 编译域。',
            },
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_IMPORTER_RELATIVE_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, ['queue', 'client/queue']),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'engine',
                  'index',
                  'client/engine',
                  'client/index',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/workflows 禁止耦合 queue / importer 或反向依赖 engine 组合根。',
            },
            {
              group: UPLOAD_ENGINE_CLIENT_LAZY_ONLY_PATTERNS,
              message:
                'packages/upload-engine/src/client/workflows 禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/client/importer/**/*.ts'],
    env: { browser: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_CLIENT_RESTRICTED_PATTERNS,
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_WORKER_RELATIVE_PATTERNS,
                ...UPLOAD_ENGINE_CLIENT_SHARED_BARREL_PATTERNS,
                ...expandPrefixedPatterns(PARENT_RELATIVE_PREFIXES, [
                  'transport',
                  'media',
                  'queue',
                  'workflows',
                  'client/transport',
                  'client/media',
                  'client/queue',
                  'client/workflows',
                ]),
                ...expandPrefixedFilePatterns(PARENT_RELATIVE_PREFIXES, [
                  'engine',
                  'index',
                  'client/engine',
                  'client/index',
                ]),
                ...expandPackagePatterns([
                  '@jsquash/*',
                  'comlink',
                  'fast-xml-parser',
                  'p-queue',
                  'p-retry',
                ]),
              ],
              message:
                'packages/upload-engine/src/client/importer 为独立懒加载导入层，仅允许依赖 core/、client/shared/ 与 client/types.ts，禁止反向依赖上传执行层或 Worker 编解码依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/server/**/*.ts'],
    env: { node: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS,
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_PATTERNS,
                ...UPLOAD_ENGINE_INTERNAL_CLIENT_RELATIVE_PATTERNS,
              ],
              message: 'packages/upload-engine/src/server 禁止导入 client 子入口。',
            },
            {
              group: UPLOAD_CLIENT_ONLY_PATTERNS,
              message: 'packages/upload-engine/src/server 禁止导入客户端专属上传依赖。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/upload-engine/src/server/storage-port.ts'],
    env: { node: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...UPLOAD_ENGINE_BASE_RESTRICTED_PATTERNS,
            {
              group: [
                ...UPLOAD_ENGINE_CLIENT_PATTERNS,
                ...UPLOAD_ENGINE_SERVER_PATTERNS,
                ...UPLOAD_ENGINE_INTERNAL_CLIENT_RELATIVE_PATTERNS,
                ...expandPrefixedPatterns(RELATIVE_PREFIXES, [
                  'orchestrator',
                  'server/orchestrator',
                  'src/server/orchestrator',
                ]),
                ...expandPrefixedFilePatterns(RELATIVE_PREFIXES, [
                  'index',
                  'server/index',
                  'src/server/index',
                ]),
                ...UPLOAD_RUNTIME_CONCURRENCY_PATTERNS,
              ],
              message:
                'packages/upload-engine/src/server/storage-port.ts 为纯存储原语端口，禁止反向依赖 orchestrator、server 入口、并发调度或 client。',
            },
            {
              group: UPLOAD_CLIENT_ONLY_PATTERNS,
              message: 'packages/upload-engine/src/server 禁止导入客户端专属上传依赖。',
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
      'no-restricted-imports': [
        'error',
        { paths: API_NO_NEST_LOGGER_PATHS, patterns: API_BASE_RESTRICTED_PATTERNS },
      ],
    },
  },
  {
    files: ['apps/api/src/infra/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: API_NO_NEST_LOGGER_PATHS,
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
          paths: API_NO_NEST_LOGGER_PATHS,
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
      'no-restricted-imports': ['error', { patterns: ADMIN_SRC_DEFAULT_PATTERNS }],
    },
  },
  {
    files: ['apps/admin/src/lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...ADMIN_SRC_DEFAULT_PATTERNS, ...ADMIN_LIB_DAG_PATTERNS] },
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
            ...ADMIN_SRC_COMMON_PATTERNS,
            ADMIN_RAW_DND_RESTRICTED_PATTERN,
            ...ADMIN_LIB_DAG_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/src/stores/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...ADMIN_SRC_DEFAULT_PATTERNS, ...ADMIN_STORES_DAG_PATTERNS] },
      ],
    },
  },
  {
    files: ['apps/admin/src/hooks/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...ADMIN_SRC_DEFAULT_PATTERNS, ...ADMIN_HOOKS_DAG_PATTERNS] },
      ],
    },
  },
  {
    files: ['apps/admin/src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...ADMIN_SRC_DEFAULT_PATTERNS, ...ADMIN_COMPONENTS_DAG_PATTERNS] },
      ],
    },
  },
  {
    files: ['apps/admin/src/components/dnd/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...ADMIN_SRC_COMMON_PATTERNS,
            ADMIN_RAW_STYLE_RESTRICTED_PATTERN,
            ...ADMIN_COMPONENTS_DAG_PATTERNS,
          ],
          paths: [
            {
              name: '@dnd-kit/dom/sortable',
              importNames: ['OptimisticSortingPlugin'],
              message:
                '禁止在 React 应用中导入 OptimisticSortingPlugin，避免命令式搬运 DOM 引发 removeChild 崩溃。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/src/features/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ADMIN_FEATURES_NO_RAW_ORPC_ERROR_PATHS,
          patterns: [
            ...ADMIN_SRC_DEFAULT_PATTERNS,
            ...ADMIN_FEATURES_DAG_PATTERNS,
            ADMIN_FEATURES_NO_GLOBAL_QUERY_CLIENT_PATTERN,
          ],
        },
      ],
    },
  },
  {
    files: [
      'apps/admin/src/features/upload/**/*.{ts,tsx}',
      'apps/admin/src/features/chapters/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ADMIN_FEATURES_NO_RAW_ORPC_ERROR_PATHS,
          patterns: [
            ...ADMIN_SRC_DEFAULT_PATTERNS,
            ...ADMIN_FEATURES_DAG_PATTERNS,
            ADMIN_FEATURES_NO_GLOBAL_QUERY_CLIENT_PATTERN,
            ...ADMIN_NO_WORKS_FEATURE_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/src/features/upload/engine.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ADMIN_FEATURES_NO_RAW_ORPC_ERROR_PATHS,
          patterns: [
            ...ADMIN_SRC_DEFAULT_PATTERNS,
            ...ADMIN_FEATURES_DAG_PATTERNS,
            ...ADMIN_NO_WORKS_FEATURE_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ['apps/admin/src/routes/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [...ADMIN_SRC_DEFAULT_PATTERNS, ...ADMIN_ROUTES_GUARD_PATTERNS] },
      ],
    },
  },
];
