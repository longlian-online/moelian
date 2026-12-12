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
  'Work_title_active_key',
];

const EXPECTED_CHECK_CONSTRAINTS = [
  'Chapter_counts_non_negative_check',
  'Chapter_published_requires_product_check',
  'Chapter_sort_order_positive_check',
  'Resource_size_non_negative_check',
  'UserEmailVerification_attempts_nonnegative',
  'User_email_normalized',
  'User_username_normalized',
];

describe('packages/db migrations replay', () => {
  it('原地改名后保留已有账号、会话关联和验证码记录', async () => {
    const renameMigration = '20261212000000_rename_reader_accounts_to_users';
    const names = await listMigrationNames();
    expect(names).toContain(renameMigration);

    await withPglite(async (db) => {
      for (const name of names.slice(0, names.indexOf(renameMigration))) {
        await db.exec(await readMigrationSql(name));
      }
      await db.exec(`
        INSERT INTO "Reader" ("username", "email", "password_hash", "updated_at")
        VALUES ('legacy_reader', 'legacy@example.test', 'legacy-hash', CURRENT_TIMESTAMP);
        INSERT INTO "ReaderSession" ("id", "reader_id", "token_hash", "expires_at")
        SELECT '00000000-0000-0000-0000-000000000001', "id", 'session-hash', CURRENT_TIMESTAMP
        FROM "Reader" WHERE "username" = 'legacy_reader';
        INSERT INTO "ReaderEmailVerification" ("email", "id", "code_hash", "attempts", "expires_at")
        VALUES ('pending@example.test', '00000000-0000-0000-0000-000000000002', 'code-hash', 1, CURRENT_TIMESTAMP);
      `);

      for (const name of names.slice(names.indexOf(renameMigration))) {
        await db.exec(await readMigrationSql(name));
      }

      const account = await db.query(`
        SELECT u."id", u."password_hash", s."user_id"
        FROM "User" u JOIN "UserSession" s ON s."user_id" = u."id"
        WHERE u."username" = 'legacy_reader'
      `);
      expect(account.rows).toEqual([{ id: 1, password_hash: 'legacy-hash', user_id: 1 }]);
      const codes = await db.query('SELECT "attempts", "purpose" FROM "UserEmailVerification"');
      expect(codes.rows).toEqual([{ attempts: 1, purpose: 'REGISTER' }]);
      const nextUser = await db.query(`
        INSERT INTO "User" ("username", "email", "password_hash", "updated_at")
        VALUES ('new_reader', 'new@example.test', 'new-hash', CURRENT_TIMESTAMP) RETURNING "id"
      `);
      expect(nextUser.rows).toEqual([{ id: 2 }]);
    });
  }, 30000);

  it('按时间顺序回放迁移，验证所有表、枚举、伴生约束与分区', async () => {
    const names = await listMigrationNames();
    expect(names).toHaveLength(21);
    expect(names.indexOf(SCHEMA_V2_UPGRADE_MIGRATION)).toBe(12);
    expect(EXPECTED_ENUMS).toHaveLength(12);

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
