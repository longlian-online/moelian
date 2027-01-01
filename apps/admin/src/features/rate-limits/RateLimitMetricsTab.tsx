import { Card, ListBox, Select, Skeleton } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity, Gauge, ShieldAlert, TrendingUp } from 'lucide-react';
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
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { formatChartAxisCount } from '@/lib/format';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import { cn } from '@/lib/tv';
import type {
  AdminRateLimitTopActiveIp,
  AdminRateLimitTopBlockedIp,
  RateLimitMetricsRange,
} from '@moelian/contracts/admin';
import { formatSiteDateTime, SITE_TIME_ZONE } from '@moelian/contracts/common';
import type { RateLimitCatalogEntry } from '@moelian/contracts/common';

import { describeBudgetState } from './rate-limit-form';
import { buildRateLimitMetricsQueryOptions } from './search';

export interface RateLimitMetricsTabProps {
  catalog: ReadonlyArray<RateLimitCatalogEntry>;
  ruleKey: string;
  range: RateLimitMetricsRange;
  onRuleKeyChange: (nextRuleKey: string) => void;
  onRangeChange: (nextRange: RateLimitMetricsRange) => void;
}

const RANGE_OPTIONS: ReadonlyArray<{
  readonly value: RateLimitMetricsRange;
  readonly label: string;
}> = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
];

const METRIC_SKELETON_KEYS = ['hour', 'blocked', 'total', 'peak'] as const;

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

