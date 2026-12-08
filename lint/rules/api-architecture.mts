import { posix } from 'node:path';

import type { OxlintRule } from './comment-utils.mts';

const API_FILE_RE = /(?:^|\/)(apps\/api\/(src|tests)\/(.+))$/;
const SRC_MODULE_RE = /^modules\/([^/]+)\/(.+)$/;
const SRC_JOB_RE = /^jobs\/([^/]+)\/(.+)$/;
const SRC_INFRA_RE = /^infra\/([^/]+)\/(.+)$/;
const LAYER_TARGET_RE = /^apps\/api\/src\/(infra|jobs|modules)\/(.+)$/;
const MODULE_TARGET_RE = /^apps\/api\/src\/modules\/([^/]+)\/(.+)$/;
const API_SUBPATH_RE = /^#(infra|jobs|modules)\/(.+)$/;

const PUBLIC_MODULE_TARGET_RE = /^[^/]+\.(?:module|service)(?:\.ts)?$/;
const CONTROLLER_FILE_RE = /\.controller\.ts$/;
const MAPPER_FILE_RE = /\.mapper\.ts$/;
const REPOSITORY_FILE_RE = /\.repository\.ts$/;
const PURE_SLOT_FILE_RE = /\.(?:constants|helper)\.ts$/;
const CONTROLLER_FORBIDDEN_INTERNAL_RE = /\.(?:repository|mapper)(?:\.ts)?$/;
const REPOSITORY_FORBIDDEN_UPPER_RE = /\.(?:controller|service|mapper)(?:\.ts)?$/;

const RAW_HTTP_METHOD_DECORATORS = new Set([
  'Get',
  'Post',
  'Put',
  'Patch',
  'Delete',
  'Head',
  'Options',
  'All',
]);

const MESSAGES = {
  crossModuleEncapsulation:
    '跨模块导入仅允许引用目标模块的 *.module.ts 或 *.service.ts，禁止穿透导入内部实现（{{target}}）。',
  controllerNoCrossModule: '业务 Controller 禁止跨模块导入（{{target}}），请仅注入本模块 Service。',
  controllerNoInternalLayer:
    '业务 Controller 禁止直接导入本模块 Repository 或 Mapper（{{target}}），请经由 Service 编排。',
  repositoryNoCrossModule: 'Repository 禁止跨模块导入（{{target}}），跨模块编排请收口到 Service。',
  repositoryNoUpperLayer:
    'Repository 禁止反向导入本模块 Controller、Service 或 Mapper（{{target}}）。',
  preferSubpathImport:
    '跨目录导入分层模块请使用 subpath imports（{{expected}}），禁止使用相对路径（{{target}}）。',
  preferSiblingRelativeImport:
    '同目录模块导入请使用相对路径（{{expected}}），禁止使用 subpath 别名或父级绕回（{{target}}）。',
  noProcessEnv: '业务模块与后台任务层禁止直接访问 process.env，请注入 AppConfigService。',
  noGlobalModule: '业务模块与后台任务模块禁止使用 @Global()，跨模块依赖必须显式 imports。',
  controllerMustUseOrpc:
    '业务 Controller 禁止使用 @{{decorator}} 裸路由装饰器，请使用 oRPC @Implement(...)。',
  noInjectableInPureSlot:
    '*.constants.ts 与 *.helper.ts 仅承载无状态常量或纯函数，禁止使用 @Injectable()。',
};

type FileScope =
  | {
      readonly layer: 'modules';
      readonly domain: string;
      readonly file: string;
      readonly virtualDir: string;
    }
  | {
      readonly layer: 'jobs';
      readonly job: string;
      readonly file: string;
      readonly virtualDir: string;
    }
  | {
      readonly layer: 'infra';
      readonly cap: string;
      readonly file: string;
      readonly virtualDir: string;
    }
  | {
      readonly layer: 'root' | 'tests';
      readonly file: string;
      readonly virtualDir: string;
    };

