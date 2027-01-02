import type { DbClient } from '@moelian/db';
import { contract, joinSql, pgIdent } from '@moelian/db';

const ALLOWED_TEST_DB_NAME = 'moelian_api_test';
const TRUNCATE_TABLES = joinSql(
  Object.keys(contract.storage.namespaces.public.entries.table).map((name) => pgIdent(name)),
);

export const assertIsolatedTestDb = (connectionString: string): void => {
  const parsed = new URL(connectionString);
  const dbName = parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname;
  if (dbName !== ALLOWED_TEST_DB_NAME) {
    throw new Error(
      `拒绝连接非隔离测试库 ${dbName}，API_TEST_DATABASE_URL 必须指向 ${ALLOWED_TEST_DB_NAME}`,
    );
  }
};

/** 单条 TRUNCATE ... RESTART IDENTITY CASCADE 清空隔离测试库全量业务表（含分区表）。 */
export const resetApiTestDatabase = async (db: DbClient): Promise<void> => {
  await db.execute(
    db.raw.sql`TRUNCATE TABLE ${TRUNCATE_TABLES} RESTART IDENTITY CASCADE`.affectedCount().build(),
  );
};
