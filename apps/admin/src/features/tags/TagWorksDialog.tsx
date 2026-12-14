import { Alert, Button, ListBox, Modal, SearchField, Select, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookImage, Feather, Link2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef, DataTableSortState } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { TruncatedText } from '@/components/TruncatedText';
import { useContextCopy } from '@/hooks/useContextCopy';
import type { ContextCopyHandler } from '@/hooks/useContextCopy';
import { useDebouncedSearchValue } from '@/hooks/useDebouncedSearchValue';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { AdminTagSyncWorksBodySchema, AdminWorkListQuerySchema } from '@moelian/contracts/admin';
import type { AdminTagListItem, AdminWorkListItem } from '@moelian/contracts/admin';
import {
  AdminWorkSortKeySchema,
  ContentTypeSchema,
  formatSiteDateTime,
} from '@moelian/contracts/common';
import type { AdminWorkSortKey } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

const TAG_WORKS_PAGE_SIZE = 10;
const WORK_SEARCH_MAX_LENGTH = AdminWorkListQuerySchema.shape.q.unwrap().maxLength ?? 100;
const TAG_NOT_FOUND_CODE: AppErrorCode = 'TAG_NOT_FOUND';

const ContentTypeFilterSchema = z.union([z.literal('all'), ContentTypeSchema]);
type ContentTypeFilter = z.infer<typeof ContentTypeFilterSchema>;
type BoundFilter = 'all' | 'bound' | 'unbound';
type DialogSortKey = Extract<AdminWorkSortKey, 'title' | 'createdAt' | 'bound'>;

const DIALOG_SORT_KEYS: ReadonlySet<AdminWorkSortKey> = new Set<DialogSortKey>([
  'title',
  'createdAt',
  'bound',
]);

const isContentTypeFilter = (value: unknown): value is ContentTypeFilter =>
  ContentTypeFilterSchema.safeParse(value).success;

export interface TagWorksDialogProps {
  open: boolean;
  tag: AdminTagListItem | null;
  onOpenChange: (open: boolean) => void;
}

interface TagWorksBodyProps {
  tag: AdminTagListItem;
  isSubmitting: boolean;
  onSubmittingChange: (submitting: boolean) => void;
  onClose: () => void;
}

const isWorkBoundToTag = (work: AdminWorkListItem, tagId: number): boolean =>
  work.tags.some((item) => item.id === tagId);

const toDialogSortKey = (id: string): DialogSortKey | undefined => {
  const parsed = AdminWorkSortKeySchema.safeParse(id);
  if (parsed.success && DIALOG_SORT_KEYS.has(parsed.data)) {
    return parsed.data as DialogSortKey;
  }
  return undefined;
};

const columnHelper = createDataTableColumnHelper<AdminWorkListItem>();

