import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import { apiArchitecture } from '../../lint/rules/api-architecture.mts';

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
      filename: '/repo/apps/api/src/modules/works/works.service.ts',
      code: [
        "import { ChaptersService } from '../chapters/chapters.service.ts';",
        "import { WorksMapper } from './works.mapper.ts';",
        "import { WORK_INCLUDE, WorksRepository } from './works.repository.ts';",
        'export const refs = [ChaptersService, WorksMapper, WorksRepository, WORK_INCLUDE];',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.module.ts',
      code: [
        "import { Module } from '@nestjs/common';",
        "import { ChaptersModule } from '../chapters/chapters.module.ts';",
        '@Module({ imports: [ChaptersModule] })',
        'export class WorksModule {}',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/modules/works/works.mapper.ts',
      code: [
        "import { ResourceUrlService } from '../resources/resource-url.service.ts';",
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
        "import { SessionsService } from '../../modules/sessions/sessions.service.ts';",
        'export const ref = SessionsService;',
      ].join('\n'),
    },
    {
      filename: '/repo/apps/api/src/infra/config/app-config.module.ts',
      code: [
        "import { Global, Module } from '@nestjs/common';",
        'export const env = process.env;',
        '@Global()',
        '@Module({})',
        'export class AppConfigModule {}',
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
      filename: '/repo/apps/api/src/modules/uploads/uploads.constants.ts',
      code: '@Injectable()\nexport class BadConstants {}\n',
      errors: [{ messageId: 'noInjectableInPureSlot' }],
    },
    {
      filename: '/repo/apps/api/src/modules/uploads/upload-priority.helper.ts',
      code: '@Injectable()\nexport class BadHelper {}\n',
      errors: [{ messageId: 'noInjectableInPureSlot' }],
    },
  ],
});

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

describe('moelian/api-architecture CLI integration', () => {
  it('oxlint 在 apps/api/src/modules 下实际激活并拦截跨模块穿透导入', () => {
    const probePath = resolve(
      REPO_ROOT,
      'apps/api/src/modules/works',
      `__arch_probe_${process.pid}_${randomUUID().slice(0, 8)}.ts`,
    );

    writeFileSync(
      probePath,
      "import { AnalyticsRepository } from '../analytics/analytics.repository.ts';\nexport const ref = AnalyticsRepository;\n",
      'utf8',
    );
    try {
      const result = spawnSync(process.execPath, [OXLINT_BIN, '--deny-warnings', probePath], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}\n${result.stderr}`).toContain('moelian(api-architecture)');
    } finally {
      rmSync(probePath, { force: true });
    }
  });
});
