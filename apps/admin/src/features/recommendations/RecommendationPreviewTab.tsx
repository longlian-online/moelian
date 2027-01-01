import {
  Button,
  Card,
  FieldError,
  Input,
  Label,
  ListBox,
  NumberField,
  Select,
  Spinner,
  TextField,
} from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Flame, Play, Sparkles } from 'lucide-react';
import { useState } from 'react';

import type { DataTableColumnDef } from '@/components/DataTable';
import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import { EmptyState } from '@/components/EmptyState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { WorkContentTypeBadge } from '@/features/works/WorkBadges';
import { orpc } from '@/lib/orpc/client';
import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type {
  AdminRecommendationFeedPreviewItem,
  AdminRecommendationFeedPreviewRun,
  AdminRecommendationHotPreviewItem,
  AdminRecommendationPreviewWork,
  RecommendationPreviewSubjectMode,
} from '@moelian/contracts/admin';
import {
  AdminRecommendationFeedPreviewBodySchema,
  AdminRecommendationHotPreviewBodySchema,
} from '@moelian/contracts/admin';
import type { ContentType, RecallSource, RecommendationConfig } from '@moelian/contracts/common';
import { formatSiteDateTime } from '@moelian/contracts/common';

export interface RecommendationPreviewTabProps {
  draftConfig: RecommendationConfig;
}

type ScopeFilter = 'ALL' | ContentType;
type SubjectMode = RecommendationPreviewSubjectMode;

const SOURCE_LABELS: Readonly<Record<RecallSource, string>> = {
  latest: '最新路',
  hot: '热度路',
  interest: '兴趣路',
};

const SOURCE_TONES: Readonly<Record<RecallSource, 'accent' | 'warning' | 'success'>> = {
  latest: 'accent',
  hot: 'warning',
  interest: 'success',
};

const feedColumnHelper = createDataTableColumnHelper<AdminRecommendationFeedPreviewItem>();
const hotColumnHelper = createDataTableColumnHelper<AdminRecommendationHotPreviewItem>();

const PreviewWorkCell = ({ work }: { work: AdminRecommendationPreviewWork }) => (
  <div className="flex min-w-0 items-center gap-2.5">
    <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <TruncatedText text={work.title}>
        <Link
          className="
            block truncate font-medium text-foreground transition-colors
            hover:text-accent
            focus-visible:underline focus-visible:outline-none
          "
          params={{ workId: String(work.id) }}
          search={{}}
          to="/works/$workId"
        >
          {work.title}
        </Link>
      </TruncatedText>
      <div className="flex min-w-0 items-center gap-1.5">
        <WorkContentTypeBadge contentType={work.contentType} size="xs" />
        <TruncatedText
          className="text-xs text-muted"
          text={`#${work.id} · ${work.author}`}
          wrapperClassName="min-w-0"
        />
      </div>
    </div>
  </div>
);

const FEED_PREVIEW_COLUMNS: Array<DataTableColumnDef<AdminRecommendationFeedPreviewItem>> =
  feedColumnHelper.columns([
    feedColumnHelper.accessor('position', {
      header: '#',
      meta: { align: 'right', width: '52px', skeleton: 'number' },
      cell: (info) => <span className="text-xs font-medium text-muted">#{info.getValue()}</span>,
    }),
    feedColumnHelper.display({
      id: 'work',
      header: '作品',
      meta: { skeleton: 'media-title' },
      cell: ({ row }) => <PreviewWorkCell work={row.original.work} />,
    }),
    feedColumnHelper.accessor('recallSource', {
      header: '召回路',
      meta: { width: '132px', skeleton: 'badge' },
      cell: ({ row }) => {
        const item = row.original;
        return (
          <div className="inline-flex items-center gap-1">
            <StatusBadge className="whitespace-nowrap" tone={SOURCE_TONES[item.recallSource]}>
              {SOURCE_LABELS[item.recallSource]}
            </StatusBadge>
            {item.isFallback ? (
              <StatusBadge className="whitespace-nowrap" tone="neutral">
                兜底
              </StatusBadge>
            ) : null}
          </div>
        );
      },
    }),
    feedColumnHelper.accessor('score', {
      header: '热度分',
      meta: { align: 'right', width: '80px', skeleton: 'number' },
      cell: (info) => {
        const score = info.getValue();
        return score !== null ? (
          <span className="font-medium text-foreground">{score.toFixed(1)}</span>
        ) : (
          <span className="text-xs text-muted">—</span>
        );
      },
    }),
  ]);

