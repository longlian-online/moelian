import type { OxlintRule } from './comment-utils.mts';

const MAIN_APP_FILE_RE = /(?:^|\/)apps\/main\/app\/(.+)$/;
const PAGE_FILE_RE = /^pages\/.+\.vue$/;
const DYNAMIC_PAGE_RE = /^pages\/(?:.+\/)?\[[^\]]+\](?:\.vue|\/index\.vue)$/;
const PARAMS_SCHEMA_RE = /ParamsSchema$/;
const WIDTH_MEDIA_QUERY_RE = /\(\s*(?:min|max)-width\s*:/i;

const ALLOWED_ORPC_CLIENT_FILES = new Set([
  'composables/usePublicApi.ts',
  'composables/useUserApi.ts',
]);
const ALLOWED_SEO_META_FILES = new Set(['composables/usePageSeo.ts', 'app.vue']);
const LEGACY_COOKIE_CLEANUP_FILE = 'lib/legacy-preference-cookies.ts';
const DEVICE_COMPOSABLE_FILE = 'composables/useDevice.ts';
const PUBLIC_CONTRACTS_SPECIFIER = '@moelian/contracts/public';
const FORBIDDEN_ORPC_IMPORTS = new Set(['OpenAPILink', 'createORPCClient']);
const FORBIDDEN_REQUEST_HEADER_CALLS = new Set(['useRequestHeaders', 'useRequestHeader']);
const FORBIDDEN_SEO_META_CALLS = new Set(['useSeoMeta', 'useServerSeoMeta']);

const MESSAGES = {
  noPageMetaValidate:
    '主站页面禁止使用 definePageMeta({ validate })（Nuxt 4 客户端初始化会触发 [NUXT_E1005]）；请改用 @moelian/contracts/public 的 *ParamsSchema.safeParse 配合 showError(createError({ status: 404 })) 由 error.vue 统一承接。',
  noManualSsrStatusInApp:
    '主站前端禁止直接调用 setResponseStatus 手动补写页面状态码；L1 页面主数据缺失或上游异常请调用 showError(createError({ status: 404 | 503 }))，由 error.vue 原子绑定 HTTP 状态码与错误视图。',
  dynamicPageMustValidateParams:
    '动态路由页面必须在入口导入 @moelian/contracts/public 的 *ParamsSchema 并调用 safeParse/parse 校验 route.params，禁止直接假设路由参数合法。',
  noDirectOrpcClient:
    "主站前端禁止直接构造 {{symbol}}；公开数据请使用 usePublicApi()（credentials: 'omit'），读者认证请使用 useUserApi()。",
  noAdHocViewportMediaQuery:
    '禁止在脚本中散落 width 类 matchMedia 断点监听；请统一使用 useDevice() 的响应式 isMobile（或纯 CSS @media）以保证 SSR 零水合冲突。',
  noRequestHeadersInMainApp:
    '主站前端禁止调用 {{symbol}}，防止重新引入 UA/Cookie 等请求头依赖破坏 L1 SWR 公共缓存一致性。',
  noCookieInMainApp:
    '主站前端全面禁止调用 useCookie；认证会话仅由后端 apps/api 以 HttpOnly + Path 隔离签发，设备本地 UI 偏好请使用经 pinia-persist 持久化的 Store（localStorage），防止 Path=/ Cookie 导致 CDN 绕过缓存或 SSR 隐式下发 Set-Cookie。',
  noDocumentCookieInMainApp:
    '主站前端禁止直接读写 document.cookie（仅允许 lib/legacy-preference-cookies.ts 执行历史偏好 Cookie 一次性清退）；设备本地状态请使用 localStorage，账号数据请走 /user/* 接口。',
  noDirectUseSeoMeta:
    '主站页面与组件禁止直接调用或导入裸 {{symbol}}；请统一通过 usePageSeo / useWorkSeo / useClassifySeo（apps/main/app/composables/usePageSeo.ts）声明标题、描述、canonical、Open Graph、动态 OG 卡片与 JSON-LD。',
};

const getStaticPropertyName = (
  node: { type: string; name?: unknown; value?: unknown },
  computed: boolean,
): string | null => {
  if (!computed && node.type === 'Identifier' && typeof node.name === 'string') {
    return node.name;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return null;
};

const extractStaticString = (node: {
  type: string;
  value?: unknown;
  quasis?: Array<{ value: { cooked?: string | null; raw: string } }>;
}): string | null => {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.quasis !== undefined) {
    return node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('');
  }
  return null;
};

export const mainSsrSafety: OxlintRule = {
  meta: {
    docs: {
      description:
        'Enforce @moelian/main SSR cacheability guards, zero-cookie frontend boundary, error-boundary fidelity, and single-source viewport reactivity.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const normalized = context.filename.replaceAll('\\', '/');
    const match = MAIN_APP_FILE_RE.exec(normalized);
    if (!match?.[1]) {
      return {};
    }

    const relativePath = match[1];
    const isPageFile = PAGE_FILE_RE.test(relativePath);
    const isDynamicPage = DYNAMIC_PAGE_RE.test(relativePath);
    const isAllowedOrpcClientFile = ALLOWED_ORPC_CLIENT_FILES.has(relativePath);
    const isAllowedSeoMetaFile = ALLOWED_SEO_META_FILES.has(relativePath);
    const isLegacyCookieCleanupFile = relativePath === LEGACY_COOKIE_CLEANUP_FILE;
    const isDeviceFile = relativePath === DEVICE_COMPOSABLE_FILE;

    const importedParamsSchemas = new Set<string>();
    let validatedParamsWithSchema = false;

    return {
      ImportDeclaration(node) {
        if (node.importKind === 'type') {
          return;
        }
        const source = typeof node.source.value === 'string' ? node.source.value : '';

        if (!isAllowedOrpcClientFile) {
          for (const specifier of node.specifiers) {
            if (specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type') {
              continue;
            }
            const importedName =
              specifier.imported.type === 'Identifier'
                ? specifier.imported.name
                : specifier.imported.value;
            if (FORBIDDEN_ORPC_IMPORTS.has(importedName)) {
              context.report({
                node: specifier,
                messageId: 'noDirectOrpcClient',
                data: { symbol: importedName },
              });
            }
          }
        }

        if (!isAllowedSeoMetaFile) {
          for (const specifier of node.specifiers) {
            if (specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type') {
              continue;
            }
            const importedName =
              specifier.imported.type === 'Identifier'
                ? specifier.imported.name
                : specifier.imported.value;
            if (FORBIDDEN_SEO_META_CALLS.has(importedName)) {
              context.report({
                node: specifier,
                messageId: 'noDirectUseSeoMeta',
                data: { symbol: importedName },
              });
            }
          }
        }

        if (isDynamicPage && source === PUBLIC_CONTRACTS_SPECIFIER) {
          for (const specifier of node.specifiers) {
            if (specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type') {
              continue;
            }
            const importedName =
              specifier.imported.type === 'Identifier'
                ? specifier.imported.name
                : specifier.imported.value;
            if (PARAMS_SCHEMA_RE.test(importedName)) {
              importedParamsSchemas.add(specifier.local.name);
            }
          }
        }
      },

      MemberExpression(node) {
        if (isLegacyCookieCleanupFile) {
          return;
        }
        const propName = getStaticPropertyName(node.property, node.computed);
        if (propName !== 'cookie') {
          return;
        }
        const isDocumentObject =
          (node.object.type === 'Identifier' && node.object.name === 'document') ||
          (node.object.type === 'MemberExpression' &&
            getStaticPropertyName(node.object.property, node.object.computed) === 'document');
        if (isDocumentObject) {
          context.report({
            node,
            messageId: 'noDocumentCookieInMainApp',
          });
        }
      },

      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          FORBIDDEN_REQUEST_HEADER_CALLS.has(node.callee.name)
        ) {
          context.report({
            node,
            messageId: 'noRequestHeadersInMainApp',
            data: { symbol: node.callee.name },
          });
        }

        if (node.callee.type === 'Identifier' && node.callee.name === 'setResponseStatus') {
          context.report({
            node,
            messageId: 'noManualSsrStatusInApp',
          });
        }

        if (node.callee.type === 'Identifier' && node.callee.name === 'useCookie') {
          context.report({
            node,
            messageId: 'noCookieInMainApp',
          });
        }

        if (
          !isAllowedSeoMetaFile &&
          node.callee.type === 'Identifier' &&
          FORBIDDEN_SEO_META_CALLS.has(node.callee.name)
        ) {
          context.report({
            node,
            messageId: 'noDirectUseSeoMeta',
            data: { symbol: node.callee.name },
          });
        }

        if (
          isPageFile &&
          node.callee.type === 'Identifier' &&
          node.callee.name === 'definePageMeta' &&
          node.arguments[0]?.type === 'ObjectExpression'
        ) {
          for (const prop of node.arguments[0].properties) {
            if (prop.type !== 'Property') {
              continue;
            }
            const keyName = getStaticPropertyName(prop.key, prop.computed);
            if (keyName === 'validate') {
              context.report({
                node: prop,
                messageId: 'noPageMetaValidate',
              });
            }
          }
        }

        if (
          isDynamicPage &&
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' &&
          importedParamsSchemas.has(node.callee.object.name)
        ) {
          const methodName = getStaticPropertyName(node.callee.property, node.callee.computed);
          if (methodName === 'safeParse' || methodName === 'parse') {
            validatedParamsWithSchema = true;
          }
        }

        if (!isDeviceFile) {
          const isMatchMediaCall =
            (node.callee.type === 'Identifier' && node.callee.name === 'matchMedia') ||
            (node.callee.type === 'MemberExpression' &&
              getStaticPropertyName(node.callee.property, node.callee.computed) === 'matchMedia');
          const firstArg = node.arguments[0];
          if (isMatchMediaCall && firstArg) {
            const query = extractStaticString(firstArg);
            if (query !== null && WIDTH_MEDIA_QUERY_RE.test(query)) {
              context.report({
                node: firstArg,
                messageId: 'noAdHocViewportMediaQuery',
              });
            }
          }
        }
      },

      'Program:exit'(node) {
        if (isDynamicPage && !validatedParamsWithSchema) {
          context.report({
            node,
            messageId: 'dynamicPageMustValidateParams',
          });
        }
      },
    };
  },
};
