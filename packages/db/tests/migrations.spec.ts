import { describe, expect, it } from 'vitest';

import {
  contract,
  isCheckConstraintError,
  isForeignKeyError,
  isSqlQueryError,
  isUniqueConstraintError,
  PG_SQLSTATE,
  SqlQueryError,
  staticDb,
} from '../src';
import {
  listMigrationNames,
  readMigrationSql,
  SCHEMA_V2_UPGRADE_MIGRATION,
} from '../src/migrations';
import {
  EXPECTED_ANALYTICS_PARENT_INDEX_COUNT,
  EXPECTED_ANALYTICS_PARTITIONS,
  withPglite,
} from './migration-test-helpers';

const EXPECTED_CORE_TABLES = Object.keys(
  contract.storage.namespaces.public.entries.table,
).toSorted();
const MANGA_RESOURCE_META_OBJECT_CHECK_RE = /MangaResourceMeta_pages_meta_object_check/;

const EXPECTED_ENUMS = Object.entries(staticDb.nativeEnums.public)
  .map(([name, accessor]) => [name, [...accessor.values]] as const)
  .toSorted(([a], [b]) => a.localeCompare(b));

const RETIRED_TABLES = [
  'DeadMessage',
  'RefreshSession',
  'StagingUnit',
  'UploadBatch',
  'UploadBatchChapter',
  'WorkTags',
  'WorkType',
];

const EXPECTED_PARTIAL_UNIQUE_INDEXES = [
  'Admin_username_active_key',
  'Chapter_work_id_title_active_key',
  'Tag_name_active_key',
  'User_email_active_key',
  'Work_title_active_key',
];

const EXPECTED_CHECK_CONSTRAINTS = [
  'Chapter_counts_non_negative_check',
  'Chapter_published_requires_product_check',
  'Chapter_sort_order_positive_check',
  'MangaResourceMeta_pages_meta_object_check',
  'Resource_size_non_negative_check',
  'UserReadingHistory_manga_pages_non_negative_check',
  'UserReadingHistory_novel_position_range_check',
  'User_email_normalized',
];

