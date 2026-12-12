import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { REPO_ROOT, runOxlint } from './run-oxlint.ts';

describe('runOxlint helper', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('在 GITHUB_ACTIONS=true 环境下仍固定使用 default 格式并保留 no-restricted-imports 自定义 help 文案', () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');

    const probePath = resolve(
      REPO_ROOT,
      'apps/main/app/utils',
      `__run_oxlint_probe_${process.pid}_${randomUUID().slice(0, 8)}.ts`,
    );

    writeFileSync(
      probePath,
      "import { createPrismaClient } from '@moelian/db';\nexport const db = createPrismaClient;\n",
      'utf8',
    );
    try {
      const result = runOxlint(probePath);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('no-restricted-imports');
      expect(result.output).toContain('apps/main 禁止导入 @moelian/db 或 Prisma');
      expect(result.output).not.toContain('::error ');
    } finally {
      rmSync(probePath, { force: true });
    }
  });
});
