import { Button, Input, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, ImagePlus, RotateCcw, Save, Sparkles } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';

import { SortableProvider } from '@/components/dnd/SortableProvider';
import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import { StatusBadge } from '@/components/StatusBadge';
import { formatAdminUploadError, uploadEngine } from '@/features/upload/engine';
import { moveArrayItem } from '@/lib/dnd';
import type { SortableId } from '@/lib/dnd';
import { formatByteSize } from '@/lib/format';
import { orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import type { StagingUnitFileDetail } from '@moelian/contracts/admin';
import { MANGA_ALLOWED_EXTS, UPLOAD_LIMITS } from '@moelian/contracts/common';
import { isUploadAbortError } from '@moelian/upload-engine/client';
import type {
  AppendStagingPagesProgress,
  AppendStagingPagesResult,
  UploadInputSource,
} from '@moelian/upload-engine/client';

import {
  CloudMangaPageCard,
  CloudMangaPageCardOverlay,
  formatOutputPageNumber,
  MIN_KEPT_PAGE_MESSAGE,
} from './CloudMangaPageCard';
import { useCloudGridColumns } from './manga-grid';
import {
  classifyStagingSaveError,
  invalidateStagingCaches,
  resolveActiveWorkbenchError,
} from './staging-helpers';
import type {
  ScopedWorkbenchError,
  StagingWorkbenchProps,
  WorkbenchSaveOptions,
} from './staging-helpers';
import { StagingWorkbenchAlert } from './StagingWorkbenchAlert';

const VIRTUAL_CARD_HEIGHT_ESTIMATE_PX = 276;
const VIRTUAL_GRID_GAP_PX = 10;
const VIRTUAL_ROW_OVERSCAN = 3;
const INITIAL_GRID_RECT = { width: 880, height: 560 };
const MANGA_APPEND_ACCEPT = MANGA_ALLOWED_EXTS.map((ext) => `.${ext}`).join(',');

const getMangaFileId = (file: StagingUnitFileDetail): SortableId => file.fileId;

const computeKeptOutputNumbers = (
  files: ReadonlyArray<StagingUnitFileDetail>,
): Array<number | null> => {
  let keptCounter = 0;
  return files.map((file) => {
    if (!file.kept) {
      return null;
    }
    keptCounter += 1;
    return keptCounter;
  });
};

const hasExternalFiles = (event: DragEvent<HTMLElement>): boolean =>
  [...event.dataTransfer.types].includes('Files');

const formatAppendProgressLabel = (progress: AppendStagingPagesProgress | null): string => {
  if (progress === null) {
    return '补页中…';
  }
  if (progress.phase === 'processing') {
    return `处理中 ${progress.percent}%`;
  }
  if (progress.phase === 'uploading') {
    return `上传中 ${progress.percent}%`;
  }
  return '核验中…';
};

const areMangaFilesEqual = (
  left: ReadonlyArray<StagingUnitFileDetail>,
  right: ReadonlyArray<StagingUnitFileDetail>,
): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || a.fileId !== b.fileId || a.kept !== b.kept) {
      return false;
    }
  }
  return true;
};

interface MangaWorkbenchDraft {
  readonly unitId: string;
  readonly baseVersion: number;
  readonly title: string;
  readonly files: ReadonlyArray<StagingUnitFileDetail>;
}

interface ScopedAppendedHighlight {
  readonly unitId: string;
  readonly fileIds: ReadonlySet<string>;
}

interface CloudMangaVirtualGridProps {
  readonly files: ReadonlyArray<StagingUnitFileDetail>;
  readonly keptOutputNumbers: ReadonlyArray<number | null>;
  readonly keptCount: number;
  readonly columns: number;
  readonly disabled: boolean;
  readonly activeDragIndex: number;
  readonly highlightedFileIds: ReadonlySet<string> | null;
  readonly scrollToEndToken: number;
  readonly onOpenLightbox: (index: number) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onToggleKept: (index: number) => void;
}

interface RenderedMangaCardEntry {
  readonly file: StagingUnitFileDetail;
  readonly index: number;
  readonly isOffscreenActive: boolean;
}

