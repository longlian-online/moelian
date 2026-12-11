import { ListBox, Pagination, Select, Skeleton } from '@heroui/react';
import type { ReactNode } from 'react';

import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { cn } from '@/lib/tv';

type PaginationRangeItem = number | 'ellipsis';

const MAX_VISIBLE_PAGES = 7;

const buildPaginationRange = (
  currentPage: number,
  pageCount: number,
): Array<PaginationRangeItem> => {
  if (pageCount <= MAX_VISIBLE_PAGES) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }
  const safePage = Math.min(Math.max(1, currentPage), pageCount);
  if (safePage <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis', pageCount];
  }
  if (safePage >= pageCount - 3) {
    return [1, 'ellipsis', pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount];
  }
  return [1, 'ellipsis', safePage - 1, safePage, safePage + 1, 'ellipsis', pageCount];
};

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  pageSizeOptions?: ReadonlyArray<number>;
  onPageSizeChange?: (pageSize: number) => void;
  unitLabel?: string;
  loading?: boolean;
  leadingSlot?: ReactNode;
  className?: string;
}

export const PaginationBar = ({
  page,
  pageSize,
  total,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  unitLabel = '条',
  loading = false,
  leadingSlot,
  className,
}: PaginationBarProps) => {
  const hasPageSizePicker =
    pageSizeOptions !== undefined && pageSizeOptions.length > 0 && onPageSizeChange !== undefined;
  const hasLeading = leadingSlot !== undefined || hasPageSizePicker;

  if (total <= 0) {
    if (loading) {
      return (
        <div
          className={cn('flex h-8 w-full items-center justify-between gap-3', className)}
          data-testid="pagination-bar-loading"
        >
          {hasLeading ? (
            <>
              <div className="flex items-center gap-3">
                {leadingSlot}
                {hasPageSizePicker ? <Skeleton className="h-8 w-28 rounded-lg" /> : null}
              </div>
              <div className="flex items-center gap-3">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="h-7 w-40 rounded-lg" />
              </div>
            </>
          ) : (
            <>
              <Skeleton className="h-4 w-32 rounded-md" />
              <Skeleton className="h-7 w-40 rounded-lg" />
            </>
          )}
        </div>
      );
    }

    if (leadingSlot !== undefined) {
      return (
        <div className={cn('flex w-full flex-wrap items-center justify-between gap-3', className)}>
          <div className="flex flex-wrap items-center gap-3">{leadingSlot}</div>
        </div>
      );
    }

    return null;
  }

  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));

  const paginationNode = (
    <Pagination
      className={cn(
        'flex-wrap gap-3',
        hasLeading ? 'w-auto justify-end' : 'w-full justify-between',
        !hasLeading && className,
      )}
      size="sm"
    >
      <Pagination.Summary className="text-xs text-muted tabular-nums">
        共 {total} {unitLabel}，第 {page} / {pageCount} 页
      </Pagination.Summary>
      {pageCount > 1 ? (
        <Pagination.Content>
          <Pagination.Item>
            <Pagination.Previous
              aria-label="上一页"
              isDisabled={page <= 1}
              onPress={() => onPageChange(page - 1)}
            >
              <Pagination.PreviousIcon />
              <span>上一页</span>
            </Pagination.Previous>
          </Pagination.Item>

          {buildPaginationRange(page, pageCount).map((item, index) => (
            <Pagination.Item key={item === 'ellipsis' ? `ellipsis-${index}` : item}>
              {item === 'ellipsis' ? (
                <Pagination.Ellipsis />
              ) : (
                <Pagination.Link isActive={item === page} onPress={() => onPageChange(item)}>
                  {item}
                </Pagination.Link>
              )}
            </Pagination.Item>
          ))}

          <Pagination.Item>
            <Pagination.Next
              aria-label="下一页"
              isDisabled={page >= pageCount}
              onPress={() => onPageChange(page + 1)}
            >
              <span>下一页</span>
              <Pagination.NextIcon />
            </Pagination.Next>
          </Pagination.Item>
        </Pagination.Content>
      ) : null}
    </Pagination>
  );

  if (!hasLeading) {
    return paginationNode;
  }

  return (
    <div className={cn('flex w-full flex-wrap items-center justify-between gap-3', className)}>
      <div className="flex flex-wrap items-center gap-3">
        {leadingSlot}
        {hasPageSizePicker ? (
          <Select
            aria-label="每页显示条数"
            className="w-28"
            value={String(pageSize)}
            variant="secondary"
            onChange={(nextKey) => {
              if (typeof nextKey === 'string' || typeof nextKey === 'number') {
                const parsed = Number(nextKey);
                if (Number.isInteger(parsed) && parsed > 0) {
                  onPageSizeChange(parsed);
                }
              }
            }}
          >
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {pageSizeOptions.map((option) => (
                  <ListBox.Item key={option} id={String(option)} textValue={`${option} 条/页`}>
                    {option} 条/页
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        ) : null}
      </div>

      {paginationNode}
    </div>
  );
};
