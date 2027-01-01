import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type {
  AdminRecommendationChannelMetrics,
  AdminRecommendationDiagnostic,
  AdminRecommendationMetricsOutput,
  AdminRecommendationMetricsQuery,
  AdminRecommendationPositionBucketItem,
  AdminRecommendationTrendPoint,
  AdminRecommendationVersionMarker,
  RecommendationMetricsRange,
  RecommendationPositionBucket,
} from '@moelian/contracts/admin';
import type { RecommendationConfig } from '@moelian/contracts/common';
import {
  DAY_MS,
  formatSiteDate,
  formatSiteDateTime,
  RecommendationConfigSchema,
  siteDayStart,
} from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';

import { RecommendationConfigService } from './recommendation-config.service.ts';
import { RECOMMENDATION_CONFIG_KEY } from './recommendations.constants.ts';
import { RecommendationsRepository } from './recommendations.repository.ts';

const HOUR_MS = 60 * 60 * 1000;

const floorToUtcHour = (date: Date): Date =>
  new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS);

export interface RecommendationMetricsRefreshResult {
  rangeStart: Date;
  rangeEnd: Date;
  hoursProcessed: number;
  rowsWritten: number;
}

const POSITION_BUCKET_META: ReadonlyArray<{
  readonly key: RecommendationPositionBucket;
  readonly label: string;
}> = [
  { key: '1-6', label: '第 1–6 位' },
  { key: '7-12', label: '第 7–12 位' },
  { key: '13-24', label: '第 13–24 位' },
  { key: '25+', label: '第 25 位以后' },
];

const roundRate = (numerator: number, denominator: number): number | null => {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 10_000) / 100;
};

const roundDiff = (current: number | null, previous: number | null): number | null => {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 100) / 100;
};

const resolveRangeWindow = (
  range: RecommendationMetricsRange,
  now: Date,
): {
  start: Date;
  end: Date;
  prevStart: Date;
  granularity: 'hour' | 'day';
  buckets: Array<{ bucket: string; label: string }>;
} => {
  if (range === '24h') {
    const endHourMs = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + HOUR_MS;
    const startMs = endHourMs - 24 * HOUR_MS;
    const buckets: Array<{ bucket: string; label: string }> = [];
    for (let i = 0; i < 24; i += 1) {
      const pointDate = new Date(startMs + i * HOUR_MS);
      const formatted = formatSiteDateTime(pointDate);
      const bucket = `${formatted.slice(0, 13)}:00`;
      const label = `${formatted.slice(11, 13)}:00`;
      buckets.push({ bucket, label });
    }
    return {
      start: new Date(startMs),
      end: new Date(endHourMs),
      prevStart: new Date(startMs - 24 * HOUR_MS),
      granularity: 'hour',
      buckets,
    };
  }

  const days = range === '7d' ? 7 : 30;
  const todayStart = siteDayStart(formatSiteDate(now));
  const end = new Date(todayStart.getTime() + DAY_MS);
  const start = new Date(end.getTime() - days * DAY_MS);
  const prevStart = new Date(start.getTime() - days * DAY_MS);
  const buckets: Array<{ bucket: string; label: string }> = [];
  for (let i = 0; i < days; i += 1) {
    const dayDate = new Date(start.getTime() + i * DAY_MS);
    const bucket = formatSiteDate(dayDate);
    buckets.push({ bucket, label: bucket.slice(5) });
  }
  return { start, end, prevStart, granularity: 'day', buckets };
};

const toBucketKey = (date: Date, granularity: 'hour' | 'day'): string => {
  if (granularity === 'hour') {
    return `${formatSiteDateTime(date).slice(0, 13)}:00`;
  }
  return formatSiteDate(date);
};

