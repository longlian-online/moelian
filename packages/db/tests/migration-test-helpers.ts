import { PGlite } from '@electric-sql/pglite';

export const EXPECTED_ANALYTICS_PARTITIONS = [
  'AnalyticsEvent_202611',
  'AnalyticsEvent_202612',
  'AnalyticsEvent_202701',
  'AnalyticsEvent_202702',
  'AnalyticsEvent_202703',
  'AnalyticsEvent_202704',
  'AnalyticsEvent_202705',
  'AnalyticsEvent_202706',
  'AnalyticsEvent_202707',
  'AnalyticsEvent_202708',
  'AnalyticsEvent_202709',
  'AnalyticsEvent_202710',
  'AnalyticsEvent_202711',
  'AnalyticsEvent_202712',
  'AnalyticsEvent_default',
] as const;

export const EXPECTED_ANALYTICS_PARENT_INDEX_COUNT = 11;

export const PG_ERROR_CODE = {
  RESTRICT_VIOLATION: '23001',
  UNIQUE_VIOLATION: '23505',
  CHECK_VIOLATION: '23514',
} as const;

export const withPglite = async <T>(run: (db: PGlite) => Promise<T>): Promise<T> => {
  const db = new PGlite();
  try {
    return await run(db);
  } finally {
    await db.close();
  }
};
