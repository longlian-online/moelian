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
import type { RateLimitCatalogEntry } from '@moelian/contracts/common';

import { RATE_LIMIT_VERSIONS_PAGE_SIZE } from './search';

export interface RateLimitVersionsTabProps {
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>;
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
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>;
  rollingBackVersion: number | null;
  onRollback: (version: number) => void;
}

const createVersionColumns = ({
  catalogByKey,
  rollingBackVersion,
  onRollback,
}: VersionColumnsContext): Array<DataTableColumnDef<AdminRateLimitVersionItem>> =>
  columnHelper.columns([
    columnHelper.accessor('version', {
      header: '版本',
      meta: { width: '76px', skeleton: 'number' },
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
    columnHelper.accessor('changedKeys', {
      header: '涉及策略',
      meta: { width: '216px', skeleton: 'badge' },
      cell: (info) => {
        const keys = info.getValue();
        if (keys.length === 0) {
          return <span className="text-xs text-muted">全量遵循默认</span>;
        }
        return (
          <div className="flex flex-wrap items-center gap-1">
            {keys.slice(0, 2).map((key) => (
              <StatusBadge key={key} tone="accent">
                {catalogByKey.get(key)?.label ?? key}
              </StatusBadge>
            ))}
            {keys.length > 2 ? (
              <span className="text-2xs text-muted tabular-nums">+{keys.length - 2}</span>
            ) : null}
          </div>
        );
      },
    }),
    columnHelper.accessor('summary', {
      header: '策略摘要',
      meta: { skeleton: 'text' },
      cell: (info) => <TruncatedText className="text-xs text-foreground" text={info.getValue()} />,
    }),
    columnHelper.accessor('note', {
      header: '发布备注',
      meta: { width: '180px', skeleton: 'text' },
      cell: (info) => {
        const noteText = info.getValue().trim();
        return noteText.length > 0 ? (
          <TruncatedText className="text-xs text-muted" text={noteText} />
        ) : (
          <span className="text-xs text-muted">—</span>
        );
      },
    }),
    columnHelper.display({
      id: 'publishedAt',
      header: '发布信息',
      meta: { width: '160px', skeleton: 'title-sub' },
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
  catalogByKey,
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
    catalogByKey,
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
      emptyDescription="首次保存发布动态限流策略后，将在此自动记录不可变版本快照并支持一键回滚。"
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
      tableClassName="min-w-235"
      onRetry={onRetry}
    />
  );
};
