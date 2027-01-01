import {
  Card,
  Description,
  FieldError,
  Label,
  NumberField,
  Separator,
  Skeleton,
  Slider,
  Tooltip,
} from '@heroui/react';
import { useSelector } from '@tanstack/react-form';
import { Flame, Info, Layers, SlidersHorizontal } from 'lucide-react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/tv';
import type { AdminRecommendationConfigState } from '@moelian/contracts/admin';
import { formatSiteDateTime, RECOMMENDATION_CONFIG_BOUNDS } from '@moelian/contracts/common';

import type { RecommendationFormValues } from './recommendation-form';
import { RECOMMENDATION_CONFIG_FORM_ID, resolveFirstFieldError } from './recommendation-form';
import type { RecommendationFormApi } from './useRecommendationForm';

export interface RecommendationConfigTabProps {
  liveState: AdminRecommendationConfigState;
  form: RecommendationFormApi;
  isSubmitting: boolean;
}

const clampPercentWeight = (raw: number): number =>
  Math.min(
    RECOMMENDATION_CONFIG_BOUNDS.channelWeight.max,
    Math.max(RECOMMENDATION_CONFIG_BOUNDS.channelWeight.min, Math.round(raw)),
  );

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

const formatTtlHint = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  if (seconds % 3600 === 0) {
    return `≈ ${seconds / 3600} 小时`;
  }
  if (seconds % 60 === 0) {
    return `≈ ${seconds / 60} 分钟`;
  }
  return `≈ ${(seconds / 3600).toFixed(1)} 小时`;
};

