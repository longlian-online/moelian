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
  PG_ERROR_CODE,
  withPglite,
} from './migration-test-helpers';

const EXPECTED_CORE_TABLES = Object.values(Prisma.ModelName).toSorted();

const EXPECTED_ENUMS = Object.entries($Enums)
  .map(([name, members]) => [name, Object.values(members)] as const)
  .toSorted(([a], [b]) => a.localeCompare(b));

const RETIRED_TABLES = [
  'DeadMessage',
  'RefreshSession',
  'UploadBatch',
  'UploadBatchChapter',
  'User',
  'WorkTags',
  'WorkType',
];

const EXPECTED_PARTIAL_UNIQUE_INDEXES = [
  'Admin_username_active_key',
  'Chapter_work_id_title_active_key',
  'Tag_name_active_key',
  'Work_title_active_key',
];

const EXPECTED_CHECK_CONSTRAINTS = [
  'Chapter_counts_non_negative_check',
  'Chapter_published_requires_product_check',
  'Chapter_sort_order_positive_check',
  'Resource_size_non_negative_check',
];

describe('packages/db migrations replay', () => {
  it('按时间顺序完整回放全部 14 个迁移，终态 13 表、10 枚举值顺序、伴生约束与分区全部就位', async () => {
    const names = await listMigrationNames();
    expect(names).toHaveLength(14);
    expect(names.indexOf(SCHEMA_V2_UPGRADE_MIGRATION)).toBe(11);
    expect(EXPECTED_CORE_TABLES).toHaveLength(13);
    expect(EXPECTED_ENUMS).toHaveLength(10);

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
      expect(enumNames).toContain('StagingUnitStatus');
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

      const adminRes = await db.query<{ id: number }>(
        `INSERT INTO "Admin" ("username", "nickname", "password", "updated_at")
         VALUES ('staging_tester', 'Staging Tester', 'hash', CURRENT_TIMESTAMP)
         RETURNING "id"`,
      );
      const adminId = adminRes.rows[0]?.id;
      expect(adminId).toBeDefined();

      const workRes = await db.query<{ id: number }>(
        `INSERT INTO "Work" ("title", "content_type", "author", "length_type", "updated_at")
         VALUES ('Staging Work', 'Manga', 'Author', 'Short', CURRENT_TIMESTAMP)
         RETURNING "id"`,
      );
      const workId = workRes.rows[0]?.id;
      expect(workId).toBeDefined();

      const unitId1 = '01950000-0000-7000-8000-000000000001';
      const unitId2 = '01950000-0000-7000-8000-000000000002';
      const unitId3 = '01950000-0000-7000-8000-000000000003';
      await db.query(
        `INSERT INTO "StagingUnit" (
           "id", "request_id", "uploader_id", "content_type", "work_id",
           "title", "prefix", "files", "updated_at", "expires_at"
         ) VALUES (
           $1::uuid, 'req-1', $2, 'Manga', $3,
           '第 1 话', 'UploadStaging/01950000-0000-7000-8000-000000000001/', '[]'::jsonb,
           CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '1 day'
         )`,
        [unitId1, adminId, workId],
      );

      await expect(
        db.query(
          `INSERT INTO "StagingUnit" (
             "id", "request_id", "uploader_id", "content_type",
             "title", "prefix", "files", "updated_at", "expires_at"
           ) VALUES (
             $1::uuid, 'req-1', $2, 'Manga',
             '重复请求', 'UploadStaging/01950000-0000-7000-8000-000000000002/', '[]'::jsonb,
             CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '1 day'
           )`,
          [unitId2, adminId],
        ),
      ).rejects.toMatchObject({ code: PG_ERROR_CODE.UNIQUE_VIOLATION });

      await expect(
        db.query(
          `INSERT INTO "StagingUnit" (
             "id", "request_id", "uploader_id", "content_type",
             "title", "prefix", "files", "updated_at", "expires_at"
           ) VALUES (
             $1::uuid, 'req-2', $2, 'Manga',
             '重复前缀', 'UploadStaging/01950000-0000-7000-8000-000000000001/', '[]'::jsonb,
             CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '1 day'
           )`,
          [unitId3, adminId],
        ),
      ).rejects.toMatchObject({ code: PG_ERROR_CODE.UNIQUE_VIOLATION });

      await db.query(`DELETE FROM "Work" WHERE "id" = $1`, [workId]);
      const afterWorkDelete = await db.query<{ work_id: number | null }>(
        `SELECT "work_id" FROM "StagingUnit" WHERE "id" = $1::uuid`,
        [unitId1],
      );
      expect(afterWorkDelete.rows[0]?.work_id).toBeNull();

      await expect(
        db.query(`DELETE FROM "Admin" WHERE "id" = $1`, [adminId]),
      ).rejects.toMatchObject({ code: PG_ERROR_CODE.RESTRICT_VIOLATION });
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
