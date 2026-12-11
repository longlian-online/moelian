import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { OxlintRule } from './comment-utils.mts';

const ADMIN_SRC_FILE_RE = /(?:^|\/)apps\/admin\/src\/(.+)$/;
const VALID_HOOK_FILE_RE = /^hooks\/use[A-Z][A-Za-z0-9]*\.ts$/;
const FEATURE_HOOK_BASENAME_RE = /^use[A-Z][A-Za-z0-9]*\.ts$/;
const PASCAL_CASE_TSX_BASENAME_RE = /^[A-Z][A-Za-z0-9]*\.tsx$/;
const REACT_RUNTIME_MODULE_RE = /^react(?:-dom)?(?:\/|$)/;
const PAGE_VIEW_EXPORT_RE = /PageView(?:Props)?$/;
const HOOK_EXPORT_RE = /^use[A-Z][A-Za-z0-9]*$/;
const TEST_ONLY_RESET_RE = /ForTests$/;

const ORPC_FILE = 'lib/orpc/client.ts';
const ROUTER_FILE = 'app/router.tsx';
const GENERATED_ROUTE_TREE_FILE = 'routeTree.gen.ts';

const FORBIDDEN_ORPC_IMPORTS = new Set(['OpenAPILink', 'createORPCClient']);
const COMPOSITION_ROOT_ONLY_IMPORTS = new Set(['configureOrpcAuth', 'configureAuthRuntime']);
const FORBIDDEN_ROUTE_LOADER_METHODS = new Set(['ensureQueryData', 'fetchQuery', 'prefetchQuery']);

const MESSAGES = {
  hooksFileNaming:
    'apps/admin/src/hooks/ 仅存放跨业务域单一职责通用 Hook，文件必须命名为 useXxx.ts（禁止 .tsx 或大杂烩文件）。',
  noPageViewExport:
    '禁止导出仅服务单测的 {{symbol}}；请保留单一 *Page 出口并经 tests/router-test-helpers.tsx 直测真实路由组件。',
  compositionRootOnly:
    '{{symbol}} 仅允许在组合根 apps/admin/src/app/router.tsx 中调用，禁止在业务或工具模块散落装配。',
  noTestResetInProd: '生产源码 apps/admin/src/ 禁止导入测试复位函数 {{symbol}}。',
  noDirectOrpcClient:
    '管理端禁止绕过 @/lib/orpc/client 直接构造 {{symbol}}，请统一复用 orpc / orpcClient 以确保认证注入与 401 单飞续期生效。',
  noFeatureHookInTsx:
    '业务域视图文件（.tsx）禁止导出 React Hook {{symbol}}，请抽离至独立 useXxx.ts 保持逻辑与视图单向分离。',
  noJsxFreeTsx: '非路由 .tsx 文件必须包含 JSX 视图语法；纯逻辑、Hook 或样式常量请改用 .ts 后缀。',
  noTsImportTsxValue:
    '非视图 .ts 模块禁止运行期值导入 .tsx 视图（{{source}}）；请将共享契约或 Hook 抽离至 .ts，或仅保留编译期擦除的 import type。',
  noReactInPlainFeatureTs:
    '业务域纯逻辑文件（非 useXxx.ts）禁止运行期导入 {{source}}；请将 React Hook 抽离至独立 useXxx.ts 文件。',
  componentTsxFileNaming:
    '共享原语与业务域视图文件必须使用 PascalCase.tsx 命名（当前：{{filename}}）。',
  routeMustDeclareStaticData:
    '薄路由文件必须在 createFileRoute(...) 配置中声明 staticData（缺少：{{missing}}），保持 TanStack Router 为唯一拓扑真源。',
  routeStaticDataMustBePureScalar:
    '路由 staticData 位于同步路由树分块中，仅允许纯标量字面量与普通对象/数组，禁止引入 JSX、函数或外部变量以免破坏 autoCodeSplitting。',
  routeLoaderMustBeNonBlocking:
    '管理端路由 loader 禁止声明为 async 阻塞导航，请使用同步非阻塞 warmQuery(context.queryClient, ...) 以保留 1:1 骨架屏、View Transitions 与内联错态。',
  routeLoaderForbiddenMethod:
    '管理端路由 loader 禁止直接调用 {{method}}，请统一改用 @/lib/query-client 的非阻塞 warmQuery(...)。',
};