const activeIpColumnHelper = createDataTableColumnHelper<AdminRateLimitTopActiveIp>();
const createActiveIpColumns = (
  unit: string,
): Array<DataTableColumnDef<AdminRateLimitTopActiveIp>> =>
  activeIpColumnHelper.columns([
    activeIpColumnHelper.accessor('ip', {
      header: '来源 IP',
      meta: { skeleton: 'text' },
      cell: (info) => (
        <span className="font-mono text-xs font-medium text-foreground">{info.getValue()}</span>
      ),
    }),
    activeIpColumnHelper.accessor('count', {
      header: `累计放行量`,
      meta: { align: 'right', width: '112px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-xs font-semibold text-foreground tabular-nums">
          {info.getValue().toLocaleString('zh-CN')} {unit}
        </span>
      ),
    }),
    activeIpColumnHelper.accessor('peakPerMin', {
      header: '单窗峰值',
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-xs text-muted tabular-nums">
          {info.getValue() > 0 ? `${info.getValue()} ${unit}` : '—'}
        </span>
      ),
    }),
    activeIpColumnHelper.accessor('blockedCount', {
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

export const RateLimitMetricsTab = ({
  catalog,
  ruleKey,
  range,
  onRuleKeyChange,
  onRangeChange,
}: RateLimitMetricsTabProps) => {
  const reducedMotion = useReducedMotion() === true;
  const animateChart = !reducedMotion;

  const metricsQuery = useQuery({
    ...buildRateLimitMetricsQueryOptions(ruleKey, range),
    placeholderData: keepPreviousData,
  });

  const ruleSelector = (
    <Select
      aria-label="选择复盘限流策略"
      className="
        w-60
        sm:w-72
      "
      value={ruleKey}
      variant="secondary"
      onChange={(nextKey) => {
        if (typeof nextKey === 'string' && nextKey.length > 0 && nextKey !== ruleKey) {
          onRuleKeyChange(nextKey);
        }
      }}
    >
      <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
        <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox className="max-h-72 overflow-y-auto">
          {catalog.map((entry) => (
            <ListBox.Item
              key={entry.ruleKey}
              id={entry.ruleKey}
              textValue={`${entry.label} (${entry.ruleKey})`}
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-xs font-medium">{entry.label}</span>
                <span className="truncate font-mono text-2xs text-muted">{entry.ruleKey}</span>
              </div>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );

  if (metricsQuery.isPending) {
    return (
      <div className="studio-skeleton-group space-y-5">
        <div className="flex items-center justify-between gap-3">{ruleSelector}</div>
        <div
          className="
            grid grid-cols-1 gap-3.5
            sm:grid-cols-2
            lg:grid-cols-4
          "
        >
          {METRIC_SKELETON_KEYS.map((key) => (
            <StatCardSkeleton key={key} />
          ))}
        </div>
        <Card className="gap-3 border border-border/80 bg-surface p-5">
          <Skeleton className="h-5 w-44 rounded-md" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </Card>
      </div>
    );
  }

  if (metricsQuery.isError) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">{ruleSelector}</div>
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={metricsQuery.error} onRetry={() => void metricsQuery.refetch()} />
        </Card>
      </div>
    );
  }

  const data = metricsQuery.data;
  const budgetMeta = describeBudgetState(data.summary.budgetState);
  const softLimit = data.summary.hourlySoftLimit;
  const hardLimit = data.summary.hourlyHardLimit;
  const waterlinePercent =
    softLimit !== null && softLimit > 0
      ? Math.min(100, Math.round((data.summary.currentHourRequests / softLimit) * 100))
      : 0;
  const hasTrendActivity = data.trend.some(
    (point) => point.requests > 0 || point.blockedRequests > 0,
  );
  const activeIpColumns = createActiveIpColumns(data.unit);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {ruleSelector}
          <StatusBadge tone={budgetMeta.tone} dot={softLimit !== null}>
            {budgetMeta.label}
          </StatusBadge>
        </div>
        <span className="font-mono text-2xs text-muted">{data.ruleKey}</span>
      </div>

      <div
        className="
          grid grid-cols-1 gap-3.5
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        <StatCard
          footnote={softLimit === null ? '该策略未开启全站小时预算保护' : undefined}
          icon={<Gauge strokeWidth={1.75} />}
          label={`当前小时放行量 (${data.unit})`}
          progress={
            softLimit !== null
              ? {
                  percent: waterlinePercent,
                  label: `软红线 ${softLimit.toLocaleString('zh-CN')}${hardLimit !== null ? ` · 硬顶 ${hardLimit.toLocaleString('zh-CN')}` : ''}`,
                }
              : undefined
          }
          tone={budgetMeta.tone}
          value={data.summary.currentHourRequests}
        />

        <StatCard
          footnote={`独立触发 IP ${data.summary.blockedUniqueIps24h.toLocaleString('zh-CN')} 个`}
          icon={<ShieldAlert strokeWidth={1.75} />}
          label="近 24h 429 拦截"
          tone={data.summary.blocked24h > 0 ? 'warning' : 'neutral'}
          value={data.summary.blocked24h}
        />

        <StatCard
          footnote={`7 日晚高峰均量 ${data.summary.eveningAvg7dHour.toLocaleString('zh-CN')} ${data.unit}/h`}
          icon={<Activity strokeWidth={1.75} />}
          label={`近 24h 放行总量 (${data.unit})`}
          tone="accent"
          value={data.summary.totalRequests24h}
        />

        <StatCard
          footnote={
            data.summary.blockRate7d !== null
              ? `7 日拦截率 ${(data.summary.blockRate7d * 100).toFixed(2)}% · P95 ${data.summary.p957dHour.toLocaleString('zh-CN')}`
              : `7 日 P95 ${data.summary.p957dHour.toLocaleString('zh-CN')} ${data.unit}/h`
          }
          icon={<TrendingUp strokeWidth={1.75} />}
          label={`7 日单小时峰值 (${data.unit}/h)`}
          tone="neutral"
          value={data.summary.peak7dHour}
        />
      </div>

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
        title={
          data.range === '24h'
            ? `${data.ruleLabel} · 小时级放行与 429 拦截趋势`
            : `${data.ruleLabel} · 近 7 日放行与拦截趋势`
        }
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
                放行量 ({data.unit})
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
                429 拦截次数
              </span>
              {data.range === '24h' && softLimit !== null ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 border-t-2 border-dashed border-warning" />
                    软降级红线 ({softLimit.toLocaleString('zh-CN')}/h)
                  </span>
                  {hardLimit !== null ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 border-t-2 border-dashed border-danger" />
                      硬熔断顶 ({hardLimit.toLocaleString('zh-CN')}/h)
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
              emptyDescription="该策略收到放行（重点/预算/覆写策略）或 429 拦截流量后将自动绘制趋势曲线"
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
                {data.range === '24h' && softLimit !== null ? (
                  <ReferenceLine stroke="var(--warning)" strokeDasharray="4 4" y={softLimit} />
                ) : null}
                {data.range === '24h' && softLimit !== null && hardLimit !== null ? (
                  <ReferenceLine stroke="var(--danger)" strokeDasharray="4 4" y={hardLimit} />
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
                  dataKey="blockedRequests"
                  fill={CHART_COLORS[3]}
                  isAnimationActive={animateChart}
                  name="429 拦截次数"
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  activeDot={{ r: 4 }}
                  animationDuration={MOTION_CHART_DURATION_MS}
                  dataKey="requests"
                  dot={data.trend.length <= 14}
                  isAnimationActive={animateChart}
                  name={`放行量 (${data.unit})`}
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
            emptyDescription="近 48 小时暂无触发该策略 429 拦截的来源 IP。"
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
              <h3 className="text-sm font-semibold text-foreground">近 48h 高活跃放行 Top 10 IP</h3>
            </div>
            <span className="text-2xs text-muted tabular-nums">
              共 {data.topActiveIps.length} 个来源
            </span>
          </div>
          <DataTable
            ariaLabel="近 48h 高活跃放行 Top 10 IP"
            columns={activeIpColumns}
            data={data.topActiveIps}
            density="compact"
            emptyDescription="仅对启用预算、重点防护或已覆写的策略记录放行来源排行。"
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
