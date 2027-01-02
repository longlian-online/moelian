import { describe, expect, it } from 'vitest';

import {
  classifyDiffPath,
  formatPrDiffSummary,
  parseGitNumstatZ,
  STICKY_COMMENT_MARKER,
  summarizeDiffFiles,
} from '../../scripts/pr-diff-summary.mts';

describe('pr-diff-summary 脚本', () => {
  it('按 Moelian 5 个语义桶精确归类路径，优先分离机器生成物与锁文件', () => {
    expect(classifyDiffPath('pnpm-lock.yaml')).toBe('generated');
    expect(classifyDiffPath('apps/admin/src/routeTree.gen.ts')).toBe('generated');
    expect(classifyDiffPath('packages/db/src/generated/prisma8/contract.json')).toBe('generated');
    expect(classifyDiffPath('packages/db/src/generated/prisma8/contract.d.ts')).toBe('generated');
    expect(classifyDiffPath('packages/db/migrations/snapshots/abc123/contract.json')).toBe(
      'generated',
    );
    expect(classifyDiffPath('packages/db/migrations/app/20270101T1650_init/ops.json')).toBe(
      'generated',
    );
    expect(classifyDiffPath('packages/db/migrations/app/20270101T1650_init/migration.json')).toBe(
      'generated',
    );

    expect(classifyDiffPath('packages/db/contract/catalog.prisma')).toBe('schema');
    expect(classifyDiffPath('packages/db/migrations/app/20270101T1650_init/migration.ts')).toBe(
      'schema',
    );
    expect(classifyDiffPath('packages/db/migrations/app/refs/prod.json')).toBe('schema');
    expect(classifyDiffPath('packages/db/prisma/schema.prisma')).toBe('schema');

    expect(classifyDiffPath('apps/api/src/modules/works/works.service.ts')).toBe('source');
    expect(classifyDiffPath('apps/main/app/pages/index.vue')).toBe('source');
    expect(classifyDiffPath('apps/main/server/routes/sitemap.xml.ts')).toBe('source');
    expect(classifyDiffPath('apps/admin/src/features/works/WorksLibraryPage.tsx')).toBe('source');
    expect(classifyDiffPath('packages/db/src/client.ts')).toBe('source');

    expect(classifyDiffPath('tests/scripts/pr-diff-summary.spec.ts')).toBe('tests');
    expect(classifyDiffPath('apps/api/tests/unit/modules/works.spec.ts')).toBe('tests');
    expect(classifyDiffPath('apps/main/tests/unit/client/homeSections.test.ts')).toBe('tests');
    expect(classifyDiffPath('packages/db/tests/migrations.spec.ts')).toBe('tests');

    expect(classifyDiffPath('scripts/pr-diff-summary.mts')).toBe('tooling');
    expect(classifyDiffPath('.github/workflows/pr-diff-summary.yml')).toBe('tooling');
    expect(classifyDiffPath('docs/agents/database.md')).toBe('tooling');
    expect(classifyDiffPath('.gitattributes')).toBe('tooling');
  });

  it('无歧义解析 git diff --numstat -z 的普通文件、重命名文件与二进制文件', () => {
    const raw = [
      '15\t4\tapps/api/src/infra/db/db.module.ts',
      '2\t1\t',
      'apps/api/src/old-name.ts',
      'apps/api/src/new-name.ts',
      '-\t-\tapps/main/public/logo.png',
      '',
    ].join('\0');

    expect(parseGitNumstatZ(raw)).toEqual([
      { path: 'apps/api/src/infra/db/db.module.ts', added: 15, deleted: 4, binary: false },
      { path: 'apps/api/src/new-name.ts', added: 2, deleted: 1, binary: false },
      { path: 'apps/main/public/logo.png', added: 0, deleted: 0, binary: true },
    ]);
    expect(parseGitNumstatZ('')).toEqual([]);
  });

  it('聚合手写净变化并在存在生成物时输出折叠明细，无生成物时省略明细区块', () => {
    const withGenerated = summarizeDiffFiles([
      {
        path: 'apps/api/src/modules/users/users.service.ts',
        added: 10,
        deleted: 50,
        binary: false,
      },
      { path: 'packages/db/contract/identity.prisma', added: 40, deleted: 0, binary: false },
      { path: 'apps/api/tests/unit/modules/users.spec.ts', added: 120, deleted: 20, binary: false },
      {
        path: 'packages/db/src/generated/prisma8/contract.json',
        added: 6000,
        deleted: 0,
        binary: false,
      },
      { path: 'apps/main/public/cover.webp', added: 0, deleted: 0, binary: true },
    ]);

    expect(withGenerated.handwritten).toEqual({ files: 4, added: 170, deleted: 70, net: 100 });
    expect(withGenerated.total).toEqual({
      files: 5,
      binaryFiles: 1,
      added: 6170,
      deleted: 70,
      net: 6100,
    });

    const markdown = formatPrDiffSummary(withGenerated, {
      baseSha: '694fac180000',
      headSha: 'd2e261e70000',
    });
    expect(markdown).toContain(STICKY_COMMENT_MARKER);
    expect(markdown).toContain('业务源码 `-40`');
    expect(markdown).toContain('测试 `+100`');
    expect(markdown).toContain('<details>');
    expect(markdown).toContain('`packages/db/src/generated/prisma8/contract.json`');
    expect(markdown).toContain('694fac1...d2e261e');
    expect(markdown).toContain('含 1 个二进制文件');

    const withoutGenerated = summarizeDiffFiles([
      { path: 'apps/api/src/modules/users/users.service.ts', added: 5, deleted: 20, binary: false },
    ]);
    const compact = formatPrDiffSummary(withoutGenerated);
    expect(compact).not.toContain('<details>');
    expect(compact).toContain('业务源码 `-15`');
  });
});
