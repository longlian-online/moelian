import { Button, SearchField, Tabs, toast, Tooltip } from '@heroui/react';
import { isDefinedError, safe } from '@orpc/client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDebouncedSearchValue } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import type { AdminTagListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import {
  DEFAULT_TAGS_SEARCH,
  isTagKindFilter,
  TAG_SEARCH_MAX_LENGTH,
  TAGS_PAGE_SIZE,
} from './search';
import type { TagsSearch } from './search';
import { TagFormDialog } from './TagFormDialog';
import { TagWorksDialog } from './TagWorksDialog';

const TAG_IN_USE_CODE: AppErrorCode = 'TAG_IN_USE';
const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';
const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

const getTagMonogram = (name: string): string => {
  const trimmed = name.trim();
  for (const part of GRAPHEME_SEGMENTER.segment(trimmed)) {
    return part.segment;
  }
  return '#';
};

const columnHelper = createDataTableColumnHelper<AdminTagListItem>();

interface TagColumnsActions {
  readonly onPreviewCover: (item: LightboxImageItem) => void;
  readonly onOpenWorks: (tag: AdminTagListItem) => void;
  readonly onEdit: (tag: AdminTagListItem) => void;
  readonly onDelete: (tag: AdminTagListItem) => void;
}

const createTagColumns = (
  actions: TagColumnsActions,
): ReadonlyArray<DataTableColumnDef<AdminTagListItem>> =>
  columnHelper.columns([
    columnHelper.display({
      id: 'cover',
      header: '封面',
      meta: { width: '80px', skeleton: 'cover', headerClassName: 'w-20', cellClassName: 'w-20' },
      cell: ({ row }) => {
        const tag = row.original;
        if (tag.coverUrl === null) {
          const initial = getTagMonogram(tag.name);
          const isEnding = tag.kind === 'Ending';
          return (
            <div
              aria-hidden="true"
              className={cn(
                `
                  flex aspect-4/3 w-14 items-center justify-center rounded-lg border text-sm
                  font-semibold tracking-tight select-none
                `,
                isEnding
                  ? 'border-accent/25 bg-accent-soft/60 text-accent-soft-foreground'
                  : 'border-border/70 bg-surface-secondary text-muted',
              )}
            >
              {initial}
            </div>
          );
        }
        return (
          <button
            aria-label={`预览标签「${tag.name}」封面`}
            className="
              group relative block aspect-4/3 w-14 overflow-hidden rounded-lg border
              border-border/60 bg-surface-secondary transition-transform duration-state
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
            "
            type="button"
            onClick={() =>
              actions.onPreviewCover({
                id: `tag-${tag.id}`,
                src: tag.coverUrl ?? '',
                alt: `${tag.name} 封面`,
                title: tag.name,
                subtitle: tag.kind === 'Ending' ? '结局标签封面' : '题材标签封面',
              })
            }
          >
            <img
              alt={`${tag.name} 封面`}
              className="
                size-full object-cover transition-transform duration-state
                group-hover:scale-105
              "
              src={tag.coverUrl}
            />
          </button>
        );
      },
    }),
    columnHelper.accessor('name', {
      header: '标签名称',
      meta: { skeleton: 'title-sub' },
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <TruncatedText className="font-medium text-foreground" text={row.original.name} />
          <span className="text-xs text-muted tabular-nums">#{row.original.id}</span>
        </div>
      ),
    }),
    columnHelper.accessor('kind', {
      header: '分类类型',
      meta: { width: '96px', skeleton: 'badge' },
      cell: ({ row }) => (
        <StatusBadge
          className="shrink-0 whitespace-nowrap"
          tone={row.original.kind === 'Ending' ? 'accent' : 'neutral'}
        >
          {row.original.kind === 'Ending' ? '结局' : '题材'}
        </StatusBadge>
      ),
    }),
    columnHelper.accessor('workTotal', {
      header: '关联作品数',
      meta: { align: 'right', width: '108px', skeleton: 'number' },
      cell: (info) => <span className="font-medium tabular-nums">{info.getValue()} 部</span>,
    }),
    columnHelper.accessor('updatedAt', {
      header: '更新时间',
      meta: { width: '152px', skeleton: 'text' },
      cell: (info) => (
        <time className="text-xs whitespace-nowrap text-muted">
          {formatSiteDateTime(info.getValue(), 'minute')}
        </time>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      meta: { align: 'right', width: '256px', skeleton: 'actions' },
      cell: ({ row }) => {
        const tag = row.original;
        const isInUse = tag.workTotal > 0;
        const deleteButton = (
          <Button
            aria-label={`删除标签 ${tag.name}`}
            isDisabled={isInUse}
            size="sm"
            type="button"
            variant="danger-soft"
            onPress={() => actions.onDelete(tag)}
          >
            <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            删除
          </Button>
        );

        return (
          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => actions.onOpenWorks(tag)}
            >
              <Link2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              关联作品
            </Button>
            <Button size="sm" type="button" variant="secondary" onPress={() => actions.onEdit(tag)}>
              <Pencil aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              编辑
            </Button>
            {isInUse ? (
              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation">
                  {deleteButton}
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="max-w-56 text-xs/relaxed">
                    该标签下仍关联 {tag.workTotal} 部作品，请先在关联作品中解绑
                  </p>
                </Tooltip.Content>
              </Tooltip>
            ) : (
              deleteButton
            )}
          </div>
        );
      },
    }),
  ]);

