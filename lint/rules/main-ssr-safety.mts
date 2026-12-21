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
const ALLOWED_COOKIE_FILES = new Set([
  'pages/manga/chapter/[id].vue',
  'composables/useSiteTheme.ts',
  'composables/useReaderTheme.ts',
  'stores/settings.ts',
]);
const DEVICE_COMPOSABLE_FILE = 'composables/useDevice.ts';
const PUBLIC_CONTRACTS_SPECIFIER = '@moelian/contracts/public';
const FORBIDDEN_ORPC_IMPORTS = new Set(['OpenAPILink', 'createORPCClient']);

const MESSAGES = {
  noPageMetaValidate:
    '主站页面禁止使用 definePageMeta({ validate })（Nuxt 4 客户端初始化会触发 [NUXT_E1005] 且丢失导航壳）；请改用 @moelian/contracts/public 的 *ParamsSchema.safeParse 配合 setResponseStatus(..., 404) 与 <NotFoundState /> 统一承接。',
  dynamicPageMustValidateParams:
    '动态路由页面必须在入口导入 @moelian/contracts/public 的 *ParamsSchema 并调用 safeParse/parse 校验 route.params，禁止直接假设路由参数合法。',
  noDirectOrpcClient:
    "主站前端禁止直接构造 {{symbol}}；公开数据请使用 usePublicApi()（credentials: 'omit'），读者认证请使用 useUserApi()。",
  noAdHocViewportMediaQuery:
    '禁止在脚本中散落 width 类 matchMedia 断点监听；请统一使用 useDevice() 的响应式 isMobile（或纯 CSS @media）以保证 SSR 零水合冲突。',
  pageMustDefineRouteRules:
    '主站每个页面必须显式调用静态字面量 defineRouteRules(...)，并声明 L1 SWR（cache / swr）或 L2 CSR（ssr: false），禁止退回隐式全量动态 SSR。',
  noRequestHeadersInMainApp:
    '主站前端禁止调用 useRequestHeaders，防止重新引入 UA/Cookie 等请求头依赖破坏 L1 SWR 公共缓存一致性。',
  noUnboundedCookieInL1:
    '主站前端禁止在白名单持久化模块外调用 useCookie，防止 SSR 阶段隐式下发 Set-Cookie 导致 Nitro SWR 静默失效。',
};

const isAstNode = (value: unknown): value is Record<string, unknown> & { type: string } =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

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

const isStaticSerializableNode = (node: unknown): boolean => {
  if (!isAstNode(node)) {
    return false;
  }
  if (node.type === 'Literal') {
    return (
      node.value === null ||
      typeof node.value === 'string' ||
      typeof node.value === 'number' ||
      typeof node.value === 'boolean'
    );
  }
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    isAstNode(node.argument) &&
    node.argument.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return true;
  }
  if (node.type === 'ArrayExpression' && Array.isArray(node.elements)) {
    return node.elements.every(
      (element) =>
        isAstNode(element) && element.type !== 'SpreadElement' && isStaticSerializableNode(element),
    );
  }
  if (node.type === 'ObjectExpression' && Array.isArray(node.properties)) {
    return node.properties.every((prop) => {
      if (!isAstNode(prop) || prop.type !== 'Property' || !isAstNode(prop.key)) {
        return false;
      }
      const keyName = getStaticPropertyName(prop.key, Boolean(prop.computed));
      return keyName !== null && isStaticSerializableNode(prop.value);
    });
  }
  return false;
};

const isValidRouteRulesObject = (arg: unknown): boolean => {
  if (!isAstNode(arg) || arg.type !== 'ObjectExpression' || !Array.isArray(arg.properties)) {
    return false;
  }
  if (!isStaticSerializableNode(arg)) {
    return false;
  }
  let hasExplicitMode = false;
  for (const prop of arg.properties) {
    if (!isAstNode(prop) || prop.type !== 'Property' || !isAstNode(prop.key)) {
      return false;
    }
    const keyName = getStaticPropertyName(prop.key, Boolean(prop.computed));
    const value = prop.value;
    if (
      keyName === 'ssr' &&
      isAstNode(value) &&
      value.type === 'Literal' &&
      value.value === false
    ) {
      hasExplicitMode = true;
    } else if (
      keyName === 'cache' &&
      isAstNode(value) &&
      value.type === 'ObjectExpression' &&
      Array.isArray(value.properties) &&
      value.properties.length > 0
    ) {
      hasExplicitMode = true;
    } else if (
      keyName === 'swr' &&
      isAstNode(value) &&
      value.type === 'Literal' &&
      (value.value === true || (typeof value.value === 'number' && value.value > 0))
    ) {
      hasExplicitMode = true;
    }
  }
  return hasExplicitMode;
};

export const mainSsrSafety: OxlintRule = {
  meta: {
    docs: {
      description:
        'Enforce @moelian/main layered rendering rules, cacheability guards, error-boundary fidelity, and single-source viewport reactivity.',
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
    const isAllowedCookieFile = ALLOWED_COOKIE_FILES.has(relativePath);
    const isDeviceFile = relativePath === DEVICE_COMPOSABLE_FILE;

    const importedParamsSchemas = new Set<string>();
    let validatedParamsWithSchema = false;
    let hasValidRouteRules = false;
    let reportedRouteRulesError = false;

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

      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'useRequestHeaders') {
          context.report({
            node,
            messageId: 'noRequestHeadersInMainApp',
          });
        }

        if (
          !isAllowedCookieFile &&
          node.callee.type === 'Identifier' &&
          node.callee.name === 'useCookie'
        ) {
          context.report({
            node,
            messageId: 'noUnboundedCookieInL1',
          });
        }

        if (
          isPageFile &&
          node.callee.type === 'Identifier' &&
          node.callee.name === 'defineRouteRules'
        ) {
          if (node.arguments.length === 1 && isValidRouteRulesObject(node.arguments[0])) {
            hasValidRouteRules = true;
          } else {
            reportedRouteRulesError = true;
            context.report({
              node,
              messageId: 'pageMustDefineRouteRules',
            });
          }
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
        if (isPageFile && !hasValidRouteRules && !reportedRouteRulesError) {
          context.report({
            node,
            messageId: 'pageMustDefineRouteRules',
          });
        }
      },
    };
  },
};