interface ConfigNumberFieldProps {
  name: keyof RecommendationFormValues;
  label: string;
  hint: string;
  helperTag?: string;
  value: number;
  minValue: number;
  maxValue: number;
  step: number;
  isDisabled: boolean;
  errorText: string | null;
  className?: string;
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
  className,
  onChange,
}: ConfigNumberFieldProps) => (
  <NumberField
    className={className}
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

const ParameterCardSkeleton = () => (
  <Card className="border border-border/80 bg-surface p-5">
    <div className="flex items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5">
        <Skeleton className="size-7 rounded-lg" />
        <Skeleton className="h-4 w-36 rounded-md" />
      </div>
      <Skeleton className="h-5 w-20 rounded-full" />
    </div>
    <div className="mt-2 flex flex-col gap-5">
      <div
        className="
          grid grid-cols-1 gap-x-4 gap-y-5
          sm:grid-cols-2
        "
      >
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-24 rounded-md" />
          <Skeleton className="h-9 w-full rounded-field" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-24 rounded-md" />
          <Skeleton className="h-9 w-full rounded-field" />
        </div>
      </div>
      <Skeleton className="h-px w-full" />
      <div
        className="
          grid grid-cols-1 gap-x-4 gap-y-5
          sm:grid-cols-2
        "
      >
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-28 rounded-md" />
          <Skeleton className="h-9 w-full rounded-field" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-28 rounded-md" />
          <Skeleton className="h-9 w-full rounded-field" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-32 rounded-md" />
          <Skeleton className="h-9 w-full rounded-field" />
        </div>
      </div>
    </div>
  </Card>
);

export const RecommendationConfigTabSkeleton = () => (
  <div
    className="studio-skeleton-group flex flex-col gap-5"
    data-testid="recommendation-config-skeleton"
  >
    <div
      className="
        grid grid-cols-1 gap-4
        md:grid-cols-3
      "
    >
      <StatCardSkeleton />
      <StatCardSkeleton />
      <StatCardSkeleton />
    </div>
    <div
      className="
        grid grid-cols-1 gap-5
        lg:grid-cols-2
      "
    >
      <ParameterCardSkeleton />
      <ParameterCardSkeleton />
    </div>
  </div>
);

export const RecommendationConfigTab = ({
  liveState,
  form,
  isSubmitting,
}: RecommendationConfigTabProps) => {
  const latestWeight = useSelector(form.store, (state) => state.values.latestWeight);
  const hotWeight = useSelector(form.store, (state) => state.values.hotWeight);
  const formErrors = useSelector(form.store, (state) => state.errors);
  const bannerError = resolveFirstFieldError(formErrors);

  const applyLatestWeight = (raw: number): void => {
    const latest = clampPercentWeight(raw);
    form.setFieldValue('latestWeight', latest);
    form.setFieldValue('hotWeight', 100 - latest);
  };

  const applyHotWeight = (raw: number): void => {
    const hot = clampPercentWeight(raw);
    form.setFieldValue('hotWeight', hot);
    form.setFieldValue('latestWeight', 100 - hot);
  };

  const liveWeights = liveState.config.weights;
  const heatMeta = liveState.heatMeta;

  return (
    <div className="flex studio-content-reveal flex-col gap-5">
      <div
        className="
          grid grid-cols-1 gap-4
          md:grid-cols-3
        "
      >
        <StatCard
          footnote={
            liveState.updatedAt !== null
              ? `${formatSiteDateTime(liveState.updatedAt, 'minute')}${
                  liveState.operatorNickname !== null ? ` · ${liveState.operatorNickname}` : ''
                }`
              : '尚未发布自定义版本，当前使用内置默认参数'
          }
          hint="线上推荐接口实时读取的配置快照版本；发布新配置或回滚旧版后立即同步刷新缓存。"
          icon={<Layers strokeWidth={1.75} />}
          label="当前生效版本"
          tone="neutral"
          value={liveState.activeVersion !== null ? `v${liveState.activeVersion}` : '默认配置'}
        />

        <StatCard
          footnote={
            <div className="flex w-full flex-col gap-2">
              <div
                aria-hidden="true"
                className={cn(
                  'flex h-2 w-full items-stretch gap-0.5 overflow-hidden rounded-full',
                  liveWeights.latest + liveWeights.hot === 0 && 'bg-surface-tertiary',
                )}
              >
                {liveWeights.latest > 0 ? (
                  <div
                    className={cn(
                      'h-full basis-0 bg-accent transition-[flex-grow] duration-state',
                      liveWeights.hot === 0 ? 'rounded-full' : 'rounded-l-full rounded-r-xs',
                    )}
                    style={{ flexGrow: liveWeights.latest }}
                  />
                ) : null}
                {liveWeights.hot > 0 ? (
                  <div
                    className={cn(
                      'h-full basis-0 bg-warning transition-[flex-grow] duration-state',
                      liveWeights.latest === 0 ? 'rounded-full' : 'rounded-l-xs rounded-r-full',
                    )}
                    style={{ flexGrow: liveWeights.hot }}
                  />
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-3 text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />
                  <span>最新路</span>
                  <span className="font-medium text-foreground">{liveWeights.latest}%</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
                  <span>热度路</span>
                  <span className="font-medium text-foreground">{liveWeights.hot}%</span>
                </span>
              </div>
            </div>
          }
          hint="当前线上已生效的最新路与热度路目标槽位比例；热度候选不足时自动由最新路作品补齐。"
          icon={<SlidersHorizontal strokeWidth={1.75} />}
          label="线上双路配比"
          tone="accent"
          value={
            <span
              className="inline-flex items-center gap-1.5"
              data-testid="recommendation-live-ratio"
            >
              <span>{liveWeights.latest}%</span>
              <span className="text-xl/none font-normal text-muted/65">:</span>
              <span>{liveWeights.hot}%</span>
            </span>
          }
        />

        <StatCard
          footnote={
            heatMeta !== null
              ? `漫画 ${heatMeta.counts.manga} 部 · 小说 ${heatMeta.counts.novel} 部 · ${formatSiteDateTime(
                  heatMeta.computedAt,
                  'minute',
                )}`
              : '点击右上角「手动重算热度榜」可立即生成首份榜单'
          }
          hint="由后台定时任务或右上角「手动重算热度榜」按线上热度参数聚合近期互动事件并写入 Redis ZSet。"
          icon={<Flame strokeWidth={1.75} />}
          label="热度榜在榜作品"
          tone="warning"
          value={heatMeta !== null ? `${heatMeta.counts.all} 部` : '尚未计算'}
        />
      </div>

      {bannerError !== null ? <FormAlertBanner message={bannerError} /> : null}

      <form
        className="
          grid grid-cols-1 gap-5
          lg:grid-cols-2
        "
        id={RECOMMENDATION_CONFIG_FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <Card className="border border-border/80 bg-surface p-5">
          <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <IconBadge icon={<SlidersHorizontal strokeWidth={1.75} />} size="sm" tone="accent" />
              <Card.Title>实时召回与双路配比</Card.Title>
            </div>
            <StatusBadge tone="accent">发布即生效</StatusBadge>
          </Card.Header>

          <Card.Content className="flex flex-col gap-5 pt-1">
            <Slider
              isDisabled={isSubmitting}
              maxValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.max}
              minValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.min}
              step={1}
              value={latestWeight}
              onChange={(nextValue) => {
                const resolved = Array.isArray(nextValue)
                  ? (nextValue[0] ?? latestWeight)
                  : nextValue;
                applyLatestWeight(resolved);
              }}
            >
              <Label>双路曝光配比滑块</Label>
              <Slider.Output className="text-xs text-muted">
                {() => `最新 ${latestWeight}% · 热度 ${hotWeight}%`}
              </Slider.Output>
              <Slider.Track className="my-1 h-2.5! rounded-full! border-x-[0.5625rem]! bg-surface-tertiary!">
                <Slider.Fill />
                <Slider.Thumb
                  className="
                    size-4.5! rounded-full! bg-accent! shadow-xs!
                    after:size-2.5! after:rounded-full! after:bg-surface!
                  "
                />
              </Slider.Track>
              <Slider.Marks className="mx-2.25!">
                <Slider.Mark value={0}>0%</Slider.Mark>
                <Slider.Mark value={50}>50%</Slider.Mark>
                <Slider.Mark value={100}>100%</Slider.Mark>
              </Slider.Marks>
            </Slider>

            <div
              className="
                grid grid-cols-1 gap-x-4 gap-y-5 pt-1
                sm:grid-cols-2
              "
            >
              <form.Field name="latestWeight">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    hint="推荐流中分配给新上架作品的目标比例。调高可加快新作冷启动曝光，与热度路占比之和固定为 100%。"
                    isDisabled={isSubmitting}
                    label="最新路占比 (%)"
                    maxValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.max}
                    minValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.min}
                    name="latestWeight"
                    step={1}
                    value={field.state.value}
                    onChange={applyLatestWeight}
                  />
                )}
              </form.Field>

              <form.Field name="hotWeight">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    hint="推荐流中分配给近期高热度作品的目标比例。当热门候选不足时，剩余槽位会自动由最新上架作品兜底补齐。"
                    isDisabled={isSubmitting}
                    label="热度路占比 (%)"
                    maxValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.max}
                    minValue={RECOMMENDATION_CONFIG_BOUNDS.channelWeight.min}
                    name="hotWeight"
                    step={1}
                    value={field.state.value}
                    onChange={applyHotWeight}
                  />
                )}
              </form.Field>
            </div>

            <Separator />

            <div className="flex flex-col gap-3.5">
              <span className="text-xs font-semibold tracking-wide text-muted">
                最新路游标与短期防重
              </span>

              <div
                className="
                  grid grid-cols-1 gap-x-4 gap-y-5
                  sm:grid-cols-2
                "
              >
                <form.Field name="backlogResetThreshold">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="读者长时间未访问期间，若站内新上架作品超过该数量，将不再从旧游标逐部补推，直接重置到最新上架作品开始推荐。"
                      isDisabled={isSubmitting}
                      label="积压重置阈值（部）"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.backlogResetThreshold.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.backlogResetThreshold.min}
                      name="backlogResetThreshold"
                      step={10}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(Math.round(nextValue));
                      }}
                    />
                  )}
                </form.Field>

                <form.Field name="candidateMultiplier">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="混排前按请求条数预先放大的候选抽取倍数，用于抵消已读或短期已推过滤带来的损耗（通常设为 2 至 4）。"
                      isDisabled={isSubmitting}
                      label="候选放大倍数"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.candidateMultiplier.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.candidateMultiplier.min}
                      name="candidateMultiplier"
                      step={1}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(Math.round(nextValue));
                      }}
                    />
                  )}
                </form.Field>

                <form.Field name="shortTermDedupTtlSec">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      helperTag={formatTtlHint(field.state.value)}
                      hint="同一部作品下发给某位读者后（无论来自最新路或热度路），在该秒数内不会再从热度路重复出现。默认 21600 秒（6 小时）。"
                      isDisabled={isSubmitting}
                      label="短期已推 TTL（秒）"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.shortTermDedupTtlSec.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.shortTermDedupTtlSec.min}
                      name="shortTermDedupTtlSec"
                      step={600}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(Math.round(nextValue));
                      }}
                    />
                  )}
                </form.Field>
              </div>
            </div>
          </Card.Content>
        </Card>

        <Card className="border border-border/80 bg-surface p-5">
          <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <IconBadge icon={<Flame strokeWidth={1.75} />} size="sm" tone="warning" />
              <Card.Title>热度榜衰减与互动权重</Card.Title>
            </div>
            <StatusBadge tone="warning">定时或手动重算生效</StatusBadge>
          </Card.Header>

          <Card.Content className="flex flex-col gap-5 pt-1">
            <div
              className="
                grid grid-cols-1 gap-x-4 gap-y-5
                sm:grid-cols-2
              "
            >
              <form.Field name="hotWindowDays">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    hint="聚合作品热度时仅纳入最近多少天内的浏览与完读事件，超出窗口期的历史互动不再计入当前热榜。"
                    isDisabled={isSubmitting}
                    label="统计窗口（天）"
                    maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotWindowDays.max}
                    minValue={RECOMMENDATION_CONFIG_BOUNDS.hotWindowDays.min}
                    name="hotWindowDays"
                    step={1}
                    value={field.state.value}
                    onChange={(nextValue) => {
                      field.handleChange(Math.round(nextValue));
                    }}
                  />
                )}
              </form.Field>

              <form.Field name="hotHalfLifeDays">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    hint="控制旧互动自然降温的速度：每经过这么多天，历史互动的热度分折半。数值越小，榜单越偏重近一两日的新热作品。"
                    isDisabled={isSubmitting}
                    label="衰减半衰期（天）"
                    maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotHalfLifeDays.max}
                    minValue={RECOMMENDATION_CONFIG_BOUNDS.hotHalfLifeDays.min}
                    name="hotHalfLifeDays"
                    step={0.5}
                    value={field.state.value}
                    onChange={(nextValue) => {
                      field.handleChange(nextValue);
                    }}
                  />
                )}
              </form.Field>

              <form.Field name="hotMaxRankSize">
                {(field) => (
                  <ConfigNumberField
                    errorText={resolveFirstFieldError(field.state.meta.errors)}
                    hint="热度榜 ZSet 最多保留排名前多少部的作品供热度路抽样。站内公开作品较多时可适当调高，避免高频读者迅速刷穿热榜。"
                    isDisabled={isSubmitting}
                    label="热榜容量上限（部）"
                    maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotMaxRankSize.max}
                    minValue={RECOMMENDATION_CONFIG_BOUNDS.hotMaxRankSize.min}
                    name="hotMaxRankSize"
                    step={50}
                    value={field.state.value}
                    onChange={(nextValue) => {
                      field.handleChange(Math.round(nextValue));
                    }}
                  />
                )}
              </form.Field>
            </div>

            <Separator />

            <div className="flex flex-col gap-3.5">
              <span className="text-xs font-semibold tracking-wide text-muted">
                互动行为加分权重
              </span>

              <div
                className="
                  grid grid-cols-1 gap-x-4 gap-y-5
                  sm:grid-cols-2
                "
              >
                <form.Field name="weightDetailView">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="读者进入作品详情页一次所计入的基础热度分。通常保持较低权重，防止仅靠封面标题吸引点击的作品长期霸榜。"
                      isDisabled={isSubmitting}
                      label="详情浏览"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.min}
                      name="weightDetailView"
                      step={0.5}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(nextValue);
                      }}
                    />
                  )}
                </form.Field>

                <form.Field name="weightChapterView">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="读者实际打开章节阅读一次所计入的热度分，体现对作品正文内容的初步阅读意愿。"
                      isDisabled={isSubmitting}
                      label="章节阅读"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.min}
                      name="weightChapterView"
                      step={0.5}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(nextValue);
                      }}
                    />
                  )}
                </form.Field>

                <form.Field name="weightChapterCompletion">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="读者完整读完一话所计入的热度分，是衡量内容留存与可读性最强的信号，建议保持最高权重。"
                      isDisabled={isSubmitting}
                      label="章节完读"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.min}
                      name="weightChapterCompletion"
                      step={0.5}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(nextValue);
                      }}
                    />
                  )}
                </form.Field>

                <form.Field name="weightFavorite">
                  {(field) => (
                    <ConfigNumberField
                      errorText={resolveFirstFieldError(field.state.meta.errors)}
                      hint="读者收藏或追更作品所计入的热度分。当前主站尚未合入服务端书架，暂不产生该事件，预留供书架上线后直接生效。"
                      isDisabled={isSubmitting}
                      label="收藏（预留）"
                      maxValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.max}
                      minValue={RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.min}
                      name="weightFavorite"
                      step={0.5}
                      value={field.state.value}
                      onChange={(nextValue) => {
                        field.handleChange(nextValue);
                      }}
                    />
                  )}
                </form.Field>
              </div>
            </div>
          </Card.Content>
        </Card>
      </form>
    </div>
  );
};