export interface TagsPageViewProps {
  readonly search: TagsSearch;
  readonly onSearchChange: (next: TagsSearch) => void;
}

export const TagsPageView = ({ search, onSearchChange }: TagsPageViewProps) => {
  const [draftQ, setDraftQ] = useDebouncedSearchValue(search.q, (nextQ) => {
    onSearchChange({
      ...search,
      q: nextQ,
      page: 1,
    });
  });

  const [formOpen, setFormOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<AdminTagListItem | null>(null);
  const [worksTag, setWorksTag] = useState<AdminTagListItem | null>(null);
  const [lightboxItem, setLightboxItem] = useState<LightboxImageItem | null>(null);

  const tagsQuery = useQuery({
    ...orpc.admin.tags.list.queryOptions({
      input: {
        query: {
          page: search.page,
          limit: TAGS_PAGE_SIZE,
          kind: search.kind === 'all' ? undefined : search.kind,
          q: search.q,
        },
      },
    }),
    placeholderData: keepPreviousData,
  });

  const items = tagsQuery.data?.items ?? [];
  const total = tagsQuery.data?.total ?? 0;
  const hasFilters = search.kind !== 'all' || (search.q?.length ?? 0) > 0;

  const handleDeleteTag = async (tag: AdminTagListItem): Promise<void> => {
    const agreed = await confirm({
      title: '删除标签',
      description: `确认删除标签「${tag.name}」吗？删除后将释放关联封面。`,
      tone: 'danger',
      confirmLabel: '确认删除',
    });
    if (!agreed) {
      return;
    }

    const { error } = await safe(orpcClient.admin.tags.delete({ params: { id: tag.id } }));
    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      const code = isDefinedError(error) ? error.code : extractOrpcErrorCode(error);
      if (code === TAG_IN_USE_CODE) {
        toast.warning(APP_ERRORS.TAG_IN_USE.message);
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        return;
      }
      if (code === TAG_NOT_FOUND_CODE) {
        toast.warning(APP_ERRORS.TAG_NOT_FOUND.message);
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        return;
      }
      toast.danger('删除标签失败，请稍后重试');
      return;
    }

    toast.success(`已删除标签「${tag.name}」`);
    void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
    if (items.length === 1 && search.page > 1) {
      onSearchChange({
        ...search,
        page: search.page - 1,
      });
    }
  };

  const columns = createTagColumns({
    onPreviewCover: setLightboxItem,
    onOpenWorks: setWorksTag,
    onEdit: (tag) => {
      setEditingTag(tag);
      setFormOpen(true);
    },
    onDelete: (tag) => {
      void handleDeleteTag(tag);
    },
  });

  return (
    <WorkspaceShell
      contained
      maxWidth="6xl"
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              className="w-fit"
              selectedKey={search.kind}
              onSelectionChange={(nextKey) => {
                if (isTagKindFilter(nextKey) && nextKey !== search.kind) {
                  onSearchChange({
                    ...search,
                    kind: nextKey,
                    q: draftQ.trim() || undefined,
                    page: 1,
                  });
                }
              }}
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="按标签分类筛选" className="w-fit">
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="all">
                    全部
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="Genre">
                    题材
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="Ending">
                    结局
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>

            <SearchField
              aria-label="搜索标签"
              className="
                w-full
                sm:w-64
              "
              name="tags-search"
              value={draftQ}
              variant="secondary"
              onChange={setDraftQ}
            >
              <SearchField.Group className="h-8 min-h-8">
                <SearchField.SearchIcon />
                <SearchField.Input
                  className="text-xs"
                  maxLength={TAG_SEARCH_MAX_LENGTH}
                  placeholder="按标签名称搜索…"
                />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <StatusBadge
              className="min-w-14 justify-center whitespace-nowrap tabular-nums"
              tone="neutral"
            >
              {tagsQuery.data === undefined ? '—' : `共 ${total} 个`}
            </StatusBadge>
            <Button
              size="sm"
              type="button"
              variant="primary"
              onPress={() => {
                setEditingTag(null);
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              新建标签
            </Button>
          </div>
        </div>
      }
    >
      <DataTable
        ariaLabel="标签列表"
        columns={columns}
        data={items}
        density="compact"
        emptyAction={
          hasFilters ? (
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => onSearchChange(DEFAULT_TAGS_SEARCH)}
            >
              清空筛选
            </Button>
          ) : (
            <Button
              size="sm"
              type="button"
              variant="primary"
              onPress={() => {
                setEditingTag(null);
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              新建第一个标签
            </Button>
          )
        }
        emptyDescription={
          hasFilters ? '当前筛选条件下未找到匹配标签' : '为作品建立题材与结局分类吧'
        }
        emptyTitle={hasFilters ? '暂无匹配标签' : '还没有标签'}
        error={tagsQuery.error}
        fillHeight
        getRowId={(row) => String(row.id)}
        loading={tagsQuery.isPending || tagsQuery.isFetching}
        pagination={{
          page: search.page,
          pageSize: TAGS_PAGE_SIZE,
          total,
          onPageChange: (nextPage) =>
            onSearchChange({
              ...search,
              page: nextPage,
            }),
        }}
        skeletonRows={6}
        tableClassName="min-w-200"
        onRetry={() => void tagsQuery.refetch()}
      />

      <TagFormDialog
        defaultKind={search.kind === 'Ending' ? 'Ending' : 'Genre'}
        editingTag={editingTag}
        open={formOpen}
        onOpenChange={(nextOpen) => {
          setFormOpen(nextOpen);
          if (!nextOpen) {
            setEditingTag(null);
          }
        }}
      />

      <TagWorksDialog
        open={worksTag !== null}
        tag={worksTag !== null ? (items.find((item) => item.id === worksTag.id) ?? worksTag) : null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setWorksTag(null);
          }
        }}
      />

      <Lightbox
        index={0}
        items={lightboxItem !== null ? [lightboxItem] : []}
        open={lightboxItem !== null}
        onIndexChange={() => {}}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setLightboxItem(null);
          }
        }}
      />
    </WorkspaceShell>
  );
};

export const TagsPage = () => {
  const search = useSearch({ from: '/_authenticated/tags' });
  const navigate = useNavigate({ from: '/tags' });

  return (
    <TagsPageView
      search={search}
      onSearchChange={(next) => {
        void navigate({
          search: next,
        });
      }}
    />
  );
};
