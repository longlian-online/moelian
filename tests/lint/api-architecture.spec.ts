import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, posix, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const API_SRC = resolve(REPO_ROOT, 'apps/api/src');
const API_UNIT_TESTS = resolve(REPO_ROOT, 'apps/api/tests/unit');
const CONTRACTS_SRC = resolve(REPO_ROOT, 'packages/contracts/src');
const PRISMA_CONTRACT_JSON_PATH = resolve(
  REPO_ROOT,
  'packages/db/src/generated/prisma8/contract.json',
);

const PROBE_FILE_RE = /^__.*_probe_/;
const KEBAB_SUB_DIR_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SERVICE_SLOT_RE = /^[a-z0-9-]+\.service\.ts$/;
const HELPER_SLOT_RE = /^[a-z0-9-]+\.helper\.ts$/;
const CONSTANTS_SLOT_RE = /^[a-z0-9-]+\.constants\.ts$/;
const JOB_SLOT_RE = /^[a-z0-9-]+\.job\.ts$/;
const FORBIDDEN_TECHNICAL_SUB_DIRS = new Set([
  'services',
  'helpers',
  'constants',
  'controllers',
  'repositories',
  'mappers',
  'modules',
]);
const SCHEDULER_FILE_RE = /^jobs\/[^/]+\/[^/]+\.scheduler\.ts$/;
const MODULE_REL_RE = /^modules\/([^/]+)\//;
const API_SUBPATH_RE = /^#(infra|jobs|modules)\/(.+)$/;

const isIgnoredEntry = (name: string): boolean => PROBE_FILE_RE.test(name);

const isRecordObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isRuntimeProcedure = (value: unknown): boolean => isRecordObject(value) && '~orpc' in value;

const listDirEntries = (dir: string) =>
  readdirSync(dir, { withFileTypes: true }).filter((entry) => !isIgnoredEntry(entry.name));

const walkTsFiles = (dir: string): Array<string> => {
  const files: Array<string> = [];
  for (const entry of listDirEntries(dir)) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files.toSorted();
};

const parseSourceFile = (filePath: string): ts.SourceFile =>
  ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

const getDecoratorIdentifierName = (decorator: ts.Decorator): string | null => {
  const expr = decorator.expression;
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    return expr.expression.text;
  }
  return null;
};

const isImplementDecorator = (
  decorator: ts.Decorator,
  localNames: Set<string>,
  namespaceNames: Set<string>,
): boolean => {
  const target = ts.isCallExpression(decorator.expression)
    ? decorator.expression.expression
    : decorator.expression;
  if (ts.isIdentifier(target)) {
    return localNames.has(target.text);
  }
  if (
    ts.isPropertyAccessExpression(target) &&
    ts.isIdentifier(target.expression) &&
    namespaceNames.has(target.expression.text) &&
    target.name.text === 'Implement'
  ) {
    return true;
  }
  return false;
};

const getPropertyNameText = (name: ts.PropertyName): string | null => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }
  return null;
};

const getModuleSpecifiers = (sourceFile: ts.SourceFile): Array<string> => {
  const specifiers: Array<string> = [];
  for (const stmt of sourceFile.statements) {
    if (
      (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      specifiers.push(stmt.moduleSpecifier.text);
    }
  }
  return specifiers;
};

const resolveApiLocalSpecifier = (relDir: string, specifier: string): string | null => {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return posix.normalize(posix.join(relDir, specifier));
  }
  const subpathMatch = API_SUBPATH_RE.exec(specifier);
  if (subpathMatch) {
    const layer = subpathMatch[1];
    const rest = subpathMatch[2];
    if (layer && rest) {
      return posix.normalize(`${layer}/${rest}`);
    }
  }
  return null;
};

const countGraphEdges = (graph: Map<string, Set<string>>): number =>
  [...graph.values()].reduce((total, targets) => total + targets.size, 0);

