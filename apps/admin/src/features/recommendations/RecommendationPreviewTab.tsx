import { Button, Card, Input, Label, ListBox, Select, Separator, TextField } from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Flame, Play, Sparkles } from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { WorkCover } from '@/components/WorkCover';
import { orpc } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type {
  AdminRecommendationFeedPreviewRun,
  AdminRecommendationHotPreviewItem,
} from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';
import type { ContentType, RecallSource, RecommendationConfig } from '@moelian/contracts/common';

export interface RecommendationPreviewTabProps {
  draftConfig: RecommendationConfig;
}

type ScopeFilter = 'ALL' | ContentType;
type SubjectMode = 'new_visitor' | 'visitor_id';

const SOURCE_LABELS: Record<RecallSource, string> = {
  latest: '最新路',
  hot: '热度路',
  interest: '兴趣路',
};

const SOURCE_TONES: Record<RecallSource, 'accent' | 'warning' | 'success'> = {
  latest: 'accent',
  hot: 'warning',
  interest: 'success',
};

const PreviewFeedColumn = ({
  title,
  run,
}: {
  title: string;
  run: AdminRecommendationFeedPreviewRun;
}) => {
  const total = run.items.length || 1;
  const latestPct = Math.round((run.sourceCounts.latest / total) * 100);
  const hotPct = Math.round((run.sourceCounts.hot / total) * 100);

  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <div className="flex items-center gap-2 text-xs tabular-nums">
          <StatusBadge tone="accent">
            最新 {run.sourceCounts.latest} ({latestPct}%)
          </StatusBadge>
          <StatusBadge tone="warning">
            热度 {run.sourceCounts.hot} ({hotPct}%)
          </StatusBadge>
          {run.fallbackCount > 0 ? (
            <StatusBadge tone="neutral">兜底 {run.fallbackCount}</StatusBadge>
          ) : null}
        </div>
      </div>

      <Separator />

      {run.items.length === 0 ? (
        <div className="p-6">
          <EmptyState description="当前条件下无可用公开作品" title="暂无候选作品" />
        </div>
      ) : (
        <div className="divide-y divide-separator/70">
          {run.items.map((item) => (
            <div
              key={`${item.position}-${item.work.id}`}
              className="flex items-center gap-3 px-4 py-2.5"
            >
              <span className="w-6 shrink-0 text-right text-xs font-medium text-muted tabular-nums">
                #{item.position}
              </span>
              <WorkCover
                alt={item.work.title}
                className="w-9 shrink-0 rounded-md"
                src={item.work.coverUrl}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{item.work.title}</p>
                <p className="truncate text-xs text-muted">
                  ID {item.work.id} · {item.work.author}
                  {item.score !== null ? ` · 热度 ${item.score.toFixed(1)}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <StatusBadge tone={SOURCE_TONES[item.recallSource]}>
                  {SOURCE_LABELS[item.recallSource]}
                </StatusBadge>
                {item.isFallback ? <StatusBadge tone="neutral">兜底</StatusBadge> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

const RankDeltaBadge = ({ item }: { item: AdminRecommendationHotPreviewItem }) => {
  if (item.liveRank === null) {
    return <StatusBadge tone="success">新上榜</StatusBadge>;
  }
  if (item.rankDelta === null || item.rankDelta === 0) {
    return <span className="text-xs text-muted tabular-nums">—</span>;
  }
  if (item.rankDelta > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-medium text-success tabular-nums">
        <ArrowUp className="size-3.5" strokeWidth={2} />
        {item.rankDelta}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-xs font-medium text-danger tabular-nums">
      <ArrowDown className="size-3.5" strokeWidth={2} />
      {Math.abs(item.rankDelta)}
    </span>
  );
};

export const RecommendationPreviewTab = ({ draftConfig }: RecommendationPreviewTabProps) => {
  const [scope, setScope] = useState<ScopeFilter>('ALL');
  const [feedLimit, setFeedLimit] = useState('20');
  const [subjectMode, setSubjectMode] = useState<SubjectMode>('new_visitor');
  const [visitorId, setVisitorId] = useState('');
  const [hotLimit, setHotLimit] = useState('30');

  const feedPreviewMutation = useMutation(orpc.admin.recommendations.previewFeed.mutationOptions());
  const hotPreviewMutation = useMutation(orpc.admin.recommendations.previewHot.mutationOptions());

  const contentType = scope === 'ALL' ? undefined : scope;

  const handleRunFeedPreview = () => {
    const parsedLimit = Math.min(50, Math.max(1, Number.parseInt(feedLimit, 10) || 20));
    feedPreviewMutation.mutate({
      body: {
        draftConfig,
        contentType,
        limit: parsedLimit,
        subjectMode,
        visitorId: subjectMode === 'visitor_id' ? visitorId.trim() : undefined,
      },
    });
  };

  const handleRunHotPreview = () => {
    const parsedLimit = Math.min(100, Math.max(1, Number.parseInt(hotLimit, 10) || 30));
    hotPreviewMutation.mutate({
      body: {
        draftHotConfig: draftConfig.hot,
        contentType,
        limit: parsedLimit,
      },
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-accent" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-foreground">
              推荐流对比预览（只读沙盒，不写游标与已推集）
            </h2>
          </div>

          <Button
            isPending={feedPreviewMutation.isPending}
            size="sm"
            variant="primary"
            onPress={handleRunFeedPreview}
          >
            <Play className="size-3.5" strokeWidth={1.75} />
            运行双路对比
          </Button>
        </div>

        <div
          className="
            grid grid-cols-1 gap-4
            sm:grid-cols-2
            lg:grid-cols-4
          "
        >
          <Select
            aria-label="内容分区"
            value={scope}
            onChange={(key) => {
              if (key === 'ALL' || key === 'Manga' || key === 'Novel') {
                setScope(key);
              }
            }}
          >
            <Label>内容分区</Label>
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'md' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="ALL" textValue="全部作品">
                  全部作品
                </ListBox.Item>
                <ListBox.Item id="Manga" textValue="仅漫画">
                  仅漫画
                </ListBox.Item>
                <ListBox.Item id="Novel" textValue="仅小说">
                  仅小说
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>

          <Select
            aria-label="模拟对象"
            value={subjectMode}
            onChange={(key) => {
              if (key === 'new_visitor' || key === 'visitor_id') {
                setSubjectMode(key);
              }
            }}
          >
            <Label>模拟对象</Label>
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'md' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="new_visitor" textValue="新访客（冷启动）">
                  新访客（冷启动）
                </ListBox.Item>
                <ListBox.Item id="visitor_id" textValue="指定访客 UUID">
                  指定访客 UUID
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>

          <TextField value={feedLimit} onChange={setFeedLimit}>
            <Label>模拟条数（1-50）</Label>
            <Input inputMode="numeric" max={50} min={1} type="number" />
          </TextField>

          {subjectMode === 'visitor_id' ? (
            <TextField value={visitorId} onChange={setVisitorId}>
              <Label>访客 UUID</Label>
              <Input placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
            </TextField>
          ) : null}
        </div>

        {feedPreviewMutation.error ? (
          <FormAlertBanner
            message={resolveOrpcErrorMessage(feedPreviewMutation.error, '推荐流预览运行失败')}
          />
        ) : null}
      </Card>

      {feedPreviewMutation.data ? (
        <div
          className="
            grid grid-cols-1 gap-5
            xl:grid-cols-2
          "
        >
          <PreviewFeedColumn run={feedPreviewMutation.data.live} title="当前线上配置" />
          <PreviewFeedColumn run={feedPreviewMutation.data.draft} title="当前草稿配置" />
        </div>
      ) : null}

      <Card className="gap-0 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-2">
            <Flame className="size-4 text-warning" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-foreground">
              热度榜草稿试算（即时查询，不覆写线上榜单）
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="w-24">
              <TextField aria-label="试算条数" value={hotLimit} onChange={setHotLimit}>
                <Input inputMode="numeric" max={100} min={1} type="number" />
              </TextField>
            </div>
            <Button
              isPending={hotPreviewMutation.isPending}
              size="sm"
              variant="secondary"
              onPress={handleRunHotPreview}
            >
              <Play className="size-3.5" strokeWidth={1.75} />
              试算热度榜
            </Button>
          </div>
        </div>

        {hotPreviewMutation.error ? (
          <div className="px-5 pb-4">
            <FormAlertBanner
              message={resolveOrpcErrorMessage(hotPreviewMutation.error, '热度榜试算失败')}
            />
          </div>
        ) : null}

        {hotPreviewMutation.data ? (
          <>
            <Separator />
            <div className="bg-surface-secondary/50 px-5 py-2 text-xs text-muted tabular-nums">
              试算时间：{formatSiteDateTime(hotPreviewMutation.data.computedAt)} · 共{' '}
              {hotPreviewMutation.data.items.length} 部上榜
            </div>
            <Separator />

            {hotPreviewMutation.data.items.length === 0 ? (
              <div className="p-6">
                <EmptyState description="当前窗口期内暂无有效互动热度数据" title="暂无上榜作品" />
              </div>
            ) : (
              <div className="divide-y divide-separator/70">
                {hotPreviewMutation.data.items.map((item) => (
                  <div key={item.work.id} className="flex items-center gap-3 px-5 py-2.5">
                    <span
                      className="
                        w-7 shrink-0 text-right text-xs font-semibold text-foreground tabular-nums
                      "
                    >
                      #{item.draftRank}
                    </span>
                    <div className="w-14 shrink-0">
                      <RankDeltaBadge item={item} />
                    </div>
                    <WorkCover
                      alt={item.work.title}
                      className="w-9 shrink-0 rounded-md"
                      src={item.work.coverUrl}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {item.work.title}
                      </p>
                      <p className="truncate text-xs text-muted">
                        ID {item.work.id} · {item.work.author}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end text-xs tabular-nums">
                      <span className="font-medium text-foreground">
                        草稿 {item.draftScore.toFixed(1)}
                      </span>
                      <span className="text-muted">
                        线上 {item.liveScore !== null ? item.liveScore.toFixed(1) : '未上榜'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </Card>
    </div>
  );
};
