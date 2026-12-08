import { Checkbox, ListBox, Pagination, Select, Skeleton } from '@heroui/react';
import {
  createColumnHelper,
  flexRender,
  functionalUpdate,
  metaHelper,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import type {
  ColumnDef,
  PaginationState,
  RowData,
  RowSelectionState,
  SortingState,
  Updater,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/StudioSelect';
import { cn, tv } from '@/lib/tv';

type DataTableSkeletonKind =
  | 'text'
  | 'title-sub'
  | 'media-title'
  | 'avatar-title'
  | 'cover'
  | 'badge'
  | 'number'
  | 'actions'
  | 'checkbox';

interface DataTableColumnMeta {
  readonly align?: 'left' | 'center' | 'right';
  readonly width?: string;
  readonly skeleton?: DataTableSkeletonKind;
  readonly headerClassName?: string;
  readonly cellClassName?: string;
}

export const DATA_TABLE_FEATURES = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  columnMeta: metaHelper<DataTableColumnMeta>(),
});

export type DataTableFeatures = typeof DATA_TABLE_FEATURES;

export type DataTableColumnDef<TData extends RowData> = ColumnDef<DataTableFeatures, TData>;

export const createDataTableColumnHelper = <TData extends RowData>() =>
  createColumnHelper<DataTableFeatures, TData>();

export interface DataTableSortState {
  readonly id: string;
  readonly desc: boolean;
}

export interface DataTablePagination {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPageChange: (page: number) => void;
  readonly pageSizeOptions?: ReadonlyArray<number>;
  readonly onPageSizeChange?: (pageSize: number) => void;
}

export interface DataTableSelection<TData> {
  readonly selectedIds: ReadonlySet<string>;
  readonly onSelectionChange: (nextSelectedIds: Set<string>, selectedRows: Array<TData>) => void;
  readonly isRowSelectable?: (row: TData) => boolean;
  readonly selectAllAriaLabel?: string;
  readonly selectRowAriaLabel?: (row: TData) => string;
}

export interface DataTableProps<TData extends RowData> {
  readonly data: ReadonlyArray<TData>;
  readonly columns: ReadonlyArray<DataTableColumnDef<TData>>;
  readonly getRowId: (row: TData, index: number) => string;
  readonly ariaLabel: string;
  readonly loading?: boolean;
  readonly skeletonRows?: number;
  readonly error?: unknown;
  readonly onRetry?: () => void;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly emptyAction?: ReactNode;
  readonly sorting?: DataTableSortState | null;
  readonly onSortingChange?: (next: DataTableSortState | null) => void;
  readonly pagination?: DataTablePagination;
  readonly selection?: DataTableSelection<TData>;
  readonly density?: 'comfortable' | 'compact';
  readonly fillHeight?: boolean;
  readonly tableClassName?: string;
  readonly onRowClick?: (row: TData) => void;
  readonly rowClassName?: (row: TData) => string | undefined;
  readonly footerSlot?: ReactNode;
  readonly className?: string;
}

type PaginationRangeItem = number | 'ellipsis';

const DEFAULT_SKELETON_ROWS = 5;
const MAX_VISIBLE_PAGES = 7;
const SELECTION_COLUMN_ID = '__select__';
const INTERACTIVE_ROW_TARGET_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="switch"]';

const tableHeaderCellVariants = tv({
  base: 'font-medium whitespace-nowrap',
  variants: {
    align: {
      left: 'text-left',
      center: 'text-center',
      right: 'text-right',
    },
    density: {
      compact: 'px-3 py-2.5',
      comfortable: 'px-4 py-3',
    },
  },
});

const tableCellVariants = tv({
  variants: {
    align: {
      left: 'text-left',
      center: 'text-center',
      right: 'text-right',
    },
    density: {
      compact: 'px-3 py-2',
      comfortable: 'px-4 py-3',
    },
  },
});

const sortButtonVariants = tv({
  base: `
    inline-flex w-full items-center gap-1 rounded-md text-xs font-medium transition-colors
    hover:text-foreground
    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
  `,
  variants: {
    align: {
      left: 'justify-start',
      center: 'justify-center',
      right: 'justify-end',
    },
  },
});