const detectGraphCycles = (graph: Map<string, Set<string>>): Array<string> => {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: Array<string> = [];
  const cycles: Array<string> = [];

  const dfs = (node: string): void => {
    state.set(node, 1);
    stack.push(node);

    for (const next of graph.get(node) ?? []) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const start = stack.indexOf(next);
        cycles.push([...stack.slice(start), next].join(' -> '));
      } else if (nextState === 0) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, 2);
  };

  for (const node of [...graph.keys()].toSorted()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }

  return cycles;
};

const loadRuntimeContractCatalog = async () => {
  const contractEntryUrl = pathToFileURL(resolve(CONTRACTS_SRC, 'index.ts')).href;
  const rawModule: unknown = await import(contractEntryUrl);
  if (!isRecordObject(rawModule) || !isRecordObject(rawModule.contract)) {
    throw new Error('packages/contracts/src/index.ts 缺少有效的 contract 运行时导出');
  }

  const procedures = new Set<string>();
  const objectToPrefix = new WeakMap<object, string>();

  const walk = (node: unknown, segments: Array<string>): void => {
    if (!isRecordObject(node)) return;
    const joined = segments.join('.');
    objectToPrefix.set(node, joined);

    if (isRuntimeProcedure(node)) {
      if (segments.length > 0) {
        procedures.add(joined);
      }
      return;
    }

    for (const [key, child] of Object.entries(node)) {
      walk(child, [...segments, key]);
    }
  };

  walk(rawModule.contract, []);

  const symbolPrefixMap = new Map<string, string>();
  for (const [exportName, value] of Object.entries(rawModule)) {
    if (isRecordObject(value)) {
      const prefix = objectToPrefix.get(value);
      if (prefix !== undefined) {
        symbolPrefixMap.set(exportName, prefix);
      }
    }
  }

  return { procedures, symbolPrefixMap };
};

const flattenPropertyAccess = (expr: ts.Expression): Array<string> | null => {
  if (ts.isIdentifier(expr)) {
    return [expr.text];
  }
  if (ts.isPropertyAccessExpression(expr)) {
    const left = flattenPropertyAccess(expr.expression);
    if (!left) return null;
    return [...left, expr.name.text];
  }
  return null;
};

const TABLE_WRITE_OWNERS: Record<string, Array<string>> = {
  Admin: ['admins'],
  AdminRefreshSession: ['sessions'],
  AppConfig: ['app-configs'],
  User: ['users'],
  UserReadingHistory: ['user-shelf'],
  UserSession: ['sessions'],
  UserShelfItem: ['user-shelf'],
  Work: ['works'],
  Tag: ['tags'],
  WorkTag: ['tags', 'works'],
  Chapter: ['chapters'],
  Resource: ['resources'],
  MangaResourceMeta: ['resources'],
  AnalyticsEvent: ['analytics'],
  AnalyticsKeywordMetric: ['analytics'],
  AnalyticsWorkMetric: ['analytics'],
  WorkHourlyMetric: ['analytics'],
  Feedback: ['feedbacks'],
  ReaderClassificationSubmission: ['reader-classifications'],
  ReaderClassificationSubmissionTag: ['reader-classifications'],
  RecommendationExclusion: ['recommendations'],
  RecommendationHourlyMetric: ['recommendations'],
};

const PRISMA_ORM_WRITE_METHODS = new Set([
  'create',
  'createAll',
  'createAndCount',
  'upsert',
  'updateFirst',
  'updateAll',
  'updateAndCount',
  'deleteFirst',
  'deleteAll',
  'deleteAndCount',
]);

const PRISMA_SQL_WRITE_METHODS = new Set(['insert', 'update', 'delete']);

