import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { Button, Input, Tooltip } from '@heroui/react';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Eye,
  GripVertical,
  ImageOff,
  RefreshCw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';
import { StatusBadge } from '@/components/StatusBadge';
import { TruncatedText } from '@/components/TruncatedText';
import { resolveSortableMove } from '@/lib/dnd';
import { cn } from '@/lib/tv';
import { ContentType } from '@moelian/contracts/common';

import { uploadFileName } from './kernel/drop';
import { MANGA_IMAGE_ACCEPT } from './kernel/import';
import type { PreparedImportChapter, ProcessedImportFile, UploadFileStatus } from './types';
import { resolveChapterOutputFiles } from './upload-runner';

export interface MangaWorkbenchGridProps {
  readonly chapter: PreparedImportChapter;
  readonly fileStates: Readonly<Record<string, UploadFileStatus>>;
  readonly isWorkbench: boolean;
  readonly isOrderLocked: boolean;
  readonly canMutateFiles: boolean;
  readonly onReorderPages: (from: number, to: number) => void;
  readonly onRemovePage: (pageIndex: number) => void;
  readonly onReplacePage: (pageIndex: number, file: File, originalUpload: boolean) => void;
  readonly onRetryProcessing: (sourceName: string) => void;
  readonly onRetryUpload: (pageIndex: number) => void;
}

const VIRTUAL_ROW_ESTIMATE_PX = 252;
const VIRTUAL_ROW_OVERSCAN = 3;
const INITIAL_GRID_RECT = { width: 640, height: 520 };

const resolveColumnCount = (width: number, isWorkbench: boolean): number => {
  if (!isWorkbench) {
    return 2;
  }
  if (width >= 1060) {
    return 6;
  }
  if (width >= 820) {
    return 5;
  }
  return 4;
};

const formatSavingsLabel = (file: ProcessedImportFile): string => {
  if (file.original === true) {
    return '原图';
  }
  if (file.originalSize !== undefined && file.originalSize > 0 && file.size < file.originalSize) {
    const saved = Math.round(((file.originalSize - file.size) / file.originalSize) * 100);
    return `WebP -${saved}%`;
  }
  return 'WebP';
};

interface MangaPageCardProps {
  readonly file: ProcessedImportFile;
  readonly outputName: string;
  readonly fileStatus?: UploadFileStatus;
  readonly index: number;
  readonly total: number;
  readonly isOrderLocked: boolean;
  readonly canMutateFiles: boolean;
  readonly onOpenLightbox: (index: number) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onRemove: (index: number) => void;
  readonly onReplace: (index: number, file: File, originalUpload: boolean) => void;
  readonly onRetryProcessing: (sourceName: string) => void;
  readonly onRetryUpload: (index: number) => void;
}