/** 推荐效果复盘服务：汇总双路曝光/点击/开读/完读/不感兴趣指标、分日趋势、配置版本标记与规则诊断。 */
@Injectable()
export class RecommendationMetricsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: RecommendationsRepository,
    private readonly configService: RecommendationConfigService,
  ) {}

  /** 按连续水位线将已结束 UTC 整点小时的推荐埋点物化至 RecommendationHourlyMetric（支持漏跑追平与手动重跑）。 */
  async refreshHourlyMetrics(runAt = new Date()): Promise<RecommendationMetricsRefreshResult> {
    const targetHourEnd = floorToUtcHour(runAt);
    const targetHourStart = new Date(targetHourEnd.getTime() - HOUR_MS);
    const latestBucketHour = await this.repository.findLatestMetricsBucketHour();

    let catchupStart: Date;
    if (latestBucketHour !== null) {
      const nextPendingHour = new Date(latestBucketHour.getTime() + HOUR_MS);
      catchupStart =
        nextPendingHour.getTime() < targetHourStart.getTime() ? nextPendingHour : targetHourStart;
    } else {
      const earliestEvent =
        await this.repository.findEarliestRecommendationEventTime(targetHourEnd);
      if (earliestEvent === null) {
        return {
          rangeStart: targetHourStart,
          rangeEnd: targetHourEnd,
          hoursProcessed: 0,
          rowsWritten: 0,
        };
      }
      const earliestHour = floorToUtcHour(earliestEvent);
      catchupStart =
        earliestHour.getTime() < targetHourStart.getTime() ? earliestHour : targetHourStart;
    }

    const { rowsWritten } = await this.repository.materializeHourlyMetricsRange(
      catchupStart,
      targetHourEnd,
      runAt,
    );
    const hoursProcessed = Math.max(
      0,
      Math.round((targetHourEnd.getTime() - catchupStart.getTime()) / HOUR_MS),
    );

    return {
      rangeStart: catchupStart,
      rangeEnd: targetHourEnd,
      hoursProcessed,
      rowsWritten,
    };
  }

  /** 查询后台推荐效果复盘完整视图（100% 读取 RecommendationHourlyMetric 预聚合表，零原始表扫描）。 */
  async getAdminMetrics(
    query: AdminRecommendationMetricsQuery,
    now = new Date(),
  ): Promise<AdminRecommendationMetricsOutput> {
    const { start, end, prevStart, granularity, buckets } = resolveRangeWindow(query.range, now);

    const [
      activeConfigState,
      eventBuckets,
      positionRows,
      prevTotals,
      currentDismissCount,
      prevDismissCount,
      versionSnapshots,
    ] = await Promise.all([
      this.configService.getActiveConfig(),
      this.repository.queryRecommendationEventBuckets({
        start,
        end,
        scope: query.scope,
        granularity,
      }),
      this.repository.queryRecommendationPositionBuckets({
        start,
        end,
        scope: query.scope,
      }),
      this.repository.queryRecommendationTotals({
        start: prevStart,
        end: start,
        scope: query.scope,
      }),
      this.repository.countRecommendationDismissals({
        start,
        end,
        scope: query.scope,
      }),
      this.repository.countRecommendationDismissals({
        start: prevStart,
        end: start,
        scope: query.scope,
      }),
      this.db.appConfig.findMany({
        where: {
          key: RECOMMENDATION_CONFIG_KEY,
          created_at: { gte: start, lt: end },
        },
        orderBy: [{ version: 'asc' }],
        select: {
          version: true,
          value: true,
          note: true,
          created_at: true,
        },
      }),
    ]);

    const { channels, totalImpressions, totalClicks, totalChapterViews, totalChapterCompletions } =
      this.buildChannelMetrics(eventBuckets, activeConfigState.config);

    const ctr = roundRate(totalClicks, totalImpressions);
    const readRate = roundRate(totalChapterViews, totalClicks);
    const completeRate = roundRate(totalChapterCompletions, totalChapterViews);
    const dismissRate = roundRate(currentDismissCount, totalImpressions);

    const prevCtr = roundRate(prevTotals.clicks, prevTotals.impressions);
    const prevReadRate = roundRate(prevTotals.chapterViews, prevTotals.clicks);
    const prevDismissRate = roundRate(prevDismissCount, prevTotals.impressions);
    const impressionsPct =
      prevTotals.impressions > 0
        ? Math.round(
            ((totalImpressions - prevTotals.impressions) / prevTotals.impressions) * 10_000,
          ) / 100
        : null;

    const trend = this.buildTrendPoints(buckets, eventBuckets);
    const validBucketSet = new Set(buckets.map((item) => item.bucket));
    const versionMarkers = this.buildVersionMarkers(versionSnapshots, granularity, validBucketSet);
    const positions = this.buildPositionBuckets(positionRows);
    const diagnostics = this.buildDiagnostics({
      totalImpressions,
      dismissRate,
      channels,
      versionMarkers,
      ctrDiff: roundDiff(ctr, prevCtr),
    });

    return {
      range: query.range,
      scope: query.scope,
      generatedAt: now.toISOString(),
      summary: {
        impressions: totalImpressions,
        clicks: totalClicks,
        ctr,
        chapterViews: totalChapterViews,
        readRate,
        chapterCompletions: totalChapterCompletions,
        completeRate,
        dismissCount: currentDismissCount,
        dismissRate,
        deltas: {
          impressionsPct,
          ctrDiff: roundDiff(ctr, prevCtr),
          readRateDiff: roundDiff(readRate, prevReadRate),
          dismissRateDiff: roundDiff(dismissRate, prevDismissRate),
        },
      },
      channels,
      trend,
      versionMarkers,
      positions,
      diagnostics,
    };
  }

  private buildChannelMetrics(
    eventBuckets: ReadonlyArray<{
      recallSource: 'hot' | 'latest';
      impressions: number;
      clicks: number;
      chapterViews: number;
      chapterCompletions: number;
    }>,
    config: RecommendationConfig,
  ): {
    channels: Array<AdminRecommendationChannelMetrics>;
    totalImpressions: number;
    totalClicks: number;
    totalChapterViews: number;
    totalChapterCompletions: number;
  } {
    const acc = {
      hot: { impressions: 0, clicks: 0, chapterViews: 0, chapterCompletions: 0 },
      latest: { impressions: 0, clicks: 0, chapterViews: 0, chapterCompletions: 0 },
    };

    for (const row of eventBuckets) {
      const target = acc[row.recallSource];
      target.impressions += row.impressions;
      target.clicks += row.clicks;
      target.chapterViews += row.chapterViews;
      target.chapterCompletions += row.chapterCompletions;
    }

    const totalImpressions = acc.hot.impressions + acc.latest.impressions;
    const totalClicks = acc.hot.clicks + acc.latest.clicks;
    const totalChapterViews = acc.hot.chapterViews + acc.latest.chapterViews;
    const totalChapterCompletions = acc.hot.chapterCompletions + acc.latest.chapterCompletions;

    const toChannel = (
      source: 'hot' | 'latest',
      configWeight: number,
    ): AdminRecommendationChannelMetrics => {
      const item = acc[source];
      return {
        source,
        configWeight,
        actualShare: roundRate(item.impressions, totalImpressions),
        impressions: item.impressions,
        clicks: item.clicks,
        ctr: roundRate(item.clicks, item.impressions),
        chapterViews: item.chapterViews,
        readRate: roundRate(item.chapterViews, item.clicks),
        chapterCompletions: item.chapterCompletions,
        completeRate: roundRate(item.chapterCompletions, item.chapterViews),
      };
    };

    return {
      channels: [toChannel('hot', config.weights.hot), toChannel('latest', config.weights.latest)],
      totalImpressions,
      totalClicks,
      totalChapterViews,
      totalChapterCompletions,
    };
  }

  private buildTrendPoints(
    buckets: ReadonlyArray<{ bucket: string; label: string }>,
    eventBuckets: ReadonlyArray<{
      bucket: string;
      recallSource: 'hot' | 'latest';
      impressions: number;
      clicks: number;
      chapterViews: number;
    }>,
  ): Array<AdminRecommendationTrendPoint> {
    const byBucket = new Map<
      string,
      {
        hotImpressions: number;
        hotClicks: number;
        hotChapterViews: number;
        latestImpressions: number;
        latestClicks: number;
        latestChapterViews: number;
      }
    >();

    for (const row of eventBuckets) {
      const current = byBucket.get(row.bucket) ?? {
        hotImpressions: 0,
        hotClicks: 0,
        hotChapterViews: 0,
        latestImpressions: 0,
        latestClicks: 0,
        latestChapterViews: 0,
      };
      if (row.recallSource === 'hot') {
        current.hotImpressions += row.impressions;
        current.hotClicks += row.clicks;
        current.hotChapterViews += row.chapterViews;
      } else {
        current.latestImpressions += row.impressions;
        current.latestClicks += row.clicks;
        current.latestChapterViews += row.chapterViews;
      }
      byBucket.set(row.bucket, current);
    }

    return buckets.map(({ bucket, label }) => {
      const item = byBucket.get(bucket);
      return {
        bucket,
        label,
        hotImpressions: item?.hotImpressions ?? 0,
        latestImpressions: item?.latestImpressions ?? 0,
        hotCtr: item ? roundRate(item.hotClicks, item.hotImpressions) : null,
        latestCtr: item ? roundRate(item.latestClicks, item.latestImpressions) : null,
        hotReadRate: item ? roundRate(item.hotChapterViews, item.hotClicks) : null,
        latestReadRate: item ? roundRate(item.latestChapterViews, item.latestClicks) : null,
      };
    });
  }

  private buildVersionMarkers(
    snapshots: ReadonlyArray<{
      version: number;
      value: unknown;
      note: string;
      created_at: Date;
    }>,
    granularity: 'hour' | 'day',
    validBucketSet: ReadonlySet<string>,
  ): Array<AdminRecommendationVersionMarker> {
    const markers: Array<AdminRecommendationVersionMarker> = [];
    for (const snapshot of snapshots) {
      const bucket = toBucketKey(snapshot.created_at, granularity);
      if (!validBucketSet.has(bucket)) continue;
      const parsed = RecommendationConfigSchema.safeParse(snapshot.value);
      const weightsSummary = parsed.success
        ? `最新 ${parsed.data.weights.latest}% / 热度 ${parsed.data.weights.hot}%`
        : '配置更新';
      markers.push({
        version: snapshot.version,
        bucket,
        createdAt: snapshot.created_at.toISOString(),
        summary:
          snapshot.note.trim().length > 0
            ? `${weightsSummary} · ${snapshot.note.trim()}`
            : weightsSummary,
        note: snapshot.note,
      });
    }
    return markers;
  }

  private buildPositionBuckets(
    rows: ReadonlyArray<{
      bucketKey: RecommendationPositionBucket;
      recallSource: 'hot' | 'latest';
      impressions: number;
      clicks: number;
    }>,
  ): Array<AdminRecommendationPositionBucketItem> {
    const acc = new Map<
      RecommendationPositionBucket,
      { hotImpressions: number; hotClicks: number; latestImpressions: number; latestClicks: number }
    >();
    let totalClicksAll = 0;

    for (const row of rows) {
      const current = acc.get(row.bucketKey) ?? {
        hotImpressions: 0,
        hotClicks: 0,
        latestImpressions: 0,
        latestClicks: 0,
      };
      if (row.recallSource === 'hot') {
        current.hotImpressions += row.impressions;
        current.hotClicks += row.clicks;
      } else {
        current.latestImpressions += row.impressions;
        current.latestClicks += row.clicks;
      }
      totalClicksAll += row.clicks;
      acc.set(row.bucketKey, current);
    }

    return POSITION_BUCKET_META.map(({ key, label }) => {
      const item = acc.get(key);
      const totalClicks = (item?.hotClicks ?? 0) + (item?.latestClicks ?? 0);
      return {
        bucketKey: key,
        label,
        clickShare: roundRate(totalClicks, totalClicksAll),
        hotCtr: item ? roundRate(item.hotClicks, item.hotImpressions) : null,
        latestCtr: item ? roundRate(item.latestClicks, item.latestImpressions) : null,
        hotImpressions: item?.hotImpressions ?? 0,
        latestImpressions: item?.latestImpressions ?? 0,
        totalClicks,
      };
    });
  }

  private buildDiagnostics(input: {
    totalImpressions: number;
    dismissRate: number | null;
    channels: ReadonlyArray<AdminRecommendationChannelMetrics>;
    versionMarkers: ReadonlyArray<AdminRecommendationVersionMarker>;
    ctrDiff: number | null;
  }): Array<AdminRecommendationDiagnostic> {
    if (input.totalImpressions === 0) {
      return [
        {
          tone: 'info',
          message:
            '当前筛选范围内暂无推荐曝光埋点数据；待主站上报 moelian.rec_impression / moelian.rec_click 事件后，此处将自动展示双路对比与诊断建议。',
        },
      ];
    }

    const diagnostics: Array<AdminRecommendationDiagnostic> = [];
    const hot = input.channels.find((channel) => channel.source === 'hot');
    if (hot && hot.actualShare !== null && hot.configWeight - hot.actualShare >= 10) {
      const gap = Math.round((hot.configWeight - hot.actualShare) * 10) / 10;
      diagnostics.push({
        tone: 'warning',
        message: `热度路配置权重 ${hot.configWeight}%，实际曝光占比 ${hot.actualShare}%（偏低 ${gap}%），说明部分活跃读者已刷空热度池并触发最新路兜底。可适当扩大「热榜上限」或拉长热度统计窗口。`,
      });
    }

    if (input.dismissRate !== null && input.dismissRate >= 1.5) {
      diagnostics.push({
        tone: 'warning',
        message: `当前不感兴趣率偏高（${input.dismissRate}%），建议检查热榜半衰期设置或近期上榜作品质量。`,
      });
    }

    const latestVersion = input.versionMarkers.at(-1);
    if (latestVersion && input.ctrDiff !== null && input.ctrDiff > 0) {
      diagnostics.push({
        tone: 'success',
        message: `本周期发布 v${latestVersion.version} 后，整体点击率较上一周期提升 +${input.ctrDiff}%，本次调参呈现正收益。`,
      });
    }

    if (diagnostics.length === 0) {
      diagnostics.push({
        tone: 'success',
        message: '双路曝光分配与转化指标处于平稳健康区间，未发现明显热度池空窗或负反馈异常。',
      });
    }

    return diagnostics;
  }
}
