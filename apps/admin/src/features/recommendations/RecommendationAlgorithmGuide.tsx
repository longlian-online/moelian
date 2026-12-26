import { Drawer, Separator } from '@heroui/react';
import { BookOpen, Calculator, Layers } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import type { RecommendationConfig } from '@moelian/contracts/common';

export interface RecommendationAlgorithmGuideProps {
  isOpen: boolean;
  config: RecommendationConfig;
  isDraftDirty: boolean;
  onOpenChange: (open: boolean) => void;
}

const formatDecayPercent = (dayOffset: number, halfLifeDays: number): string => {
  if (halfLifeDays <= 0) return '0%';
  const ratio = 0.5 ** (dayOffset / halfLifeDays) * 100;
  return `${Math.round(ratio * 10) / 10}%`;
};

const formatTtlDuration = (seconds: number): string => {
  if (seconds % 3600 === 0) {
    return `${seconds / 3600} 小时`;
  }
  if (seconds % 60 === 0) {
    return `${seconds / 60} 分钟`;
  }
  return `${seconds} 秒`;
};

const WeightPill = ({
  label,
  value,
  muted = false,
}: {
  label: string;
  value: number;
  muted?: boolean;
}) => (
  <div
    className="
      flex items-center justify-between rounded-lg border border-border/60 bg-surface/80 px-3 py-1.5
      text-xs
    "
  >
    <span className="text-muted">{label}</span>
    <span
      className={
        muted
          ? 'font-mono font-semibold text-muted tabular-nums'
          : 'font-mono font-semibold text-accent tabular-nums'
      }
    >
      ×{value}
    </span>
  </div>
);

