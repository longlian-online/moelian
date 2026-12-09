import {
  Button,
  Dropdown,
  Label,
  ListBox,
  SearchField,
  Select,
  Separator,
  toast,
  Tooltip,
} from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  FilePenLine,
  Images,
  ListOrdered,
  MoreHorizontal,
  PenLine,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { PublishPulse } from '@/components/PublishPulse';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/StudioSelect';
import { TruncatedText } from '@/components/TruncatedText';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useCopyFeedback, useDebouncedSearchValue } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import { AdminChapterListQuerySchema } from '@moelian/contracts/admin';
import type {
  AdminChapterListItem,
  AdminChapterPreviewOutput,
  AdminWorkDetail,
} from '@moelian/contracts/admin';
import {
  ContentType,
  formatSiteDateTime,
  PublishStatus,
  SortOrder,
} from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import {
  formatChapterSizeMeta,
  formatDowngradeConfirmMessage,
  resolveChapterErrorMessage,
  willChaptersActionUnpublishWork,
} from './chapter-guards';
import { ChapterBatchBar } from './ChapterBatchBar';
import type { ChapterBatchAction } from './ChapterBatchBar';
import { ChapterPreviewModal } from './ChapterPreviewModal';
import { ChapterRenameDialog } from './ChapterRenameDialog';
import type { ChapterRenameTarget } from './ChapterRenameDialog';
import { ChapterReorderPanel } from './ChapterReorderPanel';
import { MangaChapterEditDialog } from './MangaChapterEditDialog';
import type { MangaChapterEditTarget } from './MangaChapterEditDialog';
import { NovelChapterEditDialog } from './NovelChapterEditDialog';
import type { NovelChapterEditTarget } from './NovelChapterEditDialog';

const ALL_STATUS_KEY = 'all';
const CHAPTER_SEARCH_MAX_LENGTH = AdminChapterListQuerySchema.shape.q.unwrap().maxLength ?? 128;
const RESOURCE_NOT_READY_CODE: AppErrorCode = 'RESOURCE_NOT_READY';

const columnHelper = createDataTableColumnHelper<AdminChapterListItem>();

export interface WorkChaptersTabProps {
  readonly work: AdminWorkDetail;
  readonly search: WorkStudioSearch;
  readonly onSearchChange: (next: WorkStudioSearch) => void;
  readonly onRequestUpload: () => void;
  readonly onReplaceChapter: (chapter: AdminChapterListItem) => void;
  readonly onWorkPublished?: () => void;
}

interface ChapterColumnsContext {
  readonly contentType: ContentType;
  readonly copiedKey: string | null;
  readonly pulseMap: Readonly<Record<number, number>>;
  readonly rowPendingId: number | null;
  readonly batchPending: ChapterBatchAction | null;
  readonly previewPendingId: number | null;
  readonly onCopyTitle: (copyId: string, title: string) => void;
  readonly onPreview: (chapter: AdminChapterListItem) => void;
  readonly onToggleStatus: (chapter: AdminChapterListItem) => void;
  readonly onRename: (target: ChapterRenameTarget) => void;
  readonly onEditManga: (chapter: AdminChapterListItem) => void;
  readonly onEditNovel: (chapter: AdminChapterListItem) => void;
  readonly onReplace: (chapter: AdminChapterListItem) => void;
  readonly onDelete: (chapter: AdminChapterListItem) => void;
}

