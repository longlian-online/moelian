import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

const lintTemporaryFile = (
  relativeDir: string,
  source: string,
  extension = '.ts',
  filePrefix = '__boundary_probe_',
) => {
  const token = `${process.pid}${randomUUID().slice(0, 8).replaceAll('-', '')}`;
  const probePath = resolve(REPO_ROOT, relativeDir, `${filePrefix}${token}${extension}`);

  writeFileSync(probePath, source, 'utf8');
  try {
    return runOxlint(probePath);
  } finally {
    rmSync(probePath, { force: true });
  }
};

interface ViolationProbe {
  name: string;
  dir: string;
  code: string;
  expectedMessage: string;
  extension?: string;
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
  it.each([
    {
      name: 'apps/main/app 导入 @moelian/db',
      dir: 'apps/main/app/utils',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: 'apps/main 禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/app 导入 @moelian/contracts/admin',
      dir: 'apps/main/app/utils',
      code: "import { adminContract } from '@moelian/contracts/admin';\nexport const contract = adminContract;\n",
      expectedMessage: 'apps/main 公开主站禁止导入 @moelian/contracts/{admin,auth}',
    },
    {
      name: 'apps/main/app 导入 @moelian/contracts/auth',
      dir: 'apps/main/app/utils',
      code: "import { authContract } from '@moelian/contracts/auth';\nexport const contract = authContract;\n",
      expectedMessage: 'apps/main 公开主站禁止导入 @moelian/contracts/{admin,auth}',
    },
    {
      name: 'apps/main/app 导入 @moelian/upload-engine/client',
      dir: 'apps/main/app/utils',
      code: "import { getUploadEngineClientInfo } from '@moelian/upload-engine/client';\nexport const fn = getUploadEngineClientInfo;\n",
      expectedMessage: 'apps/main 公开主站禁止导入 @moelian/upload-engine 上传引擎',
    },
    {
      name: 'apps/main/app 使用兄弟应用相对路径导入 apps/api',
      dir: 'apps/main/app',
      code: "import { app } from '../../api/src/main';\nexport const ref = app;\n",
      expectedMessage: '禁止使用跨工作区相对路径',
    },
    {
      name: 'apps/main/server 导入 @moelian/db',
      dir: 'apps/main/server/routes',
      code: "import { PublishStatus } from '@moelian/db';\nexport const status = PublishStatus;\n",
      expectedMessage: 'apps/main 禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/server 导入 @moelian/contracts/admin',
      dir: 'apps/main/server/routes',
      code: "import { adminContract } from '@moelian/contracts/admin';\nexport const contract = adminContract;\n",
      expectedMessage: 'apps/main 公开主站禁止导入 @moelian/contracts/{admin,auth}',
    },
    {
      name: 'apps/main/server 导入 @moelian/contracts/user',
      dir: 'apps/main/server/routes',
      code: "import { userContract } from '@moelian/contracts/user';\nexport const contract = userContract;\n",
      expectedMessage: 'apps/main/server 仅承担公开 SEO 路由，禁止导入 @moelian/contracts/user',
    },
    {
      name: 'apps/main/server 导入前端模块',
      dir: 'apps/main/server/routes',
      code: "import { useSettingsStore } from '~/stores/settings';\nexport const store = useSettingsStore;\n",
      expectedMessage: '服务端代码禁止导入前端模块',
    },
    {
      name: 'apps/main/shared 导入前端模块',
      dir: 'apps/main/shared/utils',
      code: "import { useSettingsStore } from '~/stores/settings';\nexport const store = useSettingsStore;\n",
      expectedMessage: 'apps/main/shared 同构代码禁止导入前端模块',
    },
    {
      name: 'apps/main/shared 导入服务端模块',
      dir: 'apps/main/shared/utils',
      code: "import { buildSitemapXml } from '../../server/routes/sitemap.xml';\nexport const build = buildSitemapXml;\n",
      expectedMessage: 'apps/main/shared 同构代码禁止导入服务端模块',
    },
    {
      name: 'apps/main/tests/unit/client 导入 @moelian/db',
      dir: 'apps/main/tests/unit/client',
      code: "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      expectedMessage: 'apps/main 禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'apps/main/tests/unit/client 导入 apps/main/server 模块',
      dir: 'apps/main/tests/unit/client',
      code: "import { buildSitemapXml } from '../../../server/routes/sitemap.xml';\nexport const build = buildSitemapXml;\n",
      expectedMessage: '前端代码禁止导入 apps/main/server 模块',
    },
    {
      name: 'apps/main/tests/unit/server 导入前端模块',
      dir: 'apps/main/tests/unit/server',
      code: "import { useSettingsStore } from '~/stores/settings';\nexport const store = useSettingsStore;\n",
      expectedMessage: '服务端代码禁止导入前端模块',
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
      code: "import { ChapterUploadService } from '../../modules/chapters/chapter-upload.service.ts';\nexport const ref = ChapterUploadService;\n",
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
      name: 'apps/api/src/infra/storage 导入 NestJS Logger',
      dir: 'apps/api/src/infra/storage',
      code: "import { Logger } from '@nestjs/common';\nexport const logger = Logger;\n",
      expectedMessage: 'apps/api 禁止直接导入 NestJS Logger，请注入全局 AppLoggerService',
    },
    {
      name: 'apps/api/src/modules/works 导入 NestJS Logger',
      dir: 'apps/api/src/modules/works',
      code: "import { Logger } from '@nestjs/common';\nexport const logger = Logger;\n",
      expectedMessage: 'apps/api 禁止直接导入 NestJS Logger，请注入全局 AppLoggerService',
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
      code: "import { ChapterUploadService } from '#modules/chapters/chapter-upload.service.ts';\nexport const ref = ChapterUploadService;\n",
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
      name: 'apps/admin/src 导入 @moelian/contracts/user',
      dir: 'apps/admin/src',
      code: "import { userContract } from '@moelian/contracts/user';\nexport const contract = userContract;\n",
      expectedMessage: 'apps/admin 管理端禁止导入 @moelian/contracts/user 读者认证契约',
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
    {
      name: 'packages/upload-engine/src/core 导入 @moelian/admin',
      dir: 'packages/upload-engine/src/core',
      code: "import adminPkg from '@moelian/admin';\nexport const ref = adminPkg;\n",
      expectedMessage: 'packages/upload-engine 禁止反向依赖 apps/* 应用包',
    },
    {
      name: 'packages/upload-engine/src/core 导入 @moelian/db',
      dir: 'packages/upload-engine/src/core',
      code: "import type { DbClient } from '@moelian/db';\nexport type Probe = DbClient;\n",
      expectedMessage: 'packages/upload-engine 禁止导入 @moelian/db 或 Prisma',
    },
    {
      name: 'packages/upload-engine/src/core 导入 react',
      dir: 'packages/upload-engine/src/core',
      code: "import { useState } from 'react';\nexport const hook = useState;\n",
      expectedMessage:
        'packages/upload-engine 必须保持框架无关，禁止导入 Vue / Nuxt / React / NestJS',
    },
    {
      name: 'packages/upload-engine/src/core 导入 @nestjs/common',
      dir: 'packages/upload-engine/src/core',
      code: "import { Injectable } from '@nestjs/common';\nexport const dec = Injectable;\n",
      expectedMessage:
        'packages/upload-engine 必须保持框架无关，禁止导入 Vue / Nuxt / React / NestJS',
    },
    {
      name: 'packages/upload-engine/src/core 导入 @moelian/contracts/public',
      dir: 'packages/upload-engine/src/core',
      code: "import { publicContract } from '@moelian/contracts/public';\nexport const contract = publicContract;\n",
      expectedMessage: 'packages/upload-engine 禁止导入 @moelian/contracts/public 公开站点契约',
    },
    {
      name: 'packages/upload-engine/src/core 导入 @moelian/contracts/user',
      dir: 'packages/upload-engine/src/core',
      code: "import { userContract } from '@moelian/contracts/user';\nexport const contract = userContract;\n",
      expectedMessage: 'packages/upload-engine 禁止导入 @moelian/contracts/user 读者认证契约',
    },
    {
      name: 'packages/upload-engine/src/core 导入 node:fs',
      dir: 'packages/upload-engine/src/core',
      code: "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;\n",
      expectedMessage: 'packages/upload-engine/src/core 必须保持纯同构，禁止导入 Node 内置模块',
    },
    {
      name: 'packages/upload-engine/src/core 导入 ../client/index',
      dir: 'packages/upload-engine/src/core',
      code: "import { getUploadEngineClientInfo } from '../client/index';\nexport const fn = getUploadEngineClientInfo;\n",
      expectedMessage: 'packages/upload-engine/src/core 禁止反向依赖 client 或 server 子入口',
    },
    {
      name: 'packages/upload-engine/src/core 导入 ../server/index',
      dir: 'packages/upload-engine/src/core',
      code: "import { getUploadEngineServerInfo } from '../server/index';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage: 'packages/upload-engine/src/core 禁止反向依赖 client 或 server 子入口',
    },
    {
      name: 'packages/upload-engine/src/core 导入 @zip.js/zip.js',
      dir: 'packages/upload-engine/src/core',
      code: "import { ZipReader } from '@zip.js/zip.js';\nexport const ref = ZipReader;\n",
      expectedMessage:
        'packages/upload-engine/src/core 禁止导入客户端专属上传依赖或运行时并发调度依赖',
    },
    {
      name: 'packages/upload-engine/src/client 导入 node:path',
      dir: 'packages/upload-engine/src/client',
      code: "import { resolve } from 'node:path';\nexport const fn = resolve;\n",
      expectedMessage: 'packages/upload-engine/src/client 浏览器源码禁止导入 Node 内置模块',
    },
    {
      name: 'packages/upload-engine/src/client 导入 ../server/index',
      dir: 'packages/upload-engine/src/client',
      code: "import { getUploadEngineServerInfo } from '../server/index';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage: 'packages/upload-engine/src/client 禁止导入 server 子入口',
    },
    {
      name: 'packages/upload-engine/src/client 通过 ../../src/server 穿透导入 server 子入口',
      dir: 'packages/upload-engine/src/client',
      code: "import { getUploadEngineServerInfo } from '../../src/server/index';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage: 'packages/upload-engine/src/client 禁止导入 server 子入口',
    },
    {
      name: 'packages/upload-engine/src/client 通过 ../../../upload-engine 穿透导入自身包路径',
      dir: 'packages/upload-engine/src/client',
      code: "import { getUploadEngineServerInfo } from '../../../upload-engine/src/server/index';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage:
        'packages/upload-engine 禁止使用跨工作区相对路径，请通过 @moelian/* 包名导入',
    },
    {
      name: 'packages/upload-engine/src/client 主线程源码直接导入 ./media/workers/processor.worker.ts',
      dir: 'packages/upload-engine/src/client',
      code: "import type * as WorkerModule from './media/workers/processor.worker.ts';\nexport type Probe = typeof WorkerModule;\n",
      expectedMessage:
        'packages/upload-engine/src/client 主线程源码禁止直接导入 media/workers/ 模块',
    },
    {
      name: 'packages/upload-engine/src/client/media/workers 反向导入 importer',
      dir: 'packages/upload-engine/src/client/media/workers',
      code: "import { createChapterImporter } from '../../importer/chapter-importer.ts';\nexport const fn = createChapterImporter;\n",
      expectedMessage: 'packages/upload-engine/src/client/media/workers 为独立 WebWorker 编译域',
    },
    {
      name: 'packages/upload-engine/src/client/importer 反向导入 transport 或 queue',
      dir: 'packages/upload-engine/src/client/importer',
      code: "import { createTransportRetrier } from '../transport/transport.ts';\nexport const fn = createTransportRetrier;\n",
      expectedMessage: 'packages/upload-engine/src/client/importer 为独立懒加载导入层',
    },
    {
      name: 'packages/upload-engine/src/client/queue 静态导入 shared/encoding 或 zip 懒加载依赖',
      dir: 'packages/upload-engine/src/client/queue',
      code: "import { decodeBytes } from '../shared/encoding.ts';\nexport const fn = decodeBytes;\n",
      expectedMessage:
        'packages/upload-engine/src/client/queue 禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖',
    },
    {
      name: 'packages/upload-engine/src/client/workflows 反向耦合 queue',
      dir: 'packages/upload-engine/src/client/workflows',
      code: "import { buildEngineSnapshot } from '../queue/engine-state.ts';\nexport const fn = buildEngineSnapshot;\n",
      expectedMessage:
        'packages/upload-engine/src/client/workflows 禁止耦合 queue / importer 或反向依赖 engine 组合根',
    },
    {
      name: 'packages/upload-engine/src/client/shared 反向导入上层 transport',
      dir: 'packages/upload-engine/src/client/shared',
      code: "import { xhrPutObject } from '../transport/xhr-put.ts';\nexport const fn = xhrPutObject;\n",
      expectedMessage: 'packages/upload-engine/src/client/shared 为浏览器底层共享叶子',
    },
    {
      name: 'packages/upload-engine/src/client/shared 急加载叶子导入 ./encoding.ts 懒加载模块',
      dir: 'packages/upload-engine/src/client/shared',
      code: "import { decodeBytes } from './encoding.ts';\nexport const fn = decodeBytes;\n",
      expectedMessage: 'packages/upload-engine/src/client/shared 急加载叶子禁止导入懒加载依赖',
    },
    {
      name: 'packages/upload-engine/src/client/queue 经自身包名自引用 importer 绕过分包门禁',
      dir: 'packages/upload-engine/src/client/queue',
      code: "import { createChapterImporter } from '@moelian/upload-engine/client/importer';\nexport const fn = createChapterImporter;\n",
      expectedMessage: 'packages/upload-engine/src/client 内部禁止经自身包路径自引用子入口',
    },
    {
      name: 'packages/upload-engine/src/client/queue 经 ../../client/importer 回跳绕过门禁',
      dir: 'packages/upload-engine/src/client/queue',
      code: "import { createChapterImporter } from '../../client/importer/chapter-importer.ts';\nexport const fn = createChapterImporter;\n",
      expectedMessage:
        'packages/upload-engine/src/client/queue 禁止耦合 workflows / importer 或反向依赖 engine 组合根',
    },
    {
      name: 'packages/upload-engine/src/client/queue 导入 shared/index barrel 破坏按需分包',
      dir: 'packages/upload-engine/src/client/queue',
      code: "import * as shared from '../shared/index.ts';\nexport const ref = shared;\n",
      expectedMessage:
        'packages/upload-engine/src/client/queue 禁止静态导入 ZIP / 编码 / XML / 拖拽等懒加载依赖',
    },
    {
      name: 'packages/upload-engine/src/client/transport 反向导入 media/worker-pool',
      dir: 'packages/upload-engine/src/client/transport',
      code: "import { createWorkerPool } from '../media/worker-pool.ts';\nexport const fn = createWorkerPool;\n",
      expectedMessage:
        'packages/upload-engine/src/client/transport 禁止反向依赖 media / queue / workflows / importer 或引擎入口',
    },
    {
      name: 'packages/upload-engine/src/client/media 反向导入 transport',
      dir: 'packages/upload-engine/src/client/media',
      code: "import { xhrPutObject } from '../transport/xhr-put.ts';\nexport const fn = xhrPutObject;\n",
      expectedMessage:
        'packages/upload-engine/src/client/media 调度层禁止反向依赖 transport / queue / workflows / importer 或引擎入口',
    },
    {
      name: 'packages/upload-engine/src/server 导入 chardet 客户端专属依赖',
      dir: 'packages/upload-engine/src/server',
      code: "import { analyse } from 'chardet';\nexport const fn = analyse;\n",
      expectedMessage: 'packages/upload-engine/src/server 禁止导入客户端专属上传依赖',
    },
    {
      name: 'packages/upload-engine/src/server 导入 ../client/index',
      dir: 'packages/upload-engine/src/server',
      code: "import { getUploadEngineClientInfo } from '../client/index';\nexport const fn = getUploadEngineClientInfo;\n",
      expectedMessage: 'packages/upload-engine/src/server 禁止导入 client 子入口',
    },
    {
      name: 'packages/upload-engine/src/server 通过 ../../src/client 穿透导入 client 子入口',
      dir: 'packages/upload-engine/src/server',
      code: "import { getUploadEngineClientInfo } from '../../src/client/index';\nexport const fn = getUploadEngineClientInfo;\n",
      expectedMessage: 'packages/upload-engine/src/server 禁止导入 client 子入口',
    },
    {
      name: 'packages/upload-engine/src/server 导入 @jsquash/webp',
      dir: 'packages/upload-engine/src/server',
      code: "import encode from '@jsquash/webp/encode';\nexport const fn = encode;\n",
      expectedMessage: 'packages/upload-engine/src/server 禁止导入客户端专属上传依赖',
    },
    {
      name: 'apps/admin/src 导入 @moelian/upload-engine/server',
      dir: 'apps/admin/src',
      code: "import { getUploadEngineServerInfo } from '@moelian/upload-engine/server';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage: 'apps/admin 前端禁止导入 @moelian/upload-engine/server 服务端子入口',
    },
    {
      name: 'apps/api/src 导入 @moelian/upload-engine/client',
      dir: 'apps/api/src',
      code: "import { getUploadEngineClientInfo } from '@moelian/upload-engine/client';\nexport const fn = getUploadEngineClientInfo;\n",
      expectedMessage: 'apps/api 后端服务禁止导入 @moelian/upload-engine/client 浏览器子入口',
    },
    {
      name: 'packages/contracts/src 导入 @moelian/upload-engine/core',
      dir: 'packages/contracts/src',
      code: "import { normalizeStoragePrefix } from '@moelian/upload-engine/core';\nexport const fn = normalizeStoragePrefix;\n",
      expectedMessage: 'packages/contracts 为底层静态契约真源，禁止反向依赖 @moelian/upload-engine',
    },
    {
      name: 'packages/db/src 导入 @moelian/upload-engine/server',
      dir: 'packages/db/src',
      code: "import { getUploadEngineServerInfo } from '@moelian/upload-engine/server';\nexport const fn = getUploadEngineServerInfo;\n",
      expectedMessage: 'packages/db 为纯数据库包，禁止反向依赖 @moelian/upload-engine',
    },
    {
      name: 'apps/admin/src/lib 导入 react',
      dir: 'apps/admin/src/lib',
      code: "import { useState } from 'react';\nexport const hook = useState;\n",
      expectedMessage: 'apps/admin/src/lib 为纯非 React 基础设施叶子',
    },
    {
      name: 'apps/admin/src/lib 反向导入 @/features/auth',
      dir: 'apps/admin/src/lib',
      code: "import { useAuthStore } from '@/features/auth/auth.store';\nexport const store = useAuthStore;\n",
      expectedMessage: 'apps/admin/src/lib 禁止反向依赖上层模块',
    },
    {
      name: 'apps/admin/src/lib 相对路径反向导入 ../app',
      dir: 'apps/admin/src/lib',
      code: "import { router } from '../app/router';\nexport const r = router;\n",
      expectedMessage: 'apps/admin/src/lib 禁止反向依赖上层模块',
    },
    {
      name: 'apps/admin/src/stores 导入 react',
      dir: 'apps/admin/src/stores',
      code: "import { useState } from 'react';\nexport const hook = useState;\n",
      expectedMessage: 'apps/admin/src/stores 为纯客户端状态层',
    },
    {
      name: 'apps/admin/src/stores 反向导入 @/hooks',
      dir: 'apps/admin/src/stores',
      code: "import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';\nexport const fn = useDialogOpenSession;\n",
      expectedMessage: 'apps/admin/src/stores 禁止反向依赖上层模块',
    },
    {
      name: 'apps/admin/src/hooks 反向导入 @/features',
      dir: 'apps/admin/src/hooks',
      code: "import { useAuthStore } from '@/features/auth/auth.store';\nexport const store = useAuthStore;\n",
      expectedMessage: 'apps/admin/src/hooks 为跨业务域通用 Hook 层',
    },
    {
      name: 'apps/admin/src/hooks 反向导入 @/components',
      dir: 'apps/admin/src/hooks',
      code: "import { EmptyState } from '@/components/EmptyState';\nexport const ui = EmptyState;\n",
      expectedMessage: 'apps/admin/src/hooks 为跨业务域通用 Hook 层',
    },
    {
      name: 'apps/admin/src/components 反向导入 @/features',
      dir: 'apps/admin/src/components',
      code: "import { useAuthStore } from '@/features/auth/auth.store';\nexport const store = useAuthStore;\n",
      expectedMessage: 'apps/admin/src/components 为领域无关设计系统原语',
    },
    {
      name: 'apps/admin/src/components/dnd 特化块仍禁止反向导入 @/app',
      dir: 'apps/admin/src/components/dnd',
      code: "import { router } from '@/app/router';\nexport const r = router;\n",
      expectedMessage: 'apps/admin/src/components 为领域无关设计系统原语',
    },
    {
      name: 'apps/admin/src/features 反向导入 @/app',
      dir: 'apps/admin/src/features/tags',
      code: "import { AppShell } from '@/app/AppShell';\nexport const shell = AppShell;\n",
      expectedMessage: 'apps/admin/src/features 业务域层禁止反向依赖 app / routes 或应用入口',
    },
    {
      name: 'apps/admin/src/features 反向导入 @/routes',
      dir: 'apps/admin/src/features/tags',
      code: "import { RootNotFound } from '@/routes/__root';\nexport const nf = RootNotFound;\n",
      expectedMessage: 'apps/admin/src/features 业务域层禁止反向依赖 app / routes 或应用入口',
    },
    {
      name: 'apps/admin/src/features/upload 反向导入 @/features/works',
      dir: 'apps/admin/src/features/upload',
      code: "import { formatWorkCount } from '@/features/works/work-display';\nexport const fn = formatWorkCount;\n",
      expectedMessage: 'features/upload 与 features/chapters 禁止反向依赖 features/works',
    },
    {
      name: 'apps/admin/src/features/chapters 反向类型导入 @/features/works',
      dir: 'apps/admin/src/features/chapters',
      code: "import type { WorkStudioSearch } from '@/features/works/work-search-params';\nexport type Probe = WorkStudioSearch;\n",
      expectedMessage: 'features/upload 与 features/chapters 禁止反向依赖 features/works',
    },
    {
      name: 'apps/admin/src/features 直接导入 ORPCError / isDefinedError 拼装错误解析',
      dir: 'apps/admin/src/features/tags',
      code: "import { isDefinedError, ORPCError } from '@orpc/client';\nexport const refs = [isDefinedError, ORPCError];\n",
      expectedMessage: '业务域禁止直接导入 ORPCError / isDefinedError 拼装平行错误解析',
    },
    {
      name: 'apps/admin/src/features 视图直接导入全局 queryClient 单例',
      dir: 'apps/admin/src/features/tags',
      code: "import { queryClient } from '@/lib/query-client';\nexport const qc = queryClient;\n",
      expectedMessage: '业务域禁止直接导入全局 queryClient 单例',
    },
    {
      name: 'apps/admin/src/routes 直接导入 auth-refresh 拼装鉴权守卫',
      dir: 'apps/admin/src/routes',
      code: "import { refreshSession } from '@/features/auth/auth-refresh';\nexport const fn = refreshSession;\n",
      expectedMessage: '路由文件禁止直接导入 auth-refresh 或 auth.store 拼装鉴权守卫',
    },
    {
      name: 'apps/admin/src/routes 直接导入 auth.store 拼装鉴权守卫',
      dir: 'apps/admin/src/routes',
      code: "import { useAuthStore } from '@/features/auth/auth.store';\nexport const store = useAuthStore;\n",
      expectedMessage: '路由文件禁止直接导入 auth-refresh 或 auth.store 拼装鉴权守卫',
    },
    {
      name: 'apps/admin/src/features 越权导入 components/chart 私有 chart-surface-context',
      dir: 'apps/admin/src/features/overview',
      code: "import { ChartSurfaceContext } from '@/components/chart/chart-surface-context';\nexport const ctx = ChartSurfaceContext;\n",
      expectedMessage: 'chart-surface-context 为 components/chart 私有内部上下文',
    },
    {
      name: 'apps/admin/src/components 根目录相对路径越权导入 chart/chart-surface-context',
      dir: 'apps/admin/src/components',
      code: "import { ChartSurfaceContext } from './chart/chart-surface-context';\nexport const ctx = ChartSurfaceContext;\n",
      expectedMessage: 'chart-surface-context 为 components/chart 私有内部上下文',
    },
    {
      name: 'apps/admin/src/features 越权导入 components/dnd 私有 sortable-order',
      dir: 'apps/admin/src/features/chapters',
      code: "import { buildSortableOrderKey } from '@/components/dnd/sortable-order';\nexport const fn = buildSortableOrderKey;\n",
      expectedMessage: 'sortable-order 为 components/dnd 私有排序算法',
    },
    {
      name: 'apps/admin/src/app 越权导入 components/resize 私有 useEdgeResize',
      dir: 'apps/admin/src/app',
      code: "import { useEdgeResize } from '@/components/resize/useEdgeResize';\nexport const hook = useEdgeResize;\n",
      expectedMessage: 'useEdgeResize 为 components/resize 私有交互状态机',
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

  it('允许 packages/upload-engine 合法单向导入及 apps/{admin,api} 消费对应子入口', () => {
    const coreResult = lintTemporaryFile(
      'packages/upload-engine/src/core',
      "import type * as ContractsCommon from '@moelian/contracts/common';\n\nexport type Probe = typeof ContractsCommon;\n",
    );
    expect(coreResult.status).toBe(0);

    const clientResult = lintTemporaryFile(
      'packages/upload-engine/src/client',
      "import { normalizeStoragePrefix } from '../core/key-layout.ts';\n\nexport const fn = normalizeStoragePrefix;\n",
    );
    expect(clientResult.status).toBe(0);

    const workerSharedResult = lintTemporaryFile(
      'packages/upload-engine/src/client/media/workers',
      "import { decodeBytes } from '../../shared/encoding.ts';\n\nexport const fn = decodeBytes;\n",
    );
    expect(workerSharedResult.status).toBe(0);

    const importerSharedResult = lintTemporaryFile(
      'packages/upload-engine/src/client/importer',
      "import { decodeBytes } from '../shared/encoding.ts';\n\nexport const fn = decodeBytes;\n",
    );
    expect(importerSharedResult.status).toBe(0);

    const serverResult = lintTemporaryFile(
      'packages/upload-engine/src/server',
      [
        "import { randomUUID } from 'node:crypto';",
        '',
        "import { normalizeStoragePrefix } from '../core/key-layout.ts';",
        '',
        'export const probe = { randomUUID, normalizeStoragePrefix };',
        '',
      ].join('\n'),
    );
    expect(serverResult.status).toBe(0);

    const configResult = lintTemporaryFile(
      'packages/upload-engine',
      "import { fileURLToPath } from 'node:url';\n\nexport const dir = fileURLToPath(new URL('.', import.meta.url));\n",
      '.mts',
    );
    expect(configResult.status).toBe(0);

    const adminResult = lintTemporaryFile(
      'apps/admin/src',
      [
        "import type * as UploadClient from '@moelian/upload-engine/client';",
        "import type * as UploadCore from '@moelian/upload-engine/core';",
        '',
        'export type Probe = [typeof UploadClient, typeof UploadCore];',
        '',
      ].join('\n'),
    );
    expect(adminResult.status).toBe(0);

    const apiResult = lintTemporaryFile(
      'apps/api/src/infra/storage',
      [
        "import type * as UploadCore from '@moelian/upload-engine/core';",
        "import type * as UploadServer from '@moelian/upload-engine/server';",
        '',
        'export type Probe = [typeof UploadCore, typeof UploadServer];',
        '',
      ].join('\n'),
    );
    expect(apiResult.status).toBe(0);
  });

  it('允许 apps/admin/src 合法单向 DAG 依赖（hooks -> stores/lib、components -> hooks/stores/lib）', () => {
    const hookResult = lintTemporaryFile(
      'apps/admin/src/hooks',
      [
        "import { useState } from 'react';",
        '',
        "import { resolveApiEndpoint } from '@/lib/env';",
        "import { confirm } from '@/stores/confirm.store';",
        '',
        'export const probe = { useState, resolveApiEndpoint, confirm };',
        '',
      ].join('\n'),
      '.ts',
      'useBoundaryProbe',
    );
    expect(hookResult.status).toBe(0);

    const componentResult = lintTemporaryFile(
      'apps/admin/src/components',
      [
        "import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';",
        "import { resolveOrpcErrorMessage } from '@/lib/orpc/error';",
        "import { cn } from '@/lib/tv';",
        "import { useConfirmStore } from '@/stores/confirm.store';",
        '',
        'export const probe = { useDialogOpenSession, resolveOrpcErrorMessage, cn, useConfirmStore };',
        '',
      ].join('\n'),
    );
    expect(componentResult.status).toBe(0);

    const chapterFeatureResult = lintTemporaryFile(
      'apps/admin/src/features/chapters',
      [
        "import { safe } from '@orpc/client';",
        '',
        "import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';",
        "import { invalidateWorkChapterCaches } from '@/lib/query-keys';",
        '',
        'export const probe = {',
        '  safe,',
        '  extractOrpcErrorCode,',
        '  resolveOrpcErrorMessage,',
        '  invalidateWorkChapterCaches,',
        '};',
        '',
      ].join('\n'),
    );
    expect(chapterFeatureResult.status).toBe(0);

    const chartInternalResult = lintTemporaryFile(
      'apps/admin/src/components/chart',
      "import { ChartSurfaceContext } from './chart-surface-context';\n\nexport const probe = ChartSurfaceContext;\n",
    );
    expect(chartInternalResult.status).toBe(0);

    const dndInternalResult = lintTemporaryFile(
      'apps/admin/src/components/dnd',
      "import { buildSortableOrderKey } from './sortable-order';\n\nexport const probe = buildSortableOrderKey;\n",
    );
    expect(dndInternalResult.status).toBe(0);

    const resizeInternalResult = lintTemporaryFile(
      'apps/admin/src/components/resize',
      "import { useEdgeResize } from './useEdgeResize';\n\nexport const probe = useEdgeResize;\n",
    );
    expect(resizeInternalResult.status).toBe(0);
  });
});