export const buildPaginationRange = (
  currentPage: number,
  pageCount: number,
): ReadonlyArray<PaginationRangeItem> => {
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

const toRowSelectionState = (selectedIds: ReadonlySet<string>): RowSelectionState => {
  const next: RowSelectionState = {};
  for (const id of selectedIds) {
    next[id] = true;
  }
  return next;
};

const toAriaSort = (sortDirection: false | 'asc' | 'desc'): 'ascending' | 'descending' | 'none' => {
  if (sortDirection === 'asc') {
    return 'ascending';
  }
  if (sortDirection === 'desc') {
    return 'descending';
  }
  return 'none';
};

const isInteractiveEventTarget = (event: MouseEvent<HTMLTableRowElement>): boolean =>
  event.target instanceof Element && event.target.closest(INTERACTIVE_ROW_TARGET_SELECTOR) !== null;

const SKELETON_CELL_RENDERERS: Readonly<
  Record<DataTableSkeletonKind, (alignClass: string) => ReactNode>
> = {
  checkbox: () => <Skeleton className="mx-auto size-4 rounded-sm" />,
  cover: () => <Skeleton className="aspect-4/3 w-14 rounded-lg" />,
  'media-title': () => (
    <div className="flex items-center gap-2.5">
      <Skeleton className="h-10 w-7 shrink-0 rounded-md" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-3.5 w-3/4 max-w-36 rounded-md" />
        <Skeleton className="h-3 w-1/2 max-w-24 rounded-md" />
      </div>
    </div>
  ),
  'avatar-title': () => (
    <div className="flex items-center gap-3">
      <Skeleton className="size-9 shrink-0 rounded-full" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className="h-3.5 w-28 rounded-md" />
        <Skeleton className="h-3 w-20 rounded-md" />
      </div>
    </div>
  ),
  'title-sub': () => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Skeleton className="h-3.5 w-3/4 max-w-36 rounded-md" />
      <Skeleton className="h-3 w-1/2 max-w-20 rounded-md" />
    </div>
  ),
  badge: (alignClass) => <Skeleton className={cn('h-5 w-14 rounded-full', alignClass)} />,
  number: (alignClass) => <Skeleton className={cn('h-4 w-10 rounded-md', alignClass)} />,
  actions: (alignClass) => <Skeleton className={cn('h-7 w-24 rounded-lg', alignClass)} />,
  text: (alignClass) => <Skeleton className={cn('h-4 w-3/4 max-w-28 rounded-md', alignClass)} />,
};

const renderSkeletonCell = (
  kind: DataTableSkeletonKind,
  align: 'left' | 'center' | 'right',
): ReactNode => {
  const alignClass = align === 'right' ? 'ml-auto' : align === 'center' ? 'mx-auto' : '';
  return SKELETON_CELL_RENDERERS[kind](alignClass);
};

const createSelectionColumn = <TData extends RowData>(
  selection: DataTableSelection<TData>,
): DataTableColumnDef<TData> => ({
  id: SELECTION_COLUMN_ID,
  enableSorting: false,
  meta: {
    align: 'center',
    width: '44px',
    skeleton: 'checkbox',
    headerClassName: 'w-11',
    cellClassName: 'w-11',
  },
  header: ({ table }) => {
    const selectableRows = table.getRowModel().rows.filter((row) => row.getCanSelect());
    const allSelected =
      selectableRows.length > 0 && selectableRows.every((row) => row.getIsSelected());
    const someSelected = !allSelected && selectableRows.some((row) => row.getIsSelected());
    return (
      <div className="flex items-center justify-center">
        <Checkbox
          aria-label={selection.selectAllAriaLabel ?? '全选当前页'}
          isDisabled={selectableRows.length === 0}
          isIndeterminate={someSelected}
          isSelected={allSelected}
          variant="secondary"
          onChange={(checked) => table.toggleAllRowsSelected(checked)}
        >
          <Checkbox.Content>
            <Checkbox.Control className="border border-border">
              <Checkbox.Indicator />
            </Checkbox.Control>
          </Checkbox.Content>
        </Checkbox>
      </div>
    );
  },
  cell: ({ row }) => (
    <div className="flex items-center justify-center">
      <Checkbox
        aria-label={
          selection.selectRowAriaLabel ? selection.selectRowAriaLabel(row.original) : '选择此行'
        }
        isDisabled={!row.getCanSelect()}
        isSelected={row.getIsSelected()}
        variant="secondary"
        onChange={(checked) => row.toggleSelected(checked)}
      >
        <Checkbox.Content>
          <Checkbox.Control className="border border-border">
            <Checkbox.Indicator />
          </Checkbox.Control>
        </Checkbox.Content>
      </Checkbox>
    </div>
  ),
});