const buildChapterColumns = (
  ctx: ChapterColumnsContext,
): ReadonlyArray<DataTableColumnDef<AdminChapterListItem>> =>
  columnHelper.columns([
    columnHelper.accessor('sortOrder', {
      header: '序号',
      meta: {
        width: '68px',
        skeleton: 'number',
        headerClassName: 'w-17',
        cellClassName: 'w-17 font-medium text-muted',
      },
      cell: ({ getValue }) => `#${getValue()}`,
    }),
    columnHelper.accessor('title', {
      header: '章节标题',
      meta: { skeleton: 'text' },
      cell: ({ row }) => {
        const chapter = row.original;
        const copyId = `chapter-${chapter.id}`;
        const isCopied = ctx.copiedKey === copyId;
        return (
          <div className="flex min-w-0 items-center gap-1.5">
            <TruncatedText
              className="font-medium text-foreground"
              text={chapter.title}
              wrapperClassName="min-w-0 flex-1"
            />
            <Tooltip delay={180}>
              <button
                aria-label={`复制章节标题 ${chapter.title}`}
                className="
                  inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted
                  transition-colors
                  hover:bg-surface-secondary hover:text-foreground
                "
                type="button"
                onClick={() => ctx.onCopyTitle(copyId, chapter.title)}
              >
                {isCopied ? (
                  <Check aria-hidden="true" className="size-3 text-success" strokeWidth={2} />
                ) : (
                  <Copy aria-hidden="true" className="size-3" strokeWidth={1.75} />
                )}
              </button>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs">{isCopied ? '已复制' : '复制标题'}</p>
              </Tooltip.Content>
            </Tooltip>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'size',
      header: ctx.contentType === ContentType.Manga ? '页数' : '字数',
      meta: { align: 'right', width: '88px', skeleton: 'number' },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-muted tabular-nums">
          {formatChapterSizeMeta(ctx.contentType, row.original.pageCount, row.original.wordCount)}
        </span>
      ),
    }),
    columnHelper.accessor('viewCount', {
      header: '阅读量',
      meta: { align: 'right', width: '84px', skeleton: 'number' },
      cell: ({ getValue }) => (
        <span className="text-muted tabular-nums">{getValue().toLocaleString('zh-CN')}</span>
      ),
    }),
    columnHelper.accessor('productReady', {
      header: '资源',
      meta: { width: '86px', skeleton: 'badge' },
      cell: ({ getValue }) =>
        getValue() ? (
          <StatusBadge className="whitespace-nowrap" tone="success">
            已就绪
          </StatusBadge>
        ) : (
          <StatusBadge className="whitespace-nowrap" tone="warning">
            未就绪
          </StatusBadge>
        ),
    }),
    columnHelper.accessor('status', {
      header: '状态',
      meta: { width: '92px', skeleton: 'badge' },
      cell: ({ row }) => {
        const chapter = row.original;
        const isPublished = chapter.status === PublishStatus.Published;
        return (
          <PublishPulse pulseKey={ctx.pulseMap[chapter.id] ?? 0}>
            <StatusBadge
              className="whitespace-nowrap"
              dot
              tone={isPublished ? 'success' : 'neutral'}
            >
              {isPublished ? '已发布' : '草稿'}
            </StatusBadge>
          </PublishPulse>
        );
      },
    }),
    columnHelper.accessor('publishedAt', {
      header: '发布时间',
      meta: { width: '148px', skeleton: 'text' },
      cell: ({ getValue }) => {
        const value = getValue();
        return (
          <span className="text-xs whitespace-nowrap text-muted tabular-nums">
            {value !== null ? formatSiteDateTime(value, 'minute') : '未发布'}
          </span>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      meta: { align: 'right', width: '196px', skeleton: 'actions' },
      cell: ({ row }) => {
        const chapter = row.original;
        const isPublished = chapter.status === PublishStatus.Published;
        const isRowBusy = ctx.rowPendingId === chapter.id || ctx.batchPending !== null;
        return (
          <div className="inline-flex items-center justify-end gap-1">
            <Button
              aria-label={`预览 ${chapter.title}`}
              className="whitespace-nowrap"
              isDisabled={ctx.previewPendingId !== null && ctx.previewPendingId !== chapter.id}
              isPending={ctx.previewPendingId === chapter.id}
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => ctx.onPreview(chapter)}
            >
              <Eye aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              预览
            </Button>

            <Button
              aria-label={isPublished ? `下架 ${chapter.title}` : `发布 ${chapter.title}`}
              className="whitespace-nowrap"
              isDisabled={isRowBusy || (!isPublished && !chapter.productReady)}
              size="sm"
              type="button"
              variant="ghost"
              onPress={() => ctx.onToggleStatus(chapter)}
            >
              {isPublished ? (
                <>
                  <EyeOff aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  下架
                </>
              ) : (
                <>
                  <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  发布
                </>
              )}
            </Button>

            <Dropdown>
              <Button
                aria-label={`更多操作 ${chapter.title}`}
                isDisabled={isRowBusy}
                isIconOnly
                size="sm"
                type="button"
                variant="ghost"
              >
                <MoreHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </Button>
              <Dropdown.Popover className="min-w-36" placement="bottom end">
                <Dropdown.Menu
                  onAction={(actionKey) => {
                    if (actionKey === 'rename') {
                      ctx.onRename({ id: chapter.id, title: chapter.title });
                    } else if (actionKey === 'edit-manga') {
                      ctx.onEditManga(chapter);
                    } else if (actionKey === 'edit-novel') {
                      ctx.onEditNovel(chapter);
                    } else if (actionKey === 'replace') {
                      ctx.onReplace(chapter);
                    } else if (actionKey === 'delete') {
                      ctx.onDelete(chapter);
                    }
                  }}
                >
                  <Dropdown.Item id="rename" textValue="改名">
                    <PenLine
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted"
                      strokeWidth={1.75}
                    />
                    <Label>改名</Label>
                  </Dropdown.Item>
                  {ctx.contentType === ContentType.Manga ? (
                    <Dropdown.Item
                      id="edit-manga"
                      isDisabled={!chapter.productReady}
                      textValue="编辑页面"
                    >
                      <Images
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted"
                        strokeWidth={1.75}
                      />
                      <Label>编辑页面</Label>
                    </Dropdown.Item>
                  ) : null}
                  {ctx.contentType === ContentType.Novel ? (
                    <Dropdown.Item
                      id="edit-novel"
                      isDisabled={!chapter.productReady}
                      textValue="编辑正文"
                    >
                      <FilePenLine
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted"
                        strokeWidth={1.75}
                      />
                      <Label>编辑正文</Label>
                    </Dropdown.Item>
                  ) : null}
                  <Dropdown.Item id="replace" textValue="替换内容">
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted"
                      strokeWidth={1.75}
                    />
                    <Label>替换内容</Label>
                  </Dropdown.Item>
                  <Separator />
                  <Dropdown.Item id="delete" textValue="删除" variant="danger">
                    <Trash2
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-danger"
                      strokeWidth={1.75}
                    />
                    <Label>删除</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        );
      },
    }),
  ]);

export const WorkChaptersTab = ({
  work,
  search,
  onSearchChange,
  onRequestUpload,
  onReplaceChapter,
  onWorkPublished,
}: WorkChaptersTabProps) => {
  const [isReordering, setIsReordering] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pulseMap, setPulseMap] = useState<Record<number, number>>({});
  const [batchPending, setBatchPending] = useState<ChapterBatchAction | null>(null);
  const [rowPendingId, setRowPendingId] = useState<number | null>(null);
  const [previewPendingId, setPreviewPendingId] = useState<number | null>(null);
  const [isPublishingAll, setIsPublishingAll] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ChapterRenameTarget | null>(null);
  const [editMangaTarget, setEditMangaTarget] = useState<MangaChapterEditTarget | null>(null);
  const [editNovelTarget, setEditNovelTarget] = useState<NovelChapterEditTarget | null>(null);
  const [activePreviewState, setActivePreviewState] = useState<{
    readonly preview: AdminChapterPreviewOutput;
    readonly status: PublishStatus;
  } | null>(null);

  const { copiedKey, copy } = useCopyFeedback<string>();

  const currentOrder: SortOrder = search.order ?? SortOrder.desc;
  const currentStatus = search.status;
  const hasFilters =
    (search.q !== undefined && search.q.trim().length > 0) || currentStatus !== undefined;

  const [searchDraft, setSearchDraft] = useDebouncedSearchValue(search.q, (nextQ) => {
    onSearchChange({ ...search, q: nextQ });
  });

  const chaptersQuery = useQuery({
    ...orpc.admin.chapters.list.queryOptions({
      input: {
        params: { workId: work.id },
        query: {
          q: search.q,
          status: currentStatus,
          order: currentOrder,
        },
      },
    }),
    enabled: !isReordering,
    placeholderData: keepPreviousData,
  });

  if (isReordering) {
    return <ChapterReorderPanel workId={work.id} onExit={() => setIsReordering(false)} />;
  }

  const chapters = chaptersQuery.data?.items ?? [];
  const visibleIdSet = new Set(chapters.map((chapter) => String(chapter.id)));
  const activeSelectedIds = new Set([...selectedIds].filter((id) => visibleIdSet.has(id)));
  const selectedChapters = chapters.filter((chapter) => activeSelectedIds.has(String(chapter.id)));

  const bumpPublishedPulse = (chapterIds: ReadonlyArray<number>): void => {
    if (chapterIds.length === 0) {
      return;
    }
    setPulseMap((prev) => {
      const next = { ...prev };
      for (const id of chapterIds) {
        next[id] = (next[id] ?? 0) + 1;
      }
      return next;
    });
  };

  const handleToggleOrder = (): void => {
    const nextOrder = currentOrder === SortOrder.desc ? SortOrder.asc : SortOrder.desc;
    onSearchChange({
      ...search,
      order: nextOrder === SortOrder.desc ? undefined : nextOrder,
    });
  };

  const handleStatusFilterChange = (nextKey: string | number | null): void => {
    if (nextKey === null || nextKey === ALL_STATUS_KEY) {
      onSearchChange({ ...search, status: undefined });
      return;
    }
    if (nextKey === PublishStatus.Published || nextKey === PublishStatus.Draft) {
      onSearchChange({ ...search, status: nextKey });
    }
  };

  const executeStatusMutation = async (
    targets: ReadonlyArray<AdminChapterListItem>,
    nextStatus: PublishStatus,
    source: 'row' | 'batch',
  ): Promise<void> => {
    if (targets.length === 0) {
      return;
    }

    if (nextStatus === PublishStatus.Draft) {
      const willDowngrade = willChaptersActionUnpublishWork({
        workStatus: work.status,
        workPublishedChapterCount: work.publishedChapterCount,
        targetChapters: targets,
      });
      if (willDowngrade) {
        const agreed = await confirm({
          title: '下架最后已发布章节？',
          description: formatDowngradeConfirmMessage(work.title, '下架', targets.length),
          confirmLabel: '确认下架并转为草稿',
          tone: 'danger',
        });
        if (!agreed) {
          return;
        }
      }
    }

    const chapterIds = targets.map((item) => item.id);
    if (source === 'batch') {
      setBatchPending(nextStatus === PublishStatus.Published ? 'publish' : 'unpublish');
    } else if (targets[0] !== undefined) {
      setRowPendingId(targets[0].id);
    }

    const { data, error } = await safe(
      orpcClient.admin.chapters.batchUpdateStatus({
        params: { workId: work.id },
        body: { chapterIds, status: nextStatus },
      }),
    );

    if (source === 'batch') {
      setBatchPending(null);
    } else {
      setRowPendingId(null);
    }

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveChapterErrorMessage(error, '更新章节状态失败，请稍后重试'));
      return;
    }

    invalidateWorkChapterCaches(queryClient, work.id);
    if (source === 'batch') {
      setSelectedIds(new Set());
    }
    const skippedText =
      data.skippedCount > 0 ? `，已跳过 ${data.skippedCount} 话未就绪或无需变更章节` : '';
    if (nextStatus === PublishStatus.Published) {
      const newlyPublishedIds = targets
        .filter((chapter) => chapter.status === PublishStatus.Draft && chapter.productReady)
        .map((chapter) => chapter.id);
      bumpPublishedPulse(newlyPublishedIds);
      toast.success(`已发布 ${data.affectedCount} 话章节${skippedText}`);
    } else if (data.workAutoUnpublished) {
      toast.warning(
        `已下架 ${data.affectedCount} 话，作品《${work.title}》已自动转为草稿${skippedText}`,
      );
    } else {
      toast.info(`已下架 ${data.affectedCount} 话章节${skippedText}`);
    }
  };

  const executeDeleteMutation = async (
    targets: ReadonlyArray<AdminChapterListItem>,
    source: 'row' | 'batch',
  ): Promise<void> => {
    if (targets.length === 0) {
      return;
    }
    const willDowngrade = willChaptersActionUnpublishWork({
      workStatus: work.status,
      workPublishedChapterCount: work.publishedChapterCount,
      targetChapters: targets,
    });
    const description = willDowngrade
      ? formatDowngradeConfirmMessage(work.title, '删除', targets.length)
      : targets.length === 1 && targets[0] !== undefined
        ? `确认删除章节「${targets[0].title}」吗？删除后将释放该章节产物资源，读者将无法继续访问。`
        : `确认删除已选中的 ${targets.length} 话章节吗？删除后将释放这些章节的产物资源。`;

    const agreed = await confirm({
      title: targets.length === 1 ? '删除章节' : `批量删除 ${targets.length} 话章节`,
      description,
      confirmLabel: willDowngrade ? '确认删除并转为草稿' : '确认删除章节',
      tone: 'danger',
    });
    if (!agreed) {
      return;
    }

    const chapterIds = targets.map((item) => item.id);
    if (source === 'batch') {
      setBatchPending('delete');
    } else if (targets[0] !== undefined) {
      setRowPendingId(targets[0].id);
    }

    const { data, error } = await safe(
      orpcClient.admin.chapters.batchDelete({
        params: { workId: work.id },
        body: { chapterIds },
      }),
    );

    if (source === 'batch') {
      setBatchPending(null);
    } else {
      setRowPendingId(null);
    }

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveChapterErrorMessage(error, '删除章节失败，请稍后重试'));
      return;
    }

    invalidateWorkChapterCaches(queryClient, work.id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of chapterIds) {
        next.delete(String(id));
      }
      return next;
    });
    if (data.workAutoUnpublished) {
      toast.warning(`已删除 ${data.deletedCount} 话，作品《${work.title}》已自动转为草稿`);
    } else {
      toast.success(`已删除 ${data.deletedCount} 话章节`);
    }
  };

  const handlePublishAll = async (): Promise<void> => {
    if (isPublishingAll) {
      return;
    }
    let publishWork = false;
    if (work.status === PublishStatus.Draft) {
      const agreed = await confirm({
        title: '全部发布并同步上架作品？',
        description: `将发布《${work.title}》下全部已就绪的草稿章节，并同步点亮作品为已上架状态。`,
        confirmLabel: '全部发布并上架',
        tone: 'accent',
      });
      if (!agreed) {
        return;
      }
      publishWork = true;
    }

    setIsPublishingAll(true);
    const { data, error } = await safe(
      orpcClient.admin.chapters.publishAll({
        params: { workId: work.id },
        body: { publishWork },
      }),
    );
    setIsPublishingAll(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveChapterErrorMessage(error, '全部发布失败，请稍后重试'));
      return;
    }

    invalidateWorkChapterCaches(queryClient, work.id);
    const draftIds = chapters
      .filter((chapter) => chapter.status === PublishStatus.Draft && chapter.productReady)
      .map((chapter) => chapter.id);
    bumpPublishedPulse(draftIds);
    if (publishWork && data.workStatus === PublishStatus.Published) {
      onWorkPublished?.();
    }

    const skippedText = data.skippedCount > 0 ? `，已跳过 ${data.skippedCount} 话未就绪章节` : '';
    toast.success(
      publishWork && data.workStatus === PublishStatus.Published
        ? `已发布 ${data.affectedCount} 话并上架《${work.title}》${skippedText}`
        : `已发布 ${data.affectedCount} 话草稿章节${skippedText}`,
    );
  };

  const handleOpenPreview = async (chapter: AdminChapterListItem): Promise<void> => {
    if (previewPendingId !== null) {
      return;
    }
    setPreviewPendingId(chapter.id);
    const { data, error } = await safe(
      orpcClient.admin.chapters.preview({ params: { id: chapter.id } }),
    );
    setPreviewPendingId(null);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      const message = resolveChapterErrorMessage(error, '加载章节预览失败，请稍后重试');
      if (extractOrpcErrorCode(error) === RESOURCE_NOT_READY_CODE) {
        toast.warning(message);
        return;
      }
      toast.danger(message);
      return;
    }
    setActivePreviewState({ preview: data, status: chapter.status });
  };

  const canReorder = work.totalChapterCount > 1;
  const canPublishAll = work.readyDraftChapterCount > 0;

  const columns = buildChapterColumns({
    contentType: work.contentType,
    copiedKey,
    pulseMap,
    rowPendingId,
    batchPending,
    previewPendingId,
    onCopyTitle: (copyId, title) => void copy(copyId, title),
    onPreview: (chapter) => void handleOpenPreview(chapter),
    onToggleStatus: (chapter) =>
      void executeStatusMutation(
        [chapter],
        chapter.status === PublishStatus.Published ? PublishStatus.Draft : PublishStatus.Published,
        'row',
      ),
    onRename: setRenameTarget,
    onEditManga: (chapter) =>
      setEditMangaTarget({ id: chapter.id, title: chapter.title, status: chapter.status }),
    onEditNovel: (chapter) =>
      setEditNovelTarget({ id: chapter.id, title: chapter.title, status: chapter.status }),
    onReplace: onReplaceChapter,
    onDelete: (chapter) => void executeDeleteMutation([chapter], 'row'),
  });

  const reorderButton = (
    <Button
      className="whitespace-nowrap"
      isDisabled={!canReorder}
      size="sm"
      type="button"
      variant="secondary"
      onPress={() => setIsReordering(true)}
    >
      <ListOrdered aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      调整顺序
    </Button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="work-chapters-tab">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            aria-label="搜索章节标题"
            className="
              w-52
              sm:w-64
            "
            value={searchDraft}
            variant="secondary"
            onChange={setSearchDraft}
          >
            <SearchField.Group className="h-8 min-h-8">
              <SearchField.SearchIcon />
              <SearchField.Input
                className="text-xs"
                maxLength={CHAPTER_SEARCH_MAX_LENGTH}
                placeholder="搜索章节标题…"
              />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>

          <Select
            aria-label="筛选章节发布状态"
            className="w-30"
            value={currentStatus ?? ALL_STATUS_KEY}
            variant="secondary"
            onChange={handleStatusFilterChange}
          >
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id={ALL_STATUS_KEY} textValue="全部状态">
                  全部状态
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id={PublishStatus.Published} textValue="已发布">
                  已发布
                  <ListBox.ItemIndicator />
                </ListBox.Item>
                <ListBox.Item id={PublishStatus.Draft} textValue="草稿">
                  草稿
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>

          <Button
            className="whitespace-nowrap"
            size="sm"
            type="button"
            variant="secondary"
            onPress={handleToggleOrder}
          >
            {currentOrder === SortOrder.desc ? (
              <>
                <ArrowDownWideNarrow aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                最新在前
              </>
            ) : (
              <>
                <ArrowUpNarrowWide aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                阅读正序
              </>
            )}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canReorder ? (
            <Tooltip delay={150}>
              <Tooltip.Trigger className="inline-flex" role="presentation">
                {reorderButton}
              </Tooltip.Trigger>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="text-xs">至少需要 2 话章节才可调整顺序</p>
              </Tooltip.Content>
            </Tooltip>
          ) : (
            reorderButton
          )}

          <Button
            className="whitespace-nowrap"
            isDisabled={!canPublishAll}
            isPending={isPublishingAll}
            size="sm"
            type="button"
            variant="secondary"
            onPress={() => void handlePublishAll()}
          >
            <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            全部发布
          </Button>
        </div>
      </div>

      <DataTable
        ariaLabel={`${work.title} 章节列表`}
        columns={columns}
        data={chapters}
        density="compact"
        fillHeight
        tableClassName="min-w-230"
        emptyAction={
          hasFilters ? (
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onPress={() => onSearchChange({ ...search, q: undefined, status: undefined })}
            >
              清空筛选
            </Button>
          ) : (
            <Button size="sm" type="button" variant="primary" onPress={onRequestUpload}>
              <CloudUpload aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              现在上传第一章
            </Button>
          )
        }
        emptyDescription={
          hasFilters
            ? '没有符合当前关键词或状态条件的章节，可尝试调整筛选条件。'
            : '上传漫画图集/压缩包或小说 TXT/DOCX/EPUB 后，可在此预览核验、在线整理漫画画页与编辑小说正文、调整章节顺序并一键发布上架。'
        }
        emptyTitle={hasFilters ? '未找到匹配章节' : '这部作品还没有章节'}
        error={chaptersQuery.isError ? chaptersQuery.error : null}
        footerSlot={
          chapters.length > 0 ? (
            <span className="text-xs text-muted tabular-nums">
              共 {chapters.length} 话{hasFilters ? `（总计 ${work.totalChapterCount} 话）` : ''}
            </span>
          ) : undefined
        }
        getRowId={(row) => String(row.id)}
        loading={chaptersQuery.isPending || chaptersQuery.isFetching}
        selection={{
          selectedIds: activeSelectedIds,
          onSelectionChange: (nextIds) => setSelectedIds(nextIds),
          selectAllAriaLabel: '全选当前章节',
          selectRowAriaLabel: (row) => `选择章节 ${row.title}`,
        }}
        onRetry={() => void chaptersQuery.refetch()}
      />

      <ChapterBatchBar
        pendingAction={batchPending}
        selectedCount={selectedChapters.length}
        onBatchDelete={() => void executeDeleteMutation(selectedChapters, 'batch')}
        onBatchPublish={() =>
          void executeStatusMutation(selectedChapters, PublishStatus.Published, 'batch')
        }
        onBatchUnpublish={() =>
          void executeStatusMutation(selectedChapters, PublishStatus.Draft, 'batch')
        }
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <ChapterRenameDialog
        isOpen={renameTarget !== null}
        target={renameTarget}
        workId={work.id}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
      />

      <MangaChapterEditDialog
        chapter={editMangaTarget}
        isOpen={editMangaTarget !== null}
        workId={work.id}
        onOpenChange={(open) => {
          if (!open) {
            setEditMangaTarget(null);
          }
        }}
      />

      <NovelChapterEditDialog
        chapter={editNovelTarget}
        isOpen={editNovelTarget !== null}
        workId={work.id}
        onOpenChange={(open) => {
          if (!open) {
            setEditNovelTarget(null);
          }
        }}
      />

      <ChapterPreviewModal
        preview={activePreviewState?.preview ?? null}
        onClose={() => setActivePreviewState(null)}
        onEditManga={
          work.contentType === ContentType.Manga
            ? (chapterId) => {
                const matched = chapters.find((item) => item.id === chapterId);
                const fallbackStatus = activePreviewState?.status ?? PublishStatus.Draft;
                const fallbackTitle = activePreviewState?.preview.title ?? '';
                setActivePreviewState(null);
                setEditMangaTarget({
                  id: matched?.id ?? chapterId,
                  title: matched?.title ?? fallbackTitle,
                  status: matched?.status ?? fallbackStatus,
                });
              }
            : undefined
        }
        onEditNovel={
          work.contentType === ContentType.Novel
            ? (chapterId) => {
                const matched = chapters.find((item) => item.id === chapterId);
                const fallbackStatus = activePreviewState?.status ?? PublishStatus.Draft;
                const fallbackTitle = activePreviewState?.preview.title ?? '';
                setActivePreviewState(null);
                setEditNovelTarget({
                  id: matched?.id ?? chapterId,
                  title: matched?.title ?? fallbackTitle,
                  status: matched?.status ?? fallbackStatus,
                });
              }
            : undefined
        }
      />
    </div>
  );
};