const CloudMangaVirtualGrid = ({
  files,
  keptOutputNumbers,
  keptCount,
  columns,
  disabled,
  activeDragIndex,
  highlightedFileIds,
  scrollToEndToken,
  onOpenLightbox,
  onMoveTo,
  onToggleKept,
}: CloudMangaVirtualGridProps) => {
  'use no memo';

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [measuredCardHeight, setMeasuredCardHeight] = useState(VIRTUAL_CARD_HEIGHT_ESTIMATE_PX);
  const [firstCardNode, setFirstCardNode] = useState<HTMLDivElement | null>(null);
  const rowCount = Math.ceil(files.length / columns);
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
    lastVirtualRow !== undefined ? Math.min(files.length, (lastVirtualRow.index + 1) * columns) : 0;
  const paddingTop = firstVirtualRow?.start ?? 0;
  const paddingBottom =
    lastVirtualRow !== undefined ? Math.max(0, virtualizer.getTotalSize() - lastVirtualRow.end) : 0;

  const renderedEntries: Array<RenderedMangaCardEntry> = [];
  const activeFile =
    activeDragIndex >= 0 && activeDragIndex < files.length ? files[activeDragIndex] : undefined;

  if (activeFile !== undefined && activeDragIndex < visibleStart) {
    renderedEntries.push({ file: activeFile, index: activeDragIndex, isOffscreenActive: true });
  }
  for (let index = visibleStart; index < visibleEnd; index += 1) {
    const file = files[index];
    if (file !== undefined) {
      renderedEntries.push({ file, index, isOffscreenActive: false });
    }
  }
  if (activeFile !== undefined && activeDragIndex >= visibleEnd) {
    renderedEntries.push({ file: activeFile, index: activeDragIndex, isOffscreenActive: true });
  }

  return (
    <div
      ref={scrollRef}
      className="studio-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4"
      data-testid="cloud-manga-virtual-list"
    >
      {/* 单父容器扁平 CSS Grid + paddingTop/Bottom 行窗口裁剪，确保跨行拖拽零跨父节点重排与零卸载重建。 */}
      <div
        className="grid w-full studio-content-reveal gap-2.5"
        data-testid="cloud-manga-flat-grid"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          paddingTop: `${paddingTop}px`,
          paddingBottom: `${paddingBottom}px`,
        }}
      >
        {renderedEntries.map(({ file, index, isOffscreenActive }) => (
          <CloudMangaPageCard
            key={file.fileId}
            disabled={disabled}
            file={file}
            index={index}
            isNewlyAppended={highlightedFileIds?.has(file.fileId) ?? false}
            isOffscreenActive={isOffscreenActive}
            keptCount={keptCount}
            keptOutputNumber={keptOutputNumbers[index] ?? null}
            measureRef={!isOffscreenActive && index === visibleStart ? setFirstCardNode : undefined}
            total={files.length}
            onMoveTo={onMoveTo}
            onOpenLightbox={onOpenLightbox}
            onToggleKept={onToggleKept}
          />
        ))}
      </div>
    </div>
  );
};

