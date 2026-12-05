import { Card, Skeleton } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BookOpen, CircleCheck, Eye, ListOrdered, Quote, Share2 } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatCard } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { orpc } from '@/lib/orpc';
import { AnalyticsChapterSortKeySchema } from '@moelian/contracts/admin';
import type { AnalyticsChapterRankItem, AnalyticsChapterSortKey } from '@moelian/contracts/admin';
import { ContentType, SortOrder } from '@moelian/contracts/common';

import { AnalyticsDateFilterBar } from './AnalyticsDateFilterBar';
import { CompletionRateCell } from './CompletionRateCell';
import { resolveAnalyticsDateRange, toNormalizedDateSearchPatch } from './date-range';
import type { WorkAnalyticsSearch } from './date-range';
import { clampCompletionRatePercent, formatCompletionRate, formatMetricCount } from './format';
import { WorkAnalyticsTrendCards } from './WorkAnalyticsTrendCards';

export interface WorkAnalyticsTabProps {
  readonly workId: number;
  readonly contentType: ContentType;
  readonly search: WorkAnalyticsSearch;
  readonly onSearchChange: (patch: Partial<WorkAnalyticsSearch>) => void;
}

const DEFAULT_CHAPTER_SORT: AnalyticsChapterSortKey = 'sortOrder';
const DEFAULT_CHAPTER_ORDER: SortOrder = SortOrder.asc;
const WORK_CHAPTERS_PAGE_SIZE = 20;

const MANGA_SKELETON_KEYS = ['detail', 'chapter', 'rate', 'share'] as const;
const NOVEL_SKELETON_KEYS = ['detail', 'chapter', 'rate', 'share', 'quote'] as const;

const columnHelper = createDataTableColumnHelper<AnalyticsChapterRankItem>();

const BASE_CHAPTER_COLUMNS: ReadonlyArray<DataTableColumnDef<AnalyticsChapterRankItem>> =
  columnHelper.columns([
    columnHelper.accessor('sortOrder', {
      id: 'sortOrder',
      header: '序号',
      enableSorting: true,
      // 默认升序：首次点击应翻面至降序而非被 DataTable 的 sortDescFirst 直接清空回升序
      sortDescFirst: false,
      meta: { headerClassName: 'w-20', cellClassName: 'w-20' },
      cell: ({ row }) => (
        <span className="font-medium text-muted tabular-nums">{row.original.sortOrder}</span>
      ),
    }),
    columnHelper.accessor('title', {
      id: 'title',
      header: '章节标题',
      enableSorting: true,
      cell: ({ row }) => (
        <span
          className="block max-w-64 truncate font-medium text-foreground"
          title={row.original.title}
        >
          {row.original.title}
        </span>
      ),
    }),
    columnHelper.accessor('chapterViews', {
      id: 'chapterViews',
      header: '章节阅读',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span className="font-medium text-foreground">
          {formatMetricCount(row.original.chapterViews)}
        </span>
      ),
    }),
    columnHelper.accessor('completions', {
      id: 'completions',
      header: '章节读完',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => formatMetricCount(row.original.completions),
    }),
    columnHelper.accessor('completionRate', {
      id: 'completionRate',
      header: '阅读完成率',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => <CompletionRateCell value={row.original.completionRate} />,
    }),
  ]);

const NOVEL_CHAPTER_COLUMNS: ReadonlyArray<DataTableColumnDef<AnalyticsChapterRankItem>> = [
  ...BASE_CHAPTER_COLUMNS,
  ...columnHelper.columns([
    columnHelper.accessor('quoteClicks', {
      id: 'quoteClicks',
      header: '选段点击',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => formatMetricCount(row.original.quoteClicks),
    }),
  ]),
];

