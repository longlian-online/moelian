import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsDateRangeQuery,
  AdminAnalyticsOverviewQuery,
  AdminAnalyticsWorksQuery,
  AdminWorkListItem,
  AnalyticsChapterRankItem,
  AnalyticsChapterSortKey,
  AnalyticsHotKeyword,
  AnalyticsMetrics,
  AnalyticsWorkRankItem,
  AnalyticsWorkSortKey,
} from '@moelian/contracts/admin';
import { SITE_TIME_ZONE, siteDayRange } from '@moelian/contracts/common';
import type { SortOrder } from '@moelian/contracts/common';
import { WORK_ANALYTICS_EVENT_TYPES } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { AnalyticsGranularity, Prisma } from '@moelian/db';

import {
  buildCoveredBuckets,
  buildRawKeywordRowsSql,
  buildRawStayRowsSql,
  buildRawWorkMetricRowsSql,
  buildSliceTimeWhere,
  planAllTimeRollup,
  planRollupWindow,
  WEEK_MS,
} from './analytics-rollup.helper.ts';
import type {
  CoveredBuckets,
  RollupBucketRow,
  RollupQueryPlan,
} from './analytics-rollup.helper.ts';

export const ANALYTICS_WORK_SELECT = {
  id: true,
  title: true,
  content_type: true,
  length_type: true,
} satisfies Prisma.WorkSelect;

export type AnalyticsWorkHeader = Prisma.WorkGetPayload<{
  select: typeof ANALYTICS_WORK_SELECT;
}>;

export type MetricRow = Omit<AnalyticsMetrics, 'completionRate'>;

export type DailyMetricRow = MetricRow & {
  date: string;
};

export type WorkRankRow = Omit<AnalyticsWorkRankItem, 'coverUrl'> & {
  coverKey: string | null;
};

export interface StaySummary {
  averageStayMs: number | null;
  dailyAverageStayMs: Map<string, number>;
}

export type WorkVisitCount = Pick<AdminWorkListItem, 'viewCount' | 'chapterViewCount'>;

export type RankedWorkMetricRow = Pick<AdminWorkListItem, 'id' | 'viewCount' | 'chapterViewCount'>;

export interface ChapterVisitCountRow {
  chapterId: number;
  chapterViewCount: number;
}

const WORK_VISIT_EVENT_TYPES: ReadonlyArray<string> = [
  WORK_ANALYTICS_EVENT_TYPES.detail,
  WORK_ANALYTICS_EVENT_TYPES.chapter,
];

const WORK_SORT_COLUMNS: Record<AnalyticsWorkSortKey, Prisma.Sql> = {
  title: Prisma.sql`title`,
  contentType: Prisma.sql`"contentType"`,
  detailViews: Prisma.sql`"detailViews"`,
  chapterViews: Prisma.sql`"chapterViews"`,
  completionRate: Prisma.sql`"completionRate"`,
  shareClicks: Prisma.sql`"shareClicks"`,
  quoteClicks: Prisma.sql`"quoteClicks"`,
};

const CHAPTER_SORT_COLUMNS: Record<AnalyticsChapterSortKey, Prisma.Sql> = {
  sortOrder: Prisma.sql`"sortOrder"`,
  title: Prisma.sql`title`,
  chapterViews: Prisma.sql`"chapterViews"`,
  completions: Prisma.sql`completions`,
  completionRate: Prisma.sql`"completionRate"`,
  quoteClicks: Prisma.sql`"quoteClicks"`,
};

const buildChapterOrderSql = (
  sort?: AnalyticsChapterSortKey,
  order?: 'asc' | 'desc',
): Prisma.Sql => {
  if (!sort) return Prisma.sql`"sortOrder" ASC, id ASC`;
  const dirSql = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  if (sort === 'sortOrder') return Prisma.sql`"sortOrder" ${dirSql}, id ASC`;
  return Prisma.sql`${CHAPTER_SORT_COLUMNS[sort]} ${dirSql} NULLS LAST, "sortOrder" ASC, id ASC`;
};

