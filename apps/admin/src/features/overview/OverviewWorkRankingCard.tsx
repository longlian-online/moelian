import { Card } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { BarChart3 } from 'lucide-react';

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
import { CONTENT_TYPE_LABELS, LENGTH_TYPE_LABELS } from '@/features/works/work-display';
import { useContextCopy } from '@/hooks/useContextCopy';
import type { ContextCopyHandler } from '@/hooks/useContextCopy';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type { AnalyticsWorkRankItem, AnalyticsWorkSortKey } from '@moelian/contracts/admin';
import { ContentType, SortOrder } from '@moelian/contracts/common';

import {
  buildWorkAnalyticsLinkSearch,
  DEFAULT_OVERVIEW_ORDER,
  DEFAULT_OVERVIEW_SORT,
} from './search';

export interface OverviewWorkRankingCardProps {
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
  onOpenWork?: (workId: number, linkSearch: WorkStudioSearch) => void;
}

const columnHelper = createDataTableColumnHelper<AnalyticsWorkRankItem>();

const createRankingColumns = (
  linkSearch: WorkStudioSearch,
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler,
): Array<DataTableColumnDef<AnalyticsWorkRankItem>> =>
  columnHelper.columns([
    columnHelper.accessor('title', {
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
                <StatusBadge className="whitespace-nowrap" tone="accent">
                  {CONTENT_TYPE_LABELS[work.contentType]}
                </StatusBadge>
                <span className="text-2xs whitespace-nowrap text-muted">
                  {LENGTH_TYPE_LABELS[work.lengthType]}
                </span>
              </div>
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('detailViews', {
      id: 'detailViews',
      header: '详情访问',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) => formatMetricCount(row.original.detailViews),
    }),
    columnHelper.accessor('chapterViews', {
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
    columnHelper.accessor('completionRate', {
      id: 'completionRate',
      header: '阅读完成率',
      enableSorting: true,
      meta: { align: 'right', width: '152px', skeleton: 'text' },
      cell: ({ row }) => <CompletionRateCell value={row.original.completionRate} />,
    }),
    columnHelper.accessor('shareClicks', {
      id: 'shareClicks',
      header: '分享点击',
      enableSorting: true,
      meta: { align: 'right', width: '92px', skeleton: 'number' },
      cell: ({ row }) => formatMetricCount(row.original.shareClicks),
    }),
    columnHelper.accessor('quoteClicks', {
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

export const OverviewWorkRankingCard = ({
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
  onOpenWork,
}: OverviewWorkRankingCardProps) => {
  const { createContextCopyHandler } = useContextCopy();
  const linkSearch = buildWorkAnalyticsLinkSearch(range);
  const columns = createRankingColumns(linkSearch, createContextCopyHandler);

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

  const isInitialLoading = loading && items.length === 0;

  return (
    <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
      <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<BarChart3 strokeWidth={1.75} />} size="sm" tone="accent" />
          <Card.Title>作品阅读排行</Card.Title>
          <StatusBadge className="min-w-11 justify-center tabular-nums" tone="neutral">
            {isInitialLoading ? '—' : `${total} 部`}
          </StatusBadge>
        </div>
      </Card.Header>

      <DataTable
        ariaLabel="作品阅读排行"
        className="rounded-none border-0 border-t border-separator/80"
        columns={columns}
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
        onRowClick={onOpenWork !== undefined ? (row) => onOpenWork(row.id, linkSearch) : undefined}
        onSortingChange={handleSortingChange}
      />
    </Card>
  );
};
