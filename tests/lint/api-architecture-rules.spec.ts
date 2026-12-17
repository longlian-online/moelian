import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { apiArchitecture } from '../../lint/rules/api-architecture.mts';
import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      lang: 'ts',
    },
  },
});

ruleTester.run('api-architecture', apiArchitecture, {
  valid: [
    {
      filename: '/repo/apps/api/src/modules/chapters/chapters.service.ts',
      code: [
        "import { AppError } from '#infra/errors/app-error.ts';",
        "import { WorksService } from '#modules/works/works.service.ts';",
        "import { ChaptersMapper } from './chapters.mapper.ts';",
        'export const refs = [AppError, WorksService, ChaptersMapper];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/chapters/chapters.module.ts',
      code: [
        "import { Module } from '@nestjs/common';",
        "import { WorksModule } from '#modules/works/works.module.ts';",
        '@Module({ imports: [WorksModule] })',
        'export class ChaptersModule {}',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.mapper.ts',
      code: [
        "import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';",
        "import type { WorkWithCoverAndTags } from './works.repository.ts';",
        'export type Probe = WorkWithCoverAndTags;',
        'export const ref = ResourceUrlService;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/auth/auth.controller.ts',
      code: [
        "import { Controller } from '@nestjs/common';",
        "import { Implement } from '@orpc/nest';",
        "import { REFRESH_COOKIE_NAME } from './auth.constants.ts';",
        "import { AuthService } from './auth.service.ts';",
        '@Controller()',
        'export class AuthController {',
        '  constructor(private readonly service: AuthService) {}',
        '  @Implement(REFRESH_COOKIE_NAME)',
        '  login() { return this.service; }',
        '}',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.scheduler.ts',
      code: [
        "import { ResourcesService } from '#modules/resources/resources.service.ts';",
        "import { SessionsService } from '#modules/sessions/sessions.service.ts';",
        'export const refs = [ResourcesService, SessionsService];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/infra/config/app-config.module.ts',
      code: [
        "import { Global, Module } from '@nestjs/common';",
        "import { AppError } from '#infra/errors/app-error.ts';",
        "import { parseEnv } from './env.schema.ts';",
        'export const env = [process.env, AppError, parseEnv];',
        '@Global()',
        '@Module({})',
        'export class AppConfigModule {}',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/infra/observability/observability.module.ts',
      code: [
        "import { initializeTelemetry } from '../../instrumentation.ts';",
        'export const init = initializeTelemetry;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/main.ts',
      code: [
        "import { parseEnv } from '#infra/config/env.schema.ts';",
        "import { AppModule } from './app.module.ts';",
        "import { getTelemetryState } from './instrumentation.ts';",
        'export const refs = [parseEnv, AppModule, getTelemetryState];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/tests/e2e/api-full-contract.spec.ts',
      code: [
        "import { WorksRepository } from '#modules/works/works.repository.ts';",
        "import { AppModule } from '../../src/app.module.ts';",
        "import { createPgliteTestDb } from '../helpers/pglite-db.ts';",
        'export const refs = [WorksRepository, AppModule, createPgliteTestDb, process.env];',
        'export class TestController {',
        "  @Get('probe')",
        '  ok() { return true; }',
        '}',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/recommendations.service.ts',
      code: [
        "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';",
        "import { RECOMMENDATIONS_KEY } from './recommendations.constants.ts';",
        'export const refs = [HotRecallService, RECOMMENDATIONS_KEY];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/channels/hot-recall.service.ts',
      code: [
        "import { AppError } from '#infra/errors/app-error.ts';",
        "import { WorksService } from '#modules/works/works.service.ts';",
        "import { RECOMMENDATIONS_KEY } from '#modules/recommendations/recommendations.constants.ts';",
        "import { RecommendationsRepository } from '#modules/recommendations/recommendations.repository.ts';",
        "import { scoreDecay } from './recall-score.helper.ts';",
        'export const refs = [AppError, WorksService, RECOMMENDATIONS_KEY, RecommendationsRepository, scoreDecay];',
      ].join('\n'),
    },
  ],
  invalid: [
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { AnalyticsRepository } from '../analytics/analytics.repository.ts';\nexport const r = AnalyticsRepository;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { TagsMapper } from '../tags/tags.mapper.ts';\nexport const m = TagsMapper;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "export { REFRESH_COOKIE_NAME } from '../auth/auth.constants.ts';\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.scheduler.ts',
      code: "import { WorksRepository } from '../../modules/works/works.repository.ts';\nexport const r = WorksRepository;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: "import { TagsService } from '../tags/tags.service.ts';\nexport const s = TagsService;\n",
      errors: [{ messageId: 'controllerNoCrossModule' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: "import { WorksRepository } from './works.repository.ts';\nexport const r = WorksRepository;\n",
      errors: [{ messageId: 'controllerNoInternalLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: "import { WorksMapper } from './works.mapper.ts';\nexport const m = WorksMapper;\n",
      errors: [{ messageId: 'controllerNoInternalLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.repository.ts',
      code: "import { TagsService } from '../tags/tags.service.ts';\nexport const s = TagsService;\n",
      errors: [{ messageId: 'repositoryNoCrossModule' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.repository.ts',
      code: "import { WorksMapper } from './works.mapper.ts';\nexport const m = WorksMapper;\n",
      errors: [{ messageId: 'repositoryNoUpperLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.repository.ts',
      code: "import { WorksService } from './works.service.ts';\nexport const s = WorksService;\n",
      errors: [{ messageId: 'repositoryNoUpperLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/auth/auth.service.ts',
      code: 'export const secret = process.env.JWT_SECRET;\n',
      errors: [{ messageId: 'noProcessEnv' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.scheduler.ts',
      code: "export const env = process['env'];\n",
      errors: [{ messageId: 'noProcessEnv' }],
    },
    {
      filename: '/repo/apps/api/src/modules/sessions/sessions.module.ts',
      code: '@Global()\nexport class SessionsModule {}\n',
      errors: [{ messageId: 'noGlobalModule' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.module.ts',
      code: '@Global()\nexport class CleanupModule {}\n',
      errors: [{ messageId: 'noGlobalModule' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: [
        'export class AdminWorksController {',
        "  @Get('works')",
        '  list() { return []; }',
        '}',
      ].join('\n'),
      errors: [{ messageId: 'controllerMustUseOrpc' }],
    },
    {
      filename: '/repo/apps/api/src/modules/auth/auth.constants.ts',
      code: '@Injectable()\nexport class BadConstants {}\n',
      errors: [{ messageId: 'noInjectableInPureSlot' }],
    },
    {
      filename: '/repo/apps/api/src/modules/chapters/chapter-upload.helper.ts',
      code: '@Injectable()\nexport class BadHelper {}\n',
      errors: [{ messageId: 'noInjectableInPureSlot' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';\nexport const r = AnalyticsRepository;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.scheduler.ts',
      code: "import { WorksRepository } from '#modules/works/works.repository.ts';\nexport const r = WorksRepository;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: "import { TagsService } from '#modules/tags/tags.service.ts';\nexport const s = TagsService;\n",
      errors: [{ messageId: 'controllerNoCrossModule' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/admin-works.controller.ts',
      code: "import { WorksRepository } from '#modules/works/works.repository.ts';\nexport const r = WorksRepository;\n",
      errors: [{ messageId: 'controllerNoInternalLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.repository.ts',
      code: "import { TagsService } from '#modules/tags/tags.service.ts';\nexport const s = TagsService;\n",
      errors: [{ messageId: 'repositoryNoCrossModule' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.repository.ts',
      code: "import { WorksService } from '#modules/works/works.service.ts';\nexport const s = WorksService;\n",
      errors: [{ messageId: 'repositoryNoUpperLayer' }],
    },
    {
      filename: '/repo/apps/api/src/main.ts',
      code: "import { parseEnv } from './infra/config/env.schema.ts';\nexport const p = parseEnv;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/infra/storage/cos-object-storage.service.ts',
      code: "import { AppError } from '../errors/app-error.ts';\nexport const e = AppError;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/chapters/chapters.service.ts',
      code: "import { WorksService } from '../works/works.service.ts';\nexport const s = WorksService;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { AppError } from '../../infra/errors/app-error.ts';\nexport const e = AppError;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.module.ts',
      code: "import { ResourcesModule } from '../../modules/resources/resources.module.ts';\nexport const m = ResourcesModule;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/tests/unit/modules/chapter-uploads.spec.ts',
      code: "import { ChapterUploadService } from '../../../src/modules/chapters/chapter-upload.service.ts';\nexport const s = ChapterUploadService;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/tests/unit/infra/storage.spec.ts',
      code: "import { ObjectStorageService } from '../../../src/infra/storage/object-storage.service.ts';\nexport const s = ObjectStorageService;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { WorksMapper } from '#modules/works/works.mapper.ts';\nexport const m = WorksMapper;\n",
      errors: [{ messageId: 'preferSiblingRelativeImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { WorksMapper } from '../works/works.mapper.ts';\nexport const m = WorksMapper;\n",
      errors: [{ messageId: 'preferSiblingRelativeImport' }],
    },
    {
      filename: '/repo/apps/api/src/infra/storage/storage.module.ts',
      code: "import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';\nexport const s = ObjectStorageService;\n",
      errors: [{ messageId: 'preferSiblingRelativeImport' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.module.ts',
      code: "import { CleanupScheduler } from '#jobs/cleanup/cleanup.scheduler.ts';\nexport const s = CleanupScheduler;\n",
      errors: [{ messageId: 'preferSiblingRelativeImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';\nexport const s = HotRecallService;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/jobs/cleanup/cleanup.scheduler.ts',
      code: "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';\nexport const s = HotRecallService;\n",
      errors: [{ messageId: 'crossModuleEncapsulation' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/public-recommendations.controller.ts',
      code: "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';\nexport const s = HotRecallService;\n",
      errors: [{ messageId: 'controllerNoInternalLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/recommendations.repository.ts',
      code: "import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';\nexport const s = HotRecallService;\n",
      errors: [{ messageId: 'repositoryNoUpperLayer' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/recommendations.service.ts',
      code: "import { HotRecallService } from './channels/hot-recall.service.ts';\nexport const s = HotRecallService;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/channels/hot-recall.service.ts',
      code: "import { RECOMMENDATIONS_KEY } from '../recommendations.constants.ts';\nexport const k = RECOMMENDATIONS_KEY;\n",
      errors: [{ messageId: 'preferSubpathImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/channels/hot-recall.service.ts',
      code: "import { scoreDecay } from '#modules/recommendations/channels/recall-score.helper.ts';\nexport const fn = scoreDecay;\n",
      errors: [{ messageId: 'preferSiblingRelativeImport' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/channels/recall-score.helper.ts',
      code: '@Injectable()\nexport class BadSubdirHelper {}\n',
      errors: [{ messageId: 'noInjectableInPureSlot' }],
    },
    {
      filename: '/repo/apps/api/src/modules/recommendations/channels/hot-recall.service.ts',
      code: 'export const secret = process.env.JWT_SECRET;\n',
      errors: [{ messageId: 'noProcessEnv' }],
    },
  ],
});

const lintProbeFile = (relativeDir: string, source: string) => {
  const probePath = resolve(
    REPO_ROOT,
    relativeDir,
    `__arch_probe_${process.pid}_${randomUUID().slice(0, 8)}.ts`,
  );

  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

describe('moelian/api-architecture CLI integration', () => {
  it('oxlint 在 apps/api/src/modules 下实际激活并拦截跨模块穿透导入', () => {
    const result = lintProbeFile(
      'apps/api/src/modules/works',
      "import { AnalyticsRepository } from '../analytics/analytics.repository.ts';\nexport const ref = AnalyticsRepository;\n",
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(api-architecture)');
  });

  it('oxlint 在 apps/api/tests 下实际激活并要求跨目录导入改用 subpath imports', () => {
    const result = lintProbeFile(
      'apps/api/tests/unit/modules',
      "import { WorksService } from '../../../src/modules/works/works.service.ts';\nexport const ref = WorksService;\n",
    );
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('moelian(api-architecture)');
    expect(result.output).toContain('#modules/works/works.service.ts');
  });
});