const buildUnifiedWorkMetricsSql = (
  plan: RollupQueryPlan,
  options?: { workId?: number },
): Prisma.Sql => {
  const branches: Array<Prisma.Sql> = [];
  const workId = options?.workId;

  if (plan.buckets.bucketStarts.length > 0) {
    branches.push(Prisma.sql`
      SELECT
        m.bucket_start AS bucket_time,
        m.work_id AS wid,
        m.chapter_id AS cid,
        m.detail_views,
        m.chapter_views,
        m.chapter_completions,
        m.reading_attempts,
        m.completed_attempts,
        m.share_clicks,
        m.quote_clicks
      FROM unnest(
        ${plan.buckets.granularityList}::"AnalyticsGranularity"[],
        ${plan.buckets.bucketStarts}::timestamptz[]
      ) AS b(granularity, bucket_start)
      JOIN "AnalyticsWorkMetric" m
        ON m.granularity = b.granularity
       AND m.bucket_start = b.bucket_start
      ${workId ? Prisma.sql`WHERE m.work_id = ${workId}` : Prisma.empty}
    `);
  }

  for (const slice of plan.rawSlices) {
    branches.push(buildRawWorkMetricRowsSql(slice, { workId }));
  }

  return Prisma.join(branches, ' UNION ALL ');
};

const buildUnifiedStaySql = (plan: RollupQueryPlan): Prisma.Sql => {
  const branches: Array<Prisma.Sql> = [];

  if (plan.buckets.bucketStarts.length > 0) {
    branches.push(Prisma.sql`
      SELECT
        m.bucket_start AS bucket_time,
        m.visit_id,
        m.duration_ms
      FROM unnest(
        ${plan.buckets.granularityList}::"AnalyticsGranularity"[],
        ${plan.buckets.bucketStarts}::timestamptz[]
      ) AS b(granularity, bucket_start)
      JOIN "AnalyticsStayMetric" m
        ON m.granularity = b.granularity
       AND m.bucket_start = b.bucket_start
    `);
  }

  for (const slice of plan.rawSlices) {
    branches.push(buildRawStayRowsSql(slice));
  }

  return Prisma.join(branches, ' UNION ALL ');
};

const buildUnifiedKeywordSql = (plan: RollupQueryPlan): Prisma.Sql => {
  const branches: Array<Prisma.Sql> = [];

  if (plan.buckets.bucketStarts.length > 0) {
    branches.push(Prisma.sql`
      SELECT
        m.bucket_start AS bucket_time,
        m.norm_keyword,
        m.display_keyword,
        m.search_count
      FROM unnest(
        ${plan.buckets.granularityList}::"AnalyticsGranularity"[],
        ${plan.buckets.bucketStarts}::timestamptz[]
      ) AS b(granularity, bucket_start)
      JOIN "AnalyticsKeywordMetric" m
        ON m.granularity = b.granularity
       AND m.bucket_start = b.bucket_start
    `);
  }

  for (const slice of plan.rawSlices) {
    branches.push(buildRawKeywordRowsSql(slice));
  }

  return Prisma.join(branches, ' UNION ALL ');
};

