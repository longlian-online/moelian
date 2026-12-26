import { Button, Modal, Skeleton, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Images, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, RefObject } from 'react';

import { SortableProvider } from '@/components/dnd/SortableProvider';
import type { SortableId } from '@/components/dnd/SortableProvider';
import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { moveArrayItem } from '@/lib/array';
import { formatByteSize } from '@/lib/format';
import { isSessionInvalidatedError, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode } from '@/lib/orpc/error';
import { invalidateWorkChapterCaches } from '@/lib/query-keys';
import { cn } from '@/lib/tv';
import type { AdminChapterPreviewMangaPage } from '@moelian/contracts/admin';
import {
  ContentType,
  MANGA_ALLOWED_EXTS,
  PublishStatus,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';
import { isUploadAbortError } from '@moelian/upload-engine/client';

import { CHAPTER_ERROR_OVERRIDES } from '../chapter-guards';
import {
  ChapterEditDialogShell,
  ChapterSubmitErrorBanner,
  PublishedChapterNotice,
} from '../ChapterEditDialogShell';
import type { ChapterEditTarget, ChapterSubmitErrorState } from '../ChapterEditDialogShell';
import {
  areMangaPagesEqual,
  buildInitialMangaPages,
  buildMangaPagesSavePlan,
  computeKeptOutputNumbers,
  createLocalMangaPages,
} from './manga-pages';
import type { MangaEditablePage } from './manga-pages';
import { MangaPageCardOverlay } from './MangaPageCard';
import { MangaVirtualGrid } from './MangaVirtualGrid';
import { useMangaGridColumns } from './useMangaGridColumns';

const UPLOAD_STATE_CONFLICT_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';
const MANGA_IMAGE_ACCEPT = MANGA_ALLOWED_EXTS.map((ext) => `.${ext}`).join(',');
const SKELETON_CARD_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];

const getMangaPageId = (page: MangaEditablePage): SortableId => page.pageId;

const hasExternalFiles = (event: DragEvent<HTMLElement>): boolean =>
  [...event.dataTransfer.types].includes('Files');

