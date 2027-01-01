import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import { describe, expect, it, vi } from 'vitest';

import {
  ContentType,
  createPrismaClient,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
} from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

import type { CosBackfillClient } from '../../scripts/backfill/manga-cos.mts';
import type { MangaPageCountTarget } from '../../scripts/backfill/manga-page-count.mts';
import {
  backfillMangaPageCounts,
  syncBackfilledMangaWorkLengths,
} from '../../scripts/backfill/manga-page-count.mts';

describe('backfill-manga-page-count', () => {
  const targets: Array<MangaPageCountTarget> = [
    {
      chapterId: 101,
      workId: 10,
      title: '第一话',
      productId: 35,
      resourceKey: 'ExtractManga/ch-101',
      currentPageCount: 0,
    },
    {
      chapterId: 102,
      workId: 10,
      title: '第二话',
      productId: 36,
      resourceKey: 'ExtractManga/ch-102',
      currentPageCount: null,
    },
    {
      chapterId: 103,
      workId: 10,
      title: '第三话',
      productId: 37,
      resourceKey: 'ExtractManga/ch-103',
      currentPageCount: 0,
    },
    {
      chapterId: 104,
      workId: 10,
      title: '第四话',
      productId: 38,
      resourceKey: 'ExtractManga/ch-104',
      currentPageCount: 0,
    },
  ];

  const cos: CosBackfillClient = {
    async listDirectoryEntries(prefix) {
      if (prefix === 'ExtractManga/ch-101') {
        return [
          { key: `${prefix}/0-0.jpg`, storageName: '0-0.jpg', size: 1000 },
          { key: `${prefix}/0-1.png`, storageName: '0-1.png', size: 1200 },
        ];
      }
      if (prefix === 'ExtractManga/ch-102') {
        return [{ key: `${prefix}/note.txt`, storageName: 'note.txt', size: 32 }];
      }
      if (prefix === 'ExtractManga/ch-103') {
        return [];
      }
      throw new Error('COS timeout');
    },
    async getObjectBytes() {
      return Buffer.alloc(0);
    },
  };

  it('按目录对象数回填页数、隔离单章错误并标记并发变更', async () => {
    const updatedCounts = new Map<number, number>();
    const report = await backfillMangaPageCounts(
      {
        cos,
        async listTargets() {
          return targets;
        },
        async updatePageCount(target, pageCount) {
          if (target.chapterId === 102) {
            return false;
          }
          updatedCounts.set(target.chapterId, pageCount);
          return true;
        },
      },
      { dryRun: false, concurrency: 2 },
    );

    expect(report.totalTargets).toBe(4);
    expect(report.updated).toBe(1);
    expect(report.skippedChanged).toBe(1);
    expect(report.skippedEmpty).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.totalPagesDetected).toBe(3);
    expect(updatedCounts.get(101)).toBe(2);
    expect(report.outcomes.find((o) => o.chapterId === 102)?.nonImageFiles).toEqual(['note.txt']);
  });

  it('dry-run 模式仅统计不执行数据库更新', async () => {
    const updatePageCount = vi.fn<
      (target: MangaPageCountTarget, pageCount: number) => Promise<boolean>
    >(async () => true);
    const report = await backfillMangaPageCounts(
      {
        cos,
        async listTargets() {
          return targets.slice(0, 1);
        },
        updatePageCount,
      },
      { dryRun: true, concurrency: 1 },
    );

    expect(report.dryRunMatched).toBe(1);
    expect(report.updated).toBe(0);
    expect(report.totalPagesDetected).toBe(2);
    expect(updatePageCount).not.toHaveBeenCalled();
  });

  it('syncBackfilledMangaWorkLengths 在仍有缺失页数的已发布章时防呆保原档，全部就绪后准确升/降档', async () => {
    const pg = new PGlite();
    const migrationNames = await listMigrationNames();
    for (const name of migrationNames) {
      await pg.exec(await readMigrationSql(name));
    }

    const pgConfig = createPgConfig(pg);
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

    const poolConfig = {
      host: pgConfig.host,
      port: pgConfig.port,
      user: pgConfig.user,
      password: pgConfig.password,
      database: pgConfig.database,
      max: 1,
      connection: pgConfig.connection,
    };
    const db = createPrismaClient(poolConfig);

    try {
      expect(await syncBackfilledMangaWorkLengths(db, [])).toBe(0);

      const makeWork = (title: string, contentType: ContentType, lengthType: LengthType) =>
        db.work.create({
          data: {
            title,
            content_type: contentType,
            author: '测试作者',
            length_type: lengthType,
            status: PublishStatus.Published,
          },
        });

      const makeChapter = async (
        workId: number,
        sortOrder: number,
        status: PublishStatus,
        pageCount: number | null,
      ) => {
        const prod = await db.resource.create({
          data: {
            type: ResourceType.ExtractManga,
            key: `ExtractManga/backfill-${workId}-${sortOrder}/`,
            size: 100n,
            status: ResourceStatus.Active,
          },
        });
        return db.chapter.create({
          data: {
            work_id: workId,
            title: `第 ${sortOrder} 话`,
            sort_order: sortOrder,
            page_count: pageCount,
            product_id: prod.id,
            status,
            published_at:
              status === PublishStatus.Published ? new Date('2026-12-01T00:00:00Z') : null,
          },
        });
      };

      // A: 已发章仍缺 page_count，仅草稿章被回填 -> 防呆保留原 Long
      const draftOnlyBackfilled = await makeWork('仅草稿回填', ContentType.Manga, LengthType.Long);
      await makeChapter(draftOnlyBackfilled.id, 1, PublishStatus.Published, null);
      await makeChapter(draftOnlyBackfilled.id, 2, PublishStatus.Draft, 20);

      // B: 部分已发章已回填（30 页），另一已发章仍为 0 页 -> 防呆保留原 Long
      const partiallyBackfilled = await makeWork('部分回填', ContentType.Manga, LengthType.Long);
      await makeChapter(partiallyBackfilled.id, 1, PublishStatus.Published, 30);
      await makeChapter(partiallyBackfilled.id, 2, PublishStatus.Published, 0);

      // C: 全部已发章回填完（60 + 40 = 100 页）-> 升档 Medium
      const upgradedMedium = await makeWork('升档中篇', ContentType.Manga, LengthType.Short);
      await makeChapter(upgradedMedium.id, 1, PublishStatus.Published, 60);
      await makeChapter(upgradedMedium.id, 2, PublishStatus.Published, 40);

      // D: 全部已发章回填完（500 页）-> 升档 Long
      const upgradedLong = await makeWork('升档长篇', ContentType.Manga, LengthType.Short);
      await makeChapter(upgradedLong.id, 1, PublishStatus.Published, 500);

      // E: 全部已发章回填完（40 页，草稿 500 页不计入）-> 准确降档 Short
      const downgradedShort = await makeWork('准确降档短篇', ContentType.Manga, LengthType.Long);
      await makeChapter(downgradedShort.id, 1, PublishStatus.Published, 40);
      await makeChapter(downgradedShort.id, 2, PublishStatus.Draft, 500);

      // F: 小说作品即使误入 workIds 也不改动
      const novelWork = await makeWork('小说不受影响', ContentType.Novel, LengthType.Long);

      const updatedCount = await syncBackfilledMangaWorkLengths(db, [
        draftOnlyBackfilled.id,
        partiallyBackfilled.id,
        upgradedMedium.id,
        upgradedLong.id,
        downgradedShort.id,
        novelWork.id,
      ]);
      expect(updatedCount).toBe(3);

      const rows = await db.work.findMany({
        where: {
          id: {
            in: [
              draftOnlyBackfilled.id,
              partiallyBackfilled.id,
              upgradedMedium.id,
              upgradedLong.id,
              downgradedShort.id,
              novelWork.id,
            ],
          },
        },
        select: { id: true, length_type: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row.length_type]));

      expect(byId.get(draftOnlyBackfilled.id)).toBe(LengthType.Long);
      expect(byId.get(partiallyBackfilled.id)).toBe(LengthType.Long);
      expect(byId.get(upgradedMedium.id)).toBe(LengthType.Medium);
      expect(byId.get(upgradedLong.id)).toBe(LengthType.Long);
      expect(byId.get(downgradedShort.id)).toBe(LengthType.Short);
      expect(byId.get(novelWork.id)).toBe(LengthType.Long);
    } finally {
      await db.$disconnect();
      await pg.close();
    }
  }, 30_000);
});
