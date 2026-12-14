import { readFile } from 'node:fs/promises';

import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

import {
  listMigrationNames,
  readMigrationSql,
  SCHEMA_V2_UPGRADE_MIGRATION,
} from '../src/migrations';
import { EXPECTED_ANALYTICS_PARTITIONS, PG_ERROR_CODE, withPglite } from './migration-test-helpers';

const PRISMA_SCRIPTS_DIR = new URL('../prisma/scripts/', import.meta.url);

const readSqlScript = (filename: string) => readFile(new URL(filename, PRISMA_SCRIPTS_DIR), 'utf8');

const replayLegacyMigrations = async (db: PGlite) => {
  const allNames = await listMigrationNames();
  const upgradeIndex = allNames.indexOf(SCHEMA_V2_UPGRADE_MIGRATION);
  expect(upgradeIndex).toBe(12);

  for (const name of allNames.slice(0, upgradeIndex)) {
    await db.exec(await readMigrationSql(name));
  }
};

const runV2UpgradeMigration = async (db: PGlite) => {
  await db.exec(await readMigrationSql(SCHEMA_V2_UPGRADE_MIGRATION));
};

const V2_POSTFLIGHT_CUTOFF_MIGRATION = '20261209000000_drop_staging_units';

const runV2PostUpgradeMigrations = async (db: PGlite) => {
  const allNames = await listMigrationNames();
  const upgradeIndex = allNames.indexOf(SCHEMA_V2_UPGRADE_MIGRATION);
  const cutoffIndex = allNames.indexOf(V2_POSTFLIGHT_CUTOFF_MIGRATION);
  expect(cutoffIndex).toBeGreaterThan(upgradeIndex);
  for (const name of allNames.slice(upgradeIndex + 1, cutoffIndex + 1)) {
    await db.exec(await readMigrationSql(name));
  }
};

const runRemainingMigrationsAfterV2Cutoff = async (db: PGlite) => {
  const allNames = await listMigrationNames();
  const cutoffIndex = allNames.indexOf(V2_POSTFLIGHT_CUTOFF_MIGRATION);
  for (const name of allNames.slice(cutoffIndex + 1)) {
    await db.exec(await readMigrationSql(name));
  }
};

const findCheckRows = (
  results: Array<{ rows: Array<unknown> }>,
  checkId: string,
): Array<Record<string, unknown>> => {
  for (const result of results) {
    const first = result.rows[0];
    if (
      typeof first === 'object' &&
      first !== null &&
      'check_id' in first &&
      first.check_id === checkId
    ) {
      return result.rows.filter(
        (row): row is Record<string, unknown> => typeof row === 'object' && row !== null,
      );
    }
  }
  return [];
};

const getPgErrorCode = (error: unknown): string | undefined => {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
};

const expectPgErrorCode = async (
  promise: Promise<unknown>,
  expectedCode: string,
  expectedMessageSubstring: string,
) => {
  try {
    await promise;
    expect.unreachable(`Expected PostgreSQL error ${expectedCode}, but query succeeded`);
  } catch (error: unknown) {
    expect(getPgErrorCode(error)).toBe(expectedCode);
    expect(error instanceof Error ? error.message : String(error)).toContain(
      expectedMessageSubstring,
    );
  }
};

