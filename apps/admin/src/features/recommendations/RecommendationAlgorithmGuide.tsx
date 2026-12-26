import { Card, Separator } from '@heroui/react';
import { BookOpen, Calculator } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';

import type { RecommendationFormValues } from './recommendation-form';

export interface RecommendationAlgorithmGuideProps {
  values: RecommendationFormValues;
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

export const RecommendationAlgorithmGuide = ({ values }: RecommendationAlgorithmGuideProps) => {
  const maxDayOffset = Math.max(0, values.hotWindowDays - 1);
  const tailDecayLabel = formatDecayPercent(maxDayOffset, values.hotHalfLifeDays);
  const dedupLabel = formatTtlDuration(values.shortTermDedupTtlSec);

  return (
    <Card className="border border-border/80 bg-surface p-5">
      <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
          <Card.Title>三路召回机制与当前热度计算公式</Card.Title>
        </div>
        <StatusBadge tone="neutral">随上方参数实时联动</StatusBadge>
      </Card.Header>

      <Card.Content
        className="
          grid grid-cols-1 gap-6 pt-1
          lg:grid-cols-2
        "
      >
        <div className="flex flex-col gap-3">
          <span className="text-xs font-semibold tracking-wide text-muted">
            三路召回与混排兜底说明
          </span>

          <div className="flex flex-col gap-2.5">
            <div className="rounded-xl border border-border/70 bg-default/30 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">最新路（latest）</span>
                <div className="flex items-center gap-1.5">
                  <StatusBadge tone="accent">已启用 · 兜底</StatusBadge>
                  <span className="text-xs font-medium text-muted tabular-nums">
                    当前占比 {values.latestWeight}%
                  </span>
                </div>
              </div>
              <p className="mt-1 text-xs/relaxed text-muted">
                直查数据库按作品 ID 维护双指针（head / tail），有新作优先曝光，积压超过{' '}
                <span className="font-medium text-foreground tabular-nums">
                  {values.backlogResetThreshold}
                </span>{' '}
                部自动重置队头；触底单次回卷并承担全局兜底，确保推荐流不空窗。
              </p>
            </div>

            <div className="rounded-xl border border-border/70 bg-default/30 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">热度路（hot）</span>
                <div className="flex items-center gap-1.5">
                  <StatusBadge tone="warning">已启用</StatusBadge>
                  <span className="text-xs font-medium text-muted tabular-nums">
                    当前占比 {values.hotWeight}%
                  </span>
                </div>
              </div>
              <p className="mt-1 text-xs/relaxed text-muted">
                每小时第 10 分按热度公式重算全站 / 漫画 / 小说三份 Redis
                榜单。下发过的作品会进入短期去重（
                <span className="font-medium text-foreground tabular-nums">{dedupLabel}</span>
                ），热度候选不足时由最新路原位补齐。
              </p>
            </div>

            <div
              className="
                rounded-xl border border-dashed border-border/80 bg-default/20 px-3.5 py-2.5
              "
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">兴趣路（interest）</span>
                <StatusBadge tone="neutral">预留扩展</StatusBadge>
              </div>
              <p className="mt-1 text-xs/relaxed text-muted">
                契约枚举、私有召回通道目录（channels/）与混排器已预留插槽，后续接入读者标签画像后可直接按三路权重平滑混排。
              </p>
            </div>
          </div>

          <p className="text-xs/relaxed text-muted">
            混排规则：按平滑加权轮询（SWRR）均匀穿插并跨路去重；读者标记「不感兴趣」永久生效，后台预览均为只读沙盒，不修改真实游标与已推集。
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-1.5">
            <Calculator aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
            <span className="text-xs font-semibold tracking-wide text-muted">
              当前热度计算公式（滚动 24 小时天桶衰减）
            </span>
          </div>

          <div
            className="
              flex flex-col gap-2.5 rounded-xl border border-border/70 bg-default/35 p-4 font-mono
              text-xs/relaxed text-foreground tabular-nums
            "
          >
            <div>
              <span className="text-muted">热度分(作品) = Σ(d = 0..{maxDayOffset}) [</span>
              <div className="mt-1 pl-3">
                (详情浏览 ×{' '}
                <span className="font-semibold text-accent">{values.weightDetailView}</span> +
                章节阅读 ×{' '}
                <span className="font-semibold text-accent">{values.weightChapterView}</span> +
                章节完读 ×{' '}
                <span className="font-semibold text-accent">{values.weightChapterCompletion}</span>{' '}
                + 收藏 × <span className="font-semibold text-accent">{values.weightFavorite}</span>)
              </div>
              <div className="mt-1 pl-3">
                × 0.5 ^ (d /{' '}
                <span className="font-semibold text-warning">{values.hotHalfLifeDays}</span>)
              </div>
              <span className="text-muted">]</span>
            </div>

            <Separator />

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-sans text-xs text-muted">
              <span>
                统计范围：距重算时刻滚动近{' '}
                <strong className="font-medium text-foreground tabular-nums">
                  {values.hotWindowDays}
                </strong>{' '}
                天（每 24h 为 1 个天桶 d）
              </span>
              <span>
                榜单截断：每分区保留 Top{' '}
                <strong className="font-medium text-foreground tabular-nums">
                  {values.hotMaxRankSize}
                </strong>
              </span>
            </div>
          </div>

          <div
            className="
              grid grid-cols-3 gap-2.5 rounded-xl border border-border/70 bg-default/20 p-3
              text-center
            "
          >
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">近 24 小时（d = 0）</span>
              <span className="text-sm font-semibold text-foreground tabular-nums">100%</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">第 {values.hotHalfLifeDays} 天（半衰期）</span>
              <span className="text-sm font-semibold text-warning tabular-nums">50%</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">窗口末日（d = {maxDayOffset}）</span>
              <span className="text-sm font-semibold text-muted tabular-nums">
                {tailDecayLabel}
              </span>
            </div>
          </div>

          <p className="text-xs/relaxed text-muted">
            说明：采用滚动 {values.hotWindowDays} × 24
            小时窗口避免每日零点切换出现空榜断崖；收藏权重当前为预留位（待服务端书架事件接入后自动生效）。
          </p>
        </div>
      </Card.Content>
    </Card>
  );
};