const extractPrismaModelWriteTarget = (
  expr: ts.Expression,
): { surface: 'orm' | 'sql'; model: string } | null => {
  let current: ts.Expression = expr;
  for (;;) {
    if (ts.isCallExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    if (!ts.isPropertyAccessExpression(current)) {
      return null;
    }
    const candidateModel = current.name.text;
    const nsAccess = current.expression;
    if (
      ts.isPropertyAccessExpression(nsAccess) &&
      nsAccess.name.text === 'public' &&
      ts.isPropertyAccessExpression(nsAccess.expression)
    ) {
      const surface = nsAccess.expression.name.text;
      if ((surface === 'orm' || surface === 'sql') && candidateModel in TABLE_WRITE_OWNERS) {
        return { surface, model: candidateModel };
      }
    }
    current = current.expression;
  }
};

const buildLayerGraph = (layer: 'infra' | 'modules') => {
  const layerRoot = resolve(API_SRC, layer);
  const graph = new Map<string, Set<string>>();
  const targetRe = new RegExp(`^${layer}/([^/]+)/`);

  for (const dirEntry of listDirEntries(layerRoot)) {
    if (!dirEntry.isDirectory()) continue;
    const unit = dirEntry.name;
    const edges = new Set<string>();
    graph.set(unit, edges);

    for (const filePath of walkTsFiles(resolve(layerRoot, unit))) {
      const sourceFile = parseSourceFile(filePath);
      const relDir = posix.dirname(relative(API_SRC, filePath).replaceAll('\\', '/'));
      for (const specifier of getModuleSpecifiers(sourceFile)) {
        const resolved = resolveApiLocalSpecifier(relDir, specifier);
        if (!resolved) continue;
        const match = targetRe.exec(resolved);
        const targetUnit = match?.[1];
        if (targetUnit && targetUnit !== unit) {
          edges.add(targetUnit);
        }
      }
    }
  }

  return graph;
};

const collectBusinessModulesLayoutViolations = (modulesRoot: string): Array<string> => {
  const violations: Array<string> = [];

  for (const domainEntry of listDirEntries(modulesRoot)) {
    if (!domainEntry.isDirectory()) {
      violations.push(`src/modules 顶层禁止散落文件: ${domainEntry.name}`);
      continue;
    }
    const domain = domainEntry.name;
    const domainDir = resolve(modulesRoot, domain);
    const entries = listDirEntries(domainDir);
    const allowedExact = new Set([
      `${domain}.module.ts`,
      `${domain}.controller.ts`,
      `public-${domain}.controller.ts`,
      `user-${domain}.controller.ts`,
      `admin-${domain}.controller.ts`,
      `${domain}.mapper.ts`,
      `${domain}.repository.ts`,
      `${domain}.constants.ts`,
    ]);
    let hasModuleFile = false;

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const subDir = entry.name;
        if (!KEBAB_SUB_DIR_RE.test(subDir)) {
          violations.push(`modules/${domain}/${subDir} 子目录命名必须使用 kebab-case`);
          continue;
        }
        if (FORBIDDEN_TECHNICAL_SUB_DIRS.has(subDir)) {
          violations.push(
            `modules/${domain}/${subDir} 禁止按技术分层词命名子目录，请按业务子概念命名或保持顶层扁平`,
          );
          continue;
        }
        const subEntries = listDirEntries(resolve(domainDir, subDir));
        if (subEntries.length === 0) {
          violations.push(`modules/${domain}/${subDir} 禁止保留空子目录`);
          continue;
        }
        for (const subEntry of subEntries) {
          if (subEntry.isDirectory()) {
            violations.push(
              `modules/${domain}/${subDir} 禁止超过 1 层的嵌套子目录: ${subEntry.name}`,
            );
            continue;
          }
          const matchesSubDirSlot =
            SERVICE_SLOT_RE.test(subEntry.name) ||
            HELPER_SLOT_RE.test(subEntry.name) ||
            CONSTANTS_SLOT_RE.test(subEntry.name);
          if (!matchesSubDirSlot) {
            violations.push(
              `modules/${domain}/${subDir}/${subEntry.name} 不符合模块私有子目录文件槽位白名单`,
            );
          }
        }
        continue;
      }

      if (entry.name === `${domain}.module.ts`) {
        hasModuleFile = true;
      }
      const matchesSlot =
        allowedExact.has(entry.name) ||
        SERVICE_SLOT_RE.test(entry.name) ||
        HELPER_SLOT_RE.test(entry.name);
      if (!matchesSlot) {
        violations.push(`modules/${domain}/${entry.name} 不符合业务模块文件槽位白名单`);
      }
    }

    if (!hasModuleFile) {
      violations.push(`modules/${domain} 缺少 ${domain}.module.ts`);
    }
  }

  return violations;
};