const MangaPageCard = ({
  file,
  outputName,
  fileStatus,
  index,
  total,
  isOrderLocked,
  canMutateFiles,
  onOpenLightbox,
  onMoveTo,
  onRemove,
  onReplace,
  onRetryProcessing,
  onRetryUpload,
}: MangaPageCardProps) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: file.sourceName,
    index,
    disabled: isOrderLocked,
  });

  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDraft, setJumpDraft] = useState(String(index + 1));
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const originalInputRef = useRef<HTMLInputElement | null>(null);

  const previewUrl = file.previewUrl ?? null;
  const hasError =
    (file.error !== undefined && file.error.length > 0) || fileStatus?.state === 'Failed';
  const errorText = file.error ?? fileStatus?.error ?? '';

  const handleReplaceInput = (
    event: ChangeEvent<HTMLInputElement>,
    originalUpload: boolean,
  ): void => {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (picked !== undefined) {
      onReplace(index, picked, originalUpload);
    }
  };

  const commitJump = (): void => {
    const parsed = Number.parseInt(jumpDraft, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= total && parsed - 1 !== index) {
      onMoveTo(index, parsed - 1);
    }
    setJumpOpen(false);
  };

  return (
    // 锁定态不挂载可拖拽 ref，避免 @dnd-kit 在无把手时将整卡标为 aria-disabled 阻塞预览。
    <div
      ref={isOrderLocked ? undefined : ref}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border bg-surface transition-shadow',
        isDragging
          ? 'z-10 border-accent shadow-lg ring-2 ring-accent/35'
          : hasError
            ? 'border-danger/50 bg-danger/5'
            : 'border-border/80',
      )}
      data-page-index={index + 1}
      data-testid={`manga-page-card-${index + 1}`}
    >
      <div className="relative aspect-3/4 w-full overflow-hidden bg-surface-secondary">
        <button
          aria-label={`预览第 ${index + 1} 页`}
          className="
            group relative block size-full
            focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
          "
          type="button"
          onClick={() => onOpenLightbox(index)}
        >
          {previewUrl !== null ? (
            <img
              alt={`第 ${index + 1} 页 ${uploadFileName(file.sourceName)}`}
              className="size-full object-cover"
              decoding="async"
              draggable={false}
              loading="lazy"
              src={previewUrl}
            />
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-1 text-muted">
              <ImageOff aria-hidden="true" className="size-5 opacity-70" />
              <span className="text-2xs">已释放缓存</span>
            </div>
          )}
          <span
            className="
              pointer-events-none absolute inset-0 flex items-center justify-center bg-scrim/0
              opacity-0 transition-opacity
              group-hover:bg-scrim/25 group-hover:opacity-100
            "
          >
            <Eye aria-hidden="true" className="size-5 text-on-scrim" strokeWidth={1.75} />
          </span>
        </button>

        <span
          className="
            pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-scrim/70 px-1.5 py-0.5
            text-2xs font-medium text-on-scrim tabular-nums
          "
        >
          #{index + 1}
        </span>

        {!isOrderLocked ? (
          <button
            ref={handleRef}
            aria-label={`拖拽调整第 ${index + 1} 页顺序`}
            className="
              absolute top-1.5 right-1.5 inline-flex size-6 cursor-grab items-center justify-center
              rounded-md bg-scrim/60 text-on-scrim/90
              hover:bg-scrim/80
              active:cursor-grabbing
            "
            type="button"
          >
            <GripVertical aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}

        <span
          className="
            pointer-events-none absolute right-1.5 bottom-1.5 rounded-md bg-scrim/65 px-1.5 py-0.5
            text-2xs text-on-scrim/95 tabular-nums
          "
        >
          {formatSavingsLabel(file)}
        </span>
      </div>

      <div className="flex flex-col gap-1.5 p-2">
        <div className="flex items-center justify-between gap-1 text-2xs">
          <Tooltip delay={180}>
            <Tooltip.Trigger
              className="block min-w-0 truncate font-medium text-foreground tabular-nums"
              role="presentation"
              tabIndex={-1}
            >
              {outputName}
            </Tooltip.Trigger>
            <Tooltip.Content showArrow>
              <Tooltip.Arrow />
              <p className="max-w-64 text-xs wrap-break-word">{uploadFileName(file.sourceName)}</p>
            </Tooltip.Content>
          </Tooltip>
          {fileStatus?.state === 'Uploaded' ? (
            <StatusBadge tone="success">已传</StatusBadge>
          ) : fileStatus?.state === 'Uploading' ? (
            <span className="text-accent tabular-nums">{fileStatus.progress ?? 0}%</span>
          ) : fileStatus?.state === 'Failed' ? (
            <StatusBadge tone="danger">失败</StatusBadge>
          ) : null}
        </div>

        {hasError ? (
          <TruncatedText lines={2} text={errorText}>
            <p className="line-clamp-2 text-2xs/snug text-danger">
              <AlertTriangle aria-hidden="true" className="mr-1 inline size-3" />
              {errorText}
            </p>
          </TruncatedText>
        ) : null}

        {jumpOpen && !isOrderLocked ? (
          <div className="flex items-center gap-1">
            <Input
              aria-label={`将第 ${index + 1} 页移至页码`}
              className="h-6 min-w-0 flex-1 text-xs tabular-nums"
              max={total}
              min={1}
              type="number"
              value={jumpDraft}
              variant="secondary"
              onChange={(event) => setJumpDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitJump();
                } else if (event.key === 'Escape') {
                  setJumpOpen(false);
                }
              }}
            />
            <Button size="sm" type="button" variant="primary" onPress={commitJump}>
              移至
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="flex items-center gap-0.5">
              {!isOrderLocked ? (
                <>
                  <button
                    aria-label={`前移第 ${index + 1} 页`}
                    className="
                      inline-flex size-6 items-center justify-center rounded-md text-muted
                      transition-colors
                      hover:bg-surface-secondary hover:text-foreground
                      disabled:opacity-35
                    "
                    disabled={index === 0}
                    type="button"
                    onClick={() => onMoveTo(index, index - 1)}
                  >
                    <ArrowLeft aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    aria-label={`后移第 ${index + 1} 页`}
                    className="
                      inline-flex size-6 items-center justify-center rounded-md text-muted
                      transition-colors
                      hover:bg-surface-secondary hover:text-foreground
                      disabled:opacity-35
                    "
                    disabled={index >= total - 1}
                    type="button"
                    onClick={() => onMoveTo(index, index + 1)}
                  >
                    <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  </button>
                  {total > 2 ? (
                    <button
                      aria-label={`将第 ${index + 1} 页跳转到指定页序`}
                      className="
                        rounded-md px-1.5 py-0.5 text-2xs text-muted transition-colors
                        hover:bg-surface-secondary hover:text-foreground
                      "
                      type="button"
                      onClick={() => {
                        setJumpDraft(String(index + 1));
                        setJumpOpen(true);
                      }}
                    >
                      移至
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>

            <div className="flex items-center gap-0.5">
              {canMutateFiles && file.error !== undefined && file.error.length > 0 ? (
                <button
                  aria-label={`重试转换第 ${index + 1} 页`}
                  className="
                    inline-flex size-6 items-center justify-center rounded-md text-accent
                    transition-colors
                    hover:bg-accent-soft
                  "
                  title="重试转换"
                  type="button"
                  onClick={() => onRetryProcessing(file.sourceName)}
                >
                  <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </button>
              ) : null}

              {canMutateFiles && fileStatus?.state === 'Failed' ? (
                <button
                  aria-label={`重试上传第 ${index + 1} 页`}
                  className="
                    inline-flex size-6 items-center justify-center rounded-md text-accent
                    transition-colors
                    hover:bg-accent-soft
                  "
                  title="重试上传"
                  type="button"
                  onClick={() => onRetryUpload(index)}
                >
                  <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </button>
              ) : null}

              {canMutateFiles ? (
                <>
                  <input
                    ref={replaceInputRef}
                    accept={MANGA_IMAGE_ACCEPT}
                    aria-label={`替换第 ${index + 1} 页图片`}
                    className="hidden"
                    type="file"
                    onChange={(event) => handleReplaceInput(event, false)}
                  />
                  <button
                    aria-label={`替换第 ${index + 1} 页`}
                    className="
                      inline-flex size-6 items-center justify-center rounded-md text-muted
                      transition-colors
                      hover:bg-surface-secondary hover:text-foreground
                    "
                    title="替换图片"
                    type="button"
                    onClick={() => replaceInputRef.current?.click()}
                  >
                    <RefreshCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  </button>
                </>
              ) : null}

              {canMutateFiles && hasError ? (
                <>
                  <input
                    ref={originalInputRef}
                    accept={MANGA_IMAGE_ACCEPT}
                    aria-label={`以原图替换第 ${index + 1} 页`}
                    className="hidden"
                    type="file"
                    onChange={(event) => handleReplaceInput(event, true)}
                  />
                  <button
                    className="
                      rounded-md px-1 py-0.5 text-2xs font-medium text-accent
                      hover:bg-accent-soft
                    "
                    type="button"
                    onClick={() => originalInputRef.current?.click()}
                  >
                    原图
                  </button>
                </>
              ) : null}

              {!isOrderLocked ? (
                <button
                  aria-label={`删除第 ${index + 1} 页`}
                  className="
                    inline-flex size-6 items-center justify-center rounded-md text-muted
                    transition-colors
                    hover:bg-danger/10 hover:text-danger
                  "
                  title="删除此页"
                  type="button"
                  onClick={() => onRemove(index)}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface VirtualRowsProps {
  readonly chapterClientId: string;
  readonly files: ReadonlyArray<ProcessedImportFile>;
  readonly outputNames: ReadonlyArray<string>;
  readonly fileStates: Readonly<Record<string, UploadFileStatus>>;
  readonly columns: number;
  readonly isOrderLocked: boolean;
  readonly canMutateFiles: boolean;
  readonly onOpenLightbox: (index: number) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onRemove: (index: number) => void;
  readonly onReplace: (index: number, file: File, originalUpload: boolean) => void;
  readonly onRetryProcessing: (sourceName: string) => void;
  readonly onRetryUpload: (index: number) => void;
}

const MangaVirtualRows = ({
  chapterClientId,
  files,
  outputNames,
  fileStates,
  columns,
  isOrderLocked,
  canMutateFiles,
  onOpenLightbox,
  onMoveTo,
  onRemove,
  onReplace,
  onRetryProcessing,
  onRetryUpload,
}: VirtualRowsProps) => {
  'use no memo';

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rowCount = Math.ceil(files.length / columns);

  // oxlint-disable-next-line react/incompatible-library -- 独立叶组件已声明 'use no memo' 隔离 TanStack Virtual 可变实例
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => VIRTUAL_ROW_ESTIMATE_PX,
    overscan: VIRTUAL_ROW_OVERSCAN,
    initialRect: INITIAL_GRID_RECT,
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => {
        if (rect.width > 0 || rect.height > 0) {
          cb(rect);
        }
      }),
  });

  return (
    <div
      ref={scrollRef}
      className="max-h-135 overflow-y-auto pr-1"
      data-testid="manga-workbench-virtual-list"
    >
      <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const rowStart = virtualRow.index * columns;
          const rowFiles = files.slice(rowStart, rowStart + columns);
          return (
            <div
              key={virtualRow.key}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 grid w-full gap-2.5 pb-2.5"
              data-index={virtualRow.index}
              style={{
                transform: `translateY(${virtualRow.start}px)`,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {rowFiles.map((file, colIndex) => {
                const absoluteIndex = rowStart + colIndex;
                const outputName = outputNames[absoluteIndex] ?? file.sourceName;
                const fileStatus = fileStates[`${chapterClientId}:${outputName}`];
                return (
                  <MangaPageCard
                    key={file.sourceName}
                    canMutateFiles={canMutateFiles}
                    file={file}
                    fileStatus={fileStatus}
                    index={absoluteIndex}
                    isOrderLocked={isOrderLocked}
                    outputName={outputName}
                    total={files.length}
                    onMoveTo={onMoveTo}
                    onOpenLightbox={onOpenLightbox}
                    onRemove={onRemove}
                    onReplace={onReplace}
                    onRetryProcessing={onRetryProcessing}
                    onRetryUpload={onRetryUpload}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const MangaWorkbenchGrid = ({
  chapter,
  fileStates,
  isWorkbench,
  isOrderLocked,
  canMutateFiles,
  onReorderPages,
  onRemovePage,
  onReplacePage,
  onRetryProcessing,
  onRetryUpload,
}: MangaWorkbenchGridProps) => {
  const [containerElement, setContainerElement] = useState<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(isWorkbench ? 960 : 560);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useEffect(() => {
    if (containerElement === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined && width > 0) {
        setContainerWidth(Math.floor(width));
      }
    });
    observer.observe(containerElement);
    return () => {
      observer.disconnect();
    };
  }, [containerElement]);

  const columns = resolveColumnCount(containerWidth, isWorkbench);
  const resolvedFiles = resolveChapterOutputFiles(chapter, ContentType.Manga);
  const outputNames = resolvedFiles.map((file) => file.name);

  const lightboxItems: ReadonlyArray<LightboxImageItem> =
    lightboxIndex !== null
      ? chapter.files.map((file, idx) => ({
          id: file.sourceName,
          src: file.previewUrl ?? '',
          alt: `第 ${idx + 1} 页`,
          title: `#${idx + 1} · ${outputNames[idx] ?? file.sourceName}`,
          subtitle: `${uploadFileName(file.sourceName)} · ${formatSavingsLabel(file)}`,
        }))
      : [];

  return (
    <div ref={setContainerElement} className="w-full min-w-0" data-columns={columns}>
      <DragDropProvider
        onDragEnd={(event) => {
          if (isOrderLocked) {
            return;
          }
          const moved = resolveSortableMove(event);
          if (moved !== null) {
            onReorderPages(moved.from, moved.to);
          }
        }}
      >
        <MangaVirtualRows
          canMutateFiles={canMutateFiles}
          chapterClientId={chapter.clientId}
          columns={columns}
          fileStates={fileStates}
          files={chapter.files}
          isOrderLocked={isOrderLocked}
          outputNames={outputNames}
          onMoveTo={onReorderPages}
          onOpenLightbox={setLightboxIndex}
          onRemove={onRemovePage}
          onReplace={onReplacePage}
          onRetryProcessing={onRetryProcessing}
          onRetryUpload={onRetryUpload}
        />
      </DragDropProvider>

      <Lightbox
        index={lightboxIndex ?? 0}
        items={lightboxItems}
        open={lightboxIndex !== null}
        showVirtualThumbnails
        onIndexChange={(nextIndex) => setLightboxIndex(nextIndex)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setLightboxIndex(null);
          }
        }}
      />
    </div>
  );
};