const parseFileScope = (filename: string): FileScope | null => {
  const normalized = filename.replaceAll('\\', '/');
  const apiMatch = API_FILE_RE.exec(normalized);
  if (!apiMatch) {
    return null;
  }

  const virtualPath = apiMatch[1];
  const section = apiMatch[2];
  const rest = apiMatch[3];
  if (!virtualPath || !section || !rest) {
    return null;
  }

  const virtualDir = posix.dirname(virtualPath);
  if (section === 'tests') {
    return { layer: 'tests', file: rest, virtualDir };
  }

  const moduleMatch = SRC_MODULE_RE.exec(rest);
  if (moduleMatch?.[1] && moduleMatch[2]) {
    return { layer: 'modules', domain: moduleMatch[1], file: moduleMatch[2], virtualDir };
  }

  const jobMatch = SRC_JOB_RE.exec(rest);
  if (jobMatch?.[1] && jobMatch[2]) {
    return { layer: 'jobs', job: jobMatch[1], file: jobMatch[2], virtualDir };
  }

  const infraMatch = SRC_INFRA_RE.exec(rest);
  if (infraMatch?.[1] && infraMatch[2]) {
    return { layer: 'infra', cap: infraMatch[1], file: infraMatch[2], virtualDir };
  }

  return { layer: 'root', file: rest, virtualDir };
};

interface ResolvedApiSpecifier {
  readonly kind: 'relative' | 'subpath';
  readonly resolved: string;
}

const resolveApiSpecifier = (
  virtualDir: string,
  specifier: string,
): ResolvedApiSpecifier | null => {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return {
      kind: 'relative',
      resolved: posix.normalize(posix.join(virtualDir, specifier)),
    };
  }
  const subpathMatch = API_SUBPATH_RE.exec(specifier);
  if (subpathMatch) {
    const layer = subpathMatch[1];
    const rest = subpathMatch[2];
    if (layer && rest) {
      return {
        kind: 'subpath',
        resolved: posix.normalize(`apps/api/src/${layer}/${rest}`),
      };
    }
  }
  return null;
};

type RuleVisitor = ReturnType<NonNullable<OxlintRule['create']>>;
type DecoratorExpression = Parameters<NonNullable<RuleVisitor['Decorator']>>[0]['expression'];

const getDecoratorName = (expr: DecoratorExpression): string | null => {
  if (expr.type === 'Identifier') {
    return expr.name;
  }
  if (expr.type === 'CallExpression') {
    if (expr.callee.type === 'Identifier') {
      return expr.callee.name;
    }
    if (expr.callee.type === 'MemberExpression' && expr.callee.property.type === 'Identifier') {
      return expr.callee.property.name;
    }
  }
  if (expr.type === 'MemberExpression' && expr.property.type === 'Identifier') {
    return expr.property.name;
  }
  return null;
};

