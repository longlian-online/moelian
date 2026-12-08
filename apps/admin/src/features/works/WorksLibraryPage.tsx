import { Button, buttonVariants, Skeleton } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { orpc } from '@/lib/orpc';
import { useUiStore } from '@/stores/ui.store';
import type { AdminWorkListItem } from '@moelian/contracts/admin';

import { useWorkUploadEntry } from './upload-entry';
import { deleteWorkWithConfirm, toggleWorkPublishStatus } from './work-actions';
import {
  countActiveWorkFilters,
  DEFAULT_WORK_STUDIO_SEARCH,
  DEFAULT_WORKS_ORDER,
  DEFAULT_WORKS_PAGE_SIZE,
  DEFAULT_WORKS_SEARCH,
  DEFAULT_WORKS_SORT,
  normalizeWorksSearch,
  toAdminWorkListQuery,
} from './work-search-params';
import type { WorksListSearch } from './work-search-params';
import { WorksFilterBar } from './WorksFilterBar';
import { WorksGalleryGrid, WorksGalleryPaginationBar } from './WorksGalleryGrid';
import { WorksTableView } from './WorksTableView';

export interface WorksLibraryPageViewProps {
  readonly search: WorksListSearch;
  readonly onSearchChange: (
    next: WorksListSearch,
    options?: { readonly replace?: boolean },
  ) => void;
  readonly onOpenStudio: (workId: number) => void;
}