export const CloudMangaWorkbench = ({
  unit,
  columns: controlledColumns,
  onRequestRefresh,
  onDirtyChange,
  saveHandleRef,
}: StagingWorkbenchProps) => {
  const [draft, setDraft] = useState<MangaWorkbenchDraft | null>(null);
  const [submitError, setSubmitError] = useState<ScopedWorkbenchError | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAppending, setIsAppending] = useState(false);
  const [appendProgress, setAppendProgress] = useState<AppendStagingPagesProgress | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [appendedHighlight, setAppendedHighlight] = useState<ScopedAppendedHighlight | null>(null);
  const [scrollToEndToken, setScrollToEndToken] = useState(0);
  const [containerElement, setContainerElement] = useState<HTMLDivElement | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const appendInputRef = useRef<HTMLInputElement | null>(null);
  const appendSeqRef = useRef(0);
  const appendAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      appendSeqRef.current += 1;
      appendAbortRef.current?.abort();
    },
    [],
  );

  const measuredColumns = useCloudGridColumns(
    controlledColumns === undefined ? containerElement : null,
  );
  const columns = controlledColumns ?? measuredColumns;

  const activeDraft =
    draft !== null && draft.unitId === unit.id && draft.baseVersion === unit.version ? draft : null;
  const activeError = resolveActiveWorkbenchError(submitError, unit.id, unit.version);
  const highlightedFileIds =
    appendedHighlight !== null && appendedHighlight.unitId === unit.id
      ? appendedHighlight.fileIds
      : null;

  const effectiveTitle = activeDraft?.title ?? unit.title;
  const effectiveFiles = activeDraft?.files ?? unit.files;
  const titleDirty = effectiveTitle.trim() !== unit.title.trim();
  const filesDirty = !areMangaFilesEqual(effectiveFiles, unit.files);
  const isDirty = titleDirty || filesDirty;
  const isConflict = activeError?.kind === 'conflict' || activeError?.kind === 'expired';
  const isDisabled = isSaving || isRefreshing || isAppending || isConflict;

  let keptCount = 0;
  let keptTotalSize = 0;
  let totalFlaggedCount = 0;
  let flaggedKeptCount = 0;
  const keptOutputNumbers: Array<number | null> = [];

  for (const file of effectiveFiles) {
    if (file.kept) {
      keptCount += 1;
      keptTotalSize += file.size;
      keptOutputNumbers.push(keptCount);
    } else {
      keptOutputNumbers.push(null);
    }
    if (file.flaggedReason !== undefined && file.flaggedReason.length > 0) {
      totalFlaggedCount += 1;
      if (file.kept) {
        flaggedKeptCount += 1;
      }
    }
  }

  const updateDraft = (
    nextTitle: string,
    nextFiles: ReadonlyArray<StagingUnitFileDetail>,
  ): void => {
    setAppendedHighlight(null);
    setDraft({
      unitId: unit.id,
      baseVersion: unit.version,
      title: nextTitle,
      files: nextFiles,
    });
    if (activeError?.kind === 'error') {
      setSubmitError(null);
    }
    const nextDirty =
      nextTitle.trim() !== unit.title.trim() || !areMangaFilesEqual(nextFiles, unit.files);
    onDirtyChange?.({ unitId: unit.id, version: unit.version, dirty: nextDirty });
  };

  const handleMovePage = (from: number, to: number): void => {
    const moved = moveArrayItem(effectiveFiles, from, to);
    if (moved !== effectiveFiles) {
      updateDraft(effectiveTitle, moved);
    }
  };

  const handleToggleKept = (index: number): void => {
    const target = effectiveFiles[index];
    if (target === undefined) {
      return;
    }
    if (target.kept && keptCount <= 1) {
      toast.warning(MIN_KEPT_PAGE_MESSAGE);
      return;
    }
    const nextFiles = effectiveFiles.map((file, idx) =>
      idx === index ? { ...file, kept: !file.kept } : file,
    );
    updateDraft(effectiveTitle, nextFiles);
  };

  const handleToggleAllFlagged = (): void => {
    if (totalFlaggedCount === 0) {
      return;
    }
    if (flaggedKeptCount > 0) {
      const deselected = effectiveFiles.map((file) =>
        file.flaggedReason !== undefined && file.flaggedReason.length > 0
          ? { ...file, kept: false }
          : file,
      );
      if (deselected.every((file) => !file.kept)) {
        const guarded = deselected.map((file, index) =>
          index === 0 ? { ...file, kept: true } : file,
        );
        updateDraft(effectiveTitle, guarded);
        toast.warning(MIN_KEPT_PAGE_MESSAGE);
        return;
      }
      updateDraft(effectiveTitle, deselected);
      return;
    }
    const restored = effectiveFiles.map((file) =>
      file.flaggedReason !== undefined && file.flaggedReason.length > 0
        ? { ...file, kept: true }
        : file,
    );
    updateDraft(effectiveTitle, restored);
  };

  const handleReset = (): void => {
    setDraft(null);
    setAppendedHighlight(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: unit.version, dirty: false });
  };

  const handleRefreshLatest = async (): Promise<void> => {
    setIsRefreshing(true);
    const { error } = await safe(onRequestRefresh());
    setIsRefreshing(false);
    if (error !== null) {
      toast.danger(formatAdminUploadError(error, '刷新暂存单元失败，请稍后重试'));
      return;
    }
    setDraft(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: unit.version, dirty: false });
  };

  const handleSave = async (
    options?: WorkbenchSaveOptions & { readonly allowWhileAppending?: boolean },
  ): Promise<number | null> => {
    if (
      isSaving ||
      isRefreshing ||
      isConflict ||
      (isAppending && options?.allowWhileAppending !== true)
    ) {
      return null;
    }
    if (!isDirty) {
      return unit.version;
    }
    const trimmedTitle = effectiveTitle.trim();
    if (trimmedTitle.length === 0) {
      setSubmitError({
        unitId: unit.id,
        baseVersion: unit.version,
        error: { kind: 'error', message: '章节标题不能为空', isSessionInvalidated: false },
      });
      return null;
    }
    if (keptCount < 1) {
      setSubmitError({
        unitId: unit.id,
        baseVersion: unit.version,
        error: { kind: 'error', message: MIN_KEPT_PAGE_MESSAGE, isSessionInvalidated: false },
      });
      return null;
    }

    setSubmitError(null);
    setIsSaving(true);
    const { data, error } = await safe(
      orpcClient.admin.stagingUnits.update({
        params: { id: unit.id },
        body: {
          version: unit.version,
          title: titleDirty ? trimmedTitle : undefined,
          files: filesDirty
            ? effectiveFiles.map(({ fileId, kept }) => ({ fileId, kept }))
            : undefined,
        },
      }),
    );
    setIsSaving(false);

    if (error !== null) {
      const classified = classifyStagingSaveError(error, '保存理图修改失败，请稍后重试');
      if (classified.isSessionInvalidated) {
        return null;
      }
      setSubmitError({ unitId: unit.id, baseVersion: unit.version, error: classified });
      if (classified.kind === 'expired') {
        invalidateStagingCaches(queryClient, unit.workId);
      }
      return null;
    }

    setDraft(null);
    setSubmitError(null);
    onDirtyChange?.({ unitId: unit.id, version: data.version, dirty: false });
    if (options?.deferInvalidate !== true) {
      invalidateStagingCaches(queryClient, unit.workId);
    }
    if (options?.silentToast !== true) {
      toast.success(filesDirty ? `已保存理图修改（保留 ${keptCount} 页）` : '已保存章节标题修改');
    }
    return data.version;
  };

  useImperativeHandle(saveHandleRef, () => ({
    save: handleSave,
  }));

  const settleAppendPages = async (
    seq: number,
    pending: Promise<AppendStagingPagesResult>,
    savedDraftBeforeAppend: { value: boolean },
  ): Promise<void> => {
    const { data, error } = await safe(pending);
    if (seq !== appendSeqRef.current) {
      return;
    }
    setIsAppending(false);
    setAppendProgress(null);

    if (error !== null) {
      if (savedDraftBeforeAppend.value) {
        invalidateStagingCaches(queryClient, unit.workId);
      }
      if (isUploadAbortError(error)) {
        return;
      }
      const classified = classifyStagingSaveError(error, '补页上传失败，请稍后重试');
      if (classified.isSessionInvalidated) {
        return;
      }
      if (classified.kind === 'conflict' || classified.kind === 'expired') {
        setSubmitError({ unitId: unit.id, baseVersion: unit.version, error: classified });
        if (classified.kind === 'expired') {
          invalidateStagingCaches(queryClient, unit.workId);
        }
        return;
      }
      toast.danger(classified.message);
      return;
    }

    setAppendedHighlight({
      unitId: unit.id,
      fileIds: new Set(data.appendedFileIds),
    });
    setScrollToEndToken((prev) => prev + 1);
    invalidateStagingCaches(queryClient, unit.workId);
    toast.success(
      data.flaggedCount > 0
        ? `已补入 ${data.appendedCount} 页图片（其中 ${data.flaggedCount} 页标记为疑似尾页）`
        : `已补入 ${data.appendedCount} 页图片`,
    );
  };

  const runAppendPages = (source: UploadInputSource): void => {
    if (isDisabled) {
      return;
    }
    const seq = appendSeqRef.current + 1;
    appendSeqRef.current = seq;
    appendAbortRef.current?.abort();
    const controller = new AbortController();
    appendAbortRef.current = controller;

    setSubmitError(null);
    setIsAppending(true);
    setAppendProgress(null);

    const savedDraftBeforeAppend = { value: false };
    // 必须在首个 await 前同步调用，确保拖放事件的 DataTransfer 完整捕获。
    const pending = uploadEngine.appendStagingPages(unit.id, source, {
      version: unit.version,
      existingFileCount: effectiveFiles.length,
      beforePresign: isDirty
        ? async () => {
            const nextVersion = await handleSave({
              silentToast: true,
              deferInvalidate: true,
              allowWhileAppending: true,
            });
            if (nextVersion !== null) {
              savedDraftBeforeAppend.value = true;
            }
            return nextVersion;
          }
        : undefined,
      onProgress: (progress) => {
        if (seq === appendSeqRef.current) {
          setAppendProgress(progress);
        }
      },
      signal: controller.signal,
    });

    void settleAppendPages(seq, pending, savedDraftBeforeAppend);
  };

  const handleAppendInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (files.length === 0 || isDisabled) {
      return;
    }
    runAppendPages(files);
  };

  const handleCanvasDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = isDisabled ? 'none' : 'copy';
    if (!isDisabled) {
      setIsDraggingFiles(true);
    }
  };

  const handleCanvasDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDraggingFiles(false);
  };

  const handleCanvasDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (!hasExternalFiles(event)) {
      return;
    }
    event.preventDefault();
    setIsDraggingFiles(false);
    if (isDisabled) {
      return;
    }
    runAppendPages(event.nativeEvent);
  };

  const lightboxItems: ReadonlyArray<LightboxImageItem> =
    lightboxIndex !== null
      ? effectiveFiles.map((file, idx) => {
          const outputNum = keptOutputNumbers[idx] ?? null;
          const outputTag = outputNum !== null ? formatOutputPageNumber(outputNum) : '不入库';
          const flagSuffix =
            file.flaggedReason !== undefined && file.flaggedReason.length > 0
              ? ` · ${file.flaggedReason}`
              : '';
          return {
            id: file.fileId,
            src: file.previewUrl ?? '',
            alt: `第 ${idx + 1} 页 ${file.originalName}`,
            title: `${outputTag} · ${file.originalName}`,
            subtitle: `${formatByteSize(file.size)}${flagSuffix}`,
          };
        })
      : [];

  return (
    <div
      ref={setContainerElement}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-columns={columns}
      data-testid="cloud-manga-workbench"
    >
      <div
        className="
          flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator/80
          bg-surface-secondary/30 px-5 py-3
        "
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div
            className="
              flex min-w-52 flex-1 items-center gap-2
              sm:max-w-96
            "
          >
            <label
              className="shrink-0 text-xs font-medium text-muted"
              htmlFor={`staging-manga-title-${unit.id}`}
            >
              章节名
            </label>
            <Input
              aria-label="漫画暂存章节标题"
              className="h-8 min-w-0 flex-1 text-sm"
              disabled={isDisabled}
              id={`staging-manga-title-${unit.id}`}
              maxLength={UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH}
              value={effectiveTitle}
              variant="secondary"
              onChange={(event) => updateDraft(event.target.value, effectiveFiles)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
            <StatusBadge tone={isDirty ? 'warning' : 'neutral'}>
              保留 {keptCount} / {effectiveFiles.length} 页
            </StatusBadge>
            <span>{formatByteSize(keptTotalSize)}</span>
            {isDirty ? <span className="font-medium text-warning">有未保存修改</span> : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={appendInputRef}
            accept={MANGA_APPEND_ACCEPT}
            aria-label="选择补页图片"
            className="hidden"
            data-testid="manga-append-input"
            multiple
            type="file"
            onChange={handleAppendInputChange}
          />
          <Button
            isDisabled={isDisabled}
            isPending={isAppending}
            size="sm"
            type="button"
            variant="secondary"
            onPress={() => appendInputRef.current?.click()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span className="tabular-nums">{formatAppendProgressLabel(appendProgress)}</span>
                </>
              ) : (
                <>
                  <ImagePlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>补页</span>
                </>
              )
            }
          </Button>
          <Button
            isDisabled={!isDirty || isDisabled}
            size="sm"
            type="button"
            variant="tertiary"
            onPress={handleReset}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            还原
          </Button>
          <Button
            isDisabled={!isDirty || isDisabled}
            isPending={isSaving}
            size="sm"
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
                <>
                  <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>保存修改</span>
                </>
              )
            }
          </Button>
        </div>
      </div>

      {totalFlaggedCount > 0 ? (
        <div
          className="
            flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/30
            bg-warning-soft/55 px-5 py-2 text-xs
          "
          data-testid="manga-flagged-banner"
        >
          <div className="flex items-center gap-2 text-warning-soft-foreground">
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-warning"
              strokeWidth={1.75}
            />
            <span className="tabular-nums">
              检测到 {totalFlaggedCount} 页疑似汉化组尾页或招募页（当前仍保留 {flaggedKeptCount}{' '}
              页）
            </span>
          </div>
          <Button
            isDisabled={isDisabled}
            size="sm"
            type="button"
            variant="secondary"
            onPress={handleToggleAllFlagged}
          >
            <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            {flaggedKeptCount > 0 ? '一键反选全部疑似尾页' : '恢复全部疑似尾页'}
          </Button>
        </div>
      ) : null}

      {activeError !== null ? (
        <div className="shrink-0 border-b border-separator/80 bg-surface px-5 py-3">
          <StagingWorkbenchAlert
            error={activeError}
            isRefreshing={isRefreshing}
            onRefresh={() => void handleRefreshLatest()}
          />
        </div>
      ) : null}

      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
        data-testid="manga-append-dropzone"
        onDragLeave={handleCanvasDragLeave}
        onDragOver={handleCanvasDragOver}
        onDrop={handleCanvasDrop}
      >
        <SortableProvider
          disabled={isDisabled}
          dragSurface="card"
          getItemId={getMangaFileId}
          items={effectiveFiles}
          renderOverlay={(file, index, displayFiles) => (
            <CloudMangaPageCardOverlay
              file={file}
              index={index}
              keptOutputNumber={computeKeptOutputNumbers(displayFiles)[index] ?? null}
            />
          )}
          onCommit={(nextFiles) => {
            if (!isDisabled) {
              updateDraft(effectiveTitle, nextFiles);
            }
          }}
        >
          {({ items: displayFiles, activeIndex }) => {
            const displayKeptOutputNumbers =
              displayFiles === effectiveFiles
                ? keptOutputNumbers
                : computeKeptOutputNumbers(displayFiles);

            return (
              <CloudMangaVirtualGrid
                activeDragIndex={activeIndex}
                columns={columns}
                disabled={isDisabled}
                files={displayFiles}
                highlightedFileIds={highlightedFileIds}
                keptCount={keptCount}
                keptOutputNumbers={displayKeptOutputNumbers}
                scrollToEndToken={scrollToEndToken}
                onMoveTo={handleMovePage}
                onOpenLightbox={setLightboxIndex}
                onToggleKept={handleToggleKept}
              />
            );
          }}
        </SortableProvider>

        {isDraggingFiles ? (
          <div
            className="
              pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center
              gap-2 rounded-2xl border-2 border-dashed border-accent bg-surface/90 p-6 text-center
              backdrop-blur-xs
            "
            data-testid="manga-append-drop-overlay"
          >
            <div
              className="
                flex size-11 items-center justify-center rounded-xl bg-accent-soft
                text-accent-soft-foreground
              "
            >
              <ImagePlus aria-hidden="true" className="size-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm font-semibold text-foreground">松手将图片补入当前章节</p>
            <p className="text-xs text-muted">
              支持 JPG / PNG / WebP / BMP / AVIF，补入后排在末尾并支持拖拽调序
            </p>
          </div>
        ) : null}
      </div>

      <Lightbox
        index={lightboxIndex ?? 0}
        items={lightboxItems}
        open={lightboxIndex !== null}
        showVirtualThumbnails
        onIndexChange={setLightboxIndex}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setLightboxIndex(null);
          }
        }}
      />
    </div>
  );
};
