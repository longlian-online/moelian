import { Card, Skeleton } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity, ShieldAlert, TrendingUp } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip as RechartsTooltip,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';

import { CHART_COLORS } from '@/components/chart/chart-colors';
import { ChartContainer } from '@/components/chart/ChartContainer';
import { ChartPortalCard } from '@/components/chart/ChartPortalCard';
import { ChartTooltip } from '@/components/chart/ChartTooltip';
import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { formatChartAxisCount } from '@/lib/format';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import { cn } from '@/lib/tv';
import type {
  AdminRateLimitTopBlockedIp,
  AdminRateLimitTopChapterIp,
  RateLimitMetricsRange,
} from '@moelian/contracts/admin';
import { formatSiteDateTime, SITE_TIME_ZONE } from '@moelian/contracts/common';

import { buildRateLimitMetricsQueryOptions } from './search';

export interface RateLimitMetricsTabProps {
  range: RateLimitMetricsRange;
  onRangeChange: (nextRange: RateLimitMetricsRange) => void;
}

const RANGE_OPTIONS: ReadonlyArray<{
  readonly value: RateLimitMetricsRange;
  readonly label: string;
}> = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
];

const blockedIpColumnHelper = createDataTableColumnHelper<AdminRateLimitTopBlockedIp>();
const BLOCKED_IP_COLUMNS: Array<DataTableColumnDef<AdminRateLimitTopBlockedIp>> =
  blockedIpColumnHelper.columns([
    blockedIpColumnHelper.accessor('ip', {
      header: '来源 IP',
      meta: { skeleton: 'text' },
      cell: (info) => (
        <span className="font-mono text-xs font-medium text-foreground">{info.getValue()}</span>
      ),
    }),
    blockedIpColumnHelper.accessor('count', {
      header: '429 拦截次数',
      meta: { align: 'right', width: '116px', skeleton: 'number' },
      cell: (info) => (
        <StatusBadge className="tabular-nums" tone="warning">
          {info.getValue().toLocaleString('zh-CN')} 次
        </StatusBadge>
      ),
    }),
    blockedIpColumnHelper.accessor('lastHitAt', {
      header: '最近触发时间',
      meta: { align: 'right', width: '156px', skeleton: 'text' },
      cell: (info) => {
        const value = info.getValue();
        return (
          <span className="text-xs whitespace-nowrap text-muted tabular-nums">
            {value !== null ? formatSiteDateTime(value, 'minute') : '—'}
          </span>
        );
      },
    }),
  ]);

const chapterIpColumnHelper = createDataTableColumnHelper<AdminRateLimitTopChapterIp>();
const CHAPTER_IP_COLUMNS: Array<DataTableColumnDef<AdminRateLimitTopChapterIp>> =
  chapterIpColumnHelper.columns([
    chapterIpColumnHelper.accessor('ip', {
      header: '来源 IP',
      meta: { skeleton: 'text' },
      cell: (info) => (
        <span className="font-mono text-xs font-medium text-foreground">{info.getValue()}</span>
      ),
    }),
    chapterIpColumnHelper.accessor('count', {
      header: '累计放行话数',
      meta: { align: 'right', width: '112px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-xs font-semibold text-foreground tabular-nums">
          {info.getValue().toLocaleString('zh-CN')} 话
        </span>
      ),
    }),
    chapterIpColumnHelper.accessor('peakPerMin', {
      header: '单窗峰值',
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-xs text-muted tabular-nums">
          {info.getValue() > 0 ? `${info.getValue()} 话` : '—'}
        </span>
      ),
    }),
    chapterIpColumnHelper.accessor('blockedCount', {
      header: '触发 429',
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: (info) => {
        const count = info.getValue();
        return count > 0 ? (
          <span className="text-xs font-medium text-warning tabular-nums">{count} 次</span>
        ) : (
          <span className="text-xs text-muted">0</span>
        );
      },
    }),
  ]);