const buildWorkVisitSlicesSql = (workIds: Array<number>, plan: RollupQueryPlan): Prisma.Sql => {
  const branches: Array<Prisma.Sql> = [];
  const visitEvents = [...WORK_VISIT_EVENT_TYPES];

  if (plan.buckets.bucketStarts.length > 0) {
    branches.push(Prisma.sql`
      SELECT
        m.work_id,
        SUM(m.detail_views)::bigint AS detail_views,
        SUM(m.chapter_views)::bigint AS chapter_views
      FROM unnest(
        ${plan.buckets.granularityList}::"AnalyticsGranularity"[],
        ${plan.buckets.bucketStarts}::timestamptz[]
      ) AS b(granularity, bucket_start)
      JOIN "AnalyticsWorkMetric" m
        ON m.granularity = b.granularity
       AND m.bucket_start = b.bucket_start
      WHERE m.work_id = ANY(${workIds}::integer[])
      GROUP BY m.work_id
    `);
  }

  for (const slice of plan.rawSlices) {
    branches.push(Prisma.sql`
      SELECT
        e.work_id,
        COUNT(*) FILTER (WHERE e.event_type = ${WORK_ANALYTICS_EVENT_TYPES.detail})::bigint AS detail_views,
        COUNT(*) FILTER (WHERE e.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter})::bigint AS chapter_views
      FROM "AnalyticsEvent" e
      WHERE e.work_id = ANY(${workIds}::integer[])
        AND e.event_type = ANY(${visitEvents}::text[])
        AND ${buildSliceTimeWhere(Prisma.sql`e.received_at`, slice)}
      GROUP BY e.work_id
    `);
  }

  return Prisma.join(branches, ' UNION ALL ');
};

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 保留周/日桶并裁剪已被自然日桶完整覆盖的历史小时桶，兼顾日趋势与周区间汇总。 */
  async loadCoveredBuckets(rangeStart?: Date, rangeEnd?: Date): Promise<CoveredBuckets> {
    const boundFilter =
      rangeStart && rangeEnd
        ? Prisma.sql`AND r.bucket_start >= ${new Date(rangeStart.getTime() - WEEK_MS)} AND r.bucket_start < ${rangeEnd}`
        : Prisma.empty;
    const dayCoveredByWeekFilter =
      rangeStart && rangeEnd
        ? Prisma.empty
        : Prisma.sql`AND NOT EXISTS (
            SELECT 1 FROM "AnalyticsRollupBucket" w
            WHERE w.granularity = 'Week'::"AnalyticsGranularity"
              AND w.bucket_start <= r.bucket_start
              AND w.bucket_start + INTERVAL '7 days' > r.bucket_start
          )`;

    const rows = await this.db.$queryRaw<Array<RollupBucketRow>>(Prisma.sql`
      SELECT r.granularity, r.bucket_start
      FROM "AnalyticsRollupBucket" r
      WHERE (
        r.granularity = 'Week'::"AnalyticsGranularity"
        OR (
          r.granularity = 'Day'::"AnalyticsGranularity"
          ${dayCoveredByWeekFilter}
        )
        OR (
          r.granularity = 'Hour'::"AnalyticsGranularity"
          AND NOT EXISTS (
            SELECT 1 FROM "AnalyticsRollupBucket" d
            WHERE d.granularity = 'Day'::"AnalyticsGranularity"
              AND d.bucket_start <= r.bucket_start
              AND d.bucket_start + INTERVAL '1 day' > r.bucket_start
              ${rangeStart && rangeEnd ? Prisma.sql`AND d.bucket_start >= ${rangeStart} AND d.bucket_start + INTERVAL '1 day' <= ${rangeEnd}` : Prisma.empty}
          )
        )
      )
      ${boundFilter}
    `);
    return buildCoveredBuckets(rows);
  }

  async queryDailyMetricRows(
    query: AdminAnalyticsOverviewQuery,
    workId?: number,
    covered?: CoveredBuckets,
  ): Promise<Array<DailyMetricRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const buckets = covered ?? (await this.loadCoveredBuckets(start, end));
    const plan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      buckets,
      AnalyticsGranularity.Day,
    );

    return this.db.$queryRaw<Array<DailyMetricRow>>(Prisma.sql`
      WITH metric_slices AS (${buildUnifiedWorkMetricsSql(plan, { workId })})
      SELECT
        to_char(u.bucket_time AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS date,
        SUM(u.detail_views)::float8 AS "detailViews",
        SUM(u.chapter_views)::float8 AS "chapterViews",
        SUM(u.chapter_completions)::float8 AS completions,
        SUM(u.share_clicks)::float8 AS "shareClicks",
        SUM(u.quote_clicks)::float8 AS "quoteClicks",
        SUM(u.reading_attempts)::float8 AS attempts,
        SUM(u.completed_attempts)::float8 AS "completedAttempts"
      FROM metric_slices u
      JOIN "Work" w ON w.id = u.wid
      WHERE w.deleted_at IS NULL
        ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
        ${query.lengthType ? Prisma.sql`AND w.length_type = ${query.lengthType}::"LengthType"` : Prisma.empty}
        ${workId ? Prisma.sql`AND w.id = ${workId}` : Prisma.empty}
      GROUP BY 1
    `);
  }

  async queryHotKeywords(
    query: AdminAnalyticsDateRangeQuery,
    covered?: CoveredBuckets,
  ): Promise<Array<AnalyticsHotKeyword>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const buckets = covered ?? (await this.loadCoveredBuckets(start, end));
    const plan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      buckets,
      AnalyticsGranularity.Week,
    );

    return this.db.$queryRaw<Array<AnalyticsHotKeyword>>(Prisma.sql`
      WITH keyword_slices AS (${buildUnifiedKeywordSql(plan)})
      SELECT
        MIN(display_keyword) AS keyword,
        SUM(search_count)::integer AS count
      FROM keyword_slices
      GROUP BY norm_keyword
      ORDER BY count DESC, norm_keyword ASC
      LIMIT 10
    `);
  }

  async queryWorkRankPage(query: AdminAnalyticsWorksQuery): Promise<Array<WorkRankRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const covered = await this.loadCoveredBuckets(start, end);
    const plan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      covered,
      AnalyticsGranularity.Week,
    );
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const colSql = WORK_SORT_COLUMNS[query.sort ?? 'chapterViews'];
    const dirSql = query.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    return this.db.$queryRaw<Array<WorkRankRow>>(Prisma.sql`
      WITH metric_slices AS (${buildUnifiedWorkMetricsSql(plan)}),
      work_metrics AS (
        SELECT
          wid,
          SUM(detail_views)::float8 AS "detailViews",
          SUM(chapter_views)::float8 AS "chapterViews",
          SUM(chapter_completions)::float8 AS completions,
          SUM(share_clicks)::float8 AS "shareClicks",
          SUM(quote_clicks)::float8 AS "quoteClicks",
          SUM(reading_attempts)::float8 AS attempts,
          SUM(completed_attempts)::float8 AS "completedAttempts"
        FROM metric_slices
        GROUP BY wid
      ),
      ranked AS (
        SELECT
          w.id::integer AS id,
          w.title,
          w.content_type AS "contentType",
          w.length_type AS "lengthType",
          r.key AS "coverKey",
          COALESCE(m."detailViews", 0)::float8 AS "detailViews",
          COALESCE(m."chapterViews", 0)::float8 AS "chapterViews",
          COALESCE(m.completions, 0)::float8 AS completions,
          COALESCE(m.attempts, 0)::float8 AS attempts,
          COALESCE(m."completedAttempts", 0)::float8 AS "completedAttempts",
          CASE WHEN COALESCE(m.attempts, 0) > 0 THEN m."completedAttempts" / m.attempts ELSE NULL END::float8 AS "completionRate",
          COALESCE(m."shareClicks", 0)::float8 AS "shareClicks",
          COALESCE(m."quoteClicks", 0)::float8 AS "quoteClicks"
        FROM "Work" w
        LEFT JOIN "Resource" r ON r.id = w.cover_id
        LEFT JOIN work_metrics m ON m.wid = w.id
        WHERE w.deleted_at IS NULL
          ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
          ${query.lengthType ? Prisma.sql`AND w.length_type = ${query.lengthType}::"LengthType"` : Prisma.empty}
      )
      SELECT * FROM ranked
      ORDER BY ${colSql} ${dirSql} NULLS LAST, id ASC
      LIMIT ${limit} OFFSET ${offset}
    `);
  }

  async queryChapterRankPage(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<Array<AnalyticsChapterRankItem>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const covered = await this.loadCoveredBuckets(start, end);
    const plan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      covered,
      AnalyticsGranularity.Week,
    );
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const orderSql = buildChapterOrderSql(query.sort, query.order);

    return this.db.$queryRaw<Array<AnalyticsChapterRankItem>>(Prisma.sql`
      WITH metric_slices AS (${buildUnifiedWorkMetricsSql(plan, { workId })}),
      chapter_metrics AS (
        SELECT
          cid,
          SUM(detail_views)::float8 AS "detailViews",
          SUM(chapter_views)::float8 AS "chapterViews",
          SUM(chapter_completions)::float8 AS completions,
          SUM(share_clicks)::float8 AS "shareClicks",
          SUM(quote_clicks)::float8 AS "quoteClicks",
          SUM(reading_attempts)::float8 AS attempts,
          SUM(completed_attempts)::float8 AS "completedAttempts"
        FROM metric_slices
        WHERE cid > 0
        GROUP BY cid
      ),
      ranked AS (
        SELECT
          ch.id::integer AS id,
          ch.title,
          ch.sort_order::integer AS "sortOrder",
          COALESCE(m."detailViews", 0)::float8 AS "detailViews",
          COALESCE(m."chapterViews", 0)::float8 AS "chapterViews",
          COALESCE(m.completions, 0)::float8 AS completions,
          COALESCE(m.attempts, 0)::float8 AS attempts,
          COALESCE(m."completedAttempts", 0)::float8 AS "completedAttempts",
          CASE WHEN COALESCE(m.attempts, 0) > 0 THEN m."completedAttempts" / m.attempts ELSE NULL END::float8 AS "completionRate",
          COALESCE(m."shareClicks", 0)::float8 AS "shareClicks",
          COALESCE(m."quoteClicks", 0)::float8 AS "quoteClicks"
        FROM "Chapter" ch
        LEFT JOIN chapter_metrics m ON m.cid = ch.id
        WHERE ch.work_id = ${workId} AND ch.deleted_at IS NULL
      )
      SELECT id, title, "sortOrder", "detailViews", "chapterViews", completions, attempts, "completedAttempts", "completionRate", "shareClicks", "quoteClicks"
      FROM ranked
      ORDER BY ${orderSql}
      LIMIT ${limit} OFFSET ${offset}
    `);
  }

  async queryStaySummary(
    query: AdminAnalyticsDateRangeQuery,
    covered?: CoveredBuckets,
  ): Promise<StaySummary> {
    const { start, end } = siteDayRange(query.start, query.end);
    const buckets = covered ?? (await this.loadCoveredBuckets(start, end));
    const dailyPlan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      buckets,
      AnalyticsGranularity.Day,
    );
    const rangePlan = planRollupWindow(
      start.getTime(),
      end.getTime(),
      buckets,
      AnalyticsGranularity.Week,
    );

    const [dailyRows, totalRows] = await Promise.all([
      this.db.$queryRaw<Array<{ date: string; averageStayMs: number }>>(Prisma.sql`
        WITH stay_slices AS (${buildUnifiedStaySql(dailyPlan)}),
        daily_visits AS (
          SELECT
            to_char(bucket_time AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS date,
            visit_id,
            SUM(duration_ms)::float8 AS duration_ms
          FROM stay_slices
          GROUP BY 1, 2
        )
        SELECT date, AVG(duration_ms)::float8 AS "averageStayMs"
        FROM daily_visits
        GROUP BY date
      `),
      this.db.$queryRaw<Array<{ averageStayMs: number | null }>>(Prisma.sql`
        WITH stay_slices AS (${buildUnifiedStaySql(rangePlan)}),
        range_visits AS (
          SELECT visit_id, SUM(duration_ms)::float8 AS duration_ms
          FROM stay_slices
          GROUP BY visit_id
        )
        SELECT AVG(duration_ms)::float8 AS "averageStayMs"
        FROM range_visits
      `),
    ]);

    const dailyAverageStayMs = new Map<string, number>();
    for (const row of dailyRows) {
      dailyAverageStayMs.set(row.date, row.averageStayMs);
    }

    return {
      averageStayMs: totalRows[0]?.averageStayMs ?? null,
      dailyAverageStayMs,
    };
  }

  async queryWorkVisitCounts(workIds: Array<number>): Promise<Array<RankedWorkMetricRow>> {
    if (workIds.length === 0) return [];
    const covered = await this.loadCoveredBuckets();
    const plan = planAllTimeRollup(covered);

    return this.db.$queryRaw<Array<RankedWorkMetricRow>>(Prisma.sql`
      WITH visit_slices AS (${buildWorkVisitSlicesSql(workIds, plan)})
      SELECT
        work_id::integer AS id,
        SUM(detail_views)::float8 AS "viewCount",
        SUM(chapter_views)::float8 AS "chapterViewCount"
      FROM visit_slices
      GROUP BY work_id
    `);
  }

  /** 按多粒度预聚合与实时尾部切分对候选作品集单次排序分页，同时带回双计数避免二次聚合。 */
  async rankWorkIdsByMetrics(params: {
    candidateIds: Array<number>;
    metric: 'viewCount' | 'chapterViewCount';
    order: SortOrder;
    skip: number;
    take: number;
  }): Promise<Array<RankedWorkMetricRow>> {
    if (params.candidateIds.length === 0) return [];
    const covered = await this.loadCoveredBuckets();
    const plan = planAllTimeRollup(covered);
    const orderCol =
      params.metric === 'viewCount'
        ? Prisma.sql`COALESCE(m.detail_views, 0)`
        : Prisma.sql`COALESCE(m.chapter_views, 0)`;
    const dirSql = params.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    return this.db.$queryRaw<Array<RankedWorkMetricRow>>(Prisma.sql`
      WITH visit_slices AS (${buildWorkVisitSlicesSql(params.candidateIds, plan)}),
      totals AS (
        SELECT
          work_id,
          SUM(detail_views)::bigint AS detail_views,
          SUM(chapter_views)::bigint AS chapter_views
        FROM visit_slices
        GROUP BY work_id
      )
      SELECT
        c.id::integer AS id,
        COALESCE(m.detail_views, 0)::float8 AS "viewCount",
        COALESCE(m.chapter_views, 0)::float8 AS "chapterViewCount"
      FROM unnest(${params.candidateIds}::integer[]) AS c(id)
      LEFT JOIN totals m ON m.work_id = c.id
      ORDER BY ${orderCol} ${dirSql}, c.id DESC
      LIMIT ${params.take} OFFSET ${params.skip}
    `);
  }

  async queryChapterVisitCounts(chapterIds: Array<number>): Promise<Array<ChapterVisitCountRow>> {
    if (chapterIds.length === 0) return [];
    const covered = await this.loadCoveredBuckets();
    const plan = planAllTimeRollup(covered);
    const branches: Array<Prisma.Sql> = [];

    if (plan.buckets.bucketStarts.length > 0) {
      branches.push(Prisma.sql`
        SELECT
          m.chapter_id,
          SUM(m.chapter_views)::bigint AS chapter_views
        FROM unnest(
          ${plan.buckets.granularityList}::"AnalyticsGranularity"[],
          ${plan.buckets.bucketStarts}::timestamptz[]
        ) AS b(granularity, bucket_start)
        JOIN "AnalyticsWorkMetric" m
          ON m.granularity = b.granularity
         AND m.bucket_start = b.bucket_start
        WHERE m.chapter_id = ANY(${chapterIds}::integer[])
        GROUP BY m.chapter_id
      `);
    }

    for (const slice of plan.rawSlices) {
      branches.push(Prisma.sql`
        SELECT
          e.chapter_id,
          COUNT(*)::bigint AS chapter_views
        FROM "AnalyticsEvent" e
        WHERE e.chapter_id = ANY(${chapterIds}::integer[])
          AND e.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}
          AND ${buildSliceTimeWhere(Prisma.sql`e.received_at`, slice)}
        GROUP BY e.chapter_id
      `);
    }

    return this.db.$queryRaw<Array<ChapterVisitCountRow>>(Prisma.sql`
      WITH chapter_slices AS (${Prisma.join(branches, ' UNION ALL ')})
      SELECT
        chapter_id::integer AS "chapterId",
        SUM(chapter_views)::float8 AS "chapterViewCount"
      FROM chapter_slices
      GROUP BY chapter_id
    `);
  }
}
