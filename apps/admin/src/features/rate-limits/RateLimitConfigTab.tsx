import {
  Card,
  Description,
  FieldError,
  Label,
  NumberField,
  Separator,
  Skeleton,
  Switch,
  Tooltip,
} from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Clock,
  FileSearch,
  Gauge,
  History,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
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
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { formatChartAxisCount } from '@/lib/format';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import { cn } from '@/lib/tv';
import type {
  AdminRateLimitConfigState,
  AdminRateLimitMetricsOutput,
} from '@moelian/contracts/admin';
import {
  formatSiteDateTime,
  PUBLIC_RATE_LIMIT_CONFIG_BOUNDS,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';

import {
  describeBudgetState,
  RATE_LIMIT_CONFIG_FORM_ID,
  resolveFirstFieldError,
} from './rate-limit-form';
import type { RateLimitFormValues } from './rate-limit-form';
import type { RateLimitFormApi } from './useRateLimitForm';

export interface RateLimitConfigTabProps {
  liveState: AdminRateLimitConfigState;
  metricsData: AdminRateLimitMetricsOutput | undefined;
  metricsLoading: boolean;
  form: RateLimitFormApi;
  isSubmitting: boolean;
}

const KPI_SKELETON_KEYS = ['waterline', 'blocked24h', 'total24h', 'version'] as const;

const FieldInfoTooltip = ({ label, hint }: { label: string; hint: string }) => (
  <Tooltip delay={150}>
    <Tooltip.Trigger
      aria-label={`${label}说明`}
      className="
        inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted/75
        transition-colors
        hover:text-foreground
      "
    >
      <Info aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
    </Tooltip.Trigger>
    <Tooltip.Content showArrow>
      <Tooltip.Arrow />
      <p className="max-w-60 text-xs/relaxed">{hint}</p>
    </Tooltip.Content>
  </Tooltip>
);

interface ConfigNumberFieldProps {
  name: keyof RateLimitFormValues;
  label: string;
  hint: string;
  helperTag?: string;
  value: number;
  minValue: number;
  maxValue: number;
  step: number;
  isDisabled: boolean;
  errorText: string | null;
  onChange: (nextValue: number) => void;
}

const ConfigNumberField = ({
  name,
  label,
  hint,
  helperTag,
  value,
  minValue,
  maxValue,
  step,
  isDisabled,
  errorText,
  onChange,
}: ConfigNumberFieldProps) => (
  <NumberField
    formatOptions={{ useGrouping: false }}
    fullWidth
    isDisabled={isDisabled}
    isInvalid={errorText !== null}
    maxValue={maxValue}
    minValue={minValue}
    name={name}
    step={step}
    value={value}
    variant="secondary"
    onChange={(nextValue) => {
      if (Number.isFinite(nextValue)) {
        onChange(nextValue);
      }
    }}
  >
    <div className="flex min-w-0 items-center gap-1.5">
      <Label className="whitespace-nowrap">{label}</Label>
      <FieldInfoTooltip hint={hint} label={label} />
    </div>
    <NumberField.Group className="h-9 grid-cols-[2rem_1fr_2rem]! border border-border/65 bg-surface-secondary/70">
      <NumberField.DecrementButton
        className="
          w-8 border-border/55 text-muted
          hover:text-foreground
        "
      />
      <NumberField.Input className="px-2.5 text-center text-sm font-medium" />
      <NumberField.IncrementButton
        className="
          w-8 border-border/55 text-muted
          hover:text-foreground
        "
      />
    </NumberField.Group>
    {helperTag ? <Description className="tabular-nums">{helperTag}</Description> : null}
    {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
  </NumberField>
);

const BaselineStatRow = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className="flex items-baseline justify-between gap-3 py-2 text-xs">
    <span className="text-muted">{label}</span>
    <div className="flex items-baseline gap-1.5 text-right tabular-nums">
      <span className="font-semibold text-foreground">{value}</span>
      {sub ? <span className="text-2xs text-muted">{sub}</span> : null}
    </div>
  </div>
);

export const RateLimitConfigTabSkeleton = () => (
  <div className="studio-skeleton-group space-y-5">
    <div
      className="
        grid grid-cols-1 gap-3.5
        sm:grid-cols-2
        lg:grid-cols-4
      "
    >
      {KPI_SKELETON_KEYS.map((key) => (
        <StatCardSkeleton key={key} />
      ))}
    </div>
    <div
      className="
        grid grid-cols-1 gap-5
        lg:grid-cols-12
      "
    >
      <div
        className="
          space-y-4
          lg:col-span-7
        "
      >
        <Card className="gap-3 border border-border/80 bg-surface p-5">
          <Skeleton className="h-5 w-44 rounded-md" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </Card>
        <Card className="gap-3 border border-border/80 bg-surface p-5">
          <Skeleton className="h-5 w-40 rounded-md" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </Card>
      </div>
      <div
        className="
          space-y-4
          lg:col-span-5
        "
      >
        <Card className="gap-3 border border-border/80 bg-surface p-5">
          <Skeleton className="h-5 w-36 rounded-md" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </Card>
      </div>
    </div>
  </div>
);

export const RateLimitConfigTab = ({
  liveState,
  metricsData,
  metricsLoading,
  form,
  isSubmitting,
}: RateLimitConfigTabProps) => {
  const reducedMotion = useReducedMotion() === true;
  const animateChart = !reducedMotion;

  const formValues = useSelector(form.store, (state) => state.values);
  const formErrors = useSelector(form.store, (state) => state.errors);
  const formBannerError = resolveFirstFieldError(formErrors);

  const summary = metricsData?.summary;
  const budgetMeta = describeBudgetState(summary?.budgetState ?? 'normal');
  const currentHourRequests = summary?.currentHourRequests ?? 0;
  const liveSoftLimit =
    summary?.hourlySoftLimit ?? liveState.config.chapterGlobalBudget.hourlySoftLimit;
  const waterlinePercent =
    liveSoftLimit > 0 ? Math.min(100, Math.round((currentHourRequests / liveSoftLimit) * 100)) : 0;

  const trendPoints = metricsData?.trend ?? [];
  const hasTrendData = trendPoints.some(
    (point) => point.chapterRequests > 0 || point.blockedChapterRequests > 0,
  );
  const sparklineSeries = trendPoints.map((point) => point.chapterRequests);

  const draftCooldownPreviewSeconds =
    formValues.chapterBlockSeconds > 0
      ? formValues.chapterBlockSeconds
      : formValues.chapterWindowSeconds;

  const blockRate7d = summary?.blockRate7d ?? null;
  const blockRateText = blockRate7d === null ? '—' : `${(blockRate7d * 100).toFixed(2)}%`;

  return (
    <div className="space-y-5">
      <div
        className="
          grid grid-cols-1 gap-3.5
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        <StatCard
          footnote={
            <div className="flex items-center justify-between gap-2">
              <StatusBadge dot tone={budgetMeta.tone}>
                {budgetMeta.label}
              </StatusBadge>
              <span className="text-2xs text-muted tabular-nums">
                软红线 {liveSoftLimit.toLocaleString('zh-CN')}/h
              </span>
            </div>
          }
          hint="当前站点 CST 小时桶累计放行的公开章节内容请求量，用于实时判定是否进入软降级或硬熔断。"
          icon={<Gauge strokeWidth={1.75} />}
          label="当前小时全站水位"
          progress={{
            percent: waterlinePercent,
            label: `${waterlinePercent}%`,
          }}
          tone={budgetMeta.tone}
          value={
            metricsLoading && summary === undefined
              ? '—'
              : `${currentHourRequests.toLocaleString('zh-CN')} 话`
          }
        />

        <StatCard
          footnote={
            summary !== undefined
              ? `涉及 ${summary.blockedUniqueIps24h.toLocaleString('zh-CN')} 个独立 IP · 详情拦截 ${summary.workDetailBlocked24h}`
              : '读取 Redis 实时遥测中…'
          }
          hint="近 24 小时公开章节接口被业务层限流返回 429 的累计次数，独立 IP 数由 Redis HyperLogLog 合并统计。"
          icon={<ShieldAlert strokeWidth={1.75} />}
          label="近 24h 章节 429 拦截"
          tone={summary !== undefined && summary.blocked24h > 0 ? 'warning' : 'neutral'}
          value={
            metricsLoading && summary === undefined
              ? '—'
              : (summary?.blocked24h.toLocaleString('zh-CN') ?? '0')
          }
        />

        <StatCard
          footnote={
            summary !== undefined
              ? `7 日单小时峰值 ${summary.peak7dHour.toLocaleString('zh-CN')} 话/h`
              : '读取 Redis 实时遥测中…'
          }
          hint="近 24 小时全站公开章节内容接口放行请求总量与小时级变化走势。"
          icon={<Activity strokeWidth={1.75} />}
          label="近 24h 章节请求总量"
          sparkline={
            sparklineSeries.length >= 2
              ? { data: sparklineSeries, stroke: CHART_COLORS[0] }
              : undefined
          }
          tone="accent"
          value={
            metricsLoading && summary === undefined
              ? '—'
              : (summary?.totalChapterRequests24h.toLocaleString('zh-CN') ?? '0')
          }
        />

        <StatCard
          footnote={
            liveState.updatedAt !== null
              ? `${liveState.operatorNickname ?? '系统管理员'} · ${formatSiteDateTime(liveState.updatedAt, 'minute')}`
              : '尚未人工发布，当前使用内置默认策略'
          }
          hint="配置保存在 AppConfig 不可变版本链中，支持审计与一键回滚。"
          icon={<History strokeWidth={1.75} />}
          label="当前线上配置版本"
          tone={liveState.activeVersion !== null ? 'success' : 'neutral'}
          value={liveState.activeVersion !== null ? `v${liveState.activeVersion}` : '内置默认'}
        />
      </div>

      {summary?.budgetState === 'degraded' || summary?.budgetState === 'hard_blocked' ? (
        <output
          className={cn(
            'flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs/relaxed',
            summary.budgetState === 'hard_blocked'
              ? 'border-danger/35 bg-danger-soft/45 text-danger-soft-foreground'
              : 'border-warning/35 bg-warning-soft/45 text-warning-soft-foreground',
          )}
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <div>
            <span className="font-semibold">
              {summary.budgetState === 'hard_blocked'
                ? '全站当前处于小时硬熔断状态：'
                : '全站当前处于小时软降级状态：'}
            </span>
            <span>
              {summary.budgetState === 'hard_blocked'
                ? `本小时章节请求已达 ${currentHourRequests.toLocaleString('zh-CN')} 话，新的章节内容请求正返回友好排队页，直至下个整点自动恢复。`
                : `本小时章节请求已超过软红线 ${liveSoftLimit.toLocaleString('zh-CN')} 话，单 IP 上限已自动收紧至 ${liveState.config.chapterGlobalBudget.degradedPerIpLimit} 话/窗。`}
            </span>
          </div>
        </output>
      ) : null}

      {formBannerError !== null ? <FormAlertBanner message={formBannerError} /> : null}

      <div
        className="
          grid grid-cols-1 items-start gap-5
          lg:grid-cols-12
        "
      >
        <form
          className="
            space-y-4
            lg:col-span-7
          "
          id={RATE_LIMIT_CONFIG_FORM_ID}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <Card className="gap-4 border border-border/80 bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    章节内容单 IP 限流与冷却
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    保护 <code className="font-mono text-2xs">/public/chapters/:id/content</code>
                    ，超限后进入独立冷却期，彻底杜绝卡窗边连刷
                  </p>
                </div>
              </div>

              <form.Field name="chapterEnabled">
                {(field) => (
                  <Switch
                    aria-label="启用章节内容单 IP 限流"
                    isDisabled={isSubmitting}
                    isSelected={field.state.value}
                    size="sm"
                    onChange={(selected) => field.handleChange(selected)}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <span className="text-xs font-medium text-foreground">
                        {field.state.value ? '已开启' : '已关闭'}
                      </span>
                    </Switch.Content>
                  </Switch>
                )}
              </form.Field>
            </div>

            <div
              className={cn(
                `
                  grid grid-cols-1 gap-4 transition-opacity
                  sm:grid-cols-3
                `,
                !formValues.chapterEnabled && 'opacity-60',
              )}
            >
              <form.Field name="chapterWindowSeconds">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.max} 秒`}
                    hint="统计单 IP 连续拉取章节话数的滚动计数窗口时长（秒）。"
                    isDisabled={isSubmitting || !formValues.chapterEnabled}
                    label="统计时间窗 (秒)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.min}
                    name="chapterWindowSeconds"
                    step={10}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>

              <form.Field name="chapterMaxRequests">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.max} 话`}
                    hint="单 IP 在一个统计时间窗内允许拉取的最大章节话数，默认 10 话/分。"
                    isDisabled={isSubmitting || !formValues.chapterEnabled}
                    label="窗口话数上限"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.min}
                    name="chapterMaxRequests"
                    step={1}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>

              <form.Field name="chapterBlockSeconds">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={
                      field.state.value === 0
                        ? '0 = 仅拦截至当前窗末'
                        : `范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.max} 秒`
                    }
                    hint="触发超限后的独立冷却封禁时长（秒）。设为 60 秒后，脚本即使等到下一分钟边界也必须先完成整段冷却。"
                    isDisabled={isSubmitting || !formValues.chapterEnabled}
                    label="超限冷却时长 (秒)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.min}
                    name="chapterBlockSeconds"
                    step={10}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>
            </div>

            <div
              className="
                flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface-secondary/45
                px-3.5 py-2.5 text-xs
              "
            >
              <Clock
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-accent"
                strokeWidth={1.75}
              />
              <div className="min-w-0 text-muted">
                <span className="font-medium text-foreground">读者端 429 提示预览：</span>
                <span>
                  触发后主站阅读器自动展示友好冷却页「翻阅太快啦，休息一下吧」，倒计时{' '}
                  <strong className="font-semibold text-foreground tabular-nums">
                    {draftCooldownPreviewSeconds} 秒
                  </strong>
                  后自动刷新恢复阅读；后台下一话预取遇 429 静默退避不打扰读者。
                </span>
              </div>
            </div>
          </Card>

          <Card className="gap-4 border border-border/80 bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <IconBadge icon={<ShieldCheck strokeWidth={1.75} />} size="sm" tone="warning" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    全站小时预算保护阀（防代理池打爆账单）
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    不给正常重度读者设单 IP 日上限，改用全站每小时总量兜底图床 COS 回源账单
                  </p>
                </div>
              </div>

              <form.Field name="budgetEnabled">
                {(field) => (
                  <Switch
                    aria-label="启用全站小时预算保护阀"
                    isDisabled={isSubmitting}
                    isSelected={field.state.value}
                    size="sm"
                    onChange={(selected) => field.handleChange(selected)}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <span className="text-xs font-medium text-foreground">
                        {field.state.value ? '已开启' : '已关闭'}
                      </span>
                    </Switch.Content>
                  </Switch>
                )}
              </form.Field>
            </div>

            <div
              className={cn(
                `
                  grid grid-cols-1 gap-4 transition-opacity
                  sm:grid-cols-2
                `,
                !formValues.budgetEnabled && 'opacity-60',
              )}
            >
              <form.Field name="budgetHourlySoftLimit">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.max.toLocaleString('zh-CN')} 话/h`}
                    hint="全站单小时章节请求量超过此值后自动进入软降级模式，将全站单 IP 上限临时收紧至降级额度。"
                    isDisabled={isSubmitting || !formValues.budgetEnabled}
                    label="小时软降级红线 (话/h)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.min}
                    name="budgetHourlySoftLimit"
                    step={200}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>

              <form.Field name="budgetDegradedPerIpLimit">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`不得高于正常上限 (${formValues.chapterMaxRequests} 话)`}
                    hint="进入软降级模式后，单 IP 每个章节统计窗允许的最大话数（正常读者每分钟看 2–4 话仍可畅读）。"
                    isDisabled={isSubmitting || !formValues.budgetEnabled}
                    label="降级后单 IP 上限 (话)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalDegradedPerIpLimit.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalDegradedPerIpLimit.min}
                    name="budgetDegradedPerIpLimit"
                    step={1}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>
            </div>

            <Separator />

            <div
              className={cn(
                'flex flex-col gap-3 transition-opacity',
                !formValues.budgetEnabled && 'opacity-60',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-medium text-foreground">极端洪峰硬熔断顶</span>
                  <p className="text-2xs text-muted">
                    开启后，单小时请求触及硬顶将对新章节请求返回「站点当前访问人数较多」排队页直至整点恢复
                  </p>
                </div>

                <form.Field name="budgetHardLimitEnabled">
                  {(field) => (
                    <Switch
                      aria-label="启用小时硬熔断顶"
                      isDisabled={isSubmitting || !formValues.budgetEnabled}
                      isSelected={field.state.value}
                      size="sm"
                      onChange={(selected) => field.handleChange(selected)}
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                        <span className="text-xs font-medium text-foreground">
                          {field.state.value ? '已开启' : '仅软降级'}
                        </span>
                      </Switch.Content>
                    </Switch>
                  )}
                </form.Field>
              </div>

              {formValues.budgetHardLimitEnabled ? (
                <div className="sm:max-w-72">
                  <form.Field name="budgetHourlyHardLimit">
                    {(field) => (
                      <ConfigNumberField
                        errorText={resolveFirstFieldError(field.state.meta.errors)}
                        helperTag={`须 ≥ 软降级红线 (${formValues.budgetHourlySoftLimit.toLocaleString('zh-CN')} 话/h)`}
                        hint="全站单小时章节请求硬上限，用于极端分布式代理池攻击时强力保底账单。"
                        isDisabled={isSubmitting || !formValues.budgetEnabled}
                        label="小时硬熔断顶 (话/h)"
                        maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlyHardLimit.max}
                        minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlyHardLimit.min}
                        name="budgetHourlyHardLimit"
                        step={500}
                        value={field.state.value}
                        onChange={(val) => field.handleChange(val)}
                      />
                    )}
                  </form.Field>
                </div>
              ) : null}
            </div>
          </Card>

          <Card className="gap-4 border border-border/80 bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <IconBadge icon={<FileSearch strokeWidth={1.75} />} size="sm" tone="neutral" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">作品详情单 IP 限流</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    保护 <code className="font-mono text-2xs">/public/works/:id</code>{' '}
                    避免脚本高并发扫目录与章节清单
                  </p>
                </div>
              </div>

              <form.Field name="workDetailEnabled">
                {(field) => (
                  <Switch
                    aria-label="启用作品详情单 IP 限流"
                    isDisabled={isSubmitting}
                    isSelected={field.state.value}
                    size="sm"
                    onChange={(selected) => field.handleChange(selected)}
                  >
                    <Switch.Content>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <span className="text-xs font-medium text-foreground">
                        {field.state.value ? '已开启' : '已关闭'}
                      </span>
                    </Switch.Content>
                  </Switch>
                )}
              </form.Field>
            </div>

            <div
              className={cn(
                `
                  grid grid-cols-1 gap-4 transition-opacity
                  sm:grid-cols-2
                `,
                !formValues.workDetailEnabled && 'opacity-60',
              )}
            >
              <form.Field name="workDetailWindowSeconds">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.max} 秒`}
                    hint="统计单 IP 访问作品详情接口的时间窗口时长（秒）。"
                    isDisabled={isSubmitting || !formValues.workDetailEnabled}
                    label="统计时间窗 (秒)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.min}
                    name="workDetailWindowSeconds"
                    step={10}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>

              <form.Field name="workDetailMaxRequests">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    helperTag={`范围 ${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.min}–${PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.max} 次`}
                    hint="单 IP 在一个窗口内允许请求作品详情接口的最大次数，默认 60 次/分。"
                    isDisabled={isSubmitting || !formValues.workDetailEnabled}
                    label="窗口请求上限 (次)"
                    maxValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.max}
                    minValue={PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.min}
                    name="workDetailMaxRequests"
                    step={10}
                    value={field.state.value}
                    onChange={(val) => field.handleChange(val)}
                  />
                )}
              </form.Field>
            </div>
          </Card>
        </form>

        <aside
          className="
            space-y-4
            lg:sticky lg:top-4 lg:col-span-5
          "
        >
          <ChartPortalCard
            compact
            icon={<Activity strokeWidth={1.75} />}
            portalTestId="rate-limit-mini-trend-portal"
            title="近 24h 水位与草稿红线对照"
          >
            {(portalContainer) => (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3 px-1 text-2xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: CHART_COLORS[0] }}
                    />
                    章节放行
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-sm"
                      style={{ backgroundColor: CHART_COLORS[3] }}
                    />
                    429 拦截
                  </span>
                  {formValues.budgetEnabled ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 border-t-2 border-dashed border-warning" />
                      草稿软红线 ({formValues.budgetHourlySoftLimit})
                    </span>
                  ) : null}
                </div>

                <ChartContainer
                  empty={!hasTrendData}
                  emptyDescription="等待线上公开章节请求流入后将实时绘制 24 小时水位曲线"
                  emptyTitle="暂无近 24h 水位样本"
                  height={200}
                  loading={metricsLoading && metricsData === undefined}
                >
                  <ComposedChart
                    data={trendPoints}
                    margin={{ top: 10, right: 8, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid
                      stroke="var(--chart-grid)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      axisLine={false}
                      dataKey="label"
                      minTickGap={22}
                      stroke="var(--chart-axis)"
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                    />
                    <YAxis
                      axisLine={false}
                      stroke="var(--chart-axis)"
                      tick={{ fontSize: 10 }}
                      tickFormatter={(val: number) => formatChartAxisCount(val)}
                      tickLine={false}
                      width={44}
                    />
                    <RechartsTooltip
                      content={<ChartTooltip />}
                      cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3', strokeWidth: 1 }}
                      portal={portalContainer}
                    />
                    {formValues.budgetEnabled ? (
                      <ReferenceLine
                        stroke="var(--warning)"
                        strokeDasharray="4 4"
                        y={formValues.budgetHourlySoftLimit}
                      />
                    ) : null}
                    {formValues.budgetEnabled && formValues.budgetHardLimitEnabled ? (
                      <ReferenceLine
                        stroke="var(--danger)"
                        strokeDasharray="4 4"
                        y={formValues.budgetHourlyHardLimit}
                      />
                    ) : null}
                    <Bar
                      animationDuration={MOTION_CHART_DURATION_MS}
                      barSize={8}
                      dataKey="blockedChapterRequests"
                      fill={CHART_COLORS[3]}
                      isAnimationActive={animateChart}
                      name="429 拦截"
                      radius={[3, 3, 0, 0]}
                    />
                    <Line
                      activeDot={{ r: 3.5 }}
                      animationDuration={MOTION_CHART_DURATION_MS}
                      dataKey="chapterRequests"
                      dot={false}
                      isAnimationActive={animateChart}
                      name="章节放行"
                      stroke={CHART_COLORS[0]}
                      strokeWidth={2}
                      type="monotone"
                    />
                  </ComposedChart>
                </ChartContainer>
              </div>
            )}
          </ChartPortalCard>

          <Card className="gap-3 border border-border/80 bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IconBadge icon={<Gauge strokeWidth={1.75} />} size="sm" tone="neutral" />
                <h3 className="text-sm font-semibold text-foreground">近 7 日实时基线参考</h3>
              </div>
              <StatusBadge className="tabular-nums" tone="neutral">
                已采集 {metricsData?.collectedHours ?? 0}/168h
              </StatusBadge>
            </div>

            <div className="divide-y divide-separator/70">
              <BaselineStatRow
                label="7 日单小时峰值"
                value={
                  summary !== undefined ? `${summary.peak7dHour.toLocaleString('zh-CN')} 话/h` : '—'
                }
              />
              <BaselineStatRow
                label="7 日小时水位 P95"
                value={
                  summary !== undefined ? `${summary.p957dHour.toLocaleString('zh-CN')} 话/h` : '—'
                }
              />
              <BaselineStatRow
                label="晚高峰均值 (19:00–23:59)"
                value={
                  summary !== undefined
                    ? `${summary.eveningAvg7dHour.toLocaleString('zh-CN')} 话/h`
                    : '—'
                }
              />
              <BaselineStatRow label="7 日章节 429 拦截占比" value={blockRateText} />
            </div>

            <div className="rounded-lg bg-surface-secondary/55 px-3 py-2 text-2xs/relaxed text-muted">
              数据均由后端限流守卫实时写入 Redis 聚合计算（时区 {SITE_TIME_ZONE}
              ）。
              {metricsData !== undefined && metricsData.collectedHours < 24
                ? ' 当前处于冷启动采集期，随着线上真实访问累积将自动补齐完整 7 日基线。'
                : ' 建议将软降级红线保留在 7 日 P95 峰值的 2–3 倍安全余量以上。'}
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
};
