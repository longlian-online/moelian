import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OXLINT_BIN = resolve(REPO_ROOT, 'node_modules/oxlint/bin/oxlint');

const lintTemporaryFile = (relativeDir: string, source: string, extension = '.ts') => {
  const probePath = resolve(
    REPO_ROOT,
    relativeDir,
    `__boundary_probe_${process.pid}_${randomUUID().slice(0, 8)}${extension}`,
  );

  writeFileSync(probePath, source, 'utf8');
  try {
    const result = spawnSync(process.execPath, [OXLINT_BIN, '--deny-warnings', probePath], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (result.error) {
      throw result.error;
    }
    return {
      status: result.status,
      output: `${result.stdout}\n${result.stderr}`,
    };
  } finally {
    rmSync(probePath, { force: true });
  }
};

interface ViolationProbe {
  readonly name: string;
  readonly dir: string;
  readonly code: string;
  readonly expectedMessage: string;
  readonly extension?: string;
}

const runViolationProbe = ({ dir, code, expectedMessage, extension }: ViolationProbe) => {
  const result = lintTemporaryFile(dir, code, extension);
  return {
    blocked: result.status !== 0,
    hasRule: result.output.includes('no-restricted-imports'),
    hasExpectedMessage: result.output.includes(expectedMessage),
  };
};

const EXPECTED_BLOCKED_RESULT = { blocked: true, hasRule: true, hasExpectedMessage: true };

describe('monorepo cross-package boundary lint rules', () => {
  // oxlint-disable-next-line vitest/no-disabled-tests -- TODO(MOE-45-phase4): 阶段 4 恢复 apps/main 边界探针
  it.skip.each([
    {
      name: 'apps/main/app 导入 @moelian/db',
      dir: 'apps/main/app/utils',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: '前端代码禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/tests/unit/client 导入 @moelian/db',
      dir: 'apps/main/tests/unit/client',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: '前端代码禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/shared 导入 @moelian/db',
      dir: 'apps/main/shared',
      code: "import type { DbClient } from '@moelian/db';\nexport type Probe = DbClient;\n",
      expectedMessage: 'shared/ 跨端模块禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/tests/unit/shared 导入 @moelian/db',
      dir: 'apps/main/tests/unit/shared',
      code: "import type { DbClient } from '@moelian/db';\nexport type Probe = DbClient;\n",
      expectedMessage: 'shared/ 跨端模块禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/tests/unit/server 导入前端模块',
      dir: 'apps/main/tests/unit/server',
      code: "import { useWebWorkStore } from '~/stores/web-works';\nexport const store = useWebWorkStore;\n",
      expectedMessage: '服务端代码禁止导入前端模块',
    },
    {
      name: 'apps/main/app 使用兄弟应用相对路径导入 apps/api',
      dir: 'apps/main/app',
      code: "import { app } from '../../api/src/main';\nexport const ref = app;\n",
      expectedMessage: '禁止使用跨工作区相对路径',
    },
  ])('拦截违规场景：$name', (probe) => {
    expect(runViolationProbe(probe)).toEqual(EXPECTED_BLOCKED_RESULT);
  });

  it.each([
    {
      name: 'packages/contracts/src 导入 @moelian/db',
      dir: 'packages/contracts/src',
      code: "import type { DbClient } from '@moelian/db';\nexport type Probe = DbClient;\n",
      expectedMessage: 'packages/contracts 必须与数据库完全隔离',
    },
    {
      name: 'packages/contracts/src 使用兄弟包相对路径导入 packages/db',
      dir: 'packages/contracts/src',
      code: "import { createPrismaClient } from '../../db/src/client';\nexport const db = createPrismaClient;\n",
      expectedMessage: 'packages/contracts 必须与数据库完全隔离',
    },
    {
      name: 'packages/contracts/src 导入 node:fs',
      dir: 'packages/contracts/src',
      code: "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n",
      expectedMessage: 'packages/contracts 必须保持纯同构，禁止导入 Node 内置模块',
    },
    {
      name: 'packages/db/src 导入 @moelian/contracts',
      dir: 'packages/db/src',
      code: "import { ContentType } from '@moelian/contracts/common';\nexport const kind = ContentType;\n",
      expectedMessage: 'packages/db 与 packages/contracts 双向隔离',
    },
    {
      name: 'packages/db/src 使用兄弟包相对路径导入 packages/contracts',
      dir: 'packages/db/src',
      code: "import { ContentType } from '../../contracts/src/common';\nexport const kind = ContentType;\n",
      expectedMessage: 'packages/db 与 packages/contracts 双向隔离',
    },
    {
      name: 'packages/db 根 .mts 文件导入 @moelian/contracts',
      dir: 'packages/db',
      extension: '.mts',
      code: "import { ContentType } from '@moelian/contracts/common';\nexport const kind = ContentType;\n",
      expectedMessage: 'packages/db 与 packages/contracts 双向隔离',
    },
    {
      name: 'packages/db/src 反向导入 @moelian/main',
      dir: 'packages/db/src',
      code: "import mainPkg from '@moelian/main';\nexport const ref = mainPkg;\n",
      expectedMessage: 'packages/db 禁止反向依赖 apps/* 应用包',
    },
    {
      name: 'packages/db/src 使用跨包相对路径导入 apps/main',
      dir: 'packages/db/src',
      code: "import { prisma } from '../../../apps/main/server/lib/prisma';\nexport const ref = prisma;\n",
      expectedMessage: 'packages/db 禁止使用跨工作区相对路径',
    },
    {
      name: 'apps/api/src 导入前端框架 vue',
      dir: 'apps/api/src',
      code: "import { ref } from 'vue';\nexport const state = ref;\n",
      expectedMessage: 'apps/api 后端服务禁止导入前端模块或前端框架',
    },
    {
      name: 'apps/api/src 导入前端框架 react',
      dir: 'apps/api/src',
      code: "import { useState } from 'react';\nexport const hook = useState;\n",
      expectedMessage: 'apps/api 后端服务禁止导入前端模块或前端框架',
    },
    {
      name: 'apps/api/src 导入 @moelian/main',
      dir: 'apps/api/src',
      code: "import mainPkg from '@moelian/main';\nexport const ref = mainPkg;\n",
      expectedMessage: 'apps/api 禁止导入其他应用包（@moelian/main / @moelian/admin）',
    },
    {
      name: 'apps/api/src 导入 @moelian/admin',
      dir: 'apps/api/src',
      code: "import adminPkg from '@moelian/admin';\nexport const ref = adminPkg;\n",
      expectedMessage: 'apps/api 禁止导入其他应用包（@moelian/main / @moelian/admin）',
    },
    {
      name: 'apps/api/src 使用兄弟应用相对路径导入 apps/main',
      dir: 'apps/api/src',
      code: "import { prisma } from '../../main/server/lib/prisma';\nexport const ref = prisma;\n",
      expectedMessage: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入',
    },
    {
      name: 'apps/api/src 使用跨工作区相对路径导入 packages/db',
      dir: 'apps/api/src',
      code: "import { createPrismaClient } from '../../../packages/db/src/client';\nexport const ref = createPrismaClient;\n",
      expectedMessage: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入',
    },
    {
      name: 'apps/api/src/infra/storage 反向导入 modules/',
      dir: 'apps/api/src/infra/storage',
      code: "import { UploadsService } from '../../modules/uploads/uploads.service.ts';\nexport const ref = UploadsService;\n",
      expectedMessage: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/',
    },
    {
      name: 'apps/api/src/infra/storage 反向导入 jobs/',
      dir: 'apps/api/src/infra/storage',
      code: "import { CleanupScheduler } from '../../jobs/cleanup/cleanup.scheduler.ts';\nexport const ref = CleanupScheduler;\n",
      expectedMessage: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/',
    },
    {
      name: 'apps/api/src/infra/storage 导入 @moelian/db',
      dir: 'apps/api/src/infra/storage',
      code: "import { ResourceType } from '@moelian/db';\nexport const kind = ResourceType;\n",
      expectedMessage:
        'apps/api/src/infra 除 infra/db 与 infra/health 外禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/api/src/infra/storage 子目录 override 仍保留前端框架拦截',
      dir: 'apps/api/src/infra/storage',
      code: "import { ref } from 'vue';\nexport const state = ref;\n",
      expectedMessage: 'apps/api 后端服务禁止导入前端模块或前端框架',
    },
    {
      name: 'apps/api/src/infra/db 仍禁止反向导入 modules/',
      dir: 'apps/api/src/infra/db',
      code: "import { SessionsService } from '../../modules/sessions/sessions.service.ts';\nexport const ref = SessionsService;\n",
      expectedMessage: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/',
    },
    {
      name: 'apps/api/src/modules/works 反向导入 jobs/',
      dir: 'apps/api/src/modules/works',
      code: "import { CleanupScheduler } from '../../jobs/cleanup/cleanup.scheduler.ts';\nexport const ref = CleanupScheduler;\n",
      expectedMessage: 'apps/api/src/modules 业务模块禁止反向依赖 jobs/ 后台任务层',
    },
    {
      name: 'apps/api/src/modules/works 导入 NestJS BadRequestException',
      dir: 'apps/api/src/modules/works',
      code: "import { BadRequestException } from '@nestjs/common';\nexport const err = BadRequestException;\n",
      expectedMessage: '业务模块与后台任务层禁止导入 NestJS Exception，请统一使用 AppError',
    },
    {
      name: 'apps/api/src/modules/works 导入 ORPCError',
      dir: 'apps/api/src/modules/works',
      code: "import { ORPCError } from '@orpc/server';\nexport const err = ORPCError;\n",
      expectedMessage: '业务模块与后台任务层禁止直接构造 ORPCError，请统一使用 AppError',
    },
    {
      name: 'apps/api/src/modules/works 导入 ORPCHttpException',
      dir: 'apps/api/src/modules/works',
      code: "import { ORPCHttpException } from '@orpc/nest';\nexport const err = ORPCHttpException;\n",
      expectedMessage: '业务模块与后台任务层禁止直接构造 ORPCHttpException，请统一使用 AppError',
    },
    {
      name: 'apps/api/src/modules/works 导入 createPrismaClient',
      dir: 'apps/api/src/modules/works',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: '业务模块禁止自行创建 Prisma Client，请注入全局 DB_CLIENT',
    },
    {
      name: 'apps/api/src/modules/works/*.controller.ts 导入 @moelian/db',
      dir: 'apps/api/src/modules/works',
      extension: '.controller.ts',
      code: "import { PublishStatus } from '@moelian/db';\nexport const status = PublishStatus;\n",
      expectedMessage:
        'Controller 禁止直接导入 @moelian/db 或 Prisma，请经由本模块 Service 访问数据',
    },
    {
      name: 'apps/api/src/modules/works/*.controller.ts 导入 infra/storage',
      dir: 'apps/api/src/modules/works',
      extension: '.controller.ts',
      code: "import { ObjectStorageService } from '../../infra/storage/object-storage.service.ts';\nexport const storage = ObjectStorageService;\n",
      expectedMessage:
        'Controller 禁止直接导入 infra/db 或 infra/storage，请经由本模块 Service 编排',
    },
    {
      name: 'apps/api/src/modules/works/*.mapper.ts 导入 infra/db',
      dir: 'apps/api/src/modules/works',
      extension: '.mapper.ts',
      code: "import { DB_CLIENT } from '../../infra/db/db.tokens.ts';\nexport const token = DB_CLIENT;\n",
      expectedMessage: 'Mapper 禁止直接导入 infra/db 或 infra/storage，保持纯数据映射职责',
    },
    {
      name: 'apps/api/src/jobs/cleanup 导入 infra/db',
      dir: 'apps/api/src/jobs/cleanup',
      code: "import { DB_CLIENT } from '../../infra/db/db.tokens.ts';\nexport const token = DB_CLIENT;\n",
      expectedMessage:
        'jobs 后台任务层禁止直接导入 infra/db 或 infra/storage，请调用业务模块 Service',
    },
    {
      name: 'apps/api/src/jobs/cleanup 导入 @moelian/db',
      dir: 'apps/api/src/jobs/cleanup',
      code: "import { PublishStatus } from '@moelian/db';\nexport const status = PublishStatus;\n",
      expectedMessage: 'jobs 后台任务层禁止直接导入 @moelian/db 或 Prisma，请调用业务模块 Service',
    },
    {
      name: 'apps/api/src/jobs/cleanup 导入 NestJS NotFoundException',
      dir: 'apps/api/src/jobs/cleanup',
      code: "import { NotFoundException } from '@nestjs/common';\nexport const err = NotFoundException;\n",
      expectedMessage: '业务模块与后台任务层禁止导入 NestJS Exception，请统一使用 AppError',
    },
    {
      name: 'apps/api/src/infra/storage 通过 #modules 反向导入 modules/',
      dir: 'apps/api/src/infra/storage',
      code: "import { UploadsService } from '#modules/uploads/uploads.service.ts';\nexport const ref = UploadsService;\n",
      expectedMessage: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/',
    },
    {
      name: 'apps/api/src/infra/storage 通过 #jobs 反向导入 jobs/',
      dir: 'apps/api/src/infra/storage',
      code: "import { CleanupScheduler } from '#jobs/cleanup/cleanup.scheduler.ts';\nexport const ref = CleanupScheduler;\n",
      expectedMessage: 'apps/api/src/infra 基础设施层禁止反向依赖 modules/ 或 jobs/',
    },
    {
      name: 'apps/api/src/modules/works 通过 #jobs 反向导入 jobs/',
      dir: 'apps/api/src/modules/works',
      code: "import { CleanupScheduler } from '#jobs/cleanup/cleanup.scheduler.ts';\nexport const ref = CleanupScheduler;\n",
      expectedMessage: 'apps/api/src/modules 业务模块禁止反向依赖 jobs/ 后台任务层',
    },
    {
      name: 'apps/api/src/modules/works/*.controller.ts 通过 #infra/storage 导入 infra/storage',
      dir: 'apps/api/src/modules/works',
      extension: '.controller.ts',
      code: "import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';\nexport const storage = ObjectStorageService;\n",
      expectedMessage:
        'Controller 禁止直接导入 infra/db 或 infra/storage，请经由本模块 Service 编排',
    },
    {
      name: 'apps/api/src/modules/works/*.mapper.ts 通过 #infra/db 导入 infra/db',
      dir: 'apps/api/src/modules/works',
      extension: '.mapper.ts',
      code: "import { DB_CLIENT } from '#infra/db/db.tokens.ts';\nexport const token = DB_CLIENT;\n",
      expectedMessage: 'Mapper 禁止直接导入 infra/db 或 infra/storage，保持纯数据映射职责',
    },
    {
      name: 'apps/api/src/jobs/cleanup 通过 #infra/db 导入 infra/db',
      dir: 'apps/api/src/jobs/cleanup',
      code: "import { DB_CLIENT } from '#infra/db/db.tokens.ts';\nexport const token = DB_CLIENT;\n",
      expectedMessage:
        'jobs 后台任务层禁止直接导入 infra/db 或 infra/storage，请调用业务模块 Service',
    },
    {
      name: 'apps/admin/src 导入 @moelian/db',
      dir: 'apps/admin/src',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: 'apps/admin 前端禁止导入 @moelian/db 或 Prisma，请改用 @moelian/contracts',
    },
    {
      name: 'apps/admin/src 导入 @moelian/contracts/public',
      dir: 'apps/admin/src',
      code: "import { publicContract } from '@moelian/contracts/public';\nexport const contract = publicContract;\n",
      expectedMessage: 'apps/admin 管理端禁止导入 @moelian/contracts/public 公开站点契约',
    },
    {
      name: 'apps/admin/src 导入 @moelian/main',
      dir: 'apps/admin/src',
      code: "import mainPkg from '@moelian/main';\nexport const ref = mainPkg;\n",
      expectedMessage: 'apps/admin 禁止导入其他应用包（@moelian/main / @moelian/api）',
    },
    {
      name: 'apps/admin/src 使用兄弟应用相对路径导入 apps/api',
      dir: 'apps/admin/src',
      code: "import { app } from '../../api/src/main';\nexport const ref = app;\n",
      expectedMessage: '禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入',
    },
    {
      name: 'apps/admin/src 导入 vue 框架',
      dir: 'apps/admin/src',
      code: "import { ref } from 'vue';\nexport const state = ref;\n",
      expectedMessage: 'apps/admin 为独立 React 管理端，禁止导入 Vue / Nuxt / NestJS 框架模块',
    },
    {
      name: 'apps/admin/src 导入 @nestjs/common',
      dir: 'apps/admin/src',
      code: "import { Injectable } from '@nestjs/common';\nexport const dec = Injectable;\n",
      expectedMessage: 'apps/admin 为独立 React 管理端，禁止导入 Vue / Nuxt / NestJS 框架模块',
    },
    {
      name: 'apps/admin/src 的 .tsx 文件导入 node:fs',
      dir: 'apps/admin/src',
      extension: '.tsx',
      code: "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n",
      expectedMessage: 'apps/admin/src 浏览器源码禁止导入 Node 内置模块',
    },
  ])('拦截违规场景：$name', (probe) => {
    expect(runViolationProbe(probe)).toEqual(EXPECTED_BLOCKED_RESULT);
  });

  it('允许 apps/api/src/infra/db 与 infra/health 导入 @moelian/db', () => {
    const dbResult = lintTemporaryFile(
      'apps/api/src/infra/db',
      "import { PublishStatus } from '@moelian/db';\n\nexport const status = PublishStatus;\n",
    );
    expect(dbResult.status).toBe(0);

    const healthResult = lintTemporaryFile(
      'apps/api/src/infra/health',
      "import { PublishStatus } from '@moelian/db';\n\nexport const status = PublishStatus;\n",
    );
    expect(healthResult.status).toBe(0);
  });

  it('允许 apps/admin/src 导入 @moelian/contracts/{auth,admin,common,errors} 且根 .mts 配置允许 node:url', () => {
    const contractsResult = lintTemporaryFile(
      'apps/admin/src',
      [
        "import { adminContract } from '@moelian/contracts/admin';",
        "import { authContract } from '@moelian/contracts/auth';",
        "import { ContentType } from '@moelian/contracts/common';",
        "import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';",
        '',
        'export const probe = { adminContract, authContract, ContentType, ERROR_STATUS_MAP };',
        '',
      ].join('\n'),
    );
    expect(contractsResult.status).toBe(0);

    const configResult = lintTemporaryFile(
      'apps/admin',
      "import { fileURLToPath } from 'node:url';\n\nexport const dir = fileURLToPath(new URL('.', import.meta.url));\n",
      '.mts',
    );
    expect(configResult.status).toBe(0);
  });
});
