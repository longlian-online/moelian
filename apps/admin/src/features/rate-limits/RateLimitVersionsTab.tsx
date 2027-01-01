import { Spinner } from '@heroui/react';
import { RotateCcw } from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { TableRowActionButton, TableRowActions } from '@/components/TableRowActions';
import { TruncatedText } from '@/components/TruncatedText';
import type {
  AdminRateLimitVersionItem,
  AdminRateLimitVersionsOutput,
} from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

import { RATE_LIMIT_VERSIONS_PAGE_SIZE } from './search';

export interface RateLimitVersionsTabProps {
  data: AdminRateLimitVersionsOutput | undefined;
  loading: boolean;
  error: unknown;
  page: number;
  rollingBackVersion: number | null;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  onRollback: (version: number) => void;
}

const columnHelper = createDataTableColumnHelper<AdminRateLimitVersionItem>();

interface VersionColumnsContext {
  rollingBackVersion: number | null;
  onRollback: (version: number) => void;
}

const createVersionColumns = ({
  rollingBackVersion,
  onRollback,
}: VersionColumnsContext): Array<DataTableColumnDef<AdminRateLimitVersionItem>> =>
  columnHelper.columns([
    columnHelper.accessor('version', {
      header: '版本',
      meta: { width: '80px', skeleton: 'number' },
      cell: (info) => (
        <span className="font-semibold text-foreground tabular-nums">v{info.getValue()}</span>
      ),
    }),
    columnHelper.accessor('isActive', {
      header: '状态',
      meta: { width: '104px', skeleton: 'badge' },
      cell: (info) =>
        info.getValue() ? (
          <StatusBadge className="shrink-0 whitespace-nowrap" dot tone="success">
            当前生效
          </StatusBadge>
        ) : (
          <StatusBadge className="shrink-0 whitespace-nowrap" tone="neutral">
            历史快照
          </StatusBadge>
        ),
    }),
    columnHelper.display({
      id: 'chapterRule',
      header: '章节单 IP',
      meta: { width: '176px', skeleton: 'text' },
      cell: ({ row }) => {
        const rule = row.original.config.chapterPerIp;
        return rule.enabled ? (
          <span className="text-xs font-medium whitespace-nowrap text-foreground tabular-nums">
            {rule.maxRequests} 话/{rule.windowSeconds}s · 冷却 {rule.blockSeconds}s
          </span>
        ) : (
          <span className="text-xs text-muted">已关闭</span>
        );
      },
    }),
    columnHelper.display({
      id: 'budgetRule',
      header: '全站预算阀',
      meta: { width: '210px', skeleton: 'text' },
      cell: ({ row }) => {
        const budget = row.original.config.chapterGlobalBudget;
        if (!budget.enabled) {
          return <span className="text-xs text-muted">已关闭</span>;
        }
        const hardLabel =
          budget.hourlyHardLimit !== null ? `硬 ${budget.hourlyHardLimit}/h` : '无硬熔断';
        return (
          <TruncatedText
            className="text-xs text-muted tabular-nums"
            text={`软 ${budget.hourlySoftLimit}/h → ${budget.degradedPerIpLimit} 话 · ${hardLabel}`}
          />
        );
      },
    }),
    columnHelper.accessor('note', {
      header: '发布备注',
      meta: { skeleton: 'text' },
      cell: (info) => {
        const noteText = info.getValue().trim();
        return noteText.length > 0 ? (
          <TruncatedText className="text-xs text-foreground" text={noteText} />
        ) : (
          <span className="text-xs text-muted">—</span>
        );
      },
    }),
    columnHelper.display({
      id: 'publishedAt',
      header: '发布信息',
      meta: { width: '168px', skeleton: 'title-sub' },
      cell: ({ row }) => {
        const item = row.original;
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <TruncatedText
              className="text-xs font-medium text-foreground"
              text={item.operatorNickname ?? '系统管理员'}
            />
            <time className="text-2xs whitespace-nowrap text-muted">
              {formatSiteDateTime(item.createdAt, 'minute')}
            </time>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      meta: { align: 'right', width: '124px', skeleton: 'actions' },
      cell: ({ row }) => {
        const item = row.original;
        const isRowRollingBack = rollingBackVersion === item.version;
        const isDisabled = item.isActive || rollingBackVersion !== null;

        return (
          <TableRowActions>
            <TableRowActionButton
              ariaLabel={`回滚至访问防护版本 v${item.version}`}
              className="min-w-22 justify-center"
              isDisabled={isDisabled}
              isPending={isRowRollingBack}
              tooltip={item.isActive ? '当前版本正在线上生效，无需回滚' : undefined}
              onPress={() => onRollback(item.version)}
            >
              {isRowRollingBack ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>回滚中…</span>
                </>
              ) : (
                <>
                  <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>回滚此版</span>
                </>
              )}
            </TableRowActionButton>
          </TableRowActions>
        );
      },
    }),
  ]);

export const RateLimitVersionsTab = ({
  data,
  loading,
  error,
  page,
  rollingBackVersion,
  onRetry,
  onPageChange,
  onRollback,
}: RateLimitVersionsTabProps) => {
  const columns = createVersionColumns({
    rollingBackVersion,
    onRollback,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <DataTable
      ariaLabel="访问防护配置版本历史"
      columns={columns}
      data={items}
      density="compact"
      emptyDescription="首次保存发布访问防护配置后，将在此自动记录不可变版本快照并支持一键回滚。"
      emptyTitle="暂无配置发布记录"
      error={error}
      fillHeight
      getRowId={(item) => String(item.version)}
      loading={loading}
      pagination={{
        page,
        pageSize: RATE_LIMIT_VERSIONS_PAGE_SIZE,
        total,
        onPageChange,
      }}
      skeletonRows={6}
      tableClassName="min-w-225"
      onRetry={onRetry}
    />
  );
};