const RankDeltaBadge = ({ item }: { item: AdminRecommendationHotPreviewItem }) => {
  if (item.liveRank === null) {
    return (
      <StatusBadge className="whitespace-nowrap" tone="success">
        新上榜
      </StatusBadge>
    );
  }
  if (item.rankDelta === null || item.rankDelta === 0) {
    return <span className="text-xs text-muted tabular-nums">—</span>;
  }
  if (item.rankDelta > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-medium text-success tabular-nums">
        <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={2} />
        {item.rankDelta}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-xs font-medium text-danger tabular-nums">
      <ArrowDown aria-hidden="true" className="size-3.5" strokeWidth={2} />
      {Math.abs(item.rankDelta)}
    </span>
  );
};

const HOT_PREVIEW_COLUMNS: Array<DataTableColumnDef<AdminRecommendationHotPreviewItem>> =
  hotColumnHelper.columns([
    hotColumnHelper.accessor('draftRank', {
      header: '草稿名次',
      meta: { align: 'right', width: '80px', skeleton: 'number' },
      cell: (info) => <span className="font-semibold text-foreground">#{info.getValue()}</span>,
    }),
    hotColumnHelper.display({
      id: 'rankDelta',
      header: '名次变化',
      meta: { width: '96px', skeleton: 'badge' },
      cell: ({ row }) => <RankDeltaBadge item={row.original} />,
    }),
    hotColumnHelper.display({
      id: 'work',
      header: '作品',
      meta: { skeleton: 'media-title' },
      cell: ({ row }) => <PreviewWorkCell work={row.original.work} />,
    }),
    hotColumnHelper.accessor('draftScore', {
      header: '草稿热度分',
      meta: { align: 'right', width: '104px', skeleton: 'number' },
      cell: (info) => (
        <span className="font-medium text-foreground">{info.getValue().toFixed(1)}</span>
      ),
    }),
    hotColumnHelper.accessor('liveScore', {
      header: '线上热度分',
      meta: { align: 'right', width: '104px', skeleton: 'number' },
      cell: (info) => {
        const liveScore = info.getValue();
        return liveScore !== null ? (
          <span className="text-muted">{liveScore.toFixed(1)}</span>
        ) : (
          <span className="text-xs text-muted">未上榜</span>
        );
      },
    }),
  ]);

interface PreviewFeedColumnProps {
  title: string;
  tone: 'neutral' | 'accent';
  run: AdminRecommendationFeedPreviewRun | undefined;
  loading: boolean;
}

const PreviewFeedColumn = ({ title, tone, run, loading }: PreviewFeedColumnProps) => {
  const items = run?.items ?? [];
  const total = items.length || 1;
  const latestCount = run?.sourceCounts.latest ?? 0;
  const hotCount = run?.sourceCounts.hot ?? 0;
  const fallbackCount = run?.fallbackCount ?? 0;
  const latestPct = run !== undefined ? Math.round((latestCount / total) * 100) : 0;
  const hotPct = run !== undefined ? Math.round((hotCount / total) * 100) : 0;

  return (
    <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
      <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <IconBadge icon={<Sparkles strokeWidth={1.75} />} size="sm" tone={tone} />
          <Card.Title>{title}</Card.Title>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
          <StatusBadge className="whitespace-nowrap" tone="accent">
            {run !== undefined ? `最新 ${latestCount} (${latestPct}%)` : '最新 —'}
          </StatusBadge>
          <StatusBadge className="whitespace-nowrap" tone="warning">
            {run !== undefined ? `热度 ${hotCount} (${hotPct}%)` : '热度 —'}
          </StatusBadge>
          {fallbackCount > 0 ? (
            <StatusBadge className="whitespace-nowrap" tone="neutral">
              兜底 {fallbackCount}
            </StatusBadge>
          ) : null}
        </div>
      </Card.Header>

      <DataTable
        ariaLabel={`${title}推荐流预览`}
        className="rounded-none border-0 border-t border-separator/80"
        columns={FEED_PREVIEW_COLUMNS}
        data={items}
        density="compact"
        emptyDescription="当前筛选条件下无可用公开作品"
        emptyTitle="暂无候选作品"
        getRowId={(item) => `${item.position}-${item.work.id}`}
        loading={loading}
        skeletonRows={6}
        tableClassName="min-w-120"
      />
    </Card>
  );
};