describe('packages/db migrations replay', () => {
  it('按时间顺序完整回放全部 28 个迁移，终态 22 表、11 枚举值顺序、伴生约束与分区全部就位', async () => {
    const names = await listMigrationNames();
    expect(names).toHaveLength(28);
    expect(names).toContain('20261214000000_add_dual_recommendation');
    expect(names).toContain('20261218020000_user_avatar');
    expect(names).toContain('20261227120000_add_work_search_columns');
    expect(names).toContain('20261227211000_add_recommendation_hourly_metric');
    expect(names).toContain('20261229235500_add_user_shelf_saved_at_index');
    expect(names).toContain('20261230012500_add_chapter_published_timeline_index');
    expect(names).toContain('20261230170000_work_auto_length_and_publish_sort');
    expect(names.indexOf(SCHEMA_V2_UPGRADE_MIGRATION)).toBe(12);
    expect(EXPECTED_CORE_TABLES).toHaveLength(22);
    expect(EXPECTED_ENUMS).toHaveLength(11);

    await withPglite(async (db) => {
      for (const name of names) {
        const sql = await readMigrationSql(name);
        await db.exec(sql);
      }

      const tablesResult = await db.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
         ORDER BY table_name`,
      );
      const tableNames = tablesResult.rows.map((row) => row.table_name);
      const nonPartitionTables = tableNames.filter((name) => !name.startsWith('AnalyticsEvent_'));
      expect(nonPartitionTables).toEqual(EXPECTED_CORE_TABLES);
      for (const retiredTable of RETIRED_TABLES) {
        expect(tableNames).not.toContain(retiredTable);
      }

      const enumsResult = await db.query<{ name: string; values: Array<string> }>(
        `SELECT
           t.typname AS name,
           ARRAY_AGG(e.enumlabel ORDER BY e.enumsortorder) AS values
         FROM pg_type t
         JOIN pg_namespace n ON n.oid = t.typnamespace
         JOIN pg_enum e ON e.enumtypid = t.oid
         WHERE n.nspname = 'public'
           AND t.typtype = 'e'
         GROUP BY t.typname
         ORDER BY t.typname`,
      );
      const enumNames = enumsResult.rows.map((row) => row.name);
      expect(enumNames).not.toContain('UploadBatchStatus');
      expect(enumNames).not.toContain('StagingUnitStatus');
      expect(enumsResult.rows.map((row) => [row.name, row.values])).toEqual(EXPECTED_ENUMS);

      const partialUniqueResult = await db.query<{ indexname: string }>(
        `SELECT indexname
         FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = ANY($1::text[])
         ORDER BY indexname`,
        [EXPECTED_PARTIAL_UNIQUE_INDEXES],
      );
      expect(partialUniqueResult.rows.map((row) => row.indexname)).toEqual(
        EXPECTED_PARTIAL_UNIQUE_INDEXES,
      );

      const checkConstraintsResult = await db.query<{ conname: string }>(
        `SELECT c.conname
         FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = 'public'
           AND c.contype = 'c'
           AND c.conname = ANY($1::text[])
         ORDER BY c.conname`,
        [EXPECTED_CHECK_CONSTRAINTS],
      );
      expect(checkConstraintsResult.rows.map((row) => row.conname)).toEqual(
        EXPECTED_CHECK_CONSTRAINTS,
      );

      const partitionsResult = await db.query<{ name: string }>(
        `SELECT c.relname AS name
         FROM pg_inherits i
         JOIN pg_class c ON c.oid = i.inhrelid
         WHERE i.inhparent = '"AnalyticsEvent"'::regclass
         ORDER BY c.relname`,
      );
      expect(partitionsResult.rows.map((row) => row.name)).toEqual([
        ...EXPECTED_ANALYTICS_PARTITIONS,
      ]);

      const parentIndexesResult = await db.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM pg_indexes WHERE tablename = 'AnalyticsEvent'`,
      );
      expect(parentIndexesResult.rows[0]?.count).toBe(EXPECTED_ANALYTICS_PARENT_INDEX_COUNT);

      const insertedResource = await db.query<{ id: number }>(
        `INSERT INTO "Resource" ("type", "key", "size", "status", "updated_at")
         VALUES ('ExtractManga', 'ExtractManga/work-1/meta-check/', 1024, 'Active', CURRENT_TIMESTAMP)
         RETURNING "id"`,
      );
      const resourceId = insertedResource.rows[0]?.id;
      expect(resourceId).toBeGreaterThan(0);

      await expect(
        db.query(
          `INSERT INTO "MangaResourceMeta" ("resource_id", "pages_meta", "updated_at")
           VALUES ($1, '[]'::jsonb, CURRENT_TIMESTAMP)`,
          [resourceId],
        ),
      ).rejects.toThrow(MANGA_RESOURCE_META_OBJECT_CHECK_RE);

      await db.query(
        `INSERT INTO "MangaResourceMeta" ("resource_id", "pages_meta", "updated_at")
         VALUES ($1, '{"000001.webp":{"width":1200,"height":1700}}'::jsonb, CURRENT_TIMESTAMP)`,
        [resourceId],
      );
      await db.query(`DELETE FROM "Resource" WHERE "id" = $1`, [resourceId]);
      const cascaded = await db.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM "MangaResourceMeta" WHERE "resource_id" = $1`,
        [resourceId],
      );
      expect(cascaded.rows[0]?.count).toBe(0);
    });
  }, 30000);

  it('20261230170000 迁移准确重算存量漫画/小说篇幅、防呆保护空体量、回填首次上架时间并建立部分索引', async () => {
    const names = await listMigrationNames();
    const targetName = '20261230170000_work_auto_length_and_publish_sort';
    const targetIndex = names.indexOf(targetName);
    expect(targetIndex).toBeGreaterThan(0);

    await withPglite(async (db) => {
      for (const name of names.slice(0, targetIndex)) {
        await db.exec(await readMigrationSql(name));
      }

      const seedResource = async (type: 'ExtractManga' | 'ExtractNovel', key: string) => {
        const res = await db.query<{ id: number }>(
          `INSERT INTO "Resource" ("type", "key", "size", "status", "updated_at")
           VALUES ($1::"ResourceType", $2, 1024, 'Active', CURRENT_TIMESTAMP)
           RETURNING "id"`,
          [type, key],
        );
        const id = res.rows[0]?.id;
        if (id === undefined) {
          throw new Error('Expected inserted id');
        }
        return id;
      };

      const seedWork = async (options: {
        title: string;
        contentType: 'Manga' | 'Novel';
        lengthType: 'Short' | 'Medium' | 'Long';
        status: 'Draft' | 'Published';
        publishedAt?: string | null;
        lastChapterPublishedAt?: string | null;
        deletedAt?: string | null;
      }) => {
        const res = await db.query<{ id: number }>(
          `INSERT INTO "Work" (
             "title", "content_type", "author", "length_type", "status",
             "published_at", "last_chapter_published_at", "deleted_at", "updated_at"
           )
           VALUES (
             $1, $2::"ContentType", '作者', $3::"LengthType", $4::"PublishStatus",
             $5::timestamptz, $6::timestamptz, $7::timestamptz, CURRENT_TIMESTAMP
           )
           RETURNING "id"`,
          [
            options.title,
            options.contentType,
            options.lengthType,
            options.status,
            options.publishedAt ?? null,
            options.lastChapterPublishedAt ?? null,
            options.deletedAt ?? null,
          ],
        );
        const id = res.rows[0]?.id;
        if (id === undefined) {
          throw new Error('Expected inserted id');
        }
        return id;
      };

      // 漫画：99 页（草稿/软删 500 页不计入）-> Short；多章累计 60+40=100 页 -> Medium；499 页 -> Medium；500 页 -> Long
      // 漫画缺失 published_at 时应取最早已发布章 MIN(published_at)，而非 last_chapter_published_at
      const mangaShortId = await seedWork({
        title: '漫画99页',
        contentType: 'Manga',
        lengthType: 'Long',
        status: 'Published',
        lastChapterPublishedAt: '2026-12-10T00:00:00.000Z',
      });
      const mangaMultiMediumId = await seedWork({
        title: '漫画多章100页',
        contentType: 'Manga',
        lengthType: 'Short',
        status: 'Published',
        publishedAt: '2026-11-01T00:00:00.000Z',
      });
      const mangaUpperMediumId = await seedWork({
        title: '漫画499页',
        contentType: 'Manga',
        lengthType: 'Long',
        status: 'Published',
      });
      const mangaLongId = await seedWork({
        title: '漫画500页',
        contentType: 'Manga',
        lengthType: 'Short',
        status: 'Published',
      });
      // 防呆保护：存在已发布章节但页数全为 0/NULL，保留原 Medium 不误降档
      const mangaMissingVolumeId = await seedWork({
        title: '漫画体量缺失',
        contentType: 'Manga',
        lengthType: 'Medium',
        status: 'Published',
      });

      // 小说：29999 字 -> Short；30000 字 -> Medium；多章 60000+59999=119999 字 -> Medium；120000 字 -> Long
      const novelShortId = await seedWork({
        title: '小说29999字',
        contentType: 'Novel',
        lengthType: 'Long',
        status: 'Published',
      });
      const novelMediumId = await seedWork({
        title: '小说30000字',
        contentType: 'Novel',
        lengthType: 'Short',
        status: 'Published',
      });
      const novelUpperMediumId = await seedWork({
        title: '小说多章119999字',
        contentType: 'Novel',
        lengthType: 'Long',
        status: 'Published',
      });
      const novelLongId = await seedWork({
        title: '小说120000字',
        contentType: 'Novel',
        lengthType: 'Short',
        status: 'Published',
      });
      // 防呆保护：存在已发布章节但 word_count 全为 NULL，保留原 Long 不误降档
      const novelMissingVolumeId = await seedWork({
        title: '小说字数缺失',
        contentType: 'Novel',
        lengthType: 'Long',
        status: 'Published',
      });
      // 无章草稿 -> Short；软删除作品 -> 保持原值不动
      const emptyDraftId = await seedWork({
        title: '无章草稿',
        contentType: 'Novel',
        lengthType: 'Long',
        status: 'Draft',
      });
      const deletedWorkId = await seedWork({
        title: '软删长篇',
        contentType: 'Manga',
        lengthType: 'Long',
        status: 'Draft',
        deletedAt: '2026-12-01T00:00:00.000Z',
      });

      const rM1 = await seedResource('ExtractManga', 'ExtractManga/m1/');
      const rM2 = await seedResource('ExtractManga', 'ExtractManga/m2/');
      const rM3 = await seedResource('ExtractManga', 'ExtractManga/m3/');
      const rM4 = await seedResource('ExtractManga', 'ExtractManga/m4/');
      const rM5 = await seedResource('ExtractManga', 'ExtractManga/m5/');
      const rM6 = await seedResource('ExtractManga', 'ExtractManga/m6/');
      const rM7 = await seedResource('ExtractManga', 'ExtractManga/m7/');
      const rN1 = await seedResource('ExtractNovel', 'ExtractNovel/n1/');
      const rN2 = await seedResource('ExtractNovel', 'ExtractNovel/n2/');
      const rN3 = await seedResource('ExtractNovel', 'ExtractNovel/n3/');
      const rN4 = await seedResource('ExtractNovel', 'ExtractNovel/n4/');
      const rN5 = await seedResource('ExtractNovel', 'ExtractNovel/n5/');
      const rN6 = await seedResource('ExtractNovel', 'ExtractNovel/n6/');

      await db.query(
        `INSERT INTO "Chapter" (
           "work_id", "title", "sort_order", "page_count", "word_count",
           "product_id", "status", "published_at", "deleted_at", "updated_at"
         )
         VALUES
           ($1, '已发布99页', 1, 99, NULL, $2, 'Published', '2026-12-02T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($1, '草稿500页', 2, 500, NULL, $3, 'Draft', NULL, NULL, CURRENT_TIMESTAMP),
           ($1, '软删500页', 3, 500, NULL, NULL, 'Published', '2026-12-01T00:00:00.000Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
           ($4, '第一话60页', 1, 60, NULL, $5, 'Published', '2026-12-03T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($4, '第二话40页', 2, 40, NULL, $6, 'Published', '2026-12-05T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($7, '已发布499页', 1, 499, NULL, $8, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($9, '已发布500页', 1, 500, NULL, $10, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($11, '已发布0页', 1, 0, NULL, $12, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($13, '已发布29999字', 1, NULL, 29999, $14, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($15, '已发布30000字', 1, NULL, 30000, $16, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($17, '第一章60000字', 1, NULL, 60000, $18, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($17, '第二章59999字', 2, NULL, 59999, $19, 'Published', '2026-12-06T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($20, '已发布120000字', 1, NULL, 120000, $21, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP),
           ($22, '已发布空字数', 1, NULL, NULL, $23, 'Published', '2026-12-04T00:00:00.000Z', NULL, CURRENT_TIMESTAMP)`,
        [
          mangaShortId,
          rM1,
          rM2,
          mangaMultiMediumId,
          rM3,
          rM4,
          mangaUpperMediumId,
          rM5,
          mangaLongId,
          rM6,
          mangaMissingVolumeId,
          rM7,
          novelShortId,
          rN1,
          novelMediumId,
          rN2,
          novelUpperMediumId,
          rN3,
          rN4,
          novelLongId,
          rN5,
          novelMissingVolumeId,
          rN6,
        ],
      );

      await db.exec(await readMigrationSql(targetName));

      const works = await db.query<{
        id: number;
        length_type: string;
        published_at: Date | null;
      }>(`SELECT "id", "length_type", "published_at" FROM "Work" ORDER BY "id"`);
      const byId = new Map(works.rows.map((row) => [row.id, row]));

      expect(byId.get(mangaShortId)?.length_type).toBe('Short');
      // 缺失 published_at 取最早已发布章（2026-12-02），不取 last_chapter_published_at（2026-12-10）
      expect(byId.get(mangaShortId)?.published_at?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
      expect(byId.get(mangaMultiMediumId)?.length_type).toBe('Medium');
      // 已有非空 published_at 不被覆盖
      expect(byId.get(mangaMultiMediumId)?.published_at?.toISOString()).toBe(
        '2026-11-01T00:00:00.000Z',
      );
      expect(byId.get(mangaUpperMediumId)?.length_type).toBe('Medium');
      expect(byId.get(mangaLongId)?.length_type).toBe('Long');
      expect(byId.get(mangaMissingVolumeId)?.length_type).toBe('Medium');
      expect(byId.get(novelShortId)?.length_type).toBe('Short');
      expect(byId.get(novelMediumId)?.length_type).toBe('Medium');
      expect(byId.get(novelUpperMediumId)?.length_type).toBe('Medium');
      expect(byId.get(novelLongId)?.length_type).toBe('Long');
      expect(byId.get(novelMissingVolumeId)?.length_type).toBe('Long');
      expect(byId.get(emptyDraftId)?.length_type).toBe('Short');
      expect(byId.get(emptyDraftId)?.published_at).toBeNull();
      expect(byId.get(deletedWorkId)?.length_type).toBe('Long');

      // 校验默认值为 Short 且部分排序索引已创建
      const insertedDefault = await db.query<{ length_type: string }>(
        `INSERT INTO "Work" ("title", "content_type", "author", "updated_at")
         VALUES ('默认篇幅作品', 'Manga', '作者', CURRENT_TIMESTAMP)
         RETURNING "length_type"`,
      );
      expect(insertedDefault.rows[0]?.length_type).toBe('Short');

      const idx = await db.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'Work_content_type_status_published_at_active_idx'`,
      );
      expect(idx.rows).toHaveLength(1);
      expect(idx.rows[0]?.indexdef).toContain('WHERE (deleted_at IS NULL)');
      expect(idx.rows[0]?.indexdef).toContain('published_at DESC NULLS LAST');
    });
  }, 30000);
});

describe('Prisma error guards', () => {
  it('按 PostgreSQL SQLSTATE 与约束名准确识别唯一、外键与 CHECK 约束错误', () => {
    const uniqueErr = new SqlQueryError('duplicate key', {
      sqlState: PG_SQLSTATE.UNIQUE_VIOLATION,
      constraint: 'Work_title_active_key',
    });
    const fkErr = new SqlQueryError('fk violation', {
      sqlState: PG_SQLSTATE.FOREIGN_KEY_VIOLATION,
      constraint: 'Chapter_work_id_fkey',
    });
    const checkErr = new SqlQueryError('check violation', {
      sqlState: PG_SQLSTATE.CHECK_VIOLATION,
      constraint: 'Resource_size_non_negative_check',
    });
    const otherErr = new Error('plain error');

    expect(isSqlQueryError(uniqueErr)).toBe(true);
    expect(isSqlQueryError(otherErr)).toBe(false);

    expect(isUniqueConstraintError(uniqueErr)).toBe(true);
    expect(isUniqueConstraintError(uniqueErr, 'Work_title_active_key')).toBe(true);
    expect(isUniqueConstraintError(uniqueErr, 'other_key')).toBe(false);
    expect(isUniqueConstraintError(fkErr)).toBe(false);

    expect(isForeignKeyError(fkErr)).toBe(true);
    expect(isForeignKeyError(fkErr, 'Chapter_work_id_fkey')).toBe(true);
    expect(isForeignKeyError(uniqueErr)).toBe(false);

    expect(isCheckConstraintError(checkErr, 'Resource_size_non_negative_check')).toBe(true);
    expect(isCheckConstraintError(uniqueErr)).toBe(false);
  });
});
