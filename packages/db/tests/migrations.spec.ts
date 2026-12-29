import { describe, expect, it } from 'vitest';

import {
  $Enums,
  isForeignKeyError,
  isPrismaKnownRequestError,
  isRecordNotFoundError,
  isUniqueConstraintError,
  Prisma,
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

const EXPECTED_CORE_TABLES = Object.values(Prisma.ModelName).toSorted();
const MANGA_RESOURCE_META_OBJECT_CHECK_RE = /MangaResourceMeta_pages_meta_object_check/;

const EXPECTED_ENUMS = Object.entries($Enums)
  .map(([name, members]) => [name, Object.values(members)] as const)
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
  it('按时间顺序完整回放全部 27 个迁移，终态 22 表、11 枚举值顺序、伴生约束与分区全部就位', async () => {
    const names = await listMigrationNames();
    expect(names).toHaveLength(27);
    expect(names).toContain('20261214000000_add_dual_recommendation');
    expect(names).toContain('20261218020000_user_avatar');
    expect(names).toContain('20261227120000_add_work_search_columns');
    expect(names).toContain('20261227211000_add_recommendation_hourly_metric');
    expect(names).toContain('20261229235500_add_user_shelf_saved_at_index');
    expect(names).toContain('20261230012500_add_chapter_published_timeline_index');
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
});

const createKnownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('test error', {
    code,
    clientVersion: '7.10.1',
  });

describe('Prisma error guards', () => {
  it('按 Prisma 错误码准确识别唯一约束、记录不存在与外键冲突错误', () => {
    const uniqueErr = createKnownError('P2002');
    const notFoundErr = createKnownError('P2025');
    const fkErr = createKnownError('P2003');
    const otherErr = new Error('plain error');

    expect(isPrismaKnownRequestError(uniqueErr)).toBe(true);
    expect(isPrismaKnownRequestError(otherErr)).toBe(false);

    expect(isUniqueConstraintError(uniqueErr)).toBe(true);
    expect(isUniqueConstraintError(notFoundErr)).toBe(false);

    expect(isRecordNotFoundError(notFoundErr)).toBe(true);
    expect(isRecordNotFoundError(uniqueErr)).toBe(false);

    expect(isForeignKeyError(fkErr)).toBe(true);
    expect(isForeignKeyError(uniqueErr)).toBe(false);
  });
});
