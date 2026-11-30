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

describe('monorepo cross-package boundary lint rules', () => {
  it.each([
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
  ])('拦截违规场景：$name', ({ dir, code, expectedMessage, extension }) => {
    const result = lintTemporaryFile(dir, code, extension);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('no-restricted-imports');
    expect(result.output).toContain(expectedMessage);
  });
});
