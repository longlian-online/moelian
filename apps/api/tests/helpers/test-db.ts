import type { DbClient } from '@moelian/db';

const ALLOWED_TEST_DB_NAME = 'moelian_api_test';

export const assertIsolatedTestDb = (connectionString: string): void => {
  const parsed = new URL(connectionString);
  const dbName = parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname;
  if (dbName !== ALLOWED_TEST_DB_NAME) {
    throw new Error(
      `拒绝连接非隔离测试库 ${dbName}，API_TEST_DATABASE_URL 必须指向 ${ALLOWED_TEST_DB_NAME}`,
    );
  }
};

/** 按外键依赖顺序清空隔离测试库全量业务与辅助表，避免用例之间互相污染。 */
export const resetApiTestDatabase = async (db: DbClient): Promise<void> => {
  await db.analyticsEvent.deleteMany();
  await db.deadMessage.deleteMany();
  await db.readerClassificationSubmissionTag.deleteMany();
  await db.readerClassificationSubmission.deleteMany();
  await db.feedback.deleteMany();
  await db.uploadBatchChapter.deleteMany();
  await db.uploadBatch.deleteMany();
  await db.chapter.deleteMany();
  await db.workTags.deleteMany();
  await db.work.deleteMany();
  await db.workType.deleteMany();
  await db.tag.deleteMany();
  await db.resource.deleteMany();
  await db.refreshSession.deleteMany();
  await db.user.deleteMany();
};