export const RecommendationAlgorithmGuide = ({
  isOpen,
  config,
  isDraftDirty,
  onOpenChange,
}: RecommendationAlgorithmGuideProps) => {
  const maxDayOffset = Math.max(0, config.hot.windowDays - 1);
  const tailDecayLabel = formatDecayPercent(maxDayOffset, config.hot.halfLifeDays);
  const dedupLabel = formatTtlDuration(config.recall.shortTermDedupTtlSec);

  return (
    <Drawer.Backdrop isOpen={isOpen} variant="blur" onOpenChange={onOpenChange}>
      <Drawer.Content placement="right">
        <Drawer.Dialog className="w-120 max-w-[92vw] bg-surface p-0">
          <Drawer.Header
            className="
              flex shrink-0 items-center justify-between gap-3 border-b border-separator px-5 py-4
            "
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
              <div className="flex min-w-0 items-center gap-2">
                <Drawer.Heading className="truncate text-base font-semibold text-foreground">
                  推荐算法说明
                </Drawer.Heading>
                <StatusBadge tone={isDraftDirty ? 'warning' : 'neutral'}>
                  {isDraftDirty ? '草稿实时参数' : '当前线上参数'}
                </StatusBadge>
              </div>
            </div>
            <Drawer.CloseTrigger className="static" />
          </Drawer.Header>

          <Drawer.Body className="studio-scrollbar-auto p-5">
            <div className="flex flex-col gap-6">
              <section className="flex flex-col gap-3">
                <div className="flex items-center gap-1.5">
                  <Calculator
                    aria-hidden="true"
                    className="size-3.5 text-muted"
                    strokeWidth={1.75}
                  />
                  <h3 className="text-xs font-semibold tracking-wide text-muted">
                    当前热度计算公式（滚动 24h 天桶衰减）
                  </h3>
                </div>

                <div
                  className="
                    flex flex-col gap-3.5 rounded-xl border border-border/70 bg-default/35 p-4
                  "
                >
                  <div className="font-mono text-xs/relaxed text-foreground tabular-nums">
                    <div className="text-muted">热度分(作品) = Σ(d = 0..{maxDayOffset}) [</div>
                    <div className="mt-1 pl-3 font-medium">
                      单日互动分 × 0.5 ^ (d /{' '}
                      <span className="font-semibold text-warning">{config.hot.halfLifeDays}</span>)
                    </div>
                    <div className="text-muted">]</div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <WeightPill label="详情浏览" value={config.hot.weights.detailView} />
                    <WeightPill label="章节阅读" value={config.hot.weights.chapterView} />
                    <WeightPill label="章节完读" value={config.hot.weights.chapterCompletion} />
                    <WeightPill label="收藏（预留）" muted value={config.hot.weights.favorite} />
                  </div>

                  <Separator />

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-surface/70 p-2">
                      <div className="text-xs text-muted">近 24h</div>
                      <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                        100%
                      </div>
                    </div>
                    <div className="rounded-lg bg-surface/70 p-2">
                      <div className="text-xs text-muted">第 {config.hot.halfLifeDays} 天</div>
                      <div className="mt-0.5 text-sm font-semibold text-warning tabular-nums">
                        50%
                      </div>
                    </div>
                    <div className="rounded-lg bg-surface/70 p-2">
                      <div className="text-xs text-muted">第 {maxDayOffset} 天</div>
                      <div className="mt-0.5 text-sm font-semibold text-muted tabular-nums">
                        {tailDecayLabel}
                      </div>
                    </div>
                  </div>

                  <p className="text-xs/relaxed text-muted">
                    按距重算时刻滚动近{' '}
                    <span className="font-medium text-foreground tabular-nums">
                      {config.hot.windowDays}
                    </span>{' '}
                    × 24h 汇总（避免每日零点空窗断崖），每分区保留 Top{' '}
                    <span className="font-medium text-foreground tabular-nums">
                      {config.hot.maxRankSize}
                    </span>
                    。
                  </p>
                </div>
              </section>

              <section className="flex flex-col gap-3">
                <div className="flex items-center gap-1.5">
                  <Layers aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
                  <h3 className="text-xs font-semibold tracking-wide text-muted">
                    三路召回与混排机制
                  </h3>
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="rounded-xl border border-border/70 bg-default/30 px-3.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">最新路（latest）</span>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge tone="accent">已启用 · 兜底</StatusBadge>
                        <span className="text-xs font-medium text-muted tabular-nums">
                          {config.weights.latest}%
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs/relaxed text-muted">
                      直查数据库维护双指针（head / tail），有新作优先曝光，积压超{' '}
                      <span className="font-medium text-foreground tabular-nums">
                        {config.latest.backlogResetThreshold}
                      </span>{' '}
                      部重置队头；触底单次回卷并承担全局兜底，防止推荐流开天窗。
                    </p>
                  </div>

                  <div className="rounded-xl border border-border/70 bg-default/30 px-3.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">热度路（hot）</span>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge tone="warning">已启用</StatusBadge>
                        <span className="text-xs font-medium text-muted tabular-nums">
                          {config.weights.hot}%
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs/relaxed text-muted">
                      每小时第 10 分重算全站 / 漫画 / 小说三份 Redis 热榜；结合短期已推集（
                      <span className="font-medium text-foreground tabular-nums">{dedupLabel}</span>
                      ）避免短时间撞脸，候选不足时由最新路原位补齐。
                    </p>
                  </div>

                  <div
                    className="
                      rounded-xl border border-dashed border-border/80 bg-default/20 px-3.5 py-3
                    "
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">
                        兴趣路（interest）
                      </span>
                      <StatusBadge tone="neutral">预留扩展</StatusBadge>
                    </div>
                    <p className="mt-1.5 text-xs/relaxed text-muted">
                      契约枚举、私有召回目录（channels/）与混排器已预留插槽，后续接入读者标签画像后可直接按三路权重平滑混排。
                    </p>
                  </div>
                </div>

                <p className="text-xs/relaxed text-muted">
                  混排与边界：按平滑加权轮询（SWRR）均匀穿插并跨路去重；读者标记「不感兴趣」永久生效；后台预览均为只读沙盒，不修改真实游标与已推集。
                </p>
              </section>
            </div>
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