interface AstNode {
  type: string;
  [key: string]: unknown;
}

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string';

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

const findNonScalarNode = (node: AstNode): AstNode | null => {
  if (node.type === 'Literal') {
    return null;
  }
  if (node.type === 'TemplateLiteral') {
    const expressions = node.expressions;
    return Array.isArray(expressions) && expressions.length === 0 ? null : node;
  }
  if (node.type === 'UnaryExpression') {
    const operator = node.operator;
    const argument = node.argument;
    if (
      (operator === '-' || operator === '+') &&
      isAstNode(argument) &&
      argument.type === 'Literal'
    ) {
      return null;
    }
    return node;
  }
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') {
    return isAstNode(node.expression) ? findNonScalarNode(node.expression) : node;
  }
  if (node.type === 'ArrayExpression') {
    const elements = node.elements;
    if (!Array.isArray(elements)) {
      return node;
    }
    for (const element of elements) {
      if (!isAstNode(element) || element.type === 'SpreadElement') {
        return isAstNode(element) ? element : node;
      }
      const bad = findNonScalarNode(element);
      if (bad !== null) {
        return bad;
      }
    }
    return null;
  }
  if (node.type === 'ObjectExpression') {
    const properties = node.properties;
    if (!Array.isArray(properties)) {
      return node;
    }
    for (const prop of properties) {
      if (
        !isAstNode(prop) ||
        prop.type !== 'Property' ||
        prop.computed === true ||
        prop.method === true ||
        !isAstNode(prop.value)
      ) {
        return isAstNode(prop) ? prop : node;
      }
      const bad = findNonScalarNode(prop.value);
      if (bad !== null) {
        return bad;
      }
    }
    return null;
  }
  return node;
};

const collectForbiddenLoaderCalls = (
  root: AstNode,
  out: Array<{ node: AstNode; method: string }>,
): void => {
  const visit = (node: AstNode): void => {
    if (
      node.type === 'CallExpression' &&
      isAstNode(node.callee) &&
      node.callee.type === 'MemberExpression' &&
      isAstNode(node.callee.property)
    ) {
      const method = getStaticPropertyName(node.callee.property, node.callee.computed === true);
      if (method !== null && FORBIDDEN_ROUTE_LOADER_METHODS.has(method)) {
        out.push({ node: node.callee.property, method });
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') {
        continue;
      }
      if (isAstNode(value)) {
        visit(value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (isAstNode(item)) {
            visit(item);
          }
        }
      }
    }
  };

  visit(root);
};

const resolvesToTsxModule = (
  currentFilePath: string,
  adminSrcRoot: string,
  specifier: string,
): boolean => {
  if (specifier.endsWith('.tsx')) {
    return true;
  }
  let targetBase: string | null = null;
  if (specifier.startsWith('@/')) {
    targetBase = resolve(adminSrcRoot, specifier.slice(2));
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    targetBase = resolve(dirname(currentFilePath), specifier);
  }
  if (targetBase === null) {
    return false;
  }
  return !existsSync(`${targetBase}.ts`) && existsSync(`${targetBase}.tsx`);
};

