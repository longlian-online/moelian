import type { DbClient } from '@moelian/db';
import { all } from '@moelian/db';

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

/** 按外键依赖顺序清空隔离测试库全量业务表，避免用例之间互相污染。 */
export const resetApiTestDatabase = async (db: DbClient): Promise<void> => {
  await db.orm.public.AnalyticsEvent.where(all()).deleteAndCount();
  await db.orm.public.AnalyticsWorkMetric.where(all()).deleteAndCount();
  await db.orm.public.AnalyticsKeywordMetric.where(all()).deleteAndCount();
  await db.orm.public.WorkHourlyMetric.where(all()).deleteAndCount();
  await db.orm.public.RecommendationHourlyMetric.where(all()).deleteAndCount();
  await db.orm.public.RecommendationExclusion.where(all()).deleteAndCount();
  await db.orm.public.ReaderClassificationSubmissionTag.where(all()).deleteAndCount();
  await db.orm.public.ReaderClassificationSubmission.where(all()).deleteAndCount();
  await db.orm.public.Feedback.where(all()).deleteAndCount();
  await db.orm.public.UserReadingHistory.where(all()).deleteAndCount();
  await db.orm.public.UserShelfItem.where(all()).deleteAndCount();
  await db.orm.public.Chapter.where(all()).deleteAndCount();
  await db.orm.public.WorkTag.where(all()).deleteAndCount();
  await db.orm.public.Work.where(all()).deleteAndCount();
  await db.orm.public.Tag.where(all()).deleteAndCount();
  await db.orm.public.AppConfig.where(all()).deleteAndCount();
  await db.orm.public.UserSession.where(all()).deleteAndCount();
  await db.orm.public.AdminRefreshSession.where(all()).deleteAndCount();
  await db.orm.public.Admin.where(all()).deleteAndCount();
  await db.orm.public.MangaResourceMeta.where(all()).deleteAndCount();
  await db.orm.public.Resource.where(all()).deleteAndCount();
  await db.orm.public.User.where(all()).deleteAndCount();
};
