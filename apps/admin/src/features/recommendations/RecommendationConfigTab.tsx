import { Button, Card, Input, Label, Separator, TextField, Tooltip } from '@heroui/react';
import { Info, RefreshCw, RotateCcw, Save, Sparkles } from 'lucide-react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import type { AdminRecommendationConfigState } from '@moelian/contracts/admin';
import { formatSiteDateTime, RecommendationConfigSchema } from '@moelian/contracts/common';
import type { RecommendationConfig } from '@moelian/contracts/common';

export interface RecommendationConfigTabProps {
  liveState: AdminRecommendationConfigState;
  draftConfig: RecommendationConfig;
  note: string;
  isDirty: boolean;
  isSaving: boolean;
  isRefreshingHeat: boolean;
  submitError: string | null;
  onDraftChange: (next: RecommendationConfig) => void;
  onNoteChange: (note: string) => void;
  onResetDraft: () => void;
  onPublish: () => void;
  onTriggerHeatRefresh: () => void;
  onGoPreview: () => void;
}

const toInt = (raw: string, fallback: number): number => {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const toFloat = (raw: string, fallback: number): number => {
  const parsed = Number.parseFloat(raw);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const FieldLabel = ({ label, hint }: { label: string; hint: string }) => (
  <Label className="inline-flex items-center gap-1">
    <span>{label}</span>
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
  </Label>
);

export const RecommendationConfigTab = ({
  liveState,
  draftConfig,
  note,
  isDirty,
  isSaving,
  isRefreshingHeat,
  submitError,
  onDraftChange,
  onNoteChange,
  onResetDraft,
  onPublish,
  onTriggerHeatRefresh,
  onGoPreview,
}: RecommendationConfigTabProps) => {
  const validation = RecommendationConfigSchema.safeParse(draftConfig);
  const firstValidationError = validation.success
    ? null
    : (validation.error.issues[0]?.message ?? '请检查配置参数范围');

  const handleLatestWeightChange = (raw: string) => {
    const latest = Math.min(100, Math.max(0, toInt(raw, draftConfig.weights.latest)));
    onDraftChange({
      ...draftConfig,
      weights: { latest, hot: 100 - latest },
    });
  };

  const handleHotWeightChange = (raw: string) => {
    const hot = Math.min(100, Math.max(0, toInt(raw, draftConfig.weights.hot)));
    onDraftChange({
      ...draftConfig,
      weights: { latest: 100 - hot, hot },
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="gap-0 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5 text-sm">
            <StatusBadge tone={liveState.activeVersion ? 'success' : 'neutral'} dot>
              {liveState.activeVersion ? `线上 v${liveState.activeVersion}` : '内置默认配置'}
            </StatusBadge>
            {isDirty ? <StatusBadge tone="warning">草稿未发布</StatusBadge> : null}
            {liveState.updatedAt ? (
              <span className="text-xs text-muted tabular-nums">
                最近发布：{formatSiteDateTime(liveState.updatedAt)}
                {liveState.operatorNickname ? ` · ${liveState.operatorNickname}` : ''}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              isDisabled={isRefreshingHeat}
              isPending={isRefreshingHeat}
              size="sm"
              variant="secondary"
              onPress={onTriggerHeatRefresh}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              手动重算热度榜
            </Button>
            <Button size="sm" variant="secondary" onPress={onGoPreview}>
              <Sparkles className="size-3.5" strokeWidth={1.75} />
              草稿对比预览
            </Button>
          </div>
        </div>

        <Separator />

        <div
          className="
            flex flex-wrap items-center gap-x-6 gap-y-1.5 bg-surface-secondary/50 px-5 py-2.5
            text-xs text-muted tabular-nums
          "
        >
          <span>
            热度榜最近计算：
            {liveState.heatMeta ? formatSiteDateTime(liveState.heatMeta.computedAt) : '尚未计算'}
          </span>
          {liveState.heatMeta ? (
            <>
              <span>全站 {liveState.heatMeta.counts.all} 部</span>
              <span>漫画 {liveState.heatMeta.counts.manga} 部</span>
              <span>小说 {liveState.heatMeta.counts.novel} 部</span>
            </>
          ) : null}
        </div>
      </Card>

      {submitError ? <FormAlertBanner message={submitError} /> : null}
      {firstValidationError ? <FormAlertBanner message={firstValidationError} /> : null}

      <div
        className="
          grid grid-cols-1 gap-5
          lg:grid-cols-2
        "
      >
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">双路配比（实时生效）</h2>
            <span className="text-xs text-muted tabular-nums">
              合计 {draftConfig.weights.latest + draftConfig.weights.hot}%
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <TextField
              value={String(draftConfig.weights.latest)}
              onChange={handleLatestWeightChange}
            >
              <FieldLabel
                hint="推荐列表里有多少比例展示新上架作品。调高能让新作更快被看到，与热度路占比之和固定为 100%。"
                label="最新路占比 (%)"
              />
              <Input inputMode="numeric" max={100} min={0} type="number" />
            </TextField>

            <TextField value={String(draftConfig.weights.hot)} onChange={handleHotWeightChange}>
              <FieldLabel
                hint="推荐列表里有多少比例展示近期热门作品。当热门候选不足时，空位会自动用最新上架作品补齐。"
                label="热度路占比 (%)"
              />
              <Input inputMode="numeric" max={100} min={0} type="number" />
            </TextField>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-secondary">
            <div className="flex size-full">
              <div
                className="bg-accent transition-all"
                style={{ width: `${draftConfig.weights.latest}%` }}
              />
              <div
                className="bg-warning transition-all"
                style={{ width: `${draftConfig.weights.hot}%` }}
              />
            </div>
          </div>

          <Separator className="my-1" />

          <h3 className="text-sm font-semibold text-foreground">最新路与防重参数（实时生效）</h3>

          <div
            className="
              grid grid-cols-1 gap-4
              sm:grid-cols-3
            "
          >
            <TextField
              value={String(draftConfig.latest.backlogResetThreshold)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  latest: {
                    backlogResetThreshold: toInt(raw, draftConfig.latest.backlogResetThreshold),
                  },
                })
              }
            >
              <FieldLabel
                hint="读者很久没来期间，如果站里新上架作品超过这个数量，就不从旧进度慢慢补看，直接从最新作品重新开始推。"
                label="积压重置阈值（部）"
              />
              <Input inputMode="numeric" max={5000} min={10} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.recall.candidateMultiplier)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  recall: {
                    ...draftConfig.recall,
                    candidateMultiplier: toInt(raw, draftConfig.recall.candidateMultiplier),
                  },
                })
              }
            >
              <FieldLabel
                hint="推荐前先多挑几倍备选作品，用来抵消被排除或重复的作品。如果列表容易不满，可适当调大（通常 2~4 即可）。"
                label="候选放大倍数"
              />
              <Input inputMode="numeric" max={10} min={1} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.recall.shortTermDedupTtlSec)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  recall: {
                    ...draftConfig.recall,
                    shortTermDedupTtlSec: toInt(raw, draftConfig.recall.shortTermDedupTtlSec),
                  },
                })
              }
            >
              <FieldLabel
                hint="同一部作品推给某位读者后（无论来自最新路还是热度路），在这段时间内不会再从热度路重复出现。调大可减少连刷看到重复热书，默认 21600 秒即 6 小时。"
                label="短期已推 TTL（秒）"
              />
              <Input inputMode="numeric" max={604_800} min={60} type="number" />
            </TextField>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              热度路参数（下次定时任务 / 手动重算生效）
            </h2>
          </div>

          <div
            className="
              grid grid-cols-1 gap-4
              sm:grid-cols-3
            "
          >
            <TextField
              value={String(draftConfig.hot.windowDays)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    windowDays: toInt(raw, draftConfig.hot.windowDays),
                  },
                })
              }
            >
              <FieldLabel
                hint="计算作品热度时只统计最近多少天内的阅读和完读数据，超过这个天数的老数据不再计入热榜。"
                label="统计窗口（天）"
              />
              <Input inputMode="numeric" max={90} min={1} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.hot.halfLifeDays)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    halfLifeDays: toFloat(raw, draftConfig.hot.halfLifeDays),
                  },
                })
              }
            >
              <FieldLabel
                hint="控制老热门降温的速度：每过这么多天，旧互动的热度权重减半。数值越小，榜单换血越快、越偏重近一两天的新热作。"
                label="衰减半衰期（天）"
              />
              <Input inputMode="decimal" max={30} min={0.5} step={0.5} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.hot.maxRankSize)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    maxRankSize: toInt(raw, draftConfig.hot.maxRankSize),
                  },
                })
              }
            >
              <FieldLabel
                hint="热度榜最多保留排名前多少部的作品供推荐抽取。作品较多时可适当调大，避免活跃读者很快刷完整个热榜。"
                label="热榜容量上限"
              />
              <Input inputMode="numeric" max={2000} min={50} type="number" />
            </TextField>
          </div>

          <Separator className="my-1" />

          <h3 className="text-sm font-semibold text-foreground">互动行为权重</h3>

          <div
            className="
              grid grid-cols-2 gap-4
              sm:grid-cols-4
            "
          >
            <TextField
              value={String(draftConfig.hot.weights.detailView)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    weights: {
                      ...draftConfig.hot.weights,
                      detailView: toFloat(raw, draftConfig.hot.weights.detailView),
                    },
                  },
                })
              }
            >
              <FieldLabel
                hint="读者点进作品详情页一次所加的热度分。权重一般设低一些，避免只靠封面吸引点击的作品霸榜。"
                label="详情浏览"
              />
              <Input inputMode="decimal" max={100} min={0} step={0.5} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.hot.weights.chapterView)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    weights: {
                      ...draftConfig.hot.weights,
                      chapterView: toFloat(raw, draftConfig.hot.weights.chapterView),
                    },
                  },
                })
              }
            >
              <FieldLabel
                hint="读者真正打开章节阅读一次所加的热度分，体现对正文内容的初步兴趣。"
                label="章节阅读"
              />
              <Input inputMode="decimal" max={100} min={0} step={0.5} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.hot.weights.chapterCompletion)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    weights: {
                      ...draftConfig.hot.weights,
                      chapterCompletion: toFloat(raw, draftConfig.hot.weights.chapterCompletion),
                    },
                  },
                })
              }
            >
              <FieldLabel
                hint="读者完整读完一话所加的热度分。这是衡量内容质量最强的信号，通常设为最高权重。"
                label="章节完读"
              />
              <Input inputMode="decimal" max={100} min={0} step={0.5} type="number" />
            </TextField>

            <TextField
              value={String(draftConfig.hot.weights.favorite)}
              onChange={(raw) =>
                onDraftChange({
                  ...draftConfig,
                  hot: {
                    ...draftConfig.hot,
                    weights: {
                      ...draftConfig.hot.weights,
                      favorite: toFloat(raw, draftConfig.hot.weights.favorite),
                    },
                  },
                })
              }
            >
              <FieldLabel
                hint="读者将作品加入书架或收藏时所加的热度分。当前主站尚未接入服务端书架，暂不生效，预留给后续直接开启。"
                label="收藏（预留）"
              />
              <Input inputMode="decimal" max={100} min={0} step={0.5} type="number" />
            </TextField>
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <div
          className="
            flex flex-col gap-4
            sm:flex-row sm:items-end sm:justify-between
          "
        >
          <div className="min-w-0 flex-1">
            <TextField value={note} onChange={onNoteChange}>
              <Label>本次发布备注（选填）</Label>
              <Input maxLength={200} placeholder="例如：调高最新路占比至 65% 以加强新作曝光" />
            </TextField>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button isDisabled={!isDirty || isSaving} variant="secondary" onPress={onResetDraft}>
              <RotateCcw className="size-4" strokeWidth={1.75} />
              还原草稿
            </Button>
            <Button
              isDisabled={!validation.success || isSaving}
              isPending={isSaving}
              variant="primary"
              onPress={onPublish}
            >
              <Save className="size-4" strokeWidth={1.75} />
              保存并发布
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