const readRollbackState = async (db: PGlite) => {
  // 显式结束失败的 BEGIN 事务块以校验库内表与枚举均原子回滚。
  await db.exec('ROLLBACK');

  const tables = await db.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('User', 'Admin')
     ORDER BY table_name`,
  );
  const accountStatusEnum = await db.query<{ typname: string }>(
    `SELECT typname FROM pg_type WHERE typname = 'AccountStatus'`,
  );
  return {
    tables: tables.rows.map((row) => row.table_name),
    accountStatusEnums: accountStatusEnum.rows.map((row) => row.typname),
  };
};

const EXPECTED_ROLLED_BACK_STATE = { tables: ['User'], accountStatusEnums: [] };

const seedLegacyDirtyDataset = async (db: PGlite) => {
  await db.exec(`
    CREATE TABLE "WorkMetricBucket" ("id" SERIAL PRIMARY KEY);
    CREATE TABLE "WorkVisitDaily" ("id" SERIAL PRIMARY KEY);
    CREATE TABLE "WorkVisitReceipt" ("id" SERIAL PRIMARY KEY);

    INSERT INTO "WorkType" ("id", "label") VALUES (1, 'LegacyType');
    INSERT INTO "DeadMessage" ("id", "subject", "data") VALUES (1, 'legacy.subject', '{}');

    INSERT INTO "Resource" ("id", "type", "key", "name", "ext", "size", "status", "created_at", "updated_at")
    VALUES
      (1, 'Avatar', 'Avatar/active-admin.webp', 'a1', 'webp', 1024, 'Enable', '2025-06-01 01:02:03.456', '2025-06-01 01:02:03.456'),
      (2, 'Avatar', 'Avatar/deleted-admin.webp', 'a2', 'webp', 2048, 'Enable', '2025-01-01 00:00:00', '2025-01-01 00:00:00'),
      (3, 'Cover', 'Cover/active-work.webp', 'c1', 'webp', 4096, 'Enable', '2025-06-01 02:00:00', '2025-06-01 02:00:00'),
      (4, 'Cover', 'Cover/deleted-work.webp', 'c2', 'webp', 4096, 'Enable', '2025-01-01 00:00:00', '2025-01-01 00:00:00'),
      (5, 'Cover', 'Cover/deleted-tag.webp', 'c3', 'webp', 4096, 'Enable', '2025-01-01 00:00:00', '2025-01-01 00:00:00'),
      (6, 'Manga', 'Manga/legacy-zip-ch1.zip', 'old-zip', 'zip', 99999, 'Enable', '2025-06-01 03:00:00', '2025-06-01 03:00:00'),
      (7, 'ExtractManga', 'ExtractManga/ch1/', 'ch1', 'dir', 50000, 'Enable', '2025-06-01 03:05:00', '2025-06-01 03:05:00'),
      (8, 'ExtractManga', 'ExtractManga/ch2/', 'ch2', 'dir', 60000, 'Enable', '2025-06-02 04:00:00', '2025-06-02 04:00:00'),
      (9, 'ExtractManga', 'ExtractManga/deleted-ch/', 'ch-del', 'dir', 30000, 'Enable', '2025-01-01 00:00:00', '2025-01-01 00:00:00'),
      (10, 'ExtractNovel', 'ExtractNovel/novel-ch1/', 'n1', 'dir', 12000, 'Enable', '2025-06-03 05:00:00', '2025-06-03 05:00:00'),
      (11, 'Cover', 'Cover/pending-orphan.webp', 'orphan', 'webp', 1000, 'Disable', '2025-06-01 00:00:00', '2025-06-01 00:00:00'),
      (12, 'ExtractManga', 'ExtractManga/draft-work-ch1/', 'dw1', 'dir', 22000, 'Enable', '2025-06-04 09:00:00', '2025-06-04 09:00:00');
    SELECT setval('"Resource_id_seq"', 12, true);

    INSERT INTO "User" ("id", "username", "nickname", "password", "avatar_id", "status", "role", "created_at", "updated_at", "deleted_at")
    VALUES
      (1, 'alice', 'Alice', 'hash1', 1, 'Enable', 'Normal', '2025-06-01 01:02:03.456', NULL, NULL),
      (2, 'bob', 'Bob', 'hash2', NULL, 'Disable', 'SuperAdmin', '2025-06-02 00:00:00', '2025-06-02 01:00:00', NULL),
      (3, 'retired_alice', 'Old Alice', 'hash3', 2, 'Enable', 'Normal', '2025-01-01 00:00:00', '2025-01-02 00:00:00', '2025-02-01 00:00:00');
    SELECT setval('"User_id_seq"', 3, true);

    INSERT INTO "RefreshSession" ("id", "user_id", "family_id", "token_hash", "expires_at", "created_at")
    VALUES (
      '10000000-0000-4000-8000-000000000001',
      1,
      '20000000-0000-4000-8000-000000000001',
      'token-hash-1',
      '2026-12-31T00:00:00Z',
      '2026-12-01T00:00:00Z'
    );

    INSERT INTO "Work" (
      "id", "biz_no", "title", "type_id", "content_type", "author", "group", "description",
      "status", "serial_status", "length_type", "creator_id", "cover_id",
      "created_at", "updated_at", "deleted_at"
    )
    VALUES
      (1, 'W1', '星河百合', 1, 'Manga', 'Author A', 'Group A', 'Desc 1', 'Enable', 'Serializing', 'Medium', 1, 3, '2025-06-01 00:00:00', NULL, NULL),
      (2, 'W2', '空壳作品', 1, 'Manga', 'Author B', NULL, 'Desc 2', 'Enable', 'Serializing', 'Short', 1, NULL, '2025-06-02 00:00:00', '2025-06-02 01:00:00', NULL),
      (3, 'W3', '星河百合', 1, 'Manga', 'Author A', NULL, 'Deleted Dup', 'Enable', 'Completed', 'Short', 1, 4, '2025-01-01 00:00:00', '2025-01-02 00:00:00', '2025-02-01 00:00:00'),
      (4, 'W4', '旧版小说', 1, 'Novel', 'Author C', NULL, 'Novel Desc', 'Enable', 'Completed', 'Long', 1, NULL, '2025-06-03 00:00:00', '2025-06-03 01:00:00', NULL),
      (5, 'W5', '暂下架有章作品', 1, 'Manga', 'Author D', NULL, 'Unpublished', 'Disable', 'Serializing', 'Short', 1, NULL, '2025-06-04 00:00:00', '2025-06-04 01:00:00', NULL);
    SELECT setval('"Work_id_seq"', 5, true);

    -- Tag #5 刻意与活跃 Work #1 共享封面 Resource #3，验证跨表活跃保护不会误将封面置 Pending。
    INSERT INTO "Tag" ("id", "content", "cover_id", "created_at", "updated_at", "deleted_at")
    VALUES
      (1, 'HE', NULL, '2025-06-01 00:00:00', NULL, NULL),
      (2, 'be', NULL, '2025-06-01 00:00:00', '2025-06-01 01:00:00', NULL),
      (3, '校园', NULL, '2025-06-01 00:00:00', '2025-06-01 01:00:00', NULL),
      (4, 'he', 5, '2025-01-01 00:00:00', '2025-01-02 00:00:00', '2025-02-01 00:00:00'),
      (5, '共享封面旧标签', 3, '2025-01-01 00:00:00', '2025-01-02 00:00:00', '2025-02-01 00:00:00');
    SELECT setval('"Tag_id_seq"', 5, true);

    INSERT INTO "WorkTags" ("id", "work_id", "tag_id", "created_at")
    VALUES
      (1, 1, 1, '2025-06-01 00:00:00'),
      (2, 1, 3, '2025-06-01 00:00:00'),
      (3, 3, 3, '2025-01-01 00:00:00');
    SELECT setval('"WorkTags_id_seq"', 3, true);

    INSERT INTO "Chapter" (
      "id", "biz_no", "work_id", "no", "priority", "title", "total_page",
      "product_id", "content_id", "content_type", "status", "uploader_id",
      "created_at", "updated_at", "deleted_at"
    )
    VALUES
      (1, 'C1', 1, 1, 0, '第 1 话', 24, 7, 6, 'Manga', 'Enable', 1, '2025-06-01 10:00:00', '2025-06-01 12:00:00', NULL),
      (2, 'C2', 1, 2, 10, '第 2 话', 28, 8, NULL, 'Manga', 'Enable', 1, '2025-06-05 08:00:00', NULL, NULL),
      (3, 'C3', 1, 3, 35, '草稿话', 0, NULL, NULL, 'Manga', 'Disable', 1, '2025-06-06 00:00:00', '2025-06-06 00:00:00', NULL),
      (4, 'C4', 1, 4, 5, '第 1 话', 18, 9, NULL, 'Manga', 'Enable', 1, '2025-01-01 00:00:00', '2025-01-02 00:00:00', '2025-02-01 00:00:00'),
      (5, 'C5', 2, 1, 10, '空壳作品草稿', NULL, NULL, NULL, 'Manga', 'Disable', 1, '2025-06-02 02:00:00', '2025-06-02 02:00:00', NULL),
      (6, 'C6', 4, 1, 0, '第一章', NULL, 10, NULL, 'Novel', 'Enable', 1, '2025-06-03 06:00:00', '2025-06-03 07:00:00', NULL),
      (7, 'C7', 5, 1, 10, '草稿作已发章', 12, 12, NULL, 'Manga', 'Enable', 1, '2025-06-04 08:00:00', '2025-06-04 09:00:00', NULL);
    SELECT setval('"Chapter_id_seq"', 7, true);

    INSERT INTO "UploadBatch" (
      "id", "request_id", "owner_id", "work_id", "content_type", "status",
      "created_at", "expires_at", "cleaned_at"
    )
    VALUES
      ('30000000-0000-4000-8000-000000000001', 'req-pending', 1, 1, 'Manga', 'Pending', '2025-06-10 00:00:00', '2025-06-11 00:00:00', NULL),
      ('30000000-0000-4000-8000-000000000002', 'req-done', 1, 1, 'Manga', 'Completed', '2025-06-09 00:00:00', '2025-06-10 00:00:00', '2025-06-10 01:00:00');

    INSERT INTO "UploadBatchChapter" (
      "id", "batch_id", "client_id", "title", "no",
      "target_chapter_id", "original_product_id", "original_content_id", "chapter_id",
      "prefix", "files"
    )
    VALUES
      (1, '30000000-0000-4000-8000-000000000001', 'cli-1', '批次章 1', 1, 999999, NULL, NULL, NULL, 'UploadStaging/b1/c1/', '[{"key":"a.webp","chapterPriority":25}]'::jsonb),
      (2, '30000000-0000-4000-8000-000000000001', 'cli-2', '批次章 2', 2, NULL, NULL, NULL, 888888, 'UploadStaging/b1/c2/', '[{"key":"b.webp"}]'::jsonb),
      (3, '30000000-0000-4000-8000-000000000002', 'cli-3', '批次章 3', 0, 1, 7, 6, 1, 'UploadStaging/b2/c3/', '[{"key":"c.webp","chapterPriority":0}]'::jsonb);
    SELECT setval('"UploadBatchChapter_id_seq"', 3, true);

    INSERT INTO "AnalyticsEvent" ("event_id", "event_type", "work_id", "chapter_id", "received_at", "properties")
    VALUES
      ('40000000-0000-4000-8000-000000000001', 'work_detail_view', 1, NULL, '2026-11-15T12:00:00+08:00', '{"src":"p1"}'),
      ('40000000-0000-4000-8000-000000000002', 'chapter_view', 1, 1, '2026-12-15T12:00:00+08:00', '{"src":"p2"}'),
      ('40000000-0000-4000-8000-000000000003', 'chapter_complete', 1, 2, '2027-01-15T12:00:00+08:00', '{"src":"p3"}'),
      ('40000000-0000-4000-8000-000000000004', 'site_stay', NULL, NULL, '2028-01-15T12:00:00+08:00', '{"src":"p4"}');

    INSERT INTO "ReaderClassificationSubmission" ("id", "work_id", "chapter_id", "scene", "ending_tag_id", "request_id")
    VALUES (1, 1, 1, 'FirstChapter', 1, '50000000-0000-4000-8000-000000000001');
    SELECT setval('"ReaderClassificationSubmission_id_seq"', 1, true);

    INSERT INTO "ReaderClassificationSubmissionTag" ("submission_id", "tag_id")
    VALUES (1, 3);

    INSERT INTO "Feedback" ("id", "content", "contact", "created_at")
    VALUES (1, '很喜欢这个站点！', 'reader@example.com', '2025-06-01 08:30:00');
    SELECT setval('"Feedback_id_seq"', 1, true);
  `);
};

describe('packages/db v2 in-place migration regression', () => {
  it('用例 1：非 UTC 会话全量脏数据原位升级，零丢数、零时区漂移、7 项回填、只读预检/核验与 15 分区完好', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await db.exec("SET TIME ZONE 'Asia/Shanghai'");
      await seedLegacyDirtyDataset(db);

      const preflightResults = await db.exec(await readSqlScript('v2-preflight-check.sql'));
      expect(findCheckRows(preflightResults, '4C_cross_table_shared_resources')).toHaveLength(1);

      const analyticsBefore = await db.query<{ event_id: string; partition: string }>(
        `SELECT "event_id"::text, tableoid::regclass::text AS partition
         FROM "AnalyticsEvent"
         ORDER BY "received_at" ASC`,
      );

      const beforeUpgradeAt = (
        await db.query<{ now: string }>('SELECT CURRENT_TIMESTAMP::text AS now')
      ).rows[0]?.now;
      expect(beforeUpgradeAt).toBeDefined();

      await runV2UpgradeMigration(db);

      // 验证 UTC 瞬时无 8 小时漂移，且 NULL updated_at 已回填为 created_at。
      const admins = await db.query<{
        id: number;
        username: string;
        status: string;
        avatar_id: number | null;
        created_utc: string;
        updated_utc: string;
      }>(
        `SELECT
           "id", "username", "status"::text, "avatar_id",
           TO_CHAR("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_utc,
           TO_CHAR("updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_utc
         FROM "Admin"
         ORDER BY "id"`,
      );
      expect(admins.rows).toEqual([
        {
          id: 1,
          username: 'alice',
          status: 'Active',
          avatar_id: 1,
          created_utc: '2025-06-01T01:02:03.456Z',
          updated_utc: '2025-06-01T01:02:03.456Z',
        },
        {
          id: 2,
          username: 'bob',
          status: 'Disabled',
          avatar_id: null,
          created_utc: '2025-06-02T00:00:00.000Z',
          updated_utc: '2025-06-02T01:00:00.000Z',
        },
        {
          id: 3,
          username: 'retired_alice',
          status: 'Active',
          avatar_id: null,
          created_utc: '2025-01-01T00:00:00.000Z',
          updated_utc: '2025-01-02T00:00:00.000Z',
        },
      ]);

      const sessions = await db.query<{ id: string; admin_id: number }>(
        'SELECT "id"::text, "admin_id" FROM "AdminRefreshSession"',
      );
      expect(sessions.rows).toEqual([{ id: '10000000-0000-4000-8000-000000000001', admin_id: 1 }]);

      const tags = await db.query<{
        id: number;
        name: string;
        kind: string;
        cover_id: number | null;
      }>('SELECT "id", "name", "kind"::text, "cover_id" FROM "Tag" ORDER BY "id"');
      expect(tags.rows).toEqual([
        { id: 1, name: 'HE', kind: 'Ending', cover_id: null },
        { id: 2, name: 'be', kind: 'Ending', cover_id: null },
        { id: 3, name: '校园', kind: 'Genre', cover_id: null },
        { id: 4, name: 'he', kind: 'Ending', cover_id: null },
        { id: 5, name: '共享封面旧标签', kind: 'Genre', cover_id: null },
      ]);

      const chapters = await db.query<{
        id: number;
        work_id: number;
        sort_order: number;
        page_count: number | null;
        word_count: number | null;
        product_id: number | null;
        status: string;
        published_utc: string | null;
      }>(
        `SELECT
           "id", "work_id", "sort_order", "page_count", "word_count", "product_id",
           "status"::text,
           TO_CHAR("published_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS published_utc
         FROM "Chapter"
         ORDER BY "id"`,
      );
      expect(chapters.rows).toEqual([
        {
          id: 1,
          work_id: 1,
          sort_order: 1,
          page_count: 24,
          word_count: null,
          product_id: 7,
          status: 'Published',
          published_utc: '2025-06-01T12:00:00.000Z',
        },
        {
          id: 2,
          work_id: 1,
          sort_order: 2,
          page_count: 28,
          word_count: null,
          product_id: 8,
          status: 'Published',
          published_utc: '2025-06-05T08:00:00.000Z',
        },
        {
          id: 3,
          work_id: 1,
          sort_order: 3,
          page_count: 0,
          word_count: null,
          product_id: null,
          status: 'Draft',
          published_utc: null,
        },
        {
          id: 4,
          work_id: 1,
          sort_order: 4,
          page_count: 18,
          word_count: null,
          product_id: null,
          status: 'Draft',
          published_utc: null,
        },
        {
          id: 5,
          work_id: 2,
          sort_order: 1,
          page_count: null,
          word_count: null,
          product_id: null,
          status: 'Draft',
          published_utc: null,
        },
        {
          id: 6,
          work_id: 4,
          sort_order: 1,
          page_count: null,
          word_count: null,
          product_id: 10,
          status: 'Published',
          published_utc: '2025-06-03T07:00:00.000Z',
        },
        {
          id: 7,
          work_id: 5,
          sort_order: 1,
          page_count: 12,
          word_count: null,
          product_id: 12,
          status: 'Published',
          published_utc: '2025-06-04T09:00:00.000Z',
        },
      ]);

      const works = await db.query<{
        id: number;
        status: string;
        cover_id: number | null;
        published_utc: string | null;
        last_chapter_utc: string | null;
      }>(
        `SELECT
           "id", "status"::text, "cover_id",
           TO_CHAR("published_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS published_utc,
           TO_CHAR("last_chapter_published_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_chapter_utc
         FROM "Work"
         ORDER BY "id"`,
      );
      expect(works.rows).toEqual([
        {
          id: 1,
          status: 'Published',
          cover_id: 3,
          published_utc: '2025-06-01T12:00:00.000Z',
          last_chapter_utc: '2025-06-05T08:00:00.000Z',
        },
        {
          id: 2,
          status: 'Draft',
          cover_id: null,
          published_utc: null,
          last_chapter_utc: null,
        },
        {
          id: 3,
          status: 'Draft',
          cover_id: null,
          published_utc: null,
          last_chapter_utc: null,
        },
        {
          id: 4,
          status: 'Published',
          cover_id: null,
          published_utc: '2025-06-03T07:00:00.000Z',
          last_chapter_utc: '2025-06-03T07:00:00.000Z',
        },
        {
          id: 5,
          status: 'Draft',
          cover_id: null,
          published_utc: null,
          last_chapter_utc: '2025-06-04T09:00:00.000Z',
        },
      ]);

      const workTags = await db.query<{ work_id: number; tag_id: number }>(
        'SELECT "work_id", "tag_id" FROM "WorkTag" ORDER BY "work_id", "tag_id"',
      );
      expect(workTags.rows).toEqual([
        { work_id: 1, tag_id: 1 },
        { work_id: 1, tag_id: 3 },
      ]);

      // 旧 Manga 归档已删除；解绑资源刷新 updated_at 保留宽限期；跨表共享封面 Resource #3 仍保持 Active。
      const resources = await db.query<{
        id: number;
        type: string;
        status: string;
        refreshed: boolean;
      }>(
        `SELECT
           "id", "type"::text, "status"::text,
           ("updated_at" >= $1::timestamptz) AS refreshed
         FROM "Resource"
         ORDER BY "id"`,
        [beforeUpgradeAt],
      );
      expect(resources.rows.map((row) => row.id)).not.toContain(6);
      for (const unboundId of [2, 4, 5, 9]) {
        const row = resources.rows.find((item) => item.id === unboundId);
        expect(row).toEqual(expect.objectContaining({ status: 'Pending', refreshed: true }));
      }
      expect(resources.rows.find((item) => item.id === 3)).toEqual(
        expect.objectContaining({ type: 'Cover', status: 'Active', refreshed: false }),
      );
      expect(resources.rows.find((item) => item.id === 7)).toEqual(
        expect.objectContaining({ type: 'ExtractManga', status: 'Active', refreshed: false }),
      );
      expect(resources.rows.find((item) => item.id === 11)).toEqual(
        expect.objectContaining({ status: 'Pending', refreshed: false }),
      );

      const batches = await db.query<{ id: string; status: string }>(
        'SELECT "id"::text, "status"::text FROM "UploadBatch" ORDER BY "id"',
      );
      expect(batches.rows).toEqual([
        { id: '30000000-0000-4000-8000-000000000001', status: 'Expired' },
        { id: '30000000-0000-4000-8000-000000000002', status: 'Completed' },
      ]);

      const batchChapters = await db.query<{
        id: number;
        sort_order: number;
        target_chapter_id: number | null;
        chapter_id: number | null;
      }>(
        'SELECT "id", "sort_order", "target_chapter_id", "chapter_id" FROM "UploadBatchChapter" ORDER BY "id"',
      );
      expect(batchChapters.rows).toEqual([
        { id: 1, sort_order: 25, target_chapter_id: null, chapter_id: null },
        { id: 2, sort_order: 20, target_chapter_id: null, chapter_id: null },
        { id: 3, sort_order: 1, target_chapter_id: 1, chapter_id: 1 },
      ]);

      const driftTables = await db.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name IN ('WorkType', 'DeadMessage', 'WorkMetricBucket', 'WorkVisitDaily', 'WorkVisitReceipt')`,
      );
      expect(driftTables.rows).toEqual([]);

      const submissions = await db.query<{
        id: number;
        work_id: number;
        chapter_id: number;
        scene: string;
        ending_tag_id: number | null;
      }>(
        'SELECT "id", "work_id", "chapter_id", "scene"::text, "ending_tag_id" FROM "ReaderClassificationSubmission"',
      );
      expect(submissions.rows).toEqual([
        { id: 1, work_id: 1, chapter_id: 1, scene: 'FirstChapter', ending_tag_id: 1 },
      ]);

      const submissionTags = await db.query<{ submission_id: number; tag_id: number }>(
        'SELECT "submission_id", "tag_id" FROM "ReaderClassificationSubmissionTag"',
      );
      expect(submissionTags.rows).toEqual([{ submission_id: 1, tag_id: 3 }]);

      const feedback = await db.query<{ id: number; created_utc: string }>(
        `SELECT "id", TO_CHAR("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_utc
         FROM "Feedback"`,
      );
      expect(feedback.rows).toEqual([{ id: 1, created_utc: '2025-06-01T08:30:00.000Z' }]);

      const analyticsAfter = await db.query<{ event_id: string; partition: string }>(
        `SELECT "event_id"::text, tableoid::regclass::text AS partition
         FROM "AnalyticsEvent"
         ORDER BY "received_at" ASC`,
      );
      expect(analyticsAfter.rows).toEqual(analyticsBefore.rows);
      expect(analyticsAfter.rows.map((row) => row.partition)).toEqual([
        '"AnalyticsEvent_202611"',
        '"AnalyticsEvent_202612"',
        '"AnalyticsEvent_202701"',
        '"AnalyticsEvent_default"',
      ]);

      const partitionCount = await db.query<{ count: number }>(
        `SELECT COUNT(*)::integer AS count
         FROM pg_inherits
         WHERE inhparent = '"AnalyticsEvent"'::regclass`,
      );
      expect(partitionCount.rows[0]?.count).toBe(EXPECTED_ANALYTICS_PARTITIONS.length);

      await runV2PostUpgradeMigrations(db);

      const postflightResults = await db.exec(await readSqlScript('v2-postflight-verify.sql'));
      const expectedTablesRows = findCheckRows(postflightResults, '1A_expected_12_tables');
      expect(expectedTablesRows).toHaveLength(12);
      expect(expectedTablesRows.every((row) => row.exists_in_public === true)).toBe(true);
      expect(
        findCheckRows(postflightResults, '1B_unexpected_public_tables_should_be_empty'),
      ).toEqual([]);
      expect(findCheckRows(postflightResults, '2_retired_tables_should_be_empty')).toEqual([]);
      expect(findCheckRows(postflightResults, '3A_terminal_enums')).toHaveLength(9);
      expect(findCheckRows(postflightResults, '3B_retired_enums_should_be_empty')).toEqual([]);
      expect(findCheckRows(postflightResults, '4A_partial_unique_indexes')).toHaveLength(4);
      expect(findCheckRows(postflightResults, '4B_check_constraints')).toHaveLength(4);
      expect(findCheckRows(postflightResults, '4C_resource_key_unique_index')).toHaveLength(1);
      expect(findCheckRows(postflightResults, '6A_terminal_row_counts')).toHaveLength(12);
      expect(
        findCheckRows(postflightResults, '6C_empty_published_works_should_be_zero')[0],
      ).toEqual(expect.objectContaining({ violating_work_count: 0 }));
      expect(
        findCheckRows(postflightResults, '6H_active_entity_pending_resources_should_be_zero')[0],
      ).toEqual(expect.objectContaining({ violating_resource_count: 0 }));

      await runRemainingMigrationsAfterV2Cutoff(db);
    });
  }, 30000);

  it('用例 2：4 条部分唯一索引、4 条 CHECK、BigInt 与外键 RESTRICT 真实拦截生效', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await seedLegacyDirtyDataset(db);
      await runV2UpgradeMigration(db);

      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Admin" ("username", "nickname", "password", "updated_at")
           VALUES ('alice', 'Dup Alice', 'hash', CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.UNIQUE_VIOLATION,
        'Admin_username_active_key',
      );
      await db.query(`UPDATE "Admin" SET "deleted_at" = CURRENT_TIMESTAMP WHERE "id" = 1`);
      await db.query(
        `INSERT INTO "Admin" ("username", "nickname", "password", "updated_at")
         VALUES ('alice', 'Reborn Alice', 'hash', CURRENT_TIMESTAMP)`,
      );

      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Work" ("title", "content_type", "author", "length_type", "updated_at")
           VALUES ('星河百合', 'Manga', 'Author X', 'Short', CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.UNIQUE_VIOLATION,
        'Work_title_active_key',
      );
      await db.query(`UPDATE "Work" SET "deleted_at" = CURRENT_TIMESTAMP WHERE "id" = 1`);
      await db.query(
        `INSERT INTO "Work" ("title", "content_type", "author", "length_type", "updated_at")
         VALUES ('星河百合', 'Manga', 'Author X', 'Short', CURRENT_TIMESTAMP)`,
      );

      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "updated_at")
           VALUES (1, '第 1 话', 10, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.UNIQUE_VIOLATION,
        'Chapter_work_id_title_active_key',
      );
      await db.query(
        `UPDATE "Chapter" SET "deleted_at" = CURRENT_TIMESTAMP, "status" = 'Draft' WHERE "id" = 1`,
      );
      await db.query(
        `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "updated_at")
         VALUES (1, '第 1 话', 10, CURRENT_TIMESTAMP)`,
      );

      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Tag" ("name", "kind", "updated_at")
           VALUES ('Be', 'Ending', CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.UNIQUE_VIOLATION,
        'Tag_name_active_key',
      );
      await db.query(`UPDATE "Tag" SET "deleted_at" = CURRENT_TIMESTAMP WHERE "id" = 2`);
      await db.query(
        `INSERT INTO "Tag" ("name", "kind", "updated_at")
         VALUES ('BE', 'Ending', CURRENT_TIMESTAMP)`,
      );

      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "status", "product_id", "updated_at")
           VALUES (2, '无产物发布章', 5, 'Published', NULL, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.CHECK_VIOLATION,
        'Chapter_published_requires_product_check',
      );
      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "updated_at")
           VALUES (2, '零序章', 0, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.CHECK_VIOLATION,
        'Chapter_sort_order_positive_check',
      );
      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "page_count", "updated_at")
           VALUES (2, '负页数章', 6, -1, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.CHECK_VIOLATION,
        'Chapter_counts_non_negative_check',
      );
      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Chapter" ("work_id", "title", "sort_order", "word_count", "updated_at")
           VALUES (4, '负字数章', 2, -10, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.CHECK_VIOLATION,
        'Chapter_counts_non_negative_check',
      );
      await expectPgErrorCode(
        db.query(
          `INSERT INTO "Resource" ("type", "key", "size", "updated_at")
           VALUES ('Cover', 'Cover/negative.webp', -1, CURRENT_TIMESTAMP)`,
        ),
        PG_ERROR_CODE.CHECK_VIOLATION,
        'Resource_size_non_negative_check',
      );

      const largeRes = await db.query<{ size: string }>(
        `INSERT INTO "Resource" ("type", "key", "size", "updated_at")
         VALUES ('ExtractManga', 'ExtractManga/huge/', 5000000000, CURRENT_TIMESTAMP)
         RETURNING "size"::text`,
      );
      expect(largeRes.rows[0]?.size).toBe('5000000000');

      await expectPgErrorCode(
        db.query('DELETE FROM "Tag" WHERE "id" = 1'),
        PG_ERROR_CODE.RESTRICT_VIOLATION,
        'ReaderClassificationSubmission_ending_tag_id_fkey',
      );
    });
  }, 30000);

  it('用例 3：1.2.16（含 WorkHourlyMetric 存量行）升级 v2 时幂等保护生效且热榜数据零丢失', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await db.exec(`
        INSERT INTO "WorkHourlyMetric" ("stat_hour", "work_id", "detail_views", "chapter_views", "chapter_completions")
        VALUES
          ('2026-12-05T10:00:00Z', 101, 42, 128, 88),
          ('2026-12-05T11:00:00Z', 102, 15, 64, 30);
      `);

      await runV2UpgradeMigration(db);

      const metrics = await db.query<{
        work_id: number;
        detail_views: string;
        chapter_views: string;
        chapter_completions: string;
      }>(
        `SELECT "work_id", "detail_views"::text, "chapter_views"::text, "chapter_completions"::text
         FROM "WorkHourlyMetric"
         ORDER BY "work_id"`,
      );
      expect(metrics.rows).toEqual([
        { work_id: 101, detail_views: '42', chapter_views: '128', chapter_completions: '88' },
        { work_id: 102, detail_views: '15', chapter_views: '64', chapter_completions: '30' },
      ]);
    });
  }, 30000);

  it('用例 4：存在活跃上架但无 product_id 的残章时触发护栏并原子回滚整笔事务', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await db.exec(`
        INSERT INTO "Resource" ("id", "type", "key", "name", "ext", "size", "status", "updated_at")
        VALUES (1, 'Novel', 'Novel/legacy-doc.docx', 'ch1', 'docx', 8192, 'Enable', '2025-06-01 00:00:00');
        INSERT INTO "Work" ("id", "biz_no", "title", "content_type", "author", "description", "status", "length_type")
        VALUES (1, 'W-GUARD', '残章测试作', 'Novel', 'Author', '', 'Enable', 'Short');
        INSERT INTO "Chapter" ("id", "biz_no", "work_id", "no", "priority", "title", "content_id", "product_id", "content_type", "status")
        VALUES (1, 'C-GUARD', 1, 1, 10, '仅原件已上架章', 1, NULL, 'Novel', 'Enable');
      `);

      await expect(runV2UpgradeMigration(db)).rejects.toThrow('v2 原位迁移中止');
      expect(await readRollbackState(db)).toEqual(EXPECTED_ROLLED_BACK_STATE);
    });
  }, 30000);

  it('用例 5：阶段 F 唯一约束冲突时，此前阶段已执行的改表与建枚举全部原子回滚', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await db.exec(`
        INSERT INTO "Work" ("id", "biz_no", "title", "content_type", "author", "description", "status", "length_type")
        VALUES
          (1, 'W-DUP-1', '重名活跃作', 'Manga', 'Author A', '', 'Disable', 'Short'),
          (2, 'W-DUP-2', '重名活跃作', 'Manga', 'Author B', '', 'Disable', 'Short');
      `);

      await expectPgErrorCode(
        runV2UpgradeMigration(db),
        PG_ERROR_CODE.UNIQUE_VIOLATION,
        'Work_title_active_key',
      );
      expect(await readRollbackState(db)).toEqual(EXPECTED_ROLLED_BACK_STATE);
    });
  }, 30000);

  it('用例 6：阶段 E 检测到旧 Manga/Novel 资源仍被主表外键引用时中止并原子回滚', async () => {
    await withPglite(async (db) => {
      await replayLegacyMigrations(db);
      await db.exec(`
        INSERT INTO "Resource" ("id", "type", "key", "name", "ext", "size", "status", "updated_at")
        VALUES (1, 'Manga', 'Manga/unexpected-cover.zip', 'bad', 'zip', 4096, 'Enable', '2025-06-01 00:00:00');
        INSERT INTO "Work" ("id", "biz_no", "title", "content_type", "author", "description", "status", "length_type", "cover_id")
        VALUES (1, 'W-LEG', '错挂旧归档封面作', 'Manga', 'Author', '', 'Disable', 'Short', 1);
      `);

      await expect(runV2UpgradeMigration(db)).rejects.toThrow('仍被主表外键引用');
      expect(await readRollbackState(db)).toEqual(EXPECTED_ROLLED_BACK_STATE);
    });
  }, 30000);
});