export const adminArchitecture: OxlintRule = {
  meta: {
    docs: {
      description:
        'Enforce @moelian/admin architectural invariants: hooks naming, composition root exclusivity, single *Page exports, pure scalar route staticData, and non-blocking warmQuery route loaders.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const normalized = context.filename.replaceAll('\\', '/');
    const match = ADMIN_SRC_FILE_RE.exec(normalized);
    if (!match?.[1]) {
      return {};
    }

    const relativePath = match[1];
    if (relativePath === GENERATED_ROUTE_TREE_FILE) {
      return {};
    }

    const adminSrcRoot = normalized.slice(0, normalized.length - relativePath.length);
    const basename = relativePath.slice(relativePath.lastIndexOf('/') + 1);
    const isHooksFile = relativePath.startsWith('hooks/');
    const isComponentFile = relativePath.startsWith('components/');
    const isFeatureFile = relativePath.startsWith('features/');
    const isFeatureTsxFile = isFeatureFile && relativePath.endsWith('.tsx');
    const isPlainTsFile = relativePath.endsWith('.ts') && !relativePath.endsWith('.d.ts');
    const isPlainFeatureTsFile =
      isFeatureFile && isPlainTsFile && !FEATURE_HOOK_BASENAME_RE.test(basename);
    const isTsxFile = relativePath.endsWith('.tsx');
    const requiresPascalCaseTsx = isTsxFile && (isComponentFile || isFeatureFile);
    const isRouteFile = relativePath.startsWith('routes/');
    const isAuthenticatedLeafRoute = relativePath.startsWith('routes/_authenticated/');
    const isLoginRoute = relativePath === 'routes/login.tsx';
    const isOrpcFile = relativePath === ORPC_FILE;
    const isRouterFile = relativePath === ROUTER_FILE;
    const requiresJsx = isTsxFile && !isHooksFile && !isRouteFile && !isRouterFile;
    let hasJsx = false;

    const reportFeatureExport = (
      targetNode: NonNullable<Parameters<typeof context.report>[0]['node']>,
      name: string,
      isValueExport: boolean,
    ): void => {
      if (PAGE_VIEW_EXPORT_RE.test(name)) {
        context.report({
          node: targetNode,
          messageId: 'noPageViewExport',
          data: { symbol: name },
        });
      }
      if (isValueExport && isFeatureTsxFile && HOOK_EXPORT_RE.test(name)) {
        context.report({
          node: targetNode,
          messageId: 'noFeatureHookInTsx',
          data: { symbol: name },
        });
      }
    };

    return {
      Program(node) {
        if (isHooksFile && !VALID_HOOK_FILE_RE.test(relativePath)) {
          context.report({
            node,
            messageId: 'hooksFileNaming',
          });
        }
        if (requiresPascalCaseTsx && !PASCAL_CASE_TSX_BASENAME_RE.test(basename)) {
          context.report({
            node,
            messageId: 'componentTsxFileNaming',
            data: { filename: basename },
          });
        }
      },

      JSXElement() {
        hasJsx = true;
      },

      JSXFragment() {
        hasJsx = true;
      },

      'Program:exit'(node) {
        if (requiresJsx && !hasJsx) {
          context.report({
            node,
            messageId: 'noJsxFreeTsx',
          });
        }
      },

      ImportDeclaration(node) {
        if (node.importKind === 'type') {
          return;
        }
        const hasValueImport =
          node.specifiers.length === 0 ||
          node.specifiers.some(
            (specifier) => specifier.type !== 'ImportSpecifier' || specifier.importKind !== 'type',
          );
        if (
          isPlainFeatureTsFile &&
          hasValueImport &&
          REACT_RUNTIME_MODULE_RE.test(node.source.value)
        ) {
          context.report({
            node: node.source,
            messageId: 'noReactInPlainFeatureTs',
            data: { source: node.source.value },
          });
        }

        if (
          isPlainTsFile &&
          hasValueImport &&
          resolvesToTsxModule(normalized, adminSrcRoot, node.source.value)
        ) {
          context.report({
            node: node.source,
            messageId: 'noTsImportTsxValue',
            data: { source: node.source.value },
          });
        }

        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportSpecifier' || specifier.importKind === 'type') {
            continue;
          }
          const importedName =
            specifier.imported.type === 'Identifier'
              ? specifier.imported.name
              : specifier.imported.value;

          if (!isOrpcFile && FORBIDDEN_ORPC_IMPORTS.has(importedName)) {
            context.report({
              node: specifier,
              messageId: 'noDirectOrpcClient',
              data: { symbol: importedName },
            });
          }

          if (!isRouterFile && COMPOSITION_ROOT_ONLY_IMPORTS.has(importedName)) {
            context.report({
              node: specifier,
              messageId: 'compositionRootOnly',
              data: { symbol: importedName },
            });
          }

          if (TEST_ONLY_RESET_RE.test(importedName)) {
            context.report({
              node: specifier,
              messageId: 'noTestResetInProd',
              data: { symbol: importedName },
            });
          }
        }
      },

      ExportNamedDeclaration(node) {
        if (!isFeatureFile) {
          return;
        }

        const isDeclarationTypeOnly = node.exportKind === 'type';
        const declaration = node.declaration;
        if (declaration !== null) {
          if (declaration.type === 'VariableDeclaration') {
            for (const declarator of declaration.declarations) {
              if (declarator.id.type === 'Identifier') {
                reportFeatureExport(declarator.id, declarator.id.name, !isDeclarationTypeOnly);
              }
            }
          } else if (declaration.type === 'FunctionDeclaration' && declaration.id !== null) {
            reportFeatureExport(declaration.id, declaration.id.name, !isDeclarationTypeOnly);
          } else if (
            declaration.type === 'TSInterfaceDeclaration' ||
            declaration.type === 'TSTypeAliasDeclaration'
          ) {
            reportFeatureExport(declaration.id, declaration.id.name, false);
          }
        }

        for (const specifier of node.specifiers) {
          const exportedName =
            specifier.exported.type === 'Identifier'
              ? specifier.exported.name
              : specifier.exported.value;
          const isValueSpecifier = !isDeclarationTypeOnly && specifier.exportKind !== 'type';
          reportFeatureExport(specifier, exportedName, isValueSpecifier);
        }
      },

      CallExpression(node) {
        if (
          !isRouteFile ||
          node.callee.type !== 'CallExpression' ||
          node.callee.callee.type !== 'Identifier' ||
          node.callee.callee.name !== 'createFileRoute'
        ) {
          return;
        }
        const routeOptions = node.arguments[0];
        if (routeOptions?.type !== 'ObjectExpression') {
          return;
        }

        let staticDataProp: (typeof routeOptions.properties)[number] | undefined;
        let loaderProp: (typeof routeOptions.properties)[number] | undefined;

        for (const prop of routeOptions.properties) {
          if (prop.type !== 'Property') {
            continue;
          }
          const keyName = getStaticPropertyName(prop.key, prop.computed);
          if (keyName === 'staticData') {
            staticDataProp = prop;
          } else if (keyName === 'loader') {
            loaderProp = prop;
          }
        }

        if (isAuthenticatedLeafRoute || isLoginRoute) {
          const requiredKeys = isAuthenticatedLeafRoute
            ? ['title', 'navPath', 'transition']
            : ['transition'];
          if (staticDataProp?.type !== 'Property') {
            context.report({
              node: routeOptions,
              messageId: 'routeMustDeclareStaticData',
              data: { missing: requiredKeys.join(', ') },
            });
          } else if (staticDataProp.value.type === 'ObjectExpression') {
            const declaredKeys = new Set<string>();
            for (const prop of staticDataProp.value.properties) {
              if (prop.type !== 'Property') {
                continue;
              }
              const keyName = getStaticPropertyName(prop.key, prop.computed);
              if (keyName !== null) {
                declaredKeys.add(keyName);
              }
            }
            const missingKeys = requiredKeys.filter((key) => !declaredKeys.has(key));
            if (missingKeys.length > 0) {
              context.report({
                node: staticDataProp,
                messageId: 'routeMustDeclareStaticData',
                data: { missing: missingKeys.join(', ') },
              });
            }
          }
        }

        if (staticDataProp?.type === 'Property' && isAstNode(staticDataProp.value)) {
          const nonScalarNode = findNonScalarNode(staticDataProp.value);
          if (nonScalarNode !== null) {
            context.report({
              node: staticDataProp.value,
              messageId: 'routeStaticDataMustBePureScalar',
            });
          }
        }

        if (loaderProp?.type === 'Property') {
          const loaderFn = loaderProp.value;
          if (
            (loaderFn.type === 'ArrowFunctionExpression' ||
              loaderFn.type === 'FunctionExpression') &&
            loaderFn.async
          ) {
            context.report({
              node: loaderProp,
              messageId: 'routeLoaderMustBeNonBlocking',
            });
          }
          if (
            (loaderFn.type === 'ArrowFunctionExpression' ||
              loaderFn.type === 'FunctionExpression') &&
            isAstNode(loaderFn.body)
          ) {
            const forbiddenCalls: Array<{ node: AstNode; method: string }> = [];
            collectForbiddenLoaderCalls(loaderFn.body, forbiddenCalls);
            for (const call of forbiddenCalls) {
              context.report({
                node: loaderProp,
                messageId: 'routeLoaderForbiddenMethod',
                data: { method: call.method },
              });
            }
          }
        }
      },
    };
  },
};
