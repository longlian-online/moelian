import { readdir, readFile } from 'node:fs/promises';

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
import { applyMigrationsToPglite, listMigrationPackages } from '../src/migrations';
import {
  EXPECTED_ANALYTICS_PARENT_INDEX_COUNT,
  EXPECTED_ANALYTICS_PARTITIONS,
  withPglite,
} from './migration-test-helpers';

const CONTRACT_DIR = new URL('../contract/', import.meta.url);
const PROD_REF_PATH = new URL('../migrations/app/refs/prod.json', import.meta.url);

const EXPECTED_CORE_TABLES = Object.keys(
  contract.storage.namespaces.public.entries.table,
).toSorted();
const MANGA_RESOURCE_META_OBJECT_CHECK_RE = /MangaResourceMeta_pages_meta_object_check/;
const USER_EMAIL_NORMALIZED_CHECK_RE = /User_email_normalized/;
const TAG_ACTIVE_UNIQUE_RE = /Tag_name_active_key|duplicate key value violates unique constraint/;

const EXPECTED_ENUMS = Object.entries(staticDb.nativeEnums.public)
  .map(([name, accessor]) => [name, [...accessor.values]] as const)
  .toSorted(([a], [b]) => a.localeCompare(b));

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

describe('packages/db Prisma 8 契约、策略与迁移基线回放', () => {
  it('contract/*.prisma 所有成员文件首行均声明 // use prisma-8，且 prod ref 锁定安全策略', async () => {
    const entries = await readdir(CONTRACT_DIR, { withFileTypes: true });
    const prismaFiles = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.prisma'))
      .map((entry) => entry.name)
      .toSorted();

    expect(prismaFiles).toContain('base.prisma');
    expect(prismaFiles.length).toBeGreaterThanOrEqual(2);

    for (const fileName of prismaFiles) {
      const content = await readFile(new URL(fileName, CONTRACT_DIR), 'utf8');
      const firstNonEmptyLine = content
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length > 0);
      expect(firstNonEmptyLine, `${fileName} 首行必须声明 // use prisma-8`).toBe('// use prisma-8');
    }

    const prodRef: unknown = JSON.parse(await readFile(PROD_REF_PATH, 'utf8'));
    expect(prodRef).toMatchObject({
      formatVersion: 1,
      hash: contract.storage.storageHash,
      policies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-forbidden',
        },
      },
    });
  });

  it('按迁移图完整回放至当前契约，22 张核心表、11 个枚举、15 条伴生约束与 15 个分区全部就位', async () => {
    const packages = await listMigrationPackages();
    expect(packages.length).toBeGreaterThanOrEqual(1);
    expect(packages[0]?.from).toBeNull();
    expect(packages.at(-1)?.to).toBe(contract.storage.storageHash);
    expect(EXPECTED_CORE_TABLES).toHaveLength(22);
    expect(EXPECTED_ENUMS).toHaveLength(11);

    await withPglite(async (db) => {
      await applyMigrationsToPglite(db);

      const tablesResult = await db.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
         ORDER BY table_name`,
      );
      const nonPartitionTables = tablesResult.rows
        .map((row) => row.table_name)
        .filter((name) => !name.startsWith('AnalyticsEvent_'));
      expect(nonPartitionTables).toEqual(EXPECTED_CORE_TABLES);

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

      const publishIdx = await db.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'Work_content_type_status_published_at_active_idx'`,
      );
      expect(publishIdx.rows).toHaveLength(1);
      expect(publishIdx.rows[0]?.indexdef).toContain('WHERE (deleted_at IS NULL)');
      expect(publishIdx.rows[0]?.indexdef).toContain('published_at DESC NULLS LAST');

      const sessionRevokedIdx = await db.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'UserSession_revoked_at_idx'`,
      );
      expect(sessionRevokedIdx.rows).toHaveLength(1);
      expect(sessionRevokedIdx.rows[0]?.indexdef).toContain('WHERE (revoked_at IS NOT NULL)');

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

      // 校验核心 CHECK 与部分唯一索引的真实执行语义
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

      await expect(
        db.query(
          `INSERT INTO "User" ("nickname", "email", "password_hash", "updated_at")
           VALUES ('读者', 'UPPER@EXAMPLE.COM', 'hash', CURRENT_TIMESTAMP)`,
        ),
      ).rejects.toThrow(USER_EMAIL_NORMALIZED_CHECK_RE);

      await db.query(
        `INSERT INTO "Tag" ("name", "updated_at") VALUES ('School', CURRENT_TIMESTAMP)`,
      );
      await expect(
        db.query(`INSERT INTO "Tag" ("name", "updated_at") VALUES ('school', CURRENT_TIMESTAMP)`),
      ).rejects.toThrow(TAG_ACTIVE_UNIQUE_RE);

      // 按北京时间月界、DEFAULT 分区路由与复合主键约束
      await db.exec("SET TIME ZONE 'America/New_York'");
      const routed = await db.query<{ partition: string }>(
        `INSERT INTO "AnalyticsEvent" (event_id, event_type, received_at)
         VALUES
           ('00000000-0000-4000-8000-000000000011', 'chapter_view', '2026-11-30T23:59:59.999+08:00'),
           ('00000000-0000-4000-8000-000000000012', 'chapter_view', '2026-12-01T00:00:00+08:00'),
           ('00000000-0000-4000-8000-000000000013', 'chapter_view', '2027-01-01T00:00:00+08:00'),
           ('00000000-0000-4000-8000-000000000014', 'chapter_view', '2028-01-01T00:00:00+08:00')
         RETURNING tableoid::regclass::text AS partition`,
      );
      expect(routed.rows.map((row) => row.partition)).toEqual([
        '"AnalyticsEvent_202611"',
        '"AnalyticsEvent_202612"',
        '"AnalyticsEvent_202701"',
        '"AnalyticsEvent_default"',
      ]);

      await db.query(
        `INSERT INTO "AnalyticsEvent" (id, event_id, event_type, received_at)
         VALUES (999, '00000000-0000-4000-8000-000000000021', 'chapter_view', '2027-02-01T00:00:00+08:00')`,
      );
      await expect(
        db.query(
          `INSERT INTO "AnalyticsEvent" (id, event_id, event_type, received_at)
           VALUES (999, '00000000-0000-4000-8000-000000000022', 'chapter_view', '2027-02-01T00:00:00+08:00')`,
        ),
      ).rejects.toThrow('duplicate key value violates unique constraint');
    });
  }, 30_000);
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
    expect(isForeignKeyError(fkErr, 'other_fkey')).toBe(false);

    expect(isCheckConstraintError(checkErr)).toBe(true);
    expect(isCheckConstraintError(checkErr, 'Resource_size_non_negative_check')).toBe(true);
    expect(isCheckConstraintError(checkErr, 'other_check')).toBe(false);
  });
});
