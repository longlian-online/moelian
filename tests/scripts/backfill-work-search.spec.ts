import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { parseWorkSearchQuery } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import {
  ContentType,
  createPrismaClient,
  LengthType,
  PublishStatus,
  SerialStatus,
} from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

import {
  backfillWorkSearchFields,
  buildBackfillWorkSearchBatchPlan,
  parsePositiveIntOption,
  resolveWorkSearchBackfillEnv,
} from '../../scripts/backfill/work-search.mts';
import { syncLocalWorkSearchFields } from '../../scripts/dev/infra.mts';
import { seedDevDatabase } from '../../scripts/seed/database.mts';

const patchPgliteParseForPrisma = (pgConfig: ReturnType<typeof createPgConfig>): void => {
  const originalParse = pgConfig.connection.parse.bind(pgConfig.connection);
  pgConfig.connection.parse = (query: unknown) => {
    if (query && typeof query === 'object') {
      const types: unknown = Reflect.get(query, 'types');
      if (types !== undefined && !Array.isArray(types)) {
        return originalParse({ ...query, types: undefined });
      }
    }
    return originalParse(query);
  };
};

describe('backfill-work-search', () => {
  let pg: PGlite;
  let db: DbClient;

  beforeAll(async () => {
    pg = new PGlite();
    const migrations = await listMigrationNames();
    for (const name of migrations) {
      await pg.exec(await readMigrationSql(name));
    }

    const pgConfig = createPgConfig(pg);
    patchPgliteParseForPrisma(pgConfig);
    db = createPrismaClient({
      host: pgConfig.host,
      port: pgConfig.port,
      user: pgConfig.user,
      password: pgConfig.password,
      database: pgConfig.database,
      max: 1,
      // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
      connection: pgConfig.connection,
    });
  }, 30_000);

  beforeEach(async () => {
    await pg.exec('TRUNCATE TABLE "Work" RESTART IDENTITY CASCADE');
  });

  afterAll(async () => {
    await db.close();
    await pg.close();
  });

  it('分批回填存量空列与旧副本过期列、支持 dry-run、保真 updated_at、二次运行幂等且乐观防覆盖', async () => {
    const pastUpdatedAt = new Date('2025-01-01T00:00:00.000Z');
    const aligned = await db.orm.public.Work.select('id').create({
      title: '已对齐作品',
      author: '作者甲',
      group: '甲组',
      search_title_compact: '已对齐作品',
      search_author_compact: '作者甲',
      search_group_compact: '甲组',
      content_type: ContentType.Novel,
      length_type: LengthType.Short,
      serial_status: SerialStatus.Completed,
      status: PublishStatus.Published,
      updated_at: pastUpdatedAt,
    });
    const legacy = await db.orm.public.Work.select('id').create({
      title: '冬日茶話會',
      author: '周南',
      group: '舊漢化組',
      content_type: ContentType.Novel,
      length_type: LengthType.Short,
      serial_status: SerialStatus.Completed,
      status: PublishStatus.Published,
      updated_at: pastUpdatedAt,
    });
    const legacyNullGroup = await db.orm.public.Work.select('id').create({
      title: '晴空下的圖書館',
      author: '林霧',
      group: null,
      content_type: ContentType.Manga,
      length_type: LengthType.Short,
      serial_status: SerialStatus.Completed,
      status: PublishStatus.Published,
      updated_at: pastUpdatedAt,
    });
    const staleByOldReplica = await db.orm.public.Work.select('id').create({
      title: '雪國鐵道旅人',
      author: '北川',
      group: '白箱制作組',
      search_title_compact: '旧标题残留',
      search_author_compact: '旧作者残留',
      search_group_compact: '旧组残留',
      content_type: ContentType.Manga,
      length_type: LengthType.Long,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
      updated_at: pastUpdatedAt,
    });

    // dry-run 仅统计不落库
    const dryReport = await backfillWorkSearchFields(db, { dryRun: true, batchSize: 2 });
    expect(dryReport).toMatchObject({
      dryRun: true,
      scanned: 4,
      mismatched: 3,
      updated: 0,
      skippedChanged: 0,
      batches: 2,
    });

    // 正式回填：只更新 3 条不一致行，不推进 updated_at
    const firstReport = await backfillWorkSearchFields(db, { dryRun: false, batchSize: 2 });
    expect(firstReport).toMatchObject({
      dryRun: false,
      scanned: 4,
      mismatched: 3,
      updated: 3,
      skippedChanged: 0,
      batches: 2,
    });

    const rows = await db.orm.public.Work.where((w) =>
      w.id.in([aligned.id, legacy.id, legacyNullGroup.id, staleByOldReplica.id]),
    )
      .select(
        'id',
        'updated_at',
        'search_title_compact',
        'search_author_compact',
        'search_group_compact',
      )
      .orderBy((w) => w.id.asc())
      .all();
    expect(rows).toEqual([
      {
        id: aligned.id,
        updated_at: pastUpdatedAt,
        search_title_compact: '已对齐作品',
        search_author_compact: '作者甲',
        search_group_compact: '甲组',
      },
      {
        id: legacy.id,
        updated_at: pastUpdatedAt,
        search_title_compact: '冬日茶话会',
        search_author_compact: '周南',
        search_group_compact: '旧汉化组',
      },
      {
        id: legacyNullGroup.id,
        updated_at: pastUpdatedAt,
        search_title_compact: '晴空下的图书馆',
        search_author_compact: '林雾',
        search_group_compact: '',
      },
      {
        id: staleByOldReplica.id,
        updated_at: pastUpdatedAt,
        search_title_compact: '雪国铁道旅人',
        search_author_compact: '北川',
        search_group_compact: '白箱制作组',
      },
    ]);

    // 二次执行幂等跳过全部已对齐行
    const secondReport = await backfillWorkSearchFields(db, { dryRun: false, batchSize: 2 });
    expect(secondReport).toMatchObject({
      scanned: 4,
      mismatched: 0,
      updated: 0,
      skippedChanged: 0,
    });

    // 乐观防覆盖：若扫描后原字段已被并发修改，旧快照写入影响行数为 0
    const staleWriteCount = (
      await db.execute(
        buildBackfillWorkSearchBatchPlan([
          {
            id: legacy.id,
            title: '过期快照标题',
            author: '周南',
            group: '舊漢化組',
            search_title_compact: '过期快照标题',
            search_author_compact: '周南',
            search_group_compact: '旧汉化组',
          },
        ]),
      )
    ).affectedRows;
    expect(staleWriteCount).toBe(0);
  });

  it('校验环境变量读取与正整数参数解析', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'moelian-work-search-env-'));
    try {
      const envFile = join(tempDir, '.env.test');
      writeFileSync(envFile, 'DATABASE_URL=postgresql://localhost:5432/moelian_test\n', 'utf8');

      expect(resolveWorkSearchBackfillEnv(tempDir, envFile, {})).toEqual({
        databaseUrl: 'postgresql://localhost:5432/moelian_test',
      });
      expect(
        resolveWorkSearchBackfillEnv(tempDir, envFile, {
          DATABASE_URL: 'postgresql://localhost:5432/override',
        }),
      ).toEqual({
        databaseUrl: 'postgresql://localhost:5432/override',
      });
      expect(() =>
        resolveWorkSearchBackfillEnv(tempDir, undefined, { MOELIAN_SKIP_DOTENV: 'true' }),
      ).toThrow('DATABASE_URL');
      expect(() => resolveWorkSearchBackfillEnv(tempDir, join(tempDir, 'missing.env'), {})).toThrow(
        '环境变量文件不存在',
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }

    expect(parsePositiveIntOption('100', '--batch-size')).toBe(100);
    expect(() => parsePositiveIntOption('0', '--batch-size')).toThrow('必须为正整数');
    expect(() => parsePositiveIntOption('-5', '--batch-size')).toThrow('必须为正整数');
    expect(() => parsePositiveIntOption('abc', '--batch-size')).toThrow('必须为正整数');
  });

  it('本地自动迁移升级路径：拒绝非本地库，并在 Seed 跳过已有开发库后回填存量作品使检索恢复', async () => {
    let clientCalled = false;
    await expect(
      syncLocalWorkSearchFields('postgresql://user:pass@prod.example.com:5432/moelian', () => {
        clientCalled = true;
        return db;
      }),
    ).rejects.toThrow('non-local database');
    expect(clientCalled).toBe(false);

    const upgradePg = new PGlite();
    try {
      const migrations = await listMigrationNames();
      const searchMigrationIndex = migrations.indexOf('20261227120000_add_work_search_columns');
      expect(searchMigrationIndex).toBeGreaterThan(0);

      // 模拟旧版开发库：仅执行到检索列迁移之前，已存在管理员与存量作品《冬日茶话会》
      for (const name of migrations.slice(0, searchMigrationIndex)) {
        await upgradePg.exec(await readMigrationSql(name));
      }
      await upgradePg.exec(`
        INSERT INTO "Admin" ("username", "nickname", "password", "updated_at")
        VALUES ('existing_admin', '已有管理员', 'hash', NOW());
        INSERT INTO "Work" ("title", "content_type", "author", "group", "length_type", "status", "published_at", "updated_at")
        VALUES ('冬日茶话会', 'Novel', '周南', '旧汉化组', 'Short', 'Published', NOW(), NOW());
      `);

      // 执行包含检索列的新迁移
      for (const name of migrations.slice(searchMigrationIndex)) {
        await upgradePg.exec(await readMigrationSql(name));
      }

      const createUpgradeDb = (): DbClient => {
        const upgradePgConfig = createPgConfig(upgradePg);
        patchPgliteParseForPrisma(upgradePgConfig);
        return createPrismaClient({
          host: upgradePgConfig.host,
          port: upgradePgConfig.port,
          user: upgradePgConfig.user,
          password: upgradePgConfig.password,
          database: upgradePgConfig.database,
          max: 1,
          // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
          connection: upgradePgConfig.connection,
        });
      };

      const query = parseWorkSearchQuery('冬日');

      // Seed 检测到已有管理员会跳过，此时存量作品检索列仍为空串、按「冬日」查不到
      const beforeDb = createUpgradeDb();
      try {
        const seedResult = await seedDevDatabase(beforeDb, { mode: 'if-empty', bcryptRounds: 4 });
        expect(seedResult.status).toBe('skipped');

        const beforeRows = await beforeDb.query(
          beforeDb.raw.sql`
            SELECT "title" FROM "Work"
            WHERE strpos("search_title_compact", ${query.compactQuery}) > 0
          `
            .returnsRow({ title: 'pg/text@1' })
            .build(),
        );
        expect(beforeRows).toEqual([]);
      } finally {
        await beforeDb.close();
      }

      // 本地自动迁移后的同步步骤复用 backfillWorkSearchFields，回填后检索立即恢复
      const firstSync = await syncLocalWorkSearchFields(
        'postgresql://postgres:postgres@127.0.0.1:55432/moelian',
        () => createUpgradeDb(),
      );
      expect(firstSync).toMatchObject({
        dryRun: false,
        scanned: 1,
        mismatched: 1,
        updated: 1,
        skippedChanged: 0,
      });

      const afterDb = createUpgradeDb();
      try {
        const afterRows = await afterDb.query(
          afterDb.raw.sql`
            SELECT "title" FROM "Work"
            WHERE strpos("search_title_compact", ${query.compactQuery}) > 0
          `
            .returnsRow({ title: 'pg/text@1' })
            .build(),
        );
        expect(afterRows).toEqual([{ title: '冬日茶话会' }]);
      } finally {
        await afterDb.close();
      }

      // 再次启动幂等无写
      const secondSync = await syncLocalWorkSearchFields(
        'postgresql://postgres:postgres@127.0.0.1:55432/moelian',
        () => createUpgradeDb(),
      );
      expect(secondSync).toMatchObject({
        scanned: 1,
        mismatched: 0,
        updated: 0,
      });
    } finally {
      await upgradePg.close();
    }
  }, 30_000);
});
