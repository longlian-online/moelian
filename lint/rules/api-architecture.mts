import { posix } from 'node:path';

import type { OxlintRule } from './comment-utils.mts';

const MODULE_PATH_RE = /(?:^|\/)apps\/api\/src\/modules\/([^/]+)\/(.+)$/;
const JOB_PATH_RE = /(?:^|\/)apps\/api\/src\/jobs\/([^/]+)\/(.+)$/;
const MODULE_TARGET_RE = /^apps\/api\/src\/modules\/([^/]+)\/(.+)$/;

const PUBLIC_MODULE_TARGET_RE = /^[^/]+\.(?:module|service)(?:\.ts)?$/;
const CONTROLLER_FILE_RE = /\.controller\.ts$/;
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
    };

const parseFileScope = (filename: string): FileScope | null => {
  const normalized = filename.replaceAll('\\', '/');
  const moduleMatch = MODULE_PATH_RE.exec(normalized);
  if (moduleMatch) {
    const domain = moduleMatch[1];
    const file = moduleMatch[2];
    if (domain && file) {
      return {
        layer: 'modules',
        domain,
        file,
        virtualDir: posix.dirname(`apps/api/src/modules/${domain}/${file}`),
      };
    }
  }

  const jobMatch = JOB_PATH_RE.exec(normalized);
  if (jobMatch) {
    const job = jobMatch[1];
    const file = jobMatch[2];
    if (job && file) {
      return {
        layer: 'jobs',
        job,
        file,
        virtualDir: posix.dirname(`apps/api/src/jobs/${job}/${file}`),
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
        'Enforce apps/api module encapsulation, intra-module layering, and single-entry conventions.',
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

    const isController = scope.layer === 'modules' && CONTROLLER_FILE_RE.test(scope.file);
    const isRepository = scope.layer === 'modules' && REPOSITORY_FILE_RE.test(scope.file);
    const isPureSlot = scope.layer === 'modules' && PURE_SLOT_FILE_RE.test(scope.file);

    const checkRelativeSpecifier = (
      sourceNode: NonNullable<Parameters<typeof context.report>[0]['node']>,
      specifier: string,
    ): void => {
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
        return;
      }

      const resolved = posix.normalize(posix.join(scope.virtualDir, specifier));
      const targetMatch = MODULE_TARGET_RE.exec(resolved);
      if (!targetMatch) {
        return;
      }

      const targetDomain = targetMatch[1];
      const targetRest = targetMatch[2];
      if (!targetDomain || !targetRest) {
        return;
      }

      if (scope.layer === 'jobs') {
        if (!PUBLIC_MODULE_TARGET_RE.test(targetRest)) {
          context.report({
            node: sourceNode,
            messageId: 'crossModuleEncapsulation',
            data: { target: specifier },
          });
        }
        return;
      }

      if (targetDomain !== scope.domain) {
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
        }
        return;
      }

      if (isController && CONTROLLER_FORBIDDEN_INTERNAL_RE.test(targetRest)) {
        context.report({
          node: sourceNode,
          messageId: 'controllerNoInternalLayer',
          data: { target: specifier },
        });
      }

      if (isRepository && REPOSITORY_FORBIDDEN_UPPER_RE.test(targetRest)) {
        context.report({
          node: sourceNode,
          messageId: 'repositoryNoUpperLayer',
          data: { target: specifier },
        });
      }
    };

    return {
      ImportDeclaration(node) {
        checkRelativeSpecifier(node.source, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          checkRelativeSpecifier(node.source, node.source.value);
        }
      },
      ExportAllDeclaration(node) {
        checkRelativeSpecifier(node.source, node.source.value);
      },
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
