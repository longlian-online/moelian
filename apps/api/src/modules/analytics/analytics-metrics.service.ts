import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { DAY_MS, formatSiteDate } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient } from '@moelian/db';

import {
  floorToUtcHour,
  HOUR_MS,
  resolvePreviousStatDay,
  resolvePreviousStatHour,
  resolvePreviousStatWeek,
  siteDayStartOf,
  siteWeekStartOf,
  WEEK_MS,
} from './analytics-rollup.helper.ts';
import type { RollupWatermarks } from './analytics.repository.ts';
import { AnalyticsRepository } from './analytics.repository.ts';

export interface WorkHourlyMetricRefreshResult {
  statHour: Date;
  workCount: number;
}

export interface WorkDailyMetricRefreshResult {
  statDay: Date;
  statDate: string;
  workCount: number;
}

export interface WorkWeeklyMetricRefreshResult {
  statWeek: Date;
  statWeekDate: string;
  workCount: number;
}

/**
 * 阅读统计三层预聚合编排（AnalyticsEvent -> Hour -> Day -> Week），全量保留历史 Hour 数据。
 * 架构与不变量见 docs/engineering/analytics.md。
 */
@Injectable()
export class AnalyticsMetricsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: AnalyticsRepository,
  ) {}

  /** 单事务按水位连续推进整点小时预聚合，并级联修补跨边界延迟完读命中的历史时/日/周桶。 */
  async refreshHourlyMetrics(runAt: Date): Promise<WorkHourlyMetricRefreshResult> {
    const statHour = resolvePreviousStatHour(runAt);
    const hourEnd = new Date(statHour.getTime() + HOUR_MS);

    const workCount = await this.db.transaction(async (tx) => {
      const watermarks = await this.repository.loadRollupWatermarksInTx(tx);
      await this.advanceHoursInTx(tx, watermarks, statHour, hourEnd, runAt);
      const { count } = await tx.orm.public.WorkHourlyMetric.where({
        stat_hour: statHour,
      }).aggregate((a) => ({ count: a.count() }));
      return count;
    });

    return { statHour, workCount };
  }

  /** 单事务按水位将已完成站点自然日由 Hour 上卷落入 Day，保留全部 Hour 明细。 */
  async refreshDailyMetrics(runAt: Date): Promise<WorkDailyMetricRefreshResult> {
    const statDay = resolvePreviousStatDay(runAt);
    const todayStart = new Date(statDay.getTime() + DAY_MS);
    const statDate = formatSiteDate(statDay);

    const workCount = await this.db.transaction(async (tx) => {
      const watermarks = await this.repository.loadRollupWatermarksInTx(tx);
      // Day 严格由 Hour 上卷而不回扫明细表；若前置小时任务漏跑或末小时无流量，先将 Hour 追平至 todayStart。
      if (
        watermarks.lastHourEnd === null ||
        watermarks.lastHourEnd.getTime() < todayStart.getTime()
      ) {
        const lastDayHour = new Date(todayStart.getTime() - HOUR_MS);
        await this.advanceHoursInTx(tx, watermarks, lastDayHour, todayStart, runAt);
      }

      const catchupDayStart = await this.resolveDayCatchupStartInTx(
        tx,
        watermarks.compactedDayEnd,
        statDay,
        todayStart,
      );
      await this.repository.rollupFromLowerInTx(tx, 'Day', catchupDayStart, todayStart, runAt);
      // 手动回放历史日期或追平跨周缺口时，同步刷新已被命中的已归档 Week 桶。
      await this.cascadeCompactedWeeksInTx(
        tx,
        catchupDayStart,
        todayStart,
        watermarks.compactedWeekEnd,
        runAt,
      );

      return this.repository.countDistinctWorksInBucketInTx(
        tx,
        tx.nativeEnums.public.AnalyticsGranularity.members.Day,
        statDay,
      );
    });

    return { statDay, statDate, workCount };
  }

  /** 单事务按水位连续推进已完成站点自然周（周一 00:00 起 7 天），由 Day 上卷落入 Week。 */
  async refreshWeeklyMetrics(runAt: Date): Promise<WorkWeeklyMetricRefreshResult> {
    const statWeek = resolvePreviousStatWeek(runAt);
    const currentWeekStart = new Date(statWeek.getTime() + WEEK_MS);
    const statWeekDate = formatSiteDate(statWeek);

    const workCount = await this.db.transaction(async (tx) => {
      const watermarks = await this.repository.loadRollupWatermarksInTx(tx);
      // 按 Hour -> Day -> Week 顺序自愈补齐前置层级，确保手动早于日/时任务触发时也能生成完整周数据。
      if (
        watermarks.lastHourEnd === null ||
        watermarks.lastHourEnd.getTime() < currentWeekStart.getTime()
      ) {
        const lastWeekHour = new Date(currentWeekStart.getTime() - HOUR_MS);
        await this.advanceHoursInTx(tx, watermarks, lastWeekHour, currentWeekStart, runAt);
      }

      if (
        watermarks.compactedDayEnd === null ||
        watermarks.compactedDayEnd.getTime() < currentWeekStart.getTime()
      ) {
        const lastWeekDay = new Date(currentWeekStart.getTime() - DAY_MS);
        const dayCatchupStart = await this.resolveDayCatchupStartInTx(
          tx,
          watermarks.compactedDayEnd,
          lastWeekDay,
          currentWeekStart,
        );
        await this.repository.rollupFromLowerInTx(
          tx,
          'Day',
          dayCatchupStart,
          currentWeekStart,
          runAt,
        );
      }

      // 首次执行周上卷时对齐至最早活跃日所在周一，避免 MIN(Week) 之前残留未成周历史日。
      let catchupWeekStart = statWeek;
      if (watermarks.compactedWeekEnd !== null) {
        if (watermarks.compactedWeekEnd.getTime() < statWeek.getTime()) {
          catchupWeekStart = watermarks.compactedWeekEnd;
        }
      } else {
        const earliestDayStart = await this.repository.findEarliestBucketBeforeInTx(
          tx,
          tx.nativeEnums.public.AnalyticsGranularity.members.Day,
          currentWeekStart,
        );
        if (earliestDayStart !== null) {
          const firstWeek = siteWeekStartOf(earliestDayStart);
          if (firstWeek.getTime() < statWeek.getTime()) {
            catchupWeekStart = firstWeek;
          }
        }
      }

      await this.repository.rollupFromLowerInTx(
        tx,
        'Week',
        catchupWeekStart,
        currentWeekStart,
        runAt,
      );

      return this.repository.countDistinctWorksInBucketInTx(
        tx,
        tx.nativeEnums.public.AnalyticsGranularity.members.Week,
        statWeek,
      );
    });

    return { statWeek, statWeekDate, workCount };
  }

  /** 推进 Hour 水位并处理跨时段延迟完读：先物化目标区间，再精准重算受影响历史小时并级联刷新 Day/Week。 */
  private async advanceHoursInTx(
    tx: DbTransactionClient,
    watermarks: RollupWatermarks,
    targetHourStart: Date,
    targetHourEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    // 常规推进从 lastHourEnd 连续追平；冷启动回溯至最早原始事件所在整点；历史 runAt 回放则仅锚定 targetHourStart。
    let catchupStart = targetHourStart;
    if (watermarks.lastHourEnd !== null) {
      if (watermarks.lastHourEnd.getTime() < targetHourStart.getTime()) {
        catchupStart = watermarks.lastHourEnd;
      }
    } else {
      const earliestEventAt = await this.repository.findEarliestEventBeforeInTx(tx, targetHourEnd);
      if (earliestEventAt !== null) {
        const firstHour = floorToUtcHour(earliestEventAt);
        if (firstHour.getTime() < targetHourStart.getTime()) {
          catchupStart = firstHour;
        }
      }
    }

    const touchedHours = await this.repository.findLateCompletedHoursInTx(
      tx,
      catchupStart,
      targetHourEnd,
    );
    await this.repository.materializeHoursRangeInTx(tx, catchupStart, targetHourEnd, updatedAt);

    // 仅重算延迟完读命中的历史小时跨度（通常仅 1 小时），避免把中间未受影响的整段历史重复扫一遍。
    if (touchedHours.length > 0) {
      const touchedTimes = touchedHours.map((hour) => hour.getTime());
      const repairHourStart = new Date(Math.min(...touchedTimes));
      const repairHourEnd = new Date(Math.max(...touchedTimes) + HOUR_MS);
      await this.repository.materializeHoursRangeInTx(
        tx,
        repairHourStart,
        repairHourEnd,
        updatedAt,
      );
    }

    // 若延迟完读或历史回放改动了 < compactedDayEnd 的小时，同事务级联重算对应 Day/Week 以维持三层严格一致。
    const { compactedDayEnd, compactedWeekEnd } = watermarks;
    if (compactedDayEnd !== null) {
      const compactedTouches = touchedHours.filter(
        (hour) => hour.getTime() < compactedDayEnd.getTime(),
      );
      if (catchupStart.getTime() < compactedDayEnd.getTime()) {
        compactedTouches.push(catchupStart);
        // 追加受影响区间的最末整点，确保跨多日历史回放能覆盖整个 [catchupStart, min(targetHourEnd, compactedDayEnd))。
        const replayLast = new Date(
          Math.min(targetHourEnd.getTime(), compactedDayEnd.getTime()) - HOUR_MS,
        );
        if (replayLast.getTime() >= catchupStart.getTime()) {
          compactedTouches.push(replayLast);
        }
      }

      if (compactedTouches.length > 0) {
        const dayStarts = compactedTouches.map((hour) => siteDayStartOf(hour).getTime());
        const repairDayStart = new Date(Math.min(...dayStarts));
        const repairDayEnd = new Date(
          Math.min(Math.max(...dayStarts) + DAY_MS, compactedDayEnd.getTime()),
        );
        await this.repository.rollupFromLowerInTx(
          tx,
          'Day',
          repairDayStart,
          repairDayEnd,
          updatedAt,
        );
        await this.cascadeCompactedWeeksInTx(
          tx,
          repairDayStart,
          repairDayEnd,
          compactedWeekEnd,
          updatedAt,
        );
      }
    }
  }

  /** 计算日上卷起点：已有水位则从 compactedDayEnd 续跑，冷启动则回溯至最早 Hour 所在站点自然日。 */
  private async resolveDayCatchupStartInTx(
    tx: DbTransactionClient,
    compactedDayEnd: Date | null,
    targetDay: Date,
    beforeEnd: Date,
  ): Promise<Date> {
    if (compactedDayEnd !== null) {
      return compactedDayEnd.getTime() < targetDay.getTime() ? compactedDayEnd : targetDay;
    }
    const earliestHour = await this.repository.findEarliestBucketBeforeInTx(
      tx,
      tx.nativeEnums.public.AnalyticsGranularity.members.Hour,
      beforeEnd,
    );
    if (earliestHour !== null) {
      const firstDay = siteDayStartOf(earliestHour);
      if (firstDay.getTime() < targetDay.getTime()) {
        return firstDay;
      }
    }
    return targetDay;
  }

  /** 仅当被更新的日区间落入已归档周（< compactedWeekEnd）时级联重算 Week，绝不提前生成本周未完成桶。 */
  private async cascadeCompactedWeeksInTx(
    tx: DbTransactionClient,
    dayRangeStart: Date,
    dayRangeEnd: Date,
    compactedWeekEnd: Date | null,
    updatedAt: Date,
  ): Promise<void> {
    if (compactedWeekEnd === null || dayRangeStart.getTime() >= compactedWeekEnd.getTime()) {
      return;
    }
    const clampedEnd =
      dayRangeEnd.getTime() < compactedWeekEnd.getTime() ? dayRangeEnd : compactedWeekEnd;
    const weekRangeStart = siteWeekStartOf(dayRangeStart);
    const lastTouchedDay = new Date(clampedEnd.getTime() - DAY_MS);
    const weekRangeEnd = new Date(siteWeekStartOf(lastTouchedDay).getTime() + WEEK_MS);
    await this.repository.rollupFromLowerInTx(tx, 'Week', weekRangeStart, weekRangeEnd, updatedAt);
  }
}
