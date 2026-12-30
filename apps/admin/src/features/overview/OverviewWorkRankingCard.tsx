import { Card, Tooltip } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { BarChart3, Flame, Info } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkCover } from '@/components/WorkCover';
import { CompletionRateCell } from '@/features/analytics/CompletionRateCell';
import type { ResolvedAnalyticsDateRange } from '@/features/analytics/date-range';
import { formatMetricCount } from '@/features/analytics/format';
import type { WorkStudioSearch } from '@/features/works/search';
import { LENGTH_TYPE_LABELS } from '@/features/works/work-display';
import { WorkContentTypeBadge } from '@/features/works/WorkBadges';
import { useContextCopy } from '@/hooks/useContextCopy';
import type { ContextCopyHandler } from '@/hooks/useContextCopy';
import { cn } from '@/lib/tv';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type {
  AnalyticsHotRankingItem,
  AnalyticsHotRankingsOutput,
  AnalyticsWorkRankItem,
  AnalyticsWorkSortKey,
} from '@moelian/contracts/admin';
import { ContentType, formatSiteDateTime, SortOrder } from '@moelian/contracts/common';
import type { WorkRankingPeriod } from '@moelian/contracts/common';

import {
  buildWorkAnalyticsLinkSearch,
  DEFAULT_OVERVIEW_ORDER,
  DEFAULT_OVERVIEW_SORT,
} from './search';
import type { OverviewRankingView } from './search';

export interface OverviewWorkRankingCardProps {
  rankingView: OverviewRankingView;
  onRankingViewChange: (view: OverviewRankingView) => void;
  items: Array<AnalyticsWorkRankItem>;
  total: number;
  loading: boolean;
  error?: unknown;
  onRetry?: () => void;
  sort: AnalyticsWorkSortKey;
  order: SortOrder;
  page: number;
  pageSize: number;
  range: ResolvedAnalyticsDateRange;
  onSortingChange: (sort: AnalyticsWorkSortKey, order: SortOrder) => void;
  onPageChange: (page: number) => void;
  hotPeriod: WorkRankingPeriod;
  onHotPeriodChange: (period: WorkRankingPeriod) => void;
  hotRankings: AnalyticsHotRankingsOutput | undefined;
  hotLoading: boolean;
  hotError?: unknown;
  onRetryHot?: () => void;
  onOpenWork?: (workId: number, linkSearch: WorkStudioSearch) => void;
}

const RANKING_VIEW_OPTIONS: ReadonlyArray<{ value: OverviewRankingView; label: string }> = [
  { value: 'reads', label: '作品阅读排行' },
  { value: 'hot', label: '首页热度榜' },
];

const HOT_PERIOD_OPTIONS: ReadonlyArray<{ value: WorkRankingPeriod; label: string }> = [
  { value: 'day', label: '日榜' },
  { value: 'week', label: '周榜' },
  { value: 'month', label: '月榜' },
];

const HOT_RANKING_SKELETON_ROWS = 10;

const readColumnHelper = createDataTableColumnHelper<AnalyticsWorkRankItem>();
const hotColumnHelper = createDataTableColumnHelper<AnalyticsHotRankingItem>();

const createRankingColumns = (
  linkSearch: WorkStudioSearch,
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler,
): Array<DataTableColumnDef<AnalyticsWorkRankItem>> =>
  readColumnHelper.columns([
    readColumnHelper.accessor('title', {
      id: 'title',
      header: '作品',
      enableSorting: true,
      meta: { skeleton: 'media-title' },
      cell: ({ row }) => {
        const work = row.original;
        return (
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
                  search={linkSearch}
                  to="/works/$workId"
                  onContextMenu={createContextCopyHandler(work.title, '作品标题')}
                >
                  {work.title}
                </Link>
              </TruncatedText>
              <div className="flex items-center gap-1.5">
                <WorkContentTypeBadge contentType={work.contentType} size="xs" />
                <span className="text-2xs whitespace-nowrap text-muted">
                  {LENGTH_TYPE_LABELS[work.lengthType]}
                </span>
              </div>
            </div>
          </div>
        );
      },
    }),
    readColumnHelper.accessor('detailViews', {
      id: 'detailViews',
      header: '详情访问',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) => formatMetricCount(row.original.detailViews),
    }),
    readColumnHelper.accessor('chapterViews', {
      id: 'chapterViews',
      header: '章节阅读',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) => (
        <span className="font-medium text-foreground">
          {formatMetricCount(row.original.chapterViews)}
        </span>
      ),
    }),
    readColumnHelper.accessor('completionRate', {
      id: 'completionRate',
      header: '阅读完成率',
      enableSorting: true,
      meta: { align: 'right', width: '152px', skeleton: 'text' },
      cell: ({ row }) => <CompletionRateCell value={row.original.completionRate} />,
    }),
    readColumnHelper.accessor('shareClicks', {
      id: 'shareClicks',
      header: '分享点击',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) => formatMetricCount(row.original.shareClicks),
    }),
    readColumnHelper.accessor('quoteClicks', {
      id: 'quoteClicks',
      header: '选段点击',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) =>
        row.original.contentType === ContentType.Novel ? (
          formatMetricCount(row.original.quoteClicks)
        ) : (
          <span className="text-muted">-</span>
        ),
    }),
  ]);