const collectBusinessModulesMetadataViolations = (modulesRoot: string): Array<string> => {
  const violations: Array<string> = [];

  for (const domainEntry of listDirEntries(modulesRoot)) {
    if (!domainEntry.isDirectory()) continue;
    const domain = domainEntry.name;
    const moduleFilePath = resolve(modulesRoot, domain, `${domain}.module.ts`);
    if (!existsSync(moduleFilePath)) continue;

    const relModulePath = `modules/${domain}/${domain}.module.ts`;
    const sourceFile = parseSourceFile(moduleFilePath);
    const importedSpecifiers = new Map<string, string>();
    const localClassNames = new Set<string>();
    let moduleDecoratorCount = 0;

    for (const stmt of sourceFile.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const specifier = stmt.moduleSpecifier.text;
        const clause = stmt.importClause;
        if (clause?.name) {
          importedSpecifiers.set(clause.name.text, specifier);
        }
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const element of clause.namedBindings.elements) {
            importedSpecifiers.set(element.name.text, specifier);
          }
        }
        continue;
      }
      if (ts.isClassDeclaration(stmt) && stmt.name) {
        localClassNames.add(stmt.name.text);
      }
    }

    for (const stmt of sourceFile.statements) {
      if (!ts.isClassDeclaration(stmt)) continue;
      const decorators = ts.canHaveDecorators(stmt) ? (ts.getDecorators(stmt) ?? []) : [];

      for (const decorator of decorators) {
        const name = getDecoratorIdentifierName(decorator);
        if (name === 'Global') {
          violations.push(`${relModulePath} 禁止使用 @Global()`);
        }
        if (name !== 'Module') continue;
        moduleDecoratorCount += 1;

        if (
          !ts.isCallExpression(decorator.expression) ||
          decorator.expression.arguments.length !== 1
        ) {
          violations.push(`${relModulePath} 的 @Module 必须传入单一静态对象字面量`);
          continue;
        }
        const arg = decorator.expression.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg)) {
          violations.push(`${relModulePath} 的 @Module 元数据必须为静态对象字面量`);
          continue;
        }

        for (const prop of arg.properties) {
          if (ts.isSpreadAssignment(prop)) {
            violations.push(`${relModulePath} 的 @Module 元数据禁止展开动态对象`);
            continue;
          }
          if (ts.isShorthandPropertyAssignment(prop)) {
            if (prop.name.text === 'exports') {
              violations.push(`${relModulePath} 的 exports 必须为静态数组字面量，禁止简写变量`);
            }
            continue;
          }
          if (!ts.isPropertyAssignment(prop)) continue;
          if (getPropertyNameText(prop.name) !== 'exports') continue;
          if (!ts.isArrayLiteralExpression(prop.initializer)) {
            violations.push(`${relModulePath} 的 exports 必须为静态数组字面量`);
            continue;
          }
          for (const element of prop.initializer.elements) {
            if (!ts.isIdentifier(element) || !element.text.endsWith('Service')) {
              violations.push(
                `${relModulePath} 的 exports 仅允许导出 *Service，发现: ${element.getText(sourceFile)}`,
              );
              continue;
            }
            if (localClassNames.has(element.text)) continue;

            const specifier = importedSpecifiers.get(element.text);
            const resolved = specifier
              ? resolveApiLocalSpecifier(`modules/${domain}`, specifier)
              : null;
            const resolvedBase = resolved ? posix.basename(resolved) : '';
            const normalizedBase = resolvedBase.endsWith('.ts')
              ? resolvedBase
              : `${resolvedBase}.ts`;
            const isTopLevelOwnService =
              resolved !== null &&
              posix.dirname(resolved) === `modules/${domain}` &&
              SERVICE_SLOT_RE.test(normalizedBase);

            if (!isTopLevelOwnService) {
              violations.push(
                `${relModulePath} 的 exports 仅允许导出本模块顶层 *Service，禁止导出私有子目录或跨模块实现: ${element.text}`,
              );
            }
          }
        }
      }
    }

    if (moduleDecoratorCount === 0) {
      violations.push(`${relModulePath} 缺少 @Module(...) 类定义`);
    }
  }

  return violations;
};