const MangaEditorSkeleton = ({ showSkeleton }: { showSkeleton: boolean }) => (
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

export interface MangaChapterEditDialogProps {
  workId: number;
  chapter: ChapterEditTarget | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

type BusyPhaseState =
  | { kind: 'processing'; label: string }
  | { kind: 'uploading'; percent: number }
  | { kind: 'saving' }
  | null;

interface MangaChapterEditFormProps {
  workId: number;
  chapter: ChapterEditTarget;
  originalProductId: number;
  previewPages: Array<AdminChapterPreviewMangaPage>;
  keyPrefix: string;
  isBusy: boolean;
  dirtyFormKeyRef: RefObject<string | null>;
  onBusyChange: (busy: boolean) => void;
  onLightboxOpenChange: (open: boolean) => void;
  onRequestClose: () => void;
  onForceClose: () => void;
  onReloadLatest: () => void;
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
  const queryClient = useQueryClient();
  const [initialPages] = useState(() => buildInitialMangaPages(previewPages, keyPrefix));
  const [pages, setPages] = useState<Array<MangaEditablePage>>(() => initialPages);
  const [busyPhase, setBusyPhase] = useState<BusyPhaseState>(null);
  const [submitError, setSubmitError] = useState<ChapterSubmitErrorState>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [highlightedPageIds, setHighlightedPageIds] = useState<Set<string> | null>(null);
  const [scrollToEndToken, setScrollToEndToken] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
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

  const updatePages = (nextPages: Array<MangaEditablePage>): void => {
    setPages(nextPages);
    if (submitError?.kind === 'error') {
      setSubmitError(null);
    }
    dirtyFormKeyRef.current = !areMangaPagesEqual(nextPages, initialPages) ? keyPrefix : null;
  };

  const openLightbox = (index: number): void => {
    setLightboxIndex(index);
    setLightboxOpen(true);
    onLightboxOpenChange(true);
  };

  const closeLightbox = (): void => {
    setLightboxOpen(false);
    onLightboxOpenChange(false);
  };

  const handleMoveTo = (from: number, to: number): void => {
    if (isBusy || isConflict || from === to) {
      return;
    }
    updatePages(moveArrayItem(pages, from, to));
  };

  const handleReorder = (nextPages: Array<MangaEditablePage>): void => {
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
    rawFiles: Array<File>,
    mode: { kind: 'append' } | { kind: 'replace'; pageId: string },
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
        message: formatAdminUploadError(error, fallback, CHAPTER_ERROR_OVERRIDES),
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
        url: string;
        blob: Blob;
        contentType: string;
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
          pages: plan.requestPages,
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
    invalidateWorkChapterCaches(queryClient, workId, chapter.id);
    toast.success(`画页已保存（共 ${updateResult.data.pageCount} 页）`);
    onForceClose();
  };

  const lightboxItems: Array<LightboxImageItem> = pages.map((page, index) => {
    const outNum = keptOutputNumbers[index];
    const orderTag =
      outNum !== null && outNum !== undefined ? `输出 #${outNum}` : '已剔除（不入库）';
    return {
      id: page.pageId,
      src: page.previewUrl,
      thumbnailSrc: page.kind === 'existing' ? page.thumbnailUrl : page.previewUrl,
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
          {chapter.status === PublishStatus.Published ? (
            <PublishedChapterNotice contentNoun="画页" />
          ) : null}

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

          <ChapterSubmitErrorBanner
            error={submitError}
            reloadLabel="重新加载最新画页"
            onReloadLatest={onReloadLatest}
          />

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
        index={lightboxIndex}
        items={lightboxItems}
        open={lightboxOpen}
        showVirtualThumbnails
        onIndexChange={setLightboxIndex}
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

  return (
    <ChapterEditDialogShell
      chapter={chapter}
      contentNoun="画页"
      dialogClassName="
        flex h-[90dvh] w-full flex-col
        sm:max-w-280
      "
      dialogTestId="manga-chapter-edit-dialog"
      discardConfirm={{
        title: '放弃未保存的画页修改？',
        description: '当前章节仍有未保存的调序、删页或新增图片，关闭后将丢失本次修改。',
        cancelLabel: '继续整理',
      }}
      errorFallbackMessage="加载章节画页失败，请稍后重试"
      errorTitle="无法加载画页列表"
      extractPreview={(data) => (data.contentType === ContentType.Manga ? data : null)}
      getPreviewVersion={(preview) => preview.productId}
      icon={<Images aria-hidden="true" className="size-4" strokeWidth={1.75} />}
      isBusy={isBusy}
      isOpen={isOpen}
      isOverlayOpen={isLightboxOpen}
      loadingBodyClassName="min-h-0 flex-1"
      renderEditor={({
        chapter: activeChapter,
        preview,
        formKey,
        dirtyFormKeyRef,
        onRequestClose,
        onForceClose,
        onReloadLatest,
      }) => (
        <MangaChapterEditForm
          chapter={activeChapter}
          dirtyFormKeyRef={dirtyFormKeyRef}
          isBusy={isBusy}
          keyPrefix={formKey}
          originalProductId={preview.productId}
          previewPages={preview.pages}
          workId={workId}
          onBusyChange={setIsBusy}
          onForceClose={onForceClose}
          onLightboxOpenChange={setIsLightboxOpen}
          onReloadLatest={onReloadLatest}
          onRequestClose={onRequestClose}
        />
      )}
      renderSkeleton={(showSkeleton) => <MangaEditorSkeleton showSkeleton={showSkeleton} />}
      saveButtonLabel="保存修改"
      titlePrefix="整理图片"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setIsLightboxOpen(false);
        }
        onOpenChange(nextOpen);
      }}
    />
  );
};