const resolveRankTone = (rank: number): 'accent' | 'warning' | 'neutral' => {
  if (rank === 1) return 'accent';
  if (rank <= 3) return 'warning';
  return 'neutral';
};

const createHotRankingColumns = (
  linkSearch: WorkStudioSearch,
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler,
): Array<DataTableColumnDef<AnalyticsHotRankingItem>> =>
  hotColumnHelper.columns([
    hotColumnHelper.accessor('rank', {
      id: 'rank',
      header: '名次',
      meta: { width: '72px', skeleton: 'number' },
      cell: ({ row }) => (
        <StatusBadge
          className="min-w-10 justify-center tabular-nums"
          tone={resolveRankTone(row.original.rank)}
        >
          #{row.original.rank}
        </StatusBadge>
      ),
    }),
    hotColumnHelper.accessor((item) => item.work.title, {
      id: 'work',
      header: '作品',
      meta: { skeleton: 'media-title' },
      cell: ({ row }) => {
        const { work } = row.original;
        return (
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
                  search={linkSearch}
                  to="/works/$workId"
                  onContextMenu={createContextCopyHandler(work.title, '作品标题')}
                >
                  {work.title}
                </Link>
              </TruncatedText>
              <div className="flex items-center gap-1.5">
                <WorkContentTypeBadge contentType={work.contentType} size="xs" />
                <span className="text-2xs whitespace-nowrap text-muted">
                  {LENGTH_TYPE_LABELS[work.lengthType]}
                </span>
              </div>
            </div>
          </div>
        );
      },
    }),
    hotColumnHelper.accessor('heatScore', {
      id: 'heatScore',
      header: '综合热度分',
      meta: { align: 'right', width: '132px', skeleton: 'number' },
      cell: ({ row }) => (
        <span
          className="
            inline-flex items-center justify-end gap-1 font-semibold text-foreground tabular-nums
          "
        >
          <Flame className="size-3.5 text-accent" strokeWidth={1.75} />
          {formatMetricCount(row.original.heatScore)}
        </span>
      ),
    }),
  ]);