export const apiArchitecture: OxlintRule = {
  meta: {
    docs: {
      description:
        'Enforce apps/api module encapsulation, intra-module layering, canonical subpath imports, and single-entry conventions.',
    },
    messages: MESSAGES,
    schema: [],
    type: 'problem',
  },
  create(context) {
    const scope = parseFileScope(context.filename);
    if (!scope) {
      return {};
    }

    const isStrictLayer = scope.layer === 'modules' || scope.layer === 'jobs';
    const isController = scope.layer === 'modules' && CONTROLLER_FILE_RE.test(scope.file);
    const isMapper = scope.layer === 'modules' && MAPPER_FILE_RE.test(scope.file);
    const isRepository = scope.layer === 'modules' && REPOSITORY_FILE_RE.test(scope.file);
    const isPureSlot = scope.layer === 'modules' && PURE_SLOT_FILE_RE.test(scope.file);

    const checkApiSpecifier = (
      sourceNode: NonNullable<Parameters<typeof context.report>[0]['node']>,
      specifier: string,
    ): void => {
      const parsed = resolveApiSpecifier(scope.virtualDir, specifier);
      if (!parsed) {
        return;
      }

      const { kind, resolved } = parsed;

      if (isStrictLayer) {
        const targetMatch = MODULE_TARGET_RE.exec(resolved);
        const targetDomain = targetMatch?.[1];
        const targetRest = targetMatch?.[2];
        if (targetDomain && targetRest) {
          if (scope.layer === 'jobs') {
            if (!PUBLIC_MODULE_TARGET_RE.test(targetRest)) {
              context.report({
                node: sourceNode,
                messageId: 'crossModuleEncapsulation',
                data: { target: specifier },
              });
              return;
            }
          } else if (targetDomain !== scope.domain) {
            if (isController) {
              context.report({
                node: sourceNode,
                messageId: 'controllerNoCrossModule',
                data: { target: specifier },
              });
              return;
            }
            if (isRepository) {
              context.report({
                node: sourceNode,
                messageId: 'repositoryNoCrossModule',
                data: { target: specifier },
              });
              return;
            }
            if (!PUBLIC_MODULE_TARGET_RE.test(targetRest)) {
              context.report({
                node: sourceNode,
                messageId: 'crossModuleEncapsulation',
                data: { target: specifier },
              });
              return;
            }
          } else {
            if (isController && CONTROLLER_FORBIDDEN_INTERNAL_RE.test(targetRest)) {
              context.report({
                node: sourceNode,
                messageId: 'controllerNoInternalLayer',
                data: { target: specifier },
              });
              return;
            }
            if (isRepository && REPOSITORY_FORBIDDEN_UPPER_RE.test(targetRest)) {
              context.report({
                node: sourceNode,
                messageId: 'repositoryNoUpperLayer',
                data: { target: specifier },
              });
              return;
            }
          }
        }
      }

      const layerMatch = LAYER_TARGET_RE.exec(resolved);
      const targetLayer = layerMatch?.[1];
      const targetRest = layerMatch?.[2];
      if (!targetLayer || !targetRest) {
        return;
      }

      // 越层或禁入目标由 boundaries.mts 统一拦截，避免对非法导入发出误导性改写提示。
      const isForbiddenLayerDirection =
        (scope.layer === 'infra' && (targetLayer === 'modules' || targetLayer === 'jobs')) ||
        (scope.layer === 'modules' && targetLayer === 'jobs') ||
        ((isController || isMapper || scope.layer === 'jobs') &&
          targetLayer === 'infra' &&
          (targetRest.startsWith('db/') || targetRest.startsWith('storage/')));
      if (isForbiddenLayerDirection) {
        return;
      }

      const sameDir = posix.dirname(resolved) === scope.virtualDir;
      if (kind === 'relative' && !sameDir) {
        context.report({
          node: sourceNode,
          messageId: 'preferSubpathImport',
          data: {
            expected: `#${targetLayer}/${targetRest}`,
            target: specifier,
          },
        });
        return;
      }

      if (sameDir && (kind === 'subpath' || specifier.startsWith('../'))) {
        context.report({
          node: sourceNode,
          messageId: 'preferSiblingRelativeImport',
          data: {
            expected: `./${posix.basename(resolved)}`,
            target: specifier,
          },
        });
      }
    };

    const importVisitors: RuleVisitor = {
      ImportDeclaration(node) {
        checkApiSpecifier(node.source, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          checkApiSpecifier(node.source, node.source.value);
        }
      },
      ExportAllDeclaration(node) {
        checkApiSpecifier(node.source, node.source.value);
      },
    };

    if (!isStrictLayer) {
      return importVisitors;
    }

    return {
      ...importVisitors,
      Decorator(node) {
        const name = getDecoratorName(node.expression);
        if (!name) return;

        if (name === 'Global') {
          context.report({ node, messageId: 'noGlobalModule' });
          return;
        }

        if (isController && RAW_HTTP_METHOD_DECORATORS.has(name)) {
          context.report({
            node,
            messageId: 'controllerMustUseOrpc',
            data: { decorator: name },
          });
          return;
        }

        if (isPureSlot && name === 'Injectable') {
          context.report({ node, messageId: 'noInjectableInPureSlot' });
        }
      },
      MemberExpression(node) {
        if (node.object.type !== 'Identifier' || node.object.name !== 'process') {
          return;
        }
        const isEnvProp =
          (!node.computed && node.property.type === 'Identifier' && node.property.name === 'env') ||
          (node.computed && node.property.type === 'Literal' && node.property.value === 'env');
        if (isEnvProp) {
          context.report({ node, messageId: 'noProcessEnv' });
        }
      },
    };
  },
};
