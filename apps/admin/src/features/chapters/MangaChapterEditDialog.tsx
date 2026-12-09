import { Button, Modal, Skeleton, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import { ImagePlus, Images, Info, RotateCcw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, RefObject } from 'react';

import { SortableProvider } from '@/components/dnd/SortableProvider';
import { ErrorState } from '@/components/ErrorState';
import { FormAlertBanner } from '@/components/FormAlertBanner';
import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import { moveArrayItem } from '@/lib/dnd';
import type { SortableId } from '@/lib/dnd';
import { formatByteSize } from '@/lib/format';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import { useDelayedPending, useDialogOpenSession } from '@/lib/ui-hooks';
import { confirm } from '@/stores/confirm.store';
import type { AdminChapterPreviewMangaPage } from '@moelian/contracts/admin';
import {
  ContentType,
  MANGA_ALLOWED_EXTS,
  PublishStatus,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';
import { isUploadAbortError } from '@moelian/upload-engine/client';

import { resolveChapterErrorMessage } from './chapter-guards';
import {
  areMangaPagesEqual,
  buildInitialMangaPages,
  buildMangaPagesSavePlan,
  computeKeptOutputNumbers,
  createLocalMangaPages,
  useMangaGridColumns,
} from './manga-pages';
import type { MangaEditablePage } from './manga-pages';
import { MangaPageCard, MangaPageCardOverlay } from './MangaPageCard';

const UPLOAD_STATE_CONFLICT_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';
const VIRTUAL_CARD_HEIGHT_ESTIMATE_PX = 296;
const VIRTUAL_GRID_GAP_PX = 12;
const VIRTUAL_ROW_OVERSCAN = 3;
const INITIAL_GRID_RECT = { width: 960, height: 540 };
const MANGA_IMAGE_ACCEPT = MANGA_ALLOWED_EXTS.map((ext) => `.${ext}`).join(',');
const SKELETON_CARD_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];

const getMangaPageId = (page: MangaEditablePage): SortableId => page.pageId;

const hasExternalFiles = (event: DragEvent<HTMLElement>): boolean =>
  [...event.dataTransfer.types].includes('Files');

const PublishedMangaNotice = () => (
  <div
    className="
      flex items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft/45 px-3.5 py-2.5
      text-xs text-accent-soft-foreground
    "
  >
    <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
    <span>当前章节已发布上线，保存后读者端将即时呈现最新画页。</span>
  </div>
);

const MangaEditorSkeleton = ({ showSkeleton }: { readonly showSkeleton: boolean }) => (
  <div
    aria-hidden="true"
    className={cn(
      `
        grid grid-cols-2 gap-3 transition-opacity duration-state
        sm:grid-cols-4
        lg:grid-cols-5
      `,
      showSkeleton ? 'studio-skeleton-group opacity-100' : 'opacity-0',
    )}
  >
    {SKELETON_CARD_KEYS.map((key) => (
      <div
        key={key}
        className="flex flex-col overflow-hidden rounded-xl border border-border/60 bg-surface"
      >
        <Skeleton className="aspect-3/4 w-full rounded-none" />
        <div className="flex flex-col gap-1.5 p-2">
          <Skeleton className="h-3.5 w-3/4 rounded-md" />
          <Skeleton className="h-3 w-1/2 rounded-md" />
        </div>
      </div>
    ))}
  </div>
);

export interface MangaChapterEditTarget {
  readonly id: number;
  readonly title: string;
  readonly status: PublishStatus;
}

export interface MangaChapterEditDialogProps {
  readonly workId: number;
  readonly chapter: MangaChapterEditTarget | null;
  readonly isOpen: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type SubmitErrorState =
  | { readonly kind: 'conflict'; readonly message: string }
  | { readonly kind: 'error'; readonly message: string }
  | null;

type BusyPhaseState =
  | { readonly kind: 'processing'; readonly label: string }
  | { readonly kind: 'uploading'; readonly percent: number }
  | { readonly kind: 'saving' }
  | null;

interface MangaVirtualGridProps {
  readonly pages: ReadonlyArray<MangaEditablePage>;
  readonly keptOutputNumbers: ReadonlyArray<number | null>;
  readonly keptCount: number;
  readonly columns: number;
  readonly disabled: boolean;
  readonly activeDragIndex: number;
  readonly highlightedPageIds: ReadonlySet<string> | null;
  readonly scrollToEndToken: number;
  readonly onOpenLightbox: (index: number) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onRequestReplace: (pageId: string) => void;
  readonly onToggleKept: (index: number) => void;
  readonly onRemoveAdded: (index: number) => void;
}

interface RenderedMangaCardEntry {
  readonly page: MangaEditablePage;
  readonly index: number;
  readonly isOffscreenActive: boolean;
}

const MangaVirtualGrid = ({
  pages,
  keptOutputNumbers,
  keptCount,
  columns,
  disabled,
  activeDragIndex,
  highlightedPageIds,
  scrollToEndToken,
  onOpenLightbox,
  onMoveTo,
  onRequestReplace,
  onToggleKept,
  onRemoveAdded,
}: MangaVirtualGridProps) => {
  'use no memo';

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [measuredCardHeight, setMeasuredCardHeight] = useState(VIRTUAL_CARD_HEIGHT_ESTIMATE_PX);
  const [firstCardNode, setFirstCardNode] = useState<HTMLDivElement | null>(null);
  const rowCount = Math.ceil(pages.length / columns);
  const rowPitch = measuredCardHeight + VIRTUAL_GRID_GAP_PX;

  useEffect(() => {
    if (firstCardNode === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      const rawHeight =
        entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
      const nextHeight = Math.round(rawHeight);
      if (nextHeight > 0) {
        setMeasuredCardHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    });
    observer.observe(firstCardNode);
    return () => {
      observer.disconnect();
    };
  }, [firstCardNode]);

  // oxlint-disable-next-line react/incompatible-library -- 独立叶组件已声明 'use no memo' 隔离 TanStack Virtual 可变实例
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowPitch,
    overscan: VIRTUAL_ROW_OVERSCAN,
    initialRect: INITIAL_GRID_RECT,
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => {
        if (rect.width > 0 || rect.height > 0) {
          cb(rect);
        }
      }),
  });

  useEffect(() => {
    virtualizer.measure();
  }, [columns, rowPitch, virtualizer]);

  useEffect(() => {
    if (scrollToEndToken > 0 && rowCount > 0) {
      virtualizer.scrollToIndex(rowCount - 1, { align: 'end' });
    }
  }, [rowCount, scrollToEndToken, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();
  const firstVirtualRow = virtualItems[0];
  const lastVirtualRow = virtualItems.at(-1);
  const visibleStart = firstVirtualRow !== undefined ? firstVirtualRow.index * columns : 0;
  const visibleEnd =
    lastVirtualRow !== undefined ? Math.min(pages.length, (lastVirtualRow.index + 1) * columns) : 0;
  const paddingTop = firstVirtualRow?.start ?? 0;
  const paddingBottom =
    lastVirtualRow !== undefined ? Math.max(0, virtualizer.getTotalSize() - lastVirtualRow.end) : 0;

  const renderedEntries: Array<RenderedMangaCardEntry> = [];
  const activePage =
    activeDragIndex >= 0 && activeDragIndex < pages.length ? pages[activeDragIndex] : undefined;

  if (activePage !== undefined && activeDragIndex < visibleStart) {
    renderedEntries.push({ page: activePage, index: activeDragIndex, isOffscreenActive: true });
  }
  for (let index = visibleStart; index < visibleEnd; index += 1) {
    const page = pages[index];
    if (page !== undefined) {
      renderedEntries.push({ page, index, isOffscreenActive: false });
    }
  }
  if (activePage !== undefined && activeDragIndex >= visibleEnd) {
    renderedEntries.push({ page: activePage, index: activeDragIndex, isOffscreenActive: true });
  }

  return (
    <div
      ref={scrollRef}
      className="studio-scrollbar min-h-0 flex-1 overflow-y-auto p-1"
      data-testid="manga-editor-virtual-list"
    >
      {/* 单父容器扁平 CSS Grid + padding 行窗口裁剪，保证跨行拖拽零跨父重排与零卸载重建。 */}
      <div
        className="grid w-full studio-content-reveal gap-3"
        data-testid="manga-editor-flat-grid"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          paddingTop: `${paddingTop}px`,
          paddingBottom: `${paddingBottom}px`,
        }}
      >
        {renderedEntries.map(({ page, index, isOffscreenActive }) => (
          <MangaPageCard
            key={page.pageId}
            disabled={disabled}
            index={index}
            isHighlighted={highlightedPageIds?.has(page.pageId) ?? false}
            isOffscreenActive={isOffscreenActive}
            keptCount={keptCount}
            keptOutputNumber={keptOutputNumbers[index] ?? null}
            measureRef={!isOffscreenActive && index === visibleStart ? setFirstCardNode : undefined}
            page={page}
            total={pages.length}
            onMoveTo={onMoveTo}
            onOpenLightbox={onOpenLightbox}
            onRemoveAdded={onRemoveAdded}
            onRequestReplace={onRequestReplace}
            onToggleKept={onToggleKept}
          />
        ))}
      </div>
    </div>
  );
};