export const WorkAnalyticsTab = ({
  workId,
  contentType,
  search,
  onSearchChange,
}: WorkAnalyticsTabProps) => {
  const isNovel = contentType === ContentType.Novel;
  const resolvedRange = resolveAnalyticsDateRange({
    preset: search.preset,
    start: search.start,
    end: search.end,
  });
  const effectiveSort = search.analyticsSort ?? DEFAULT_CHAPTER_SORT;
  const effectiveOrder = search.analyticsOrder ?? DEFAULT_CHAPTER_ORDER;
  const effectivePage = search.analyticsPage ?? 1;

  const workDetailQuery = useQuery(
    orpc.admin.analytics.workDetail.queryOptions({
      input: {
        params: { id: workId },
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
        },
      },
    }),
  );

  const workChaptersQuery = useQuery({
    ...orpc.admin.analytics.workChapters.queryOptions({
      input: {
        params: { id: workId },
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
          sort: effectiveSort,
          order: effectiveOrder,
          page: effectivePage,
          limit: WORK_CHAPTERS_PAGE_SIZE,
        },
      },
    }),
    placeholderData: keepPreviousData,
  });

  const columns = isNovel ? NOVEL_CHAPTER_COLUMNS : BASE_CHAPTER_COLUMNS;
  const workSummary = workDetailQuery.data?.work;
  const isRefreshing = workDetailQuery.isFetching || workChaptersQuery.isFetching;
  const hasDetailErrorWithoutData =
    !workDetailQuery.isPending && workDetailQuery.isError && workSummary === undefined;

  const handleRefresh = (): void => {
    void Promise.all([workDetailQuery.refetch(), workChaptersQuery.refetch()]);
  };

  const handleChapterSortingChange = (next: DataTableSortState | null): void => {
    const normalizedDate = toNormalizedDateSearchPatch(resolvedRange);
    if (next === null) {
      onSearchChange({
        ...normalizedDate,
        analyticsSort: undefined,
        analyticsOrder: undefined,
        analyticsPage: undefined,
      });
      return;
    }
    const parsed = AnalyticsChapterSortKeySchema.safeParse(next.id);
    if (!parsed.success) {
      return;
    }
    const nextOrder = next.desc ? SortOrder.desc : SortOrder.asc;
    const isDefault = parsed.data === DEFAULT_CHAPTER_SORT && nextOrder === DEFAULT_CHAPTER_ORDER;
    onSearchChange({
      ...normalizedDate,
      analyticsSort: isDefault ? undefined : parsed.data,
      analyticsOrder: isDefault ? undefined : nextOrder,
      analyticsPage: undefined,
    });
  };

  const skeletonKeys = isNovel ? NOVEL_SKELETON_KEYS : MANGA_SKELETON_KEYS;
  const metricGridClass = isNovel
    ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5'
    : 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4';

  return (
    <div className="flex flex-col gap-5">
      <AnalyticsDateFilterBar
        range={resolvedRange}
        refreshing={isRefreshing}
        onDateRangeChange={(next) =>
          onSearchChange({
            preset: next.preset,
            start: next.preset === 'custom' ? next.start : undefined,
            end: next.preset === 'custom' ? next.end : undefined,
            analyticsPage: undefined,
          })
        }
        onRefresh={handleRefresh}
      />

      {hasDetailErrorWithoutData ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState
            compact
            error={workDetailQuery.error}
            onRetry={() => void workDetailQuery.refetch()}
          />
        </Card>
      ) : (
        <>
          {workDetailQuery.isPending && workSummary === undefined ? (
            <div className={metricGridClass} data-testid="work-analytics-metrics-loading">
              {skeletonKeys.map((key) => (
                <Skeleton key={key} className="h-[118px] w-full rounded-2xl" />
              ))}
            </div>
          ) : workSummary !== undefined ? (
            <div className={metricGridClass}>
              <StatCard
                icon={<Eye strokeWidth={1.75} />}
                label="详情访问"
                tone="accent"
                value={formatMetricCount(workSummary.detailViews)}
              />
              <StatCard
                icon={<BookOpen strokeWidth={1.75} />}
                label="章节阅读"
                tone="accent"
                value={formatMetricCount(workSummary.chapterViews)}
              />
              <StatCard
                icon={<CircleCheck strokeWidth={1.75} />}
                label="阅读完成率"
                progress={
                  workSummary.completionRate !== null
                    ? {
                        label: `读完 ${formatMetricCount(workSummary.completedAttempts)} / 尝试 ${formatMetricCount(workSummary.attempts)}`,
                        percent: clampCompletionRatePercent(workSummary.completionRate),
                      }
                    : undefined
                }
                tone="accent"
                value={formatCompletionRate(workSummary.completionRate)}
              />
              <StatCard
                icon={<Share2 strokeWidth={1.75} />}
                label="分享点击"
                tone="neutral"
                value={formatMetricCount(workSummary.shareClicks)}
              />
              {isNovel ? (
                <StatCard
                  icon={<Quote strokeWidth={1.75} />}
                  label="选段点击"
                  tone="accent"
                  value={formatMetricCount(workSummary.quoteClicks)}
                />
              ) : null}
            </div>
          ) : null}

          <WorkAnalyticsTrendCards
            contentType={contentType}
            loading={workDetailQuery.isPending}
            trend={workDetailQuery.data?.trend ?? []}
          />
        </>
      )}

      <Card className="overflow-hidden border border-border/80 bg-surface p-0">
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={<ListOrdered strokeWidth={1.75} />} size="sm" tone="neutral" />
            <Card.Title>分章阅读明细</Card.Title>
            <StatusBadge className="tabular-nums" tone="neutral">
              {workChaptersQuery.data?.total ?? 0} 话
            </StatusBadge>
          </div>
        </Card.Header>

        <DataTable
          ariaLabel="分章阅读明细"
          className="rounded-none border-0 border-t border-separator/80"
          columns={columns}
          data={workChaptersQuery.data?.items ?? []}
          density="compact"
          emptyDescription="上传并发布章节后，读者阅读与完读明细将在此按序号呈现。"
          emptyTitle="该作品暂无章节统计记录"
          error={workChaptersQuery.isError ? workChaptersQuery.error : undefined}
          getRowId={(item) => String(item.id)}
          loading={workChaptersQuery.isPending || workChaptersQuery.isFetching}
          pagination={{
            page: effectivePage,
            pageSize: WORK_CHAPTERS_PAGE_SIZE,
            total: workChaptersQuery.data?.total ?? 0,
            onPageChange: (nextPage) =>
              onSearchChange({
                ...toNormalizedDateSearchPatch(resolvedRange),
                analyticsPage: nextPage > 1 ? nextPage : undefined,
              }),
          }}
          sorting={{ id: effectiveSort, desc: effectiveOrder === SortOrder.desc }}
          onRetry={() => void workChaptersQuery.refetch()}
          onSortingChange={handleChapterSortingChange}
        />
      </Card>
    </div>
  );
};