export const DataTable = <TData extends RowData>({
  data,
  columns,
  getRowId,
  ariaLabel,
  loading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  error,
  onRetry,
  emptyTitle = '暂无数据',
  emptyDescription,
  emptyAction,
  sorting = null,
  onSortingChange,
  pagination,
  selection,
  density = 'comfortable',
  fillHeight = false,
  tableClassName,
  onRowClick,
  rowClassName,
  footerSlot,
  className,
}: DataTableProps<TData>) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollShadows, setScrollShadows] = useState<{
    readonly left: boolean;
    readonly right: boolean;
  }>({ left: false, right: false });

  const hasErrorWithoutData =
    !loading && error !== undefined && error !== null && data.length === 0;
  const isInitialLoading = loading && data.length === 0;
  const isEmpty = !loading && !hasErrorWithoutData && data.length === 0;
  const isRefetching = loading && data.length > 0;
  const hasTableSurface = !hasErrorWithoutData && !isEmpty;

  useEffect(() => {
    if (!hasTableSurface) {
      return undefined;
    }
    const node = scrollContainerRef.current;
    if (node === null) {
      return undefined;
    }

    const syncShadows = () => {
      const nextLeft = node.scrollLeft > 1;
      const nextRight = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      setScrollShadows((prev) =>
        prev.left === nextLeft && prev.right === nextRight
          ? prev
          : { left: nextLeft, right: nextRight },
      );
    };

    const rafId = window.requestAnimationFrame(syncShadows);
    node.addEventListener('scroll', syncShadows, { passive: true });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncShadows);
      observer.observe(node);
      if (node.firstElementChild !== null) {
        observer.observe(node.firstElementChild);
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      node.removeEventListener('scroll', syncShadows);
      observer?.disconnect();
    };
  }, [hasTableSurface]);

  const tableData = [...data];
  const resolvedColumns: ReadonlyArray<DataTableColumnDef<TData>> =
    selection !== undefined ? [createSelectionColumn(selection), ...columns] : columns;

  const sortingState: SortingState =
    sorting !== null ? [{ id: sorting.id, desc: sorting.desc }] : [];
  const rowSelectionState: RowSelectionState =
    selection !== undefined ? toRowSelectionState(selection.selectedIds) : {};
  const paginationState: PaginationState = {
    pageIndex: pagination !== undefined ? Math.max(0, pagination.page - 1) : 0,
    pageSize:
      pagination !== undefined ? Math.max(1, pagination.pageSize) : Math.max(1, data.length),
  };

  const handleSortingUpdate = (updater: Updater<SortingState>): void => {
    if (onSortingChange === undefined) {
      return;
    }
    const nextSorting = functionalUpdate(updater, sortingState);
    const primary = nextSorting[0];
    onSortingChange(primary !== undefined ? { id: primary.id, desc: primary.desc } : null);
  };

  const handleSelectionUpdate = (updater: Updater<RowSelectionState>): void => {
    if (selection === undefined) {
      return;
    }
    const nextRecord = functionalUpdate(updater, rowSelectionState);
    const nextIds = new Set(Object.keys(nextRecord));
    const selectedRows = data.filter((item, index) => nextIds.has(getRowId(item, index)));
    selection.onSelectionChange(nextIds, selectedRows);
  };

  const table = useTable({
    features: DATA_TABLE_FEATURES,
    data: tableData,
    columns: resolvedColumns,
    getRowId,
    manualSorting: true,
    manualPagination: true,
    sortDescFirst: true,
    enableSorting: onSortingChange !== undefined,
    enableMultiSort: false,
    rowCount: pagination?.total ?? data.length,
    enableRowSelection:
      selection !== undefined ? (row) => selection.isRowSelectable?.(row.original) ?? true : false,
    state: {
      sorting: sortingState,
      rowSelection: rowSelectionState,
      pagination: paginationState,
    },
    onSortingChange: handleSortingUpdate,
    onRowSelectionChange: handleSelectionUpdate,
  });

  const leafColumns = table.getAllLeafColumns();
  const hasFixedTracks = leafColumns.some((column) => column.columnDef.meta?.width !== undefined);

  const pageCount =
    pagination !== undefined && pagination.total > 0
      ? Math.max(1, Math.ceil(pagination.total / Math.max(1, pagination.pageSize)))
      : 0;
  const showPagination = pagination !== undefined && pagination.total > 0;
  const showLoadingFooter = isInitialLoading && pagination !== undefined;
  const showFooter = showPagination || showLoadingFooter || footerSlot !== undefined;

  return (
    <div
      aria-busy={loading || undefined}
      className={cn(
        'overflow-hidden rounded-xl border border-border bg-surface',
        fillHeight && 'flex min-h-0 flex-1 flex-col',
        className,
      )}
    >
      {hasErrorWithoutData ? (
        <div className={cn(fillHeight && 'flex flex-1 items-center justify-center')}>
          <ErrorState compact error={error} onRetry={onRetry} />
        </div>
      ) : isEmpty ? (
        <div className={cn(fillHeight && 'flex flex-1 items-center justify-center')}>
          <EmptyState
            action={emptyAction}
            compact
            description={emptyDescription}
            title={emptyTitle}
          />
        </div>
      ) : (
        <div
          className={cn('relative w-full min-w-0', fillHeight && 'flex min-h-0 flex-1 flex-col')}
        >
          {scrollShadows.left ? (
            <div
              aria-hidden="true"
              className="
                pointer-events-none absolute inset-y-0 left-0 z-20 w-5 bg-linear-to-r
                from-foreground/8 to-transparent
              "
            />
          ) : null}
          {scrollShadows.right ? (
            <div
              aria-hidden="true"
              className="
                pointer-events-none absolute inset-y-0 right-0 z-20 w-6 bg-linear-to-l
                from-foreground/10 to-transparent
              "
            />
          ) : null}
          <div
            ref={scrollContainerRef}
            className={cn(
              'studio-scrollbar w-full min-w-0',
              fillHeight ? 'min-h-0 flex-1 overflow-auto' : 'overflow-x-auto',
            )}
          >
            <table
              aria-label={ariaLabel}
              className={cn(
                'w-full border-collapse text-left text-sm tabular-nums',
                hasFixedTracks && 'table-fixed',
                tableClassName,
              )}
            >
              {hasFixedTracks ? (
                <colgroup>
                  {leafColumns.map((column) => {
                    const colWidth = column.columnDef.meta?.width;
                    return (
                      <col
                        key={column.id}
                        style={colWidth !== undefined ? { width: colWidth } : undefined}
                      />
                    );
                  })}
                </colgroup>
              ) : null}
              <thead
                className={cn(
                  fillHeight && 'sticky top-0 z-10 bg-surface-secondary/95 backdrop-blur-xs',
                )}
              >
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr
                    key={headerGroup.id}
                    className="
                      border-b border-separator bg-surface-secondary/60 text-xs font-medium
                      text-muted
                    "
                  >
                    {headerGroup.headers.map((header) => {
                      const meta = header.column.columnDef.meta;
                      const align = meta?.align ?? 'left';
                      const canSort = header.column.getCanSort();
                      const sortDir = header.column.getIsSorted();
                      return (
                        <th
                          key={header.id}
                          aria-sort={canSort ? toAriaSort(sortDir) : undefined}
                          className={tableHeaderCellVariants({
                            align,
                            density,
                            className: meta?.headerClassName,
                          })}
                          colSpan={header.colSpan}
                          scope="col"
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              className={sortButtonVariants({ align })}
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <span>
                                <table.FlexRender header={header} />
                              </span>
                              {sortDir === 'asc' ? (
                                <ArrowUp
                                  aria-hidden="true"
                                  className="size-3.5 shrink-0 text-accent"
                                  strokeWidth={1.75}
                                />
                              ) : sortDir === 'desc' ? (
                                <ArrowDown
                                  aria-hidden="true"
                                  className="size-3.5 shrink-0 text-accent"
                                  strokeWidth={1.75}
                                />
                              ) : (
                                <ArrowUpDown
                                  aria-hidden="true"
                                  className="size-3.5 shrink-0 text-muted/60"
                                  strokeWidth={1.75}
                                />
                              )}
                            </button>
                          ) : (
                            <table.FlexRender header={header} />
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>

              <tbody
                className={cn(
                  'divide-y divide-separator/70 transition-opacity duration-state',
                  isRefetching ? 'opacity-60' : 'opacity-100',
                )}
              >
                {isInitialLoading
                  ? Array.from({ length: skeletonRows }, (_, rowIndex) => (
                      <tr key={`skeleton-${rowIndex}`} data-testid="data-table-skeleton-row">
                        {leafColumns.map((column) => {
                          const meta = column.columnDef.meta;
                          const align = meta?.align ?? 'left';
                          return (
                            <td
                              key={`skeleton-${column.id}`}
                              className={tableCellVariants({
                                align,
                                density,
                                className: meta?.cellClassName,
                              })}
                            >
                              {renderSkeletonCell(meta?.skeleton ?? 'text', align)}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  : table.getRowModel().rows.map((row) => {
                      const customRowClass = rowClassName?.(row.original) ?? '';
                      const isSelected = row.getIsSelected();
                      return (
                        <tr
                          key={row.id}
                          className={cn(
                            `
                              transition-colors
                              hover:bg-surface-secondary/45
                            `,
                            isSelected && 'bg-accent-soft/35',
                            onRowClick !== undefined && 'cursor-pointer',
                            customRowClass,
                          )}
                          data-selected={isSelected ? 'true' : undefined}
                          onClick={
                            onRowClick !== undefined
                              ? (event) => {
                                  if (!isInteractiveEventTarget(event)) {
                                    onRowClick(row.original);
                                  }
                                }
                              : undefined
                          }
                        >
                          {row.getAllCells().map((cell) => {
                            const meta = cell.column.columnDef.meta;
                            const align = meta?.align ?? 'left';
                            return (
                              <td
                                key={cell.id}
                                className={tableCellVariants({
                                  align,
                                  density,
                                  className: meta?.cellClassName,
                                })}
                              >
                                {flexRender(cell.column.columnDef.cell, cell.getContext())}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showFooter ? (
        <div
          className="
            flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-separator
            bg-surface-secondary/35 px-4 py-2.5
          "
        >
          <div className="flex flex-wrap items-center gap-3">
            {footerSlot}
            {showPagination &&
            pagination.pageSizeOptions !== undefined &&
            pagination.pageSizeOptions.length > 0 &&
            pagination.onPageSizeChange !== undefined ? (
              <Select
                aria-label="每页显示条数"
                className="w-28"
                value={String(pagination.pageSize)}
                variant="secondary"
                onChange={(nextKey) => {
                  if (typeof nextKey === 'string' || typeof nextKey === 'number') {
                    const parsed = Number(nextKey);
                    if (Number.isInteger(parsed) && parsed > 0) {
                      pagination.onPageSizeChange?.(parsed);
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
                    {pagination.pageSizeOptions.map((option) => (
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

          {showPagination ? (
            <Pagination className="w-auto flex-wrap justify-end gap-3" size="sm">
              <Pagination.Summary className="text-xs text-muted tabular-nums">
                共 {pagination.total} 条，第 {pagination.page} / {pageCount} 页
              </Pagination.Summary>
              {pageCount > 1 ? (
                <Pagination.Content>
                  <Pagination.Item>
                    <Pagination.Previous
                      aria-label="上一页"
                      isDisabled={pagination.page <= 1}
                      onPress={() => pagination.onPageChange(pagination.page - 1)}
                    >
                      <Pagination.PreviousIcon />
                      <span>上一页</span>
                    </Pagination.Previous>
                  </Pagination.Item>

                  {buildPaginationRange(pagination.page, pageCount).map((item, index) => (
                    <Pagination.Item key={item === 'ellipsis' ? `ellipsis-${index}` : item}>
                      {item === 'ellipsis' ? (
                        <Pagination.Ellipsis />
                      ) : (
                        <Pagination.Link
                          isActive={item === pagination.page}
                          onPress={() => pagination.onPageChange(item)}
                        >
                          {item}
                        </Pagination.Link>
                      )}
                    </Pagination.Item>
                  ))}

                  <Pagination.Item>
                    <Pagination.Next
                      aria-label="下一页"
                      isDisabled={pagination.page >= pageCount}
                      onPress={() => pagination.onPageChange(pagination.page + 1)}
                    >
                      <span>下一页</span>
                      <Pagination.NextIcon />
                    </Pagination.Next>
                  </Pagination.Item>
                </Pagination.Content>
              ) : null}
            </Pagination>
          ) : showLoadingFooter ? (
            <div className="flex h-8 w-full items-center justify-between gap-3">
              <Skeleton className="h-4 w-28 rounded-md" />
              <Skeleton className="h-7 w-40 rounded-lg" />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