export const RateLimitMetricsTab = ({ range, onRangeChange }: RateLimitMetricsTabProps) => {
  const reducedMotion = useReducedMotion() === true;
  const animateChart = !reducedMotion;

  const metricsQuery = useQuery({
    ...buildRateLimitMetricsQueryOptions(range),
    placeholderData: keepPreviousData,
  });

  if (metricsQuery.isPending) {
    return (
      <div className="studio-skeleton-group space-y-5">
        <Card className="gap-3 border border-border/80 bg-surface p-5">
          <Skeleton className="h-5 w-44 rounded-md" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </Card>
        <div
          className="
            grid grid-cols-1 gap-5
            lg:grid-cols-2
          "
        >
          <Card className="gap-3 border border-border/80 bg-surface p-5">
            <Skeleton className="h-5 w-36 rounded-md" />
            <Skeleton className="h-44 w-full rounded-xl" />
          </Card>
          <Card className="gap-3 border border-border/80 bg-surface p-5">
            <Skeleton className="h-5 w-36 rounded-md" />
            <Skeleton className="h-44 w-full rounded-xl" />
          </Card>
        </div>
      </div>
    );
  }

  if (metricsQuery.isError) {
    return (
      <Card className="border border-border/80 bg-surface">
        <ErrorState error={metricsQuery.error} onRetry={() => void metricsQuery.refetch()} />
      </Card>
    );
  }

  const data = metricsQuery.data;

  const hasTrendActivity = data.trend.some(
    (point) => point.chapterRequests > 0 || point.blockedChapterRequests > 0,
  );
  const showHourlyThresholds = data.range === '24h';

  return (
    <div className="space-y-5">
      <ChartPortalCard
        headerAction={
          <fieldset
            aria-label="统计时间范围"
            className="
              m-0 inline-flex h-8 items-center rounded-xl border border-border/75
              bg-surface-secondary p-0.5
            "
          >
            {RANGE_OPTIONS.map((option) => {
              const active = range === option.value;
              return (
                <button
                  key={option.value}
                  aria-pressed={active}
                  className={cn(
                    `
                      inline-flex h-full items-center rounded-lg px-2.5 text-xs font-medium
                      whitespace-nowrap transition-colors
                      focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    `,
                    active
                      ? 'bg-surface text-foreground shadow-xs'
                      : `
                        text-muted
                        hover:text-foreground
                      `,
                  )}
                  type="button"
                  onClick={() => onRangeChange(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </fieldset>
        }
        icon={<TrendingUp strokeWidth={1.75} />}
        portalTestId="rate-limit-metrics-trend-portal"
        title={data.range === '24h' ? '小时级章节请求与 429 拦截趋势' : '近 7 日章节请求与拦截趋势'}
        titleSuffix={
          <StatusBadge className="tabular-nums" tone="neutral">
            已采集 {data.collectedHours}/168h
          </StatusBadge>
        }
      >
        {(portalContainer) => (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-4 px-1 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: CHART_COLORS[0] }}
                />
                章节放行量
              </span>
              {data.range === '7d' ? (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: CHART_COLORS[1] }}
                  />
                  单日最高小时峰值
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-sm" style={{ backgroundColor: CHART_COLORS[3] }} />
                章节 429 拦截
              </span>
              {showHourlyThresholds ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 border-t-2 border-dashed border-warning" />
                    软降级红线 ({data.summary.hourlySoftLimit.toLocaleString('zh-CN')}/h)
                  </span>
                  {data.summary.hourlyHardLimit !== null ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 border-t-2 border-dashed border-danger" />
                      硬熔断顶 ({data.summary.hourlyHardLimit.toLocaleString('zh-CN')}/h)
                    </span>
                  ) : null}
                </>
              ) : null}
              {data.versionMarkers.length > 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 border-t-2 border-dashed border-accent" />
                  配置版本发布
                </span>
              ) : null}
            </div>

            <ChartContainer
              empty={!hasTrendActivity}
              emptyDescription="公开章节接口收到真实访问后将自动绘制请求量与 429 拦截对比曲线"
              emptyTitle="当前窗口暂无访问遥测数据"
              height={280}
              loading={metricsQuery.isFetching && !hasTrendActivity}
            >
              <ComposedChart data={data.trend} margin={{ top: 14, right: 14, left: 0, bottom: 2 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  axisLine={false}
                  dataKey="label"
                  minTickGap={16}
                  stroke="var(--chart-axis)"
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                />
                <YAxis
                  axisLine={false}
                  stroke="var(--chart-axis)"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(val: number) => formatChartAxisCount(val)}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip
                  content={<ChartTooltip />}
                  cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3', strokeWidth: 1 }}
                  portal={portalContainer}
                />
                {showHourlyThresholds ? (
                  <ReferenceLine
                    stroke="var(--warning)"
                    strokeDasharray="4 4"
                    y={data.summary.hourlySoftLimit}
                  />
                ) : null}
                {showHourlyThresholds && data.summary.hourlyHardLimit !== null ? (
                  <ReferenceLine
                    stroke="var(--danger)"
                    strokeDasharray="4 4"
                    y={data.summary.hourlyHardLimit}
                  />
                ) : null}
                {data.versionMarkers.map((marker) => {
                  const matchedPoint = data.trend.find((pt) => pt.bucket === marker.bucket);
                  if (!matchedPoint) {
                    return null;
                  }
                  return (
                    <ReferenceLine
                      key={marker.version}
                      label={{
                        value: `v${marker.version}`,
                        position: 'top',
                        fill: 'var(--accent)',
                        fontSize: 11,
                      }}
                      stroke="var(--accent)"
                      strokeDasharray="4 4"
                      x={matchedPoint.label}
                    />
                  );
                })}
                <Bar
                  animationDuration={MOTION_CHART_DURATION_MS}
                  barSize={data.range === '24h' ? 12 : 20}
                  dataKey="blockedChapterRequests"
                  fill={CHART_COLORS[3]}
                  isAnimationActive={animateChart}
                  name="章节 429 拦截"
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  activeDot={{ r: 4 }}
                  animationDuration={MOTION_CHART_DURATION_MS}
                  dataKey="chapterRequests"
                  dot={data.trend.length <= 14}
                  isAnimationActive={animateChart}
                  name="章节放行量"
                  stroke={CHART_COLORS[0]}
                  strokeWidth={2}
                  type="monotone"
                />
                {data.range === '7d' ? (
                  <Line
                    activeDot={{ r: 4 }}
                    animationDuration={MOTION_CHART_DURATION_MS}
                    dataKey="peakHourRequests"
                    dot
                    isAnimationActive={animateChart}
                    name="单日最高小时峰值"
                    stroke={CHART_COLORS[1]}
                    strokeDasharray="5 3"
                    strokeWidth={1.75}
                    type="monotone"
                  />
                ) : null}
              </ComposedChart>
            </ChartContainer>

            {data.versionMarkers.length > 0 ? (
              <div
                className="
                  flex flex-wrap items-center gap-2 border-t border-separator pt-2.5 text-xs
                "
              >
                {data.versionMarkers.map((marker) => (
                  <span
                    key={marker.version}
                    className="
                      inline-flex items-center gap-1.5 rounded-full border border-border/75
                      bg-surface-secondary/55 px-2.5 py-1 text-2xs text-foreground tabular-nums
                    "
                    title={`${marker.summary}${marker.note ? `（${marker.note}）` : ''}`}
                  >
                    <strong className="text-accent">v{marker.version}</strong>
                    <span className="text-muted">
                      {formatSiteDateTime(marker.createdAt, 'minute')}
                    </span>
                    {marker.note ? (
                      <span className="max-w-44 truncate text-muted">· {marker.note}</span>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </ChartPortalCard>

      <div
        className="
          grid grid-cols-1 gap-5
          lg:grid-cols-2
        "
      >
        <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
          <div
            className="
              flex items-center justify-between gap-2 border-b border-separator/80 px-4 py-3
            "
          >
            <div className="flex items-center gap-2">
              <IconBadge icon={<ShieldAlert strokeWidth={1.75} />} size="sm" tone="warning" />
              <h3 className="text-sm font-semibold text-foreground">
                近 48h 触发 429 拦截 Top 10 IP
              </h3>
            </div>
            <span className="text-2xs text-muted tabular-nums">
              共 {data.topBlockedIps.length} 个来源
            </span>
          </div>
          <DataTable
            ariaLabel="近 48h 触发 429 拦截 Top 10 IP"
            columns={BLOCKED_IP_COLUMNS}
            data={data.topBlockedIps}
            density="compact"
            emptyDescription="近 48 小时暂无触发业务层限流拦截的来源 IP。"
            emptyTitle="暂无拦截来源"
            getRowId={(item) => item.ip}
            loading={false}
          />
        </Card>

        <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
          <div
            className="
              flex items-center justify-between gap-2 border-b border-separator/80 px-4 py-3
            "
          >
            <div className="flex items-center gap-2">
              <IconBadge icon={<Activity strokeWidth={1.75} />} size="sm" tone="accent" />
              <h3 className="text-sm font-semibold text-foreground">近 48h 章节请求量 Top 10 IP</h3>
            </div>
            <span className="text-2xs text-muted tabular-nums">
              共 {data.topChapterIps.length} 个来源
            </span>
          </div>
          <DataTable
            ariaLabel="近 48h 章节请求量 Top 10 IP"
            columns={CHAPTER_IP_COLUMNS}
            data={data.topChapterIps}
            density="compact"
            emptyDescription="近 48 小时暂无公开章节访问来源统计。"
            emptyTitle="暂无高频来源"
            getRowId={(item) => item.ip}
            loading={false}
          />
        </Card>
      </div>

      <p className="text-right text-2xs text-muted tabular-nums">
        统计时间：{formatSiteDateTime(data.generatedAt)} · 时区 {SITE_TIME_ZONE}
      </p>
    </div>
  );
};