export const WorksLibraryPageView = ({
  search,
  onSearchChange,
  onOpenStudio,
}: WorksLibraryPageViewProps) => {
  const viewMode = useUiStore((state) => state.worksViewMode);
  const setWorksViewMode = useUiStore((state) => state.setWorksViewMode);
  const { openUploadForWork } = useWorkUploadEntry();
  const [pendingWorkId, setPendingWorkId] = useState<number | null>(null);

  const listQueryInput = toAdminWorkListQuery(search);
  const worksQuery = useQuery({
    ...orpc.admin.works.list.queryOptions({
      input: { query: listQueryInput },
    }),
    placeholderData: keepPreviousData,
  });

  const tagsQuery = useQuery(orpc.admin.tags.listAll.queryOptions());

  const works = worksQuery.data?.items ?? [];
  const total = worksQuery.data?.total ?? 0;
  const currentPage = search.page ?? 1;
  const currentPageSize = search.pageSize ?? DEFAULT_WORKS_PAGE_SIZE;
  const effectiveSort = search.sort ?? DEFAULT_WORKS_SORT;
  const effectiveOrder = search.order ?? DEFAULT_WORKS_ORDER;
  const activeFilterCount = countActiveWorkFilters(search);
  const isLoading = worksQuery.isPending || worksQuery.isFetching;
  const hasErrorWithoutData = !isLoading && worksQuery.error !== null && works.length === 0;
  const isEmpty = !isLoading && !hasErrorWithoutData && works.length === 0;
  const isOutOfRangePage = isEmpty && total > 0 && currentPage > 1;

  const handleClearFilters = (): void => {
    onSearchChange(
      normalizeWorksSearch({
        ...DEFAULT_WORKS_SEARCH,
        sort: search.sort,
        order: search.order,
        pageSize: search.pageSize,
      }),
    );
  };

  const handleBackToFirstPage = (): void => {
    onSearchChange(
      normalizeWorksSearch({
        ...search,
        page: 1,
      }),
    );
  };

  const handleToggleStatus = async (work: AdminWorkListItem): Promise<void> => {
    if (pendingWorkId !== null) {
      return;
    }
    await toggleWorkPublishStatus(work, (pending) => setPendingWorkId(pending ? work.id : null));
  };

  const handleDeleteWork = async (work: AdminWorkListItem): Promise<void> => {
    if (pendingWorkId !== null) {
      return;
    }
    const outcome = await deleteWorkWithConfirm(work, (pending) =>
      setPendingWorkId(pending ? work.id : null),
    );
    if (outcome === 'deleted' && works.length === 1 && currentPage > 1) {
      onSearchChange(
        normalizeWorksSearch({
          ...search,
          page: currentPage - 1,
        }),
      );
    }
  };

  const showGallery =
    !hasErrorWithoutData && !isOutOfRangePage && !isEmpty && viewMode === 'gallery';
  const showTable = !hasErrorWithoutData && !isOutOfRangePage && !isEmpty && viewMode === 'table';
  const isGalleryInitialLoading = showGallery && isLoading && worksQuery.data === undefined;

  return (
    <WorkspaceShell
      contained={showTable}
      footer={
        showGallery && total > 0 ? (
          <WorksGalleryPaginationBar
            page={currentPage}
            pageSize={currentPageSize}
            total={total}
            onPageChange={(nextPage) =>
              onSearchChange(normalizeWorksSearch({ ...search, page: nextPage }))
            }
            onPageSizeChange={(nextPageSize) =>
              onSearchChange(normalizeWorksSearch({ ...search, pageSize: nextPageSize, page: 1 }))
            }
          />
        ) : isGalleryInitialLoading ? (
          <div className="flex h-8 w-full items-center justify-between gap-3">
            <Skeleton className="h-8 w-28 rounded-lg" />
            <div className="flex items-center gap-3">
              <Skeleton className="h-4 w-28 rounded-md" />
              <Skeleton className="h-7 w-40 rounded-lg" />
            </div>
          </div>
        ) : undefined
      }
      maxWidth="wide"
      toolbar={
        <WorksFilterBar
          search={search}
          tags={tagsQuery.data ?? []}
          tagsLoading={tagsQuery.isPending}
          total={worksQuery.data?.total}
          viewMode={viewMode}
          onClearFilters={handleClearFilters}
          onSearchChange={onSearchChange}
          onViewModeChange={setWorksViewMode}
        />
      }
    >
      {hasErrorWithoutData ? (
        <div className="rounded-2xl border border-border/80 bg-surface">
          <ErrorState error={worksQuery.error} onRetry={() => void worksQuery.refetch()} />
        </div>
      ) : isOutOfRangePage ? (
        <div className="rounded-2xl border border-border/80 bg-surface">
          <EmptyState
            action={
              <Button size="sm" type="button" variant="secondary" onPress={handleBackToFirstPage}>
                回到第 1 页
              </Button>
            }
            description={`当前共 ${total} 部作品，第 ${currentPage} 页已超出范围。`}
            title="当前页没有作品"
          />
        </div>
      ) : isEmpty ? (
        <div className="rounded-2xl border border-border/80 bg-surface">
          <EmptyState
            action={
              activeFilterCount > 0 ? (
                <Button size="sm" type="button" variant="secondary" onPress={handleClearFilters}>
                  清空筛选
                </Button>
              ) : (
                <Link
                  className={buttonVariants({ size: 'sm', variant: 'primary' })}
                  to="/works/new"
                >
                  <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  新建第一部作品
                </Link>
              )
            }
            description={
              activeFilterCount > 0
                ? '当前筛选条件下未找到匹配作品，可调整条件或清空筛选查看全库'
                : '从第一部漫画或小说开始装帧建档吧'
            }
            title={activeFilterCount > 0 ? '暂无符合条件的作品' : '藏书室还没有作品'}
          />
        </div>
      ) : showGallery ? (
        <WorksGalleryGrid
          loading={isLoading}
          pendingWorkId={pendingWorkId}
          works={works}
          onDeleteWork={(work) => void handleDeleteWork(work)}
          onRequestUpload={openUploadForWork}
          onToggleStatus={(work) => void handleToggleStatus(work)}
        />
      ) : (
        <WorksTableView
          loading={isLoading}
          order={effectiveOrder}
          page={currentPage}
          pageSize={currentPageSize}
          pendingWorkId={pendingWorkId}
          sort={effectiveSort}
          total={total}
          works={works}
          onDeleteWork={(work) => void handleDeleteWork(work)}
          onOpenStudio={onOpenStudio}
          onPageChange={(nextPage) =>
            onSearchChange(normalizeWorksSearch({ ...search, page: nextPage }))
          }
          onPageSizeChange={(nextPageSize) =>
            onSearchChange(normalizeWorksSearch({ ...search, pageSize: nextPageSize, page: 1 }))
          }
          onRequestUpload={openUploadForWork}
          onSortingChange={(nextSort, nextOrder) =>
            onSearchChange(
              normalizeWorksSearch({
                ...search,
                sort: nextSort,
                order: nextOrder,
                page: 1,
              }),
            )
          }
          onToggleStatus={(work) => void handleToggleStatus(work)}
        />
      )}
    </WorkspaceShell>
  );
};

export const WorksLibraryPage = () => {
  const search = useSearch({ from: '/_authenticated/works/' });
  const navigate = useNavigate({ from: '/works/' });

  return (
    <WorksLibraryPageView
      search={search}
      onOpenStudio={(workId) => {
        void navigate({
          to: '/works/$workId',
          params: { workId: String(workId) },
          search: DEFAULT_WORK_STUDIO_SEARCH,
        });
      }}
      onSearchChange={(next, options) => {
        void navigate({
          search: next,
          replace: options?.replace,
        });
      }}
    />
  );
};
