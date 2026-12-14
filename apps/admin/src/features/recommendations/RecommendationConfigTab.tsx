import { Button, Card, Input, Label, Separator, TextField } from '@heroui/react';
import { RefreshCw, RotateCcw, Save, Sparkles } from 'lucide-react';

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
              <Label>最新路占比 (%)</Label>
              <Input inputMode="numeric" max={100} min={0} type="number" />
            </TextField>

            <TextField value={String(draftConfig.weights.hot)} onChange={handleHotWeightChange}>
              <Label>热度路占比 (%)</Label>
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
              <Label>积压重置阈值（部）</Label>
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
              <Label>候选放大倍数</Label>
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
              <Label>短期已推 TTL（秒）</Label>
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
              <Label>统计窗口（天）</Label>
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
              <Label>衰减半衰期（天）</Label>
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
              <Label>热榜容量上限</Label>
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
              <Label>详情浏览</Label>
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
              <Label>章节阅读</Label>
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
              <Label>章节完读</Label>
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
              <Label>收藏（预留）</Label>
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