export const RecommendationPreviewTab = ({ draftConfig }: RecommendationPreviewTabProps) => {
  const [scope, setScope] = useState<ScopeFilter>('ALL');
  const [feedLimit, setFeedLimit] = useState(20);
  const [subjectMode, setSubjectMode] = useState<SubjectMode>('new_visitor');
  const [visitorId, setVisitorId] = useState('');
  const [visitorIdError, setVisitorIdError] = useState<string | null>(null);
  const [hotLimit, setHotLimit] = useState(30);

  const feedPreviewMutation = useMutation(orpc.admin.recommendations.previewFeed.mutationOptions());
  const hotPreviewMutation = useMutation(orpc.admin.recommendations.previewHot.mutationOptions());

  const contentType = scope === 'ALL' ? undefined : scope;

  const handleRunFeedPreview = (): void => {
    const parsed = AdminRecommendationFeedPreviewBodySchema.safeParse({
      draftConfig,
      contentType,
      limit: feedLimit,
      subjectMode,
      visitorId: subjectMode === 'visitor_id' ? visitorId.trim() || undefined : undefined,
    });

    if (!parsed.success) {
      const visitorIssue = parsed.error.issues.find((issue) => issue.path[0] === 'visitorId');
      setVisitorIdError(
        visitorIssue?.message ?? parsed.error.issues[0]?.message ?? '请检查预览参数',
      );
      return;
    }

    setVisitorIdError(null);
    feedPreviewMutation.mutate({ body: parsed.data });
  };

  const handleRunHotPreview = (): void => {
    const parsed = AdminRecommendationHotPreviewBodySchema.safeParse({
      draftHotConfig: draftConfig.hot,
      contentType,
      limit: hotLimit,
    });
    if (!parsed.success) {
      return;
    }
    hotPreviewMutation.mutate({ body: parsed.data });
  };

  const showFeedComparison =
    feedPreviewMutation.data !== undefined || feedPreviewMutation.isPending;
  const showHotPreviewTable = hotPreviewMutation.data !== undefined || hotPreviewMutation.isPending;

  return (
    <div className="flex studio-content-reveal flex-col gap-5">
      <Card className="border border-border/80 bg-surface p-5">
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <IconBadge icon={<Sparkles strokeWidth={1.75} />} size="sm" tone="accent" />
            <Card.Title>推荐流双路对比沙盒</Card.Title>
            <StatusBadge tone="neutral">只读不写游标与已推集</StatusBadge>
          </div>

          <Button
            isPending={feedPreviewMutation.isPending}
            size="sm"
            type="button"
            variant="primary"
            onPress={handleRunFeedPreview}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>对比计算中…</span>
                </>
              ) : (
                <>
                  <Play aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>运行双路对比</span>
                </>
              )
            }
          </Button>
        </Card.Header>

        <Card.Content className="flex flex-col gap-4 pt-1">
          <div
            className="
              grid grid-cols-1 gap-4
              sm:grid-cols-2
              lg:grid-cols-4
            "
          >
            <Select
              fullWidth
              value={scope}
              variant="secondary"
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
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="Manga" textValue="仅漫画">
                    仅漫画
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="Novel" textValue="仅小说">
                    仅小说
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>

            <Select
              fullWidth
              value={subjectMode}
              variant="secondary"
              onChange={(key) => {
                if (key === 'new_visitor' || key === 'visitor_id') {
                  setSubjectMode(key);
                  setVisitorIdError(null);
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
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="visitor_id" textValue="指定访客 UUID">
                    指定访客 UUID
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>

            <NumberField
              formatOptions={{ useGrouping: false }}
              fullWidth
              maxValue={50}
              minValue={1}
              name="preview-feed-limit"
              step={1}
              value={feedLimit}
              variant="secondary"
              onChange={(nextValue) => {
                if (Number.isFinite(nextValue)) {
                  setFeedLimit(Math.min(50, Math.max(1, Math.round(nextValue))));
                }
              }}
            >
              <Label>模拟条数（1–50）</Label>
              <NumberField.Group
                className="
                  h-9 grid-cols-[2rem_1fr_2rem]! border border-border/65 bg-surface-secondary/70
                "
              >
                <NumberField.DecrementButton className="w-8 border-border/55 text-muted hover:text-foreground" />
                <NumberField.Input className="px-2.5 text-center text-sm font-medium" />
                <NumberField.IncrementButton className="w-8 border-border/55 text-muted hover:text-foreground" />
              </NumberField.Group>
            </NumberField>

            {subjectMode === 'visitor_id' ? (
              <TextField
                fullWidth
                isInvalid={visitorIdError !== null}
                name="preview-visitor-id"
                value={visitorId}
                variant="secondary"
                onChange={(value) => {
                  setVisitorId(value);
                  if (visitorIdError !== null) {
                    setVisitorIdError(null);
                  }
                }}
              >
                <Label>访客 UUID</Label>
                <Input placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" variant="secondary" />
                {visitorIdError !== null ? <FieldError>{visitorIdError}</FieldError> : null}
              </TextField>
            ) : null}
          </div>

          {feedPreviewMutation.error ? (
            <FormAlertBanner
              message={resolveOrpcErrorMessage(
                feedPreviewMutation.error,
                '推荐流对比预览运行失败，请稍后重试',
              )}
            />
          ) : null}
        </Card.Content>
      </Card>

      {showFeedComparison ? (
        <div
          className="
            grid grid-cols-1 gap-5
            xl:grid-cols-2
          "
        >
          <PreviewFeedColumn
            loading={feedPreviewMutation.isPending}
            run={feedPreviewMutation.data?.live}
            title="当前线上配置"
            tone="neutral"
          />
          <PreviewFeedColumn
            loading={feedPreviewMutation.isPending}
            run={feedPreviewMutation.data?.draft}
            title="当前草稿配置"
            tone="accent"
          />
        </div>
      ) : (
        <Card className="border border-border/80 bg-surface">
          <EmptyState
            compact
            description="点击上方「运行双路对比」，即可并排查看当前未发布草稿与线上配置的下发列表及召回路占比差异。"
            icon={<Sparkles aria-hidden="true" className="size-5" strokeWidth={1.5} />}
            title="尚未运行双路对比"
          />
        </Card>
      )}

      <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <IconBadge icon={<Flame strokeWidth={1.75} />} size="sm" tone="warning" />
            <Card.Title>热度榜草稿试算排行</Card.Title>
            {hotPreviewMutation.data !== undefined ? (
              <StatusBadge className="whitespace-nowrap tabular-nums" tone="neutral">
                共 {hotPreviewMutation.data.items.length} 部 ·{' '}
                {formatSiteDateTime(hotPreviewMutation.data.computedAt, 'second')}
              </StatusBadge>
            ) : (
              <StatusBadge className="whitespace-nowrap" tone="neutral">
                即时查询不覆写线上榜单
              </StatusBadge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <NumberField
              aria-label="热度试算条数"
              className="w-32"
              formatOptions={{ useGrouping: false }}
              maxValue={100}
              minValue={1}
              name="preview-hot-limit"
              step={1}
              value={hotLimit}
              variant="secondary"
              onChange={(nextValue) => {
                if (Number.isFinite(nextValue)) {
                  setHotLimit(Math.min(100, Math.max(1, Math.round(nextValue))));
                }
              }}
            >
              <NumberField.Group
                className="
                  h-8 grid-cols-[1.75rem_1fr_1.75rem]! border border-border/65
                  bg-surface-secondary/70
                "
              >
                <NumberField.DecrementButton className="w-7 border-border/55 text-muted hover:text-foreground" />
                <NumberField.Input className="px-1.5 text-center text-xs font-medium" />
                <NumberField.IncrementButton className="w-7 border-border/55 text-muted hover:text-foreground" />
              </NumberField.Group>
            </NumberField>

            <Button
              isPending={hotPreviewMutation.isPending}
              size="sm"
              type="button"
              variant="secondary"
              onPress={handleRunHotPreview}
            >
              {({ isPending }) =>
                isPending ? (
                  <>
                    <Spinner color="current" size="sm" />
                    <span>试算中…</span>
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    <span>试算热度榜</span>
                  </>
                )
              }
            </Button>
          </div>
        </Card.Header>

        {hotPreviewMutation.error ? (
          <div className="border-t border-separator/80 px-5 py-3.5">
            <FormAlertBanner
              message={resolveOrpcErrorMessage(
                hotPreviewMutation.error,
                '热度榜草稿试算失败，请稍后重试',
              )}
            />
          </div>
        ) : null}

        {showHotPreviewTable ? (
          <DataTable
            ariaLabel="热度榜草稿试算结果"
            className="rounded-none border-0 border-t border-separator/80"
            columns={HOT_PREVIEW_COLUMNS}
            data={hotPreviewMutation.data?.items ?? []}
            density="compact"
            emptyDescription="当前窗口期内暂无有效互动热度数据"
            emptyTitle="暂无上榜作品"
            getRowId={(item) => String(item.work.id)}
            loading={hotPreviewMutation.isPending}
            skeletonRows={6}
            tableClassName="min-w-150"
          />
        ) : (
          <div className="border-t border-separator/80">
            <EmptyState
              compact
              description="调整草稿中的窗口期、半衰期或互动行为权重后，点击「试算热度榜」查看作品名次升降变化。"
              icon={<Flame aria-hidden="true" className="size-5" strokeWidth={1.5} />}
              title="尚未运行热度试算"
            />
          </div>
        )}
      </Card>
    </div>
  );
};