describe('apps/api architecture fitness checks', () => {
  it('目录与文件角色槽位白名单严格收敛', () => {
    const topEntries = listDirEntries(API_SRC);
    const topFiles = topEntries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .toSorted();
    const topDirs = topEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();

    expect(topFiles).toEqual(['app.module.ts', 'instrumentation.ts', 'main.ts']);
    expect(topDirs).toEqual(['infra', 'jobs', 'modules']);

    const unitTestEntries = listDirEntries(API_UNIT_TESTS);
    expect(unitTestEntries.every((entry) => entry.isDirectory())).toBe(true);
    expect(unitTestEntries.map((entry) => entry.name).toSorted()).toEqual([
      'infra',
      'jobs',
      'modules',
    ]);

    const violations = collectBusinessModulesLayoutViolations(resolve(API_SRC, 'modules'));

    for (const jobEntry of listDirEntries(resolve(API_SRC, 'jobs'))) {
      if (!jobEntry.isDirectory()) {
        violations.push(`src/jobs 顶层禁止散落文件: ${jobEntry.name}`);
        continue;
      }
      const job = jobEntry.name;
      const jobDir = resolve(API_SRC, 'jobs', job);
      const entries = listDirEntries(jobDir);
      let hasModuleFile = false;

      for (const entry of entries) {
        if (entry.isDirectory()) {
          violations.push(`jobs/${job} 禁止嵌套子目录: ${entry.name}`);
          continue;
        }
        if (entry.name === `${job}.module.ts`) {
          hasModuleFile = true;
        }
        const matchesSlot =
          entry.name === `${job}.module.ts` ||
          entry.name === `${job}.scheduler.ts` ||
          JOB_SLOT_RE.test(entry.name);
        if (!matchesSlot) {
          violations.push(`jobs/${job}/${entry.name} 不符合后台任务文件槽位白名单`);
        }
      }

      if (!hasModuleFile) {
        violations.push(`jobs/${job} 缺少 ${job}.module.ts`);
      }
    }

    for (const capEntry of listDirEntries(resolve(API_SRC, 'infra'))) {
      if (!capEntry.isDirectory()) {
        violations.push(`src/infra 顶层禁止散落文件: ${capEntry.name}`);
        continue;
      }
      const cap = capEntry.name;
      const capDir = resolve(API_SRC, 'infra', cap);
      for (const entry of listDirEntries(capDir)) {
        if (entry.isDirectory()) {
          violations.push(`infra/${cap} 禁止嵌套子目录: ${entry.name}`);
          continue;
        }
        if (!entry.name.endsWith('.ts')) {
          violations.push(`infra/${cap}/${entry.name} 仅允许 .ts 源码文件`);
          continue;
        }
        const sourceFile = parseSourceFile(resolve(capDir, entry.name));
        for (const stmt of sourceFile.statements) {
          if (!ts.isClassDeclaration(stmt) || !stmt.name?.text.endsWith('Service')) continue;
          const decorators = ts.canHaveDecorators(stmt) ? (ts.getDecorators(stmt) ?? []) : [];
          const hasInjectable = decorators.some(
            (decorator) => getDecoratorIdentifierName(decorator) === 'Injectable',
          );
          if (hasInjectable && !entry.name.endsWith('.service.ts')) {
            violations.push(
              `infra/${cap}/${entry.name} 定义了 @Injectable() ${stmt.name.text}，文件名必须以 .service.ts 结尾`,
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('src/infra/* 与 src/modules/* 目录级依赖图均严格为无环 DAG', () => {
    const infraGraph = buildLayerGraph('infra');
    const modulesGraph = buildLayerGraph('modules');

    expect(countGraphEdges(infraGraph)).toBeGreaterThan(0);
    expect(countGraphEdges(modulesGraph)).toBeGreaterThan(0);
    expect(detectGraphCycles(infraGraph)).toEqual([]);
    expect(detectGraphCycles(modulesGraph)).toEqual([]);
  });

  it('所有业务模块 *.module.ts 禁止 @Global() 且 exports 仅允许本模块顶层 *Service', () => {
    const violations = collectBusinessModulesMetadataViolations(resolve(API_SRC, 'modules'));
    expect(violations).toEqual([]);
  });

  it('业务模块单层私有子目录槽位与 exports 封装门禁准确拦截违规结构', () => {
    const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'moelian-api-arch-'));
    const writeFixture = (relPath: string, content = 'export {};\n') => {
      const fullPath = resolve(fixtureRoot, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    };

    try {
      writeFixture(
        'recommendations/recommendations.module.ts',
        [
          "import { Module } from '@nestjs/common';",
          "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';",
          "import { RecommendationsService } from './recommendations.service.ts';",
          '@Module({',
          '  providers: [RecommendationsService, HotRecallService],',
          '  exports: [RecommendationsService],',
          '})',
          'export class RecommendationsModule {}',
        ].join('\n'),
      );
      writeFixture('recommendations/recommendations.service.ts');
      writeFixture('recommendations/channels/hot-recall.service.ts');
      writeFixture('recommendations/channels/recall-score.helper.ts');
      writeFixture('recommendations/channels/recall.constants.ts');

      expect(collectBusinessModulesLayoutViolations(fixtureRoot)).toEqual([]);
      expect(collectBusinessModulesMetadataViolations(fixtureRoot)).toEqual([]);

      writeFixture('recommendations/services/extra.service.ts');
      writeFixture('recommendations/BadCase/foo.service.ts');
      mkdirSync(resolve(fixtureRoot, 'recommendations/empty-dir'));
      writeFixture('recommendations/channels/nested/deep.service.ts');
      writeFixture('recommendations/channels/sub.controller.ts');
      writeFixture('recommendations/channels/sub.repository.ts');
      writeFixture('recommendations/channels/sub.mapper.ts');
      writeFixture('recommendations/channels/sub.module.ts');
      writeFixture(
        'recommendations/recommendations.module.ts',
        [
          "import { Module } from '@nestjs/common';",
          "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';",
          "import { WorksService } from '#modules/works/works.service.ts';",
          "import { RecommendationsService } from './recommendations.service.ts';",
          '@Module({',
          '  providers: [RecommendationsService, HotRecallService],',
          '  exports: [RecommendationsService, HotRecallService, WorksService],',
          '})',
          'export class RecommendationsModule {}',
        ].join('\n'),
      );

      const layoutViolations = collectBusinessModulesLayoutViolations(fixtureRoot);
      expect(layoutViolations).toEqual(
        expect.arrayContaining([
          expect.stringContaining('modules/recommendations/services 禁止按技术分层词命名子目录'),
          expect.stringContaining('modules/recommendations/BadCase 子目录命名必须使用 kebab-case'),
          expect.stringContaining('modules/recommendations/empty-dir 禁止保留空子目录'),
          expect.stringContaining(
            'modules/recommendations/channels 禁止超过 1 层的嵌套子目录: nested',
          ),
          expect.stringContaining(
            'modules/recommendations/channels/sub.controller.ts 不符合模块私有子目录文件槽位白名单',
          ),
          expect.stringContaining(
            'modules/recommendations/channels/sub.repository.ts 不符合模块私有子目录文件槽位白名单',
          ),
          expect.stringContaining(
            'modules/recommendations/channels/sub.mapper.ts 不符合模块私有子目录文件槽位白名单',
          ),
          expect.stringContaining(
            'modules/recommendations/channels/sub.module.ts 不符合模块私有子目录文件槽位白名单',
          ),
        ]),
      );

      const metadataViolations = collectBusinessModulesMetadataViolations(fixtureRoot);
      expect(metadataViolations).toEqual([
        'modules/recommendations/recommendations.module.ts 的 exports 仅允许导出本模块顶层 *Service，禁止导出私有子目录或跨模块实现: HotRecallService',
        'modules/recommendations/recommendations.module.ts 的 exports 仅允许导出本模块顶层 *Service，禁止导出私有子目录或跨模块实现: WorksService',
      ]);
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('@moelian/contracts 全部端点在业务 Controller 中 100% 唯一 @Implement 覆盖', async () => {
    const { procedures, symbolPrefixMap } = await loadRuntimeContractCatalog();
    expect(procedures.size).toBe(99);

    const implemented = new Map<string, Array<string>>();
    const unresolved: Array<string> = [];

    for (const filePath of walkTsFiles(resolve(API_SRC, 'modules'))) {
      if (!filePath.endsWith('.controller.ts')) continue;
      const sourceFile = parseSourceFile(filePath);
      const relPath = relative(API_SRC, filePath).replaceAll('\\', '/');

      const contractLocalPrefixes = new Map<string, string>();
      const implementLocalNames = new Set<string>();
      const orpcNestNamespaces = new Set<string>();

      for (const stmt of sourceFile.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const specifier = stmt.moduleSpecifier.text;
        const bindings = stmt.importClause?.namedBindings;
        if (!bindings) continue;

        if (specifier === '@orpc/nest') {
          if (ts.isNamedImports(bindings)) {
            for (const element of bindings.elements) {
              const importedName = element.propertyName
                ? element.propertyName.text
                : element.name.text;
              if (importedName === 'Implement') {
                implementLocalNames.add(element.name.text);
              }
            }
          } else if (ts.isNamespaceImport(bindings)) {
            orpcNestNamespaces.add(bindings.name.text);
          }
          continue;
        }

        if (
          (specifier === '@moelian/contracts' || specifier.startsWith('@moelian/contracts/')) &&
          ts.isNamedImports(bindings)
        ) {
          for (const element of bindings.elements) {
            const importedName = element.propertyName
              ? element.propertyName.text
              : element.name.text;
            const prefix = symbolPrefixMap.get(importedName);
            if (prefix !== undefined) {
              contractLocalPrefixes.set(element.name.text, prefix);
            }
          }
        }
      }

      const visit = (node: ts.Node): void => {
        if (
          ts.isDecorator(node) &&
          isImplementDecorator(node, implementLocalNames, orpcNestNamespaces)
        ) {
          const expr = node.expression;
          if (!ts.isCallExpression(expr) || expr.arguments.length !== 1 || !expr.arguments[0]) {
            unresolved.push(`${relPath}: ${node.getText(sourceFile)}`);
          } else {
            const chain = flattenPropertyAccess(expr.arguments[0]);
            const head = chain?.[0];
            const basePrefix = head ? contractLocalPrefixes.get(head) : undefined;
            if (!chain || basePrefix === undefined) {
              unresolved.push(`${relPath}: ${expr.arguments[0].getText(sourceFile)}`);
            } else {
              const rest = chain.slice(1);
              const fullPath = basePrefix ? [basePrefix, ...rest].join('.') : rest.join('.');
              const list = implemented.get(fullPath) ?? [];
              list.push(relPath);
              implemented.set(fullPath, list);
            }
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    const missing = [...procedures].filter((proc) => !implemented.has(proc)).toSorted();
    const extra = [...implemented.keys()].filter((proc) => !procedures.has(proc)).toSorted();
    const duplicates = [...implemented.entries()]
      .filter(([, locations]) => locations.length > 1)
      .map(([proc, locations]) => `${proc} (${locations.join(', ')})`);

    expect(unresolved).toEqual([]);
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
    expect(duplicates).toEqual([]);
    expect(implemented.size).toBe(procedures.size);
  });

  it('全部 Prisma 模型均登记写归属矩阵，且禁止未授权层或模块直接写表', () => {
    const contractJson = JSON.parse(readFileSync(PRISMA_CONTRACT_JSON_PATH, 'utf8')) as {
      storage: { namespaces: { public: { entries: { table: Record<string, unknown> } } } };
    };
    const schemaModels = Object.keys(
      contractJson.storage.namespaces.public.entries.table,
    ).toSorted();

    expect(Object.keys(TABLE_WRITE_OWNERS).toSorted()).toEqual(schemaModels);

    const violations: Array<string> = [];

    for (const filePath of walkTsFiles(API_SRC)) {
      const relPath = relative(API_SRC, filePath).replaceAll('\\', '/');
      const moduleMatch = MODULE_REL_RE.exec(relPath);
      const currentModule = moduleMatch?.[1] ?? null;
      const sourceFile = parseSourceFile(filePath);

      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const methodName = node.expression.name.text;
          const isOrmWrite = PRISMA_ORM_WRITE_METHODS.has(methodName);
          const isSqlWrite = PRISMA_SQL_WRITE_METHODS.has(methodName);
          if (isOrmWrite || isSqlWrite) {
            const target = extractPrismaModelWriteTarget(node.expression.expression);
            if (
              target !== null &&
              ((target.surface === 'orm' && isOrmWrite) || (target.surface === 'sql' && isSqlWrite))
            ) {
              const owners = TABLE_WRITE_OWNERS[target.model];
              if (owners !== undefined && (!currentModule || !owners.includes(currentModule))) {
                const { line } = sourceFile.getLineAndCharacterOfPosition(
                  node.getStart(sourceFile),
                );
                violations.push(
                  `${relPath}:${line + 1} 越权写表 ${target.surface}.public.${target.model}.${methodName}()（允许模块: ${owners.join(', ') || '无'}）`,
                );
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('定时任务与锁底座门禁：@Cron 仅限 src/jobs/*.scheduler.ts，薄壳与调度底座隔离 Redis/DB/直连日志', () => {
    const violations: Array<string> = [];
    const forbiddenSchedulerPrefixes = [
      'infra/observability/',
      'infra/config/',
      'infra/lock/',
      'infra/redis/',
    ];

    for (const filePath of walkTsFiles(API_SRC)) {
      const relPath = relative(API_SRC, filePath).replaceAll('\\', '/');
      const relDir = posix.dirname(relPath);
      const isSchedulerFile = SCHEDULER_FILE_RE.test(relPath);
      const isInfraSchedulerFile = relPath.startsWith('infra/scheduler/');
      const sourceFile = parseSourceFile(filePath);

      if (isSchedulerFile) {
        for (const specifier of getModuleSpecifiers(sourceFile)) {
          if (specifier === '@nestjs/locks' || specifier === 'ioredis') {
            violations.push(
              `${relPath} 禁止直接导入 ${specifier}，锁与执行封装必须统一交由 JobRunnerService 托管`,
            );
            continue;
          }
          const resolved = resolveApiLocalSpecifier(relDir, specifier);
          if (
            resolved &&
            forbiddenSchedulerPrefixes.some((prefix) => resolved.startsWith(prefix))
          ) {
            violations.push(
              `${relPath} 禁止直接导入 ${specifier}，定时任务开关、锁与日志必须统一交由 JobRunnerService 托管`,
            );
          }
        }
      }

      if (isInfraSchedulerFile) {
        for (const specifier of getModuleSpecifiers(sourceFile)) {
          if (specifier === 'ioredis') {
            violations.push(
              `${relPath} 禁止直接依赖 ioredis，调度底座必须经由 @nestjs/locks 抽象锁`,
            );
            continue;
          }
          const resolved = resolveApiLocalSpecifier(relDir, specifier);
          if (
            resolved &&
            (resolved.startsWith('infra/redis/') || resolved.startsWith('infra/db/'))
          ) {
            violations.push(
              `${relPath} 禁止直接导入 ${specifier}，infra/scheduler 必须保持零 Redis 与 DB 耦合`,
            );
          }
        }
      }

      const visit = (node: ts.Node): void => {
        if (ts.isDecorator(node) && getDecoratorIdentifierName(node) === 'Cron') {
          if (!isSchedulerFile) {
            violations.push(`${relPath} 禁止在 src/jobs/*/*.scheduler.ts 之外使用 @Cron`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });
});