interface MangaChapterEditFormProps {
  readonly workId: number;
  readonly chapter: MangaChapterEditTarget;
  readonly originalProductId: number;
  readonly previewPages: ReadonlyArray<AdminChapterPreviewMangaPage>;
  readonly keyPrefix: string;
  readonly isBusy: boolean;
  readonly dirtyFormKeyRef: RefObject<string | null>;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onLightboxOpenChange: (open: boolean) => void;
  readonly onRequestClose: () => void;
  readonly onForceClose: () => void;
  readonly onReloadLatest: () => void;
}

const MangaChapterEditForm = ({
  workId,
  chapter,
  originalProductId,
  previewPages,
  keyPrefix,
  isBusy,
  dirtyFormKeyRef,
  onBusyChange,
  onLightboxOpenChange,
  onRequestClose,
  onForceClose,
  onReloadLatest,
}: MangaChapterEditFormProps) => {
  const [initialPages] = useState(() => buildInitialMangaPages(previewPages, keyPrefix));
  const [pages, setPages] = useState<ReadonlyArray<MangaEditablePage>>(() => initialPages);
  const [busyPhase, setBusyPhase] = useState<BusyPhaseState>(null);
  const [submitError, setSubmitError] = useState<SubmitErrorState>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [highlightedPageIds, setHighlightedPageIds] = useState<ReadonlySet<string> | null>(null);
  const [scrollToEndToken, setScrollToEndToken] = useState(0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [gridContainer, setGridContainer] = useState<HTMLDivElement | null>(null);

  const appendInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replacingPageIdRef = useRef<string | null>(null);
  const localPageSeqRef = useRef(0);
  const createdBlobUrlsRef = useRef<Set<string>>(new Set());
  const operationAbortRef = useRef<AbortController | null>(null);

  const columns = useMangaGridColumns(gridContainer);
  const isDirty = !areMangaPagesEqual(pages, initialPages);
  const isConflict = submitError?.kind === 'conflict';
  const keptOutputNumbers = computeKeptOutputNumbers(pages);
  const keptCount = pages.reduce((count, page) => (page.kept ? count + 1 : count), 0);
  const localKeptCount = pages.reduce(
    (count, page) => (page.kept && page.kind !== 'existing' ? count + 1 : count),
    0,
  );
  const keptTotalBytes = pages.reduce((sum, page) => (page.kept ? sum + page.size : sum), 0);

  useEffect(() => {
    const blobUrls = createdBlobUrlsRef.current;
    return () => {
      operationAbortRef.current?.abort();
      for (const url of blobUrls) {
        URL.revokeObjectURL(url);
      }
      blobUrls.clear();
    };
  }, []);

  const createTrackedBlobUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    createdBlobUrlsRef.current.add(url);
    return url;
  };

  const revokeBlobUrlIfTracked = (url: string): void => {
    if (createdBlobUrlsRef.current.delete(url)) {
      URL.revokeObjectURL(url);
    }
  };

  const updatePages = (nextPages: ReadonlyArray<MangaEditablePage>): void => {
    setPages(nextPages);
    if (submitError?.kind === 'error') {
      setSubmitError(null);
    }
    dirtyFormKeyRef.current = !areMangaPagesEqual(nextPages, initialPages) ? keyPrefix : null;
  };

  const openLightbox = (index: number): void => {
    setLightboxIndex(index);
    onLightboxOpenChange(true);
  };

  const closeLightbox = (): void => {
    setLightboxIndex(null);
    onLightboxOpenChange(false);
  };

  const handleMoveTo = (from: number, to: number): void => {
    if (isBusy || isConflict || from === to) {
      return;
    }
    updatePages(moveArrayItem(pages, from, to));
  };

  const handleReorder = (nextPages: ReadonlyArray<MangaEditablePage>): void => {
    if (isBusy || isConflict) {
      return;
    }
    updatePages(nextPages);
  };

  const handleToggleKept = (index: number): void => {
    if (isBusy || isConflict) {
      return;
    }
    const target = pages[index];
    if (target === undefined) {
      return;
    }
    if (target.kept && keptCount <= 1) {
      return;
    }
    updatePages(pages.map((page, idx) => (idx === index ? { ...page, kept: !page.kept } : page)));
  };

  const handleRemoveAdded = (index: number): void => {
    if (isBusy || isConflict) {
      return;
    }
    const target = pages[index];
    if (target?.kind !== 'added') {
      return;
    }
    if (target.kept && keptCount <= 1) {
      return;
    }
    revokeBlobUrlIfTracked(target.previewUrl);
    updatePages(pages.filter((_, idx) => idx !== index));
  };

  const handleResetChanges = (): void => {
    if (isBusy || !isDirty) {
      return;
    }
    for (const url of createdBlobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    createdBlobUrlsRef.current.clear();
    setHighlightedPageIds(null);
    setSubmitError(null);
    updatePages(initialPages);
  };

  const processIncomingFiles = async (
    rawFiles: ReadonlyArray<File>,
    mode: { readonly kind: 'append' } | { readonly kind: 'replace'; readonly pageId: string },
  ): Promise<void> => {
    if (isBusy || isConflict || rawFiles.length === 0) {
      return;
    }
    const controller = new AbortController();
    operationAbortRef.current = controller;
    setSubmitError(null);
    setBusyPhase({ kind: 'processing', label: '正在处理图片…' });
    onBusyChange(true);

    const { data, error } = await safe(
      uploadEngine.processMangaImages(rawFiles, {
        signal: controller.signal,
        onProgress: ({ completedFiles, totalFiles }) => {
          setBusyPhase({
            kind: 'processing',
            label: `处理图片 ${completedFiles}/${totalFiles}…`,
          });
        },
      }),
    );

    operationAbortRef.current = null;
    setBusyPhase(null);
    onBusyChange(false);

    if (error !== null) {
      if (isUploadAbortError(error, controller.signal)) {
        return;
      }
      setSubmitError({
        kind: 'error',
        message: formatAdminUploadError(error),
      });
      return;
    }

    if (data.length === 0) {
      return;
    }

    if (mode.kind === 'append') {
      const nextKeptTotal = keptCount + data.length;
      if (nextKeptTotal > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
        setSubmitError({
          kind: 'error',
          message: `单章最多保留 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 页，当前补图后将超出上限`,
        });
        return;
      }
      const created = createLocalMangaPages(
        data,
        'added',
        () => `${keyPrefix}:local:${++localPageSeqRef.current}`,
        createTrackedBlobUrl,
      );
      const nextPages = [...pages, ...created];
      setHighlightedPageIds(new Set(created.map((item) => item.pageId)));
      setScrollToEndToken((token) => token + 1);
      updatePages(nextPages);
      toast.success(`已添加 ${created.length} 页画页，保存后生效`);
      return;
    }

    const targetIndex = pages.findIndex((page) => page.pageId === mode.pageId);
    if (targetIndex < 0) {
      return;
    }
    const targetPage = pages[targetIndex];
    if (targetPage === undefined) {
      return;
    }

    const keptDelta = (targetPage.kept ? -1 : 0) + data.length;
    if (keptCount + keptDelta > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      setSubmitError({
        kind: 'error',
        message: `单章最多保留 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 页，替换切片后将超出上限`,
      });
      return;
    }

    if (targetPage.kind !== 'existing') {
      revokeBlobUrlIfTracked(targetPage.previewUrl);
    }

    const replacements = createLocalMangaPages(
      data,
      'replaced',
      () => `${keyPrefix}:local:${++localPageSeqRef.current}`,
      createTrackedBlobUrl,
    );
    const nextPages = [
      ...pages.slice(0, targetIndex),
      ...replacements,
      ...pages.slice(targetIndex + 1),
    ];
    setHighlightedPageIds(new Set(replacements.map((item) => item.pageId)));
    updatePages(nextPages);
    if (replacements.length > 1) {
      toast.info(`长图已自动切分为 ${replacements.length} 页并原位插入，保存后生效`);
    } else {
      toast.success(`已替换第 ${targetIndex + 1} 页，保存后生效`);
    }
  };

  const handleAppendInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = event.target.files ? [...event.target.files] : [];
    event.target.value = '';
    if (files.length > 0) {
      void processIncomingFiles(files, { kind: 'append' });
    }
  };

  const handleReplaceInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    const targetPageId = replacingPageIdRef.current;
    event.target.value = '';
    replacingPageIdRef.current = null;
    if (file !== undefined && targetPageId !== null) {
      void processIncomingFiles([file], { kind: 'replace', pageId: targetPageId });
    }
  };

  const handleRequestReplace = (pageId: string): void => {
    if (isBusy || isConflict) {
      return;
    }
    replacingPageIdRef.current = pageId;
    replaceInputRef.current?.click();
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (isBusy || isConflict || !hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!isDraggingFiles) {
      setIsDraggingFiles(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    setIsDraggingFiles(false);
    if (isBusy || isConflict || !hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (files.length > 0) {
      void processIncomingFiles(files, { kind: 'append' });
    }
  };

  const handleSave = async (): Promise<void> => {
    if (isBusy || isConflict) {
      return;
    }
    if (!isDirty) {
      onForceClose();
      return;
    }

    const planned = buildMangaPagesSavePlan(pages);
    if (!planned.ok) {
      setSubmitError({ kind: 'error', message: planned.message });
      return;
    }

    const { plan } = planned;
    const controller = new AbortController();
    operationAbortRef.current = controller;
    setSubmitError(null);
    onBusyChange(true);

    const handleSaveFailure = (error: unknown, fallback: string): void => {
      operationAbortRef.current = null;
      setBusyPhase(null);
      onBusyChange(false);
      if (isUploadAbortError(error, controller.signal)) {
        return;
      }
      if (isSessionInvalidatedError(error)) {
        dirtyFormKeyRef.current = null;
        onForceClose();
        return;
      }
      if (extractOrpcErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
        setSubmitError({
          kind: 'conflict',
          message: '章节画页已被其他操作更新，请重新加载后再编辑',
        });
        return;
      }
      setSubmitError({
        kind: 'error',
        message: resolveChapterErrorMessage(error, formatAdminUploadError(error) || fallback),
      });
    };

    let resourceId: number | undefined;
    if (plan.uploadFiles.length > 0) {
      setBusyPhase({ kind: 'uploading', percent: 0 });
      const initResult = await safe(
        orpcClient.admin.chapters.initMangaPagesUpload({
          params: { id: chapter.id },
          body: {
            originalProductId,
            files: plan.uploadFiles.map(({ storageName, size }) => ({ storageName, size })),
          },
        }),
      );
      if (initResult.error !== null) {
        handleSaveFailure(initResult.error, '初始化画页上传会话失败，请稍后重试');
        return;
      }

      resourceId = initResult.data.resourceId;
      const uploadUrlByName = new Map(
        initResult.data.files.map((slot) => [slot.storageName, slot.url]),
      );
      const batchItems: Array<{
        readonly url: string;
        readonly blob: Blob;
        readonly contentType: string;
      }> = [];
      for (const file of plan.uploadFiles) {
        const url = uploadUrlByName.get(file.storageName);
        if (url === undefined) {
          handleSaveFailure(
            new Error(`缺少画页 ${file.storageName} 的预签名上传链接`),
            '获取画页上传链接失败，请重试保存',
          );
          return;
        }
        batchItems.push({
          url,
          blob: file.blob,
          contentType: file.contentType,
        });
      }

      const uploadResult = await safe(
        uploadEngine.uploadPresignedObjects(batchItems, {
          signal: controller.signal,
          onProgress: (percent) => {
            setBusyPhase({ kind: 'uploading', percent });
          },
        }),
      );
      if (uploadResult.error !== null) {
        handleSaveFailure(uploadResult.error, '上传新增画页失败，请重试保存');
        return;
      }
    }

    setBusyPhase({ kind: 'saving' });
    const updateResult = await safe(
      orpcClient.admin.chapters.updateMangaPages({
        params: { id: chapter.id },
        body: {
          originalProductId,
          resourceId,
          pages: [...plan.requestPages],
        },
      }),
    );

    if (updateResult.error !== null) {
      handleSaveFailure(updateResult.error, '保存画页失败，请稍后重试');
      return;
    }

    operationAbortRef.current = null;
    setBusyPhase(null);
    onBusyChange(false);
    dirtyFormKeyRef.current = null;
    invalidateWorkChapterCaches(queryClient, workId);
    void queryClient.invalidateQueries({
      queryKey: orpc.admin.chapters.preview.key({ input: { params: { id: chapter.id } } }),
    });
    toast.success(`画页已保存（共 ${updateResult.data.pageCount} 页）`);
    onForceClose();
  };

  const lightboxItems: ReadonlyArray<LightboxImageItem> = pages.map((page, index) => {
    const outNum = keptOutputNumbers[index];
    const orderTag =
      outNum !== null && outNum !== undefined ? `输出 #${outNum}` : '已剔除（不入库）';
    return {
      id: page.pageId,
      src: page.previewUrl,
      alt: `${chapter.title} 第 ${index + 1} 页 ${page.displayName}`,
      title: `${chapter.title} · 第 ${index + 1} / ${pages.length} 页`,
      subtitle: `${page.displayName} · ${orderTag} · ${formatByteSize(page.size)}`,
    };
  });

  const busyLabel =
    busyPhase === null
      ? null
      : busyPhase.kind === 'processing'
        ? busyPhase.label
        : busyPhase.kind === 'uploading'
          ? `上传新画页 ${busyPhase.percent}%…`
          : '正在保存画页…';

  return (
    <>
      <input
        ref={appendInputRef}
        accept={MANGA_IMAGE_ACCEPT}
        className="hidden"
        data-testid="manga-editor-append-input"
        multiple
        type="file"
        onChange={handleAppendInputChange}
      />
      <input
        ref={replaceInputRef}
        accept={MANGA_IMAGE_ACCEPT}
        className="hidden"
        data-testid="manga-editor-replace-input"
        type="file"
        onChange={handleReplaceInputChange}
      />

      <Modal.Body className="min-h-0 flex-1 overflow-hidden py-3">
        <div className="flex h-full min-h-0 flex-col gap-3">
          {chapter.status === PublishStatus.Published ? <PublishedMangaNotice /> : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
              <span className="font-medium text-foreground">
                保留 {keptCount} / 共 {pages.length} 页
              </span>
              <span>· {formatByteSize(keptTotalBytes)}</span>
              {localKeptCount > 0 ? (
                <span
                  className="
                    rounded-md bg-accent-soft px-1.5 py-0.5 text-2xs font-medium
                    text-accent-soft-foreground
                  "
                >
                  含 {localKeptCount} 张新图待上传
                </span>
              ) : null}
              <span
                className="
                  hidden text-muted/80
                  md:inline
                "
              >
                · 支持拖拽卡片调序，或直接拖入本地图片补页
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                isDisabled={isBusy || !isDirty}
                size="sm"
                type="button"
                variant="tertiary"
                onPress={handleResetChanges}
              >
                <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                撤销修改
              </Button>
              <Button
                isDisabled={isBusy || isConflict}
                size="sm"
                type="button"
                variant="secondary"
                onPress={() => appendInputRef.current?.click()}
              >
                <ImagePlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                添加图片
              </Button>
            </div>
          </div>

          {submitError !== null ? (
            <div className="flex flex-col gap-2">
              <FormAlertBanner message={submitError.message} />
              {submitError.kind === 'conflict' ? (
                <div className="flex justify-end">
                  <Button size="sm" type="button" variant="secondary" onPress={onReloadLatest}>
                    <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    重新加载最新画页
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          <div
            ref={setGridContainer}
            className={cn(
              `
                relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border
                bg-surface-secondary/25 p-2.5 transition-colors
              `,
              isDraggingFiles ? 'border-accent bg-accent-soft/20' : 'border-separator',
            )}
            data-testid="manga-editor-dropzone"
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
          >
            <SortableProvider
              disabled={isBusy || isConflict}
              dragSurface="card"
              getItemId={getMangaPageId}
              items={pages}
              renderOverlay={(page, index, displayPages) => {
                const displayKeptNumbers = computeKeptOutputNumbers(displayPages);
                return (
                  <MangaPageCardOverlay
                    index={index}
                    keptOutputNumber={displayKeptNumbers[index] ?? null}
                    page={page}
                  />
                );
              }}
              onCommit={handleReorder}
            >
              {({ items: displayPages, activeIndex }) => {
                const displayKeptNumbers = computeKeptOutputNumbers(displayPages);
                return (
                  <MangaVirtualGrid
                    activeDragIndex={activeIndex}
                    columns={columns}
                    disabled={isBusy || isConflict}
                    highlightedPageIds={highlightedPageIds}
                    keptCount={keptCount}
                    keptOutputNumbers={displayKeptNumbers}
                    pages={displayPages}
                    scrollToEndToken={scrollToEndToken}
                    onMoveTo={handleMoveTo}
                    onOpenLightbox={openLightbox}
                    onRemoveAdded={handleRemoveAdded}
                    onRequestReplace={handleRequestReplace}
                    onToggleKept={handleToggleKept}
                  />
                );
              }}
            </SortableProvider>

            {isDraggingFiles ? (
              <div
                className="
                  pointer-events-none absolute inset-2 z-10 flex flex-col items-center
                  justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-surface/90
                  text-sm font-medium text-accent-soft-foreground backdrop-blur-xs
                "
              >
                <ImagePlus aria-hidden="true" className="size-6" strokeWidth={1.75} />
                <span>松开即可将图片追加至本章末尾</span>
              </div>
            ) : null}
          </div>
        </div>
      </Modal.Body>

      <Modal.Footer className="flex items-center justify-between gap-3 border-t border-separator pt-3">
        <div className="min-w-0 text-xs text-muted">
          {busyLabel !== null ? (
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <Spinner color="current" size="sm" />
              <span>{busyLabel}</span>
            </span>
          ) : isDirty ? (
            <span>有未保存的画页改动</span>
          ) : (
            <span>未修改</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            isDisabled={isBusy}
            size="sm"
            type="button"
            variant="tertiary"
            onPress={onRequestClose}
          >
            取消
          </Button>
          <Button
            isDisabled={!isDirty || isBusy || isConflict || keptCount === 0}
            isPending={busyPhase !== null && busyPhase.kind !== 'processing'}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => void handleSave()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>{busyLabel ?? '保存中…'}</span>
                </>
              ) : (
                '保存修改'
              )
            }
          </Button>
        </div>
      </Modal.Footer>

      <Lightbox
        index={lightboxIndex ?? 0}
        items={lightboxItems}
        open={lightboxIndex !== null}
        showVirtualThumbnails
        onIndexChange={(nextIndex) => setLightboxIndex(nextIndex)}
        onOpenChange={(open) => {
          if (!open) {
            closeLightbox();
          }
        }}
      />
    </>
  );
};

export const MangaChapterEditDialog = ({
  workId,
  chapter,
  isOpen,
  onOpenChange,
}: MangaChapterEditDialogProps) => {
  const [isBusy, setIsBusy] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const dirtyFormKeyRef = useRef<string | null>(null);

  const effectiveOpen = isOpen && chapter !== null;
  const openSession = useDialogOpenSession(effectiveOpen);

  const previewQuery = useQuery({
    ...orpc.admin.chapters.preview.queryOptions({
      input: { params: { id: chapter?.id ?? 1 } },
    }),
    enabled: effectiveOpen,
    staleTime: 0,
    refetchOnReconnect: false,
  });

  const mangaPreview =
    previewQuery.data !== undefined && previewQuery.data.contentType === ContentType.Manga
      ? previewQuery.data
      : null;

  const isLoadingPreview = previewQuery.isPending || previewQuery.isFetching;
  const showPreviewSkeleton = useDelayedPending(
    isLoadingPreview,
    chapter !== null ? `${openSession}-${chapter.id}` : null,
  );
  const activeFormKey =
    chapter !== null && mangaPreview !== null
      ? `${openSession}-${chapter.id}-${mangaPreview.productId}-${previewQuery.dataUpdatedAt}`
      : '';

  const forceClose = (): void => {
    dirtyFormKeyRef.current = null;
    setIsLightboxOpen(false);
    onOpenChange(false);
  };

  const requestClose = async (): Promise<void> => {
    if (isBusy) {
      return;
    }
    if (activeFormKey.length > 0 && dirtyFormKeyRef.current === activeFormKey) {
      const confirmed = await confirm({
        title: '放弃未保存的画页修改？',
        description: '当前章节仍有未保存的调序、删页或新增图片，关闭后将丢失本次修改。',
        confirmLabel: '放弃修改',
        cancelLabel: '继续整理',
        tone: 'warning',
      });
      if (!confirmed) {
        return;
      }
    }
    forceClose();
  };

  return (
    <Modal.Backdrop
      isDismissable={!isBusy && !isLightboxOpen}
      isKeyboardDismissDisabled={isBusy || isLightboxOpen}
      isOpen={effectiveOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          void requestClose();
        }
      }}
    >
      <Modal.Container placement="center" size="lg">
        <Modal.Dialog
          className="
            flex h-[90dvh] w-full flex-col
            sm:max-w-280
          "
          data-testid="manga-chapter-edit-dialog"
        >
          <Modal.CloseTrigger isDisabled={isBusy} />
          <Modal.Header className="flex flex-row items-center gap-3 border-b border-separator pb-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 pr-8">
              <Modal.Icon className="shrink-0 bg-accent-soft text-accent-soft-foreground">
                <Images aria-hidden="true" className="size-4" strokeWidth={1.75} />
              </Modal.Icon>
              <Modal.Heading className="truncate">
                整理图片{chapter !== null ? ` · ${chapter.title}` : ''}
              </Modal.Heading>
            </div>
          </Modal.Header>

          {isLoadingPreview ? (
            <>
              <Modal.Body className="studio-scrollbar min-h-0 flex-1 py-4">
                <div className="flex flex-col gap-4">
                  {chapter?.status === PublishStatus.Published ? <PublishedMangaNotice /> : null}
                  <MangaEditorSkeleton showSkeleton={showPreviewSkeleton} />
                </div>
              </Modal.Body>
              <Modal.Footer className="border-t border-separator pt-3">
                <Button
                  size="sm"
                  type="button"
                  variant="tertiary"
                  onPress={() => void requestClose()}
                >
                  取消
                </Button>
                <Button isDisabled size="sm" type="button" variant="primary">
                  保存修改
                </Button>
              </Modal.Footer>
            </>
          ) : previewQuery.isError ? (
            <Modal.Body className="py-4">
              <ErrorState
                compact
                description={resolveChapterErrorMessage(
                  previewQuery.error,
                  '加载章节画页失败，请稍后重试',
                )}
                title="无法加载画页列表"
                onRetry={() => void previewQuery.refetch()}
              />
            </Modal.Body>
          ) : chapter !== null && mangaPreview !== null ? (
            <MangaChapterEditForm
              key={activeFormKey}
              chapter={chapter}
              dirtyFormKeyRef={dirtyFormKeyRef}
              isBusy={isBusy}
              keyPrefix={activeFormKey}
              originalProductId={mangaPreview.productId}
              previewPages={mangaPreview.pages}
              workId={workId}
              onBusyChange={setIsBusy}
              onForceClose={forceClose}
              onLightboxOpenChange={setIsLightboxOpen}
              onReloadLatest={() => void previewQuery.refetch()}
              onRequestClose={() => void requestClose()}
            />
          ) : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