export const OverviewWorkRankingCard = ({
  rankingView,
  onRankingViewChange,
  items,
  total,
  loading,
  error,
  onRetry,
  sort,
  order,
  page,
  pageSize,
  range,
  onSortingChange,
  onPageChange,
  hotPeriod,
  onHotPeriodChange,
  hotRankings,
  hotLoading,
  hotError,
  onRetryHot,
  onOpenWork,
}: OverviewWorkRankingCardProps) => {
  const { createContextCopyHandler } = useContextCopy();
  const linkSearch = buildWorkAnalyticsLinkSearch(range);
  const readColumns = createRankingColumns(linkSearch, createContextCopyHandler);
  const hotColumns = createHotRankingColumns(linkSearch, createContextCopyHandler);

  const handleSortingChange = (next: DataTableSortState | null): void => {
    if (next === null) {
      onSortingChange(DEFAULT_OVERVIEW_SORT, DEFAULT_OVERVIEW_ORDER);
      return;
    }
    const parsed = AnalyticsWorkSortKeySchema.safeParse(next.id);
    if (parsed.success) {
      onSortingChange(parsed.data, next.desc ? SortOrder.desc : SortOrder.asc);
    }
  };

  const isReadInitialLoading = loading && items.length === 0;
  const hotItems = hotRankings?.items ?? [];
  const isHotInitialLoading = hotLoading && hotRankings === undefined;

  return (
    <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
      <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2.5 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconBadge
            icon={
              rankingView === 'hot' ? (
                <Flame strokeWidth={1.75} />
              ) : (
                <BarChart3 strokeWidth={1.75} />
              )
            }
            size="sm"
            tone="accent"
          />
          <fieldset
            aria-label="排行视图切换"
            className="
              m-0 inline-flex h-8 items-center rounded-xl border border-border/75
              bg-surface-secondary p-0.5
            "
          >
            {RANKING_VIEW_OPTIONS.map((option) => {
              const active = rankingView === option.value;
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
                  onClick={() => {
                    if (option.value !== rankingView) {
                      onRankingViewChange(option.value);
                    }
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </fieldset>

          {rankingView === 'reads' ? (
            <StatusBadge className="min-w-11 justify-center tabular-nums" tone="neutral">
              {isReadInitialLoading ? '—' : `${total} 部`}
            </StatusBadge>
          ) : (
            <>
              <StatusBadge className="min-w-11 justify-center tabular-nums" tone="neutral">
                {isHotInitialLoading ? '—' : `TOP ${hotItems.length}`}
              </StatusBadge>
              {hotRankings?.fallbackToAllTime ? (
                <StatusBadge tone="warning">全历史兜底</StatusBadge>
              ) : null}
              <Tooltip delay={200}>
                <button
                  aria-label="查看首页热度榜统计口径"
                  className="
                    inline-flex size-6 items-center justify-center rounded-full text-muted
                    transition-colors
                    hover:bg-default/70 hover:text-foreground
                    focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none
                  "
                  type="button"
                >
                  <Info className="size-3.5" strokeWidth={1.75} />
                </button>
                <Tooltip.Content className="max-w-72 text-xs/relaxed">
                  与主站首页热度榜同源：基于 T-1 日 / 近 7 日 / 近 30 日预聚合，同日单章按 1/k
                  调和衰减，叠加书架净新增收藏、分享加权及周/月半衰期（仅随作品类型筛选变化，不随自定义日期与篇幅筛选变化）。
                </Tooltip.Content>
              </Tooltip>
            </>
          )}
        </div>

        {rankingView === 'hot' ? (
          <div className="flex flex-wrap items-center gap-2.5">
            {hotRankings !== undefined ? (
              <span className="text-xs whitespace-nowrap text-muted tabular-nums">
                统计截止：{formatSiteDateTime(hotRankings.updatedAt, 'minute')}
              </span>
            ) : null}
            <fieldset
              aria-label="首页热度榜周期切换"
              className="
                m-0 inline-flex h-8 items-center rounded-xl border border-border/75
                bg-surface-secondary p-0.5
              "
            >
              {HOT_PERIOD_OPTIONS.map((option) => {
                const active = hotPeriod === option.value;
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
                    onClick={() => {
                      if (option.value !== hotPeriod) {
                        onHotPeriodChange(option.value);
                      }
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </fieldset>
          </div>
        ) : null}
      </Card.Header>

      {rankingView === 'reads' ? (
        <DataTable
          ariaLabel="作品阅读排行"
          className="rounded-none border-0 border-t border-separator/80"
          columns={readColumns}
          data={items}
          density="compact"
          emptyDescription="当前筛选条件下尚无匹配作品或暂无统计记录。"
          emptyTitle="暂无作品排行数据"
          error={error}
          getRowId={(item) => String(item.id)}
          loading={loading}
          pagination={{
            page,
            pageSize,
            total,
            onPageChange,
          }}
          skeletonRows={pageSize}
          sorting={{ id: sort, desc: order === SortOrder.desc }}
          tableClassName="min-w-185"
          onRetry={onRetry}
          onRowClick={
            onOpenWork !== undefined ? (row) => onOpenWork(row.id, linkSearch) : undefined
          }
          onSortingChange={handleSortingChange}
        />
      ) : (
        <DataTable
          ariaLabel="首页热度榜"
          className="rounded-none border-0 border-t border-separator/80"
          columns={hotColumns}
          data={hotItems}
          density="compact"
          emptyDescription="当前周期与类型下尚无上榜作品。"
          emptyTitle="暂无首页热度榜数据"
          error={hotError}
          getRowId={(item) => String(item.work.id)}
          loading={hotLoading}
          skeletonRows={HOT_RANKING_SKELETON_ROWS}
          tableClassName="min-w-120"
          onRetry={onRetryHot}
          onRowClick={
            onOpenWork !== undefined ? (row) => onOpenWork(row.work.id, linkSearch) : undefined
          }
        />
      )}
    </Card>
  );
};
