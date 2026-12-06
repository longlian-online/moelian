import { Card } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { BarChart3 } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { WorkCover } from '@/components/WorkCover';
import { CompletionRateCell } from '@/features/analytics/CompletionRateCell';
import type { ResolvedAnalyticsDateRange } from '@/features/analytics/date-range';
import { formatMetricCount } from '@/features/analytics/format';
import { CONTENT_TYPE_LABELS, LENGTH_TYPE_LABELS } from '@/features/works/work-display';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type { AnalyticsWorkRankItem, AnalyticsWorkSortKey } from '@moelian/contracts/admin';
import { ContentType, SortOrder } from '@moelian/contracts/common';

import {
  buildWorkAnalyticsLinkSearch,
  DEFAULT_OVERVIEW_ORDER,
  DEFAULT_OVERVIEW_SORT,
} from './search';

export interface OverviewWorkRankingCardProps {
  readonly items: ReadonlyArray<AnalyticsWorkRankItem>;
  readonly total: number;
  readonly loading: boolean;
  readonly error?: unknown;
  readonly onRetry?: () => void;
  readonly sort: AnalyticsWorkSortKey;
  readonly order: SortOrder;
  readonly page: number;
  readonly pageSize: number;
  readonly range: ResolvedAnalyticsDateRange;
  readonly onSortingChange: (sort: AnalyticsWorkSortKey, order: SortOrder) => void;
  readonly onPageChange: (page: number) => void;
  readonly onOpenWork?: (workId: number, linkSearch: WorkStudioSearch) => void;
}

const columnHelper = createDataTableColumnHelper<AnalyticsWorkRankItem>();

const createRankingColumns = (
  linkSearch: WorkStudioSearch,
): ReadonlyArray<DataTableColumnDef<AnalyticsWorkRankItem>> =>
  columnHelper.columns([
    columnHelper.accessor('title', {
      id: 'title',
      header: '作品',
      enableSorting: true,
      cell: ({ row }) => {
        const work = row.original;
        return (
          <div className="flex min-w-0 items-center gap-2.5">
            <WorkCover alt={work.title} size="xs" src={work.coverUrl} />
            <Link
              className="
                block max-w-44 truncate font-medium text-foreground transition-colors
                hover:text-accent
                focus-visible:underline focus-visible:outline-none
              "
              params={{ workId: String(work.id) }}
              search={linkSearch}
              title={work.title}
              to="/works/$workId"
            >
              {work.title}
            </Link>
          </div>
        );
      },
    }),
    columnHelper.accessor('contentType', {
      id: 'contentType',
      header: '类型',
      enableSorting: true,
      cell: ({ row }) => (
        <StatusBadge className="whitespace-nowrap" tone="accent">
          {CONTENT_TYPE_LABELS[row.original.contentType]}
        </StatusBadge>
      ),
    }),
    columnHelper.accessor('lengthType', {
      id: 'lengthType',
      header: '篇幅',
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-xs whitespace-nowrap text-muted">
          {LENGTH_TYPE_LABELS[row.original.lengthType]}
        </span>
      ),
    }),
    columnHelper.accessor('detailViews', {
      id: 'detailViews',
      header: '详情访问',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => formatMetricCount(row.original.detailViews),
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
    columnHelper.accessor('completionRate', {
      id: 'completionRate',
      header: '阅读完成率',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => <CompletionRateCell value={row.original.completionRate} />,
    }),
    columnHelper.accessor('shareClicks', {
      id: 'shareClicks',
      header: '分享点击',
      enableSorting: true,
      meta: { align: 'right' },
      cell: ({ row }) => formatMetricCount(row.original.shareClicks),
    }),
    columnHelper.accessor('quoteClicks', {
      id: 'quoteClicks',
      header: '选段点击',
      enableSorting: true,
      meta: { align: 'right' },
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
  const linkSearch = buildWorkAnalyticsLinkSearch(range);
  const columns = createRankingColumns(linkSearch);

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

  return (
    <Card className="overflow-hidden border border-border/80 bg-surface p-0">
      <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={<BarChart3 strokeWidth={1.75} />} size="sm" tone="accent" />
          <Card.Title>作品阅读排行</Card.Title>
          <StatusBadge className="tabular-nums" tone="neutral">
            {total} 部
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
        sorting={{ id: sort, desc: order === SortOrder.desc }}
        onRetry={onRetry}
        onRowClick={onOpenWork !== undefined ? (row) => onOpenWork(row.id, linkSearch) : undefined}
        onSortingChange={handleSortingChange}
      />
    </Card>
  );
};