const createTagWorksColumns = (
  tag: AdminTagListItem,
  pendingChanges: Map<number, boolean>,
  createContextCopyHandler: (text: string | null | undefined, label?: string) => ContextCopyHandler,
): Array<DataTableColumnDef<AdminWorkListItem>> => {
  const isEndingTag = tag.kind === 'Ending';
  return columnHelper.columns([
    columnHelper.accessor('title', {
      id: 'title',
      header: '作品',
      enableSorting: true,
      meta: { skeleton: 'title-sub' },
      cell: ({ row }) => {
        const work = row.original;
        const existingEnding = work.tags.find((item) => item.kind === 'Ending');
        const effectiveBound = pendingChanges.get(work.id) ?? isWorkBoundToTag(work, tag.id);
        const willReplaceEnding =
          isEndingTag &&
          effectiveBound &&
          existingEnding !== undefined &&
          existingEnding.id !== tag.id;

        return (
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-1.5">
              <TruncatedText
                className="font-medium text-foreground"
                text={work.title}
                wrapperClassName="min-w-0"
              >
                <span
                  className="block truncate font-medium text-foreground"
                  onContextMenu={createContextCopyHandler(work.title, '作品标题')}
                >
                  {work.title}
                </span>
              </TruncatedText>
              <span className="shrink-0 text-xs text-muted">#{work.id}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <TruncatedText text={work.author} wrapperClassName="max-w-32 min-w-0">
                <span
                  className="block truncate"
                  onContextMenu={createContextCopyHandler(work.author, '作者')}
                >
                  {work.author}
                </span>
              </TruncatedText>
              {isEndingTag && existingEnding !== undefined ? (
                <StatusBadge tone="neutral">当前结局：{existingEnding.name}</StatusBadge>
              ) : null}
              {willReplaceEnding ? (
                <StatusBadge tone="warning">将替换为 {tag.name}</StatusBadge>
              ) : null}
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'contentType',
      header: '类型',
      enableSorting: false,
      meta: { width: '84px', skeleton: 'badge' },
      cell: ({ row }) => (
        <StatusBadge
          icon={
            row.original.contentType === 'Manga' ? (
              <BookImage aria-hidden="true" className="size-3" strokeWidth={1.75} />
            ) : (
              <Feather aria-hidden="true" className="size-3" strokeWidth={1.75} />
            )
          }
          tone="neutral"
        >
          {row.original.contentType === 'Manga' ? '漫画' : '小说'}
        </StatusBadge>
      ),
    }),
    columnHelper.display({
      id: 'bound',
      header: '关联状态',
      enableSorting: true,
      meta: { width: '112px', skeleton: 'badge' },
      cell: ({ row }) => {
        const initialBound = isWorkBoundToTag(row.original, tag.id);
        const pendingValue = pendingChanges.get(row.original.id);
        if (pendingValue === true) {
          return <StatusBadge tone="accent">待新增绑定</StatusBadge>;
        }
        if (pendingValue === false) {
          return <StatusBadge tone="warning">待解绑</StatusBadge>;
        }
        return initialBound ? (
          <StatusBadge dot tone="success">
            已关联
          </StatusBadge>
        ) : (
          <StatusBadge tone="neutral">未关联</StatusBadge>
        );
      },
    }),
    columnHelper.accessor('createdAt', {
      id: 'createdAt',
      header: '创建时间',
      enableSorting: true,
      meta: { align: 'right', width: '142px', skeleton: 'text' },
      cell: (info) => (
        <time className="text-xs whitespace-nowrap text-muted">
          {formatSiteDateTime(info.getValue(), 'minute')}
        </time>
      ),
    }),
  ]);
};

const TagWorksBody = ({ tag, isSubmitting, onSubmittingChange, onClose }: TagWorksBodyProps) => {
  const queryClient = useQueryClient();
  const [committedQ, setCommittedQ] = useState<string | undefined>(undefined);
  const [contentType, setContentType] = useState<ContentTypeFilter>('all');
  const [boundFilter, setBoundFilter] = useState<BoundFilter>('all');
  const [sorting, setSorting] = useState<DataTableSortState | null>({
    id: 'bound',
    desc: true,
  });
  const [page, setPage] = useState(1);
  const [pendingChanges, setPendingChanges] = useState<Map<number, boolean>>(() => new Map());

  const [searchInput, setSearchInput] = useDebouncedSearchValue(committedQ, (nextQ) => {
    setCommittedQ(nextQ?.slice(0, WORK_SEARCH_MAX_LENGTH));
    setPage(1);
  });

  const sortKey = sorting !== null ? toDialogSortKey(sorting.id) : undefined;
  const sortOrder = sorting !== null ? (sorting.desc ? 'desc' : 'asc') : undefined;

  const worksQuery = useQuery({
    ...orpc.admin.works.list.queryOptions({
      input: {
        query: {
          page,
          limit: TAG_WORKS_PAGE_SIZE,
          q: committedQ,
          contentType: contentType === 'all' ? undefined : contentType,
          boundToTagId: tag.id,
          boundToTag: boundFilter === 'all' ? undefined : boundFilter === 'bound',
          sort: sortKey,
          order: sortOrder,
        },
      },
    }),
    placeholderData: keepPreviousData,
  });

  const works = worksQuery.data?.items ?? [];
  const total = worksQuery.data?.total ?? 0;

  const selectedIds = new Set<string>();
  for (const work of works) {
    const effectiveBound = pendingChanges.get(work.id) ?? isWorkBoundToTag(work, tag.id);
    if (effectiveBound) {
      selectedIds.add(String(work.id));
    }
  }

  let addedCount = 0;
  let removedCount = 0;
  for (const bound of pendingChanges.values()) {
    if (bound) {
      addedCount += 1;
    } else {
      removedCount += 1;
    }
  }

  const handleSelectionChange = (nextSelectedIds: Set<string>): void => {
    const nextMap = new Map(pendingChanges);
    for (const work of works) {
      const initialBound = isWorkBoundToTag(work, tag.id);
      const nextBound = nextSelectedIds.has(String(work.id));
      if (nextBound === initialBound) {
        nextMap.delete(work.id);
      } else {
        nextMap.set(work.id, nextBound);
      }
    }
    if (nextMap.size > 0) {
      const candidateBindings = Array.from(nextMap.entries(), ([workId, bound]) => ({
        workId,
        bound,
      }));
      const parsedBindings =
        AdminTagSyncWorksBodySchema.shape.bindings.safeParse(candidateBindings);
      if (!parsedBindings.success) {
        toast.warning(parsedBindings.error.issues[0]?.message ?? '待保存变更数量超出单次上限');
        return;
      }
    }
    setPendingChanges(nextMap);
  };

  const handleSave = async (): Promise<void> => {
    if (isSubmitting || pendingChanges.size === 0) {
      return;
    }
    onSubmittingChange(true);
    const bindings = Array.from(pendingChanges.entries(), ([workId, bound]) => ({
      workId,
      bound,
    }));
    const { data, error } = await safe(
      orpcClient.admin.tags.syncWorks({
        params: { id: tag.id },
        body: { bindings },
      }),
    );
    onSubmittingChange(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        onClose();
        return;
      }
      const message = resolveOrpcErrorMessage(error, '保存关联作品失败，请稍后重试');
      if (extractOrpcErrorCode(error) === TAG_NOT_FOUND_CODE) {
        toast.warning(message);
        void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
        onClose();
        return;
      }
      toast.danger(message);
      return;
    }

    setPendingChanges(new Map());
    void queryClient.invalidateQueries({ queryKey: orpc.admin.tags.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.admin.works.list.key() });
    toast.success(`已同步关联作品：新增 ${data.added} 部，解绑 ${data.removed} 部`);
  };

  const { createContextCopyHandler } = useContextCopy();
  const isEndingTag = tag.kind === 'Ending';
  const columns = createTagWorksColumns(tag, pendingChanges, createContextCopyHandler);

  return (
    <>
      <Modal.CloseTrigger isDisabled={isSubmitting} />
      <Modal.Header>
        <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
          <Link2 aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Modal.Icon>
        <div className="min-w-0">
          <Modal.Heading className="truncate">关联作品 · {tag.name}</Modal.Heading>
          <p className="text-xs text-muted">
            {isEndingTag ? '结局标签（互斥单选）' : '题材标签（可多选）'} · 当前已关联{' '}
            {tag.workTotal} 部作品
          </p>
        </div>
      </Modal.Header>

      <Modal.Body className="studio-scrollbar py-4">
        <div className="flex flex-col gap-4">
          {isEndingTag ? (
            <Alert status="warning">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>结局标签互斥替换提示</Alert.Title>
                <Alert.Description>
                  「{tag.name}」为结局标签，为作品绑定此标签时将原子替换目标作品原有的其他结局标签。
                </Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5">
            <SearchField
              aria-label="搜索作品"
              className="min-w-55 flex-1"
              name="tag-works-search"
              value={searchInput}
              variant="secondary"
              onChange={setSearchInput}
            >
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input
                  maxLength={WORK_SEARCH_MAX_LENGTH}
                  placeholder="按作品名、作者、汉化组或 ID 搜索…"
                />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>

            <Select
              aria-label="按内容类型筛选"
              className="w-32"
              value={contentType}
              variant="secondary"
              onChange={(nextKey) => {
                if (isContentTypeFilter(nextKey)) {
                  setContentType(nextKey);
                  setPage(1);
                }
              }}
            >
              <Select.Trigger className={studioSelectTriggerVariants({ size: 'md' })}>
                <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue="全部类型">
                    全部类型
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="Manga" textValue="漫画">
                    漫画
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="Novel" textValue="小说">
                    小说
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>

            <Select
              aria-label="按绑定状态筛选"
              className="w-32"
              value={boundFilter}
              variant="secondary"
              onChange={(nextKey) => {
                if (nextKey === 'all' || nextKey === 'bound' || nextKey === 'unbound') {
                  setBoundFilter(nextKey);
                  setPage(1);
                }
              }}
            >
              <Select.Trigger className={studioSelectTriggerVariants({ size: 'md' })}>
                <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue="全部状态">
                    全部状态
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="bound" textValue="已关联">
                    已关联
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  <ListBox.Item id="unbound" textValue="未关联">
                    未关联
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                </ListBox>
              </Select.Popover>
            </Select>
          </div>

          <DataTable
            ariaLabel={`「${tag.name}」可关联作品列表`}
            columns={columns}
            data={works}
            density="compact"
            emptyDescription="尝试更换关键词或筛选条件"
            emptyTitle="暂无符合条件的作品"
            error={worksQuery.error}
            getRowId={(row) => String(row.id)}
            loading={worksQuery.isPending || worksQuery.isFetching}
            pagination={{
              page,
              pageSize: TAG_WORKS_PAGE_SIZE,
              total,
              onPageChange: setPage,
            }}
            selection={{
              selectedIds,
              onSelectionChange: handleSelectionChange,
              selectAllAriaLabel: '全选当前页作品',
              selectRowAriaLabel: (row) => `切换《${row.title}》关联状态`,
            }}
            skeletonRows={5}
            tableClassName="min-w-145"
            sorting={sorting}
            onRetry={() => void worksQuery.refetch()}
            onSortingChange={(next) => {
              setSorting(next);
              setPage(1);
            }}
          />
        </div>
      </Modal.Body>

      <Modal.Footer className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
          <span>
            待保存变更：新增 <strong className="text-foreground">{addedCount}</strong> 部 · 解绑{' '}
            <strong className="text-foreground">{removedCount}</strong> 部
          </span>
          {pendingChanges.size > 0 ? (
            <Button
              isDisabled={isSubmitting}
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => setPendingChanges(new Map())}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              清空待改
            </Button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button isDisabled={isSubmitting} type="button" variant="tertiary" onPress={onClose}>
            关闭
          </Button>
          <Button
            isDisabled={pendingChanges.size === 0}
            isPending={isSubmitting}
            type="button"
            variant="primary"
            onPress={() => void handleSave()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>保存中…</span>
                </>
              ) : (
                '保存关联变更'
              )
            }
          </Button>
        </div>
      </Modal.Footer>
    </>
  );
};

export const TagWorksDialog = ({ open, tag, onOpenChange }: TagWorksDialogProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const effectiveOpen = open && tag !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

  return (
    <Modal.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (isSubmitting && !nextOpen) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog className="sm:max-w-230">
          {tag !== null ? (
            <TagWorksBody
              key={`${openSession}-${tag.id}`}
              isSubmitting={isSubmitting}
              tag={tag}
              onClose={() => onOpenChange(false)}
              onSubmittingChange={setIsSubmitting}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
