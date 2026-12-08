import { Button, Input, Skeleton, Tooltip } from '@heroui/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  GripVertical,
  ImageOff,
  RotateCcw,
} from 'lucide-react';
import { useState } from 'react';

import { SORTABLE_DRAG_SURFACE_ATTR, useSortableItem } from '@/components/dnd/SortableProvider';
import { TruncatedText } from '@/components/TruncatedText';
import { formatByteSize } from '@/lib/format';
import { cn } from '@/lib/tv';
import type { StagingUnitFileDetail } from '@moelian/contracts/admin';

const PAGE_NUMBER_PAD_LENGTH = 3;
export const MIN_KEPT_PAGE_MESSAGE = '章节至少须保留 1 页有效图片';

export const formatOutputPageNumber = (pageNumber: number): string =>
  `#${String(pageNumber).padStart(PAGE_NUMBER_PAD_LENGTH, '0')}`;

export interface CloudMangaPageCardProps {
  readonly file: StagingUnitFileDetail;
  readonly index: number;
  readonly total: number;
  readonly keptOutputNumber: number | null;
  readonly keptCount: number;
  readonly disabled: boolean;
  readonly isNewlyAppended?: boolean;
  readonly isOffscreenActive?: boolean;
  readonly measureRef?: (element: HTMLDivElement | null) => void;
  readonly onOpenLightbox: (index: number) => void;
  readonly onMoveTo: (from: number, to: number) => void;
  readonly onToggleKept: (index: number) => void;
}

export interface CloudMangaPageCardOverlayProps {
  readonly file: StagingUnitFileDetail;
  readonly index: number;
  readonly keptOutputNumber: number | null;
}

export const CloudMangaPageCardOverlay = ({
  file,
  index,
  keptOutputNumber,
}: CloudMangaPageCardOverlayProps) => {
  const isFlagged = file.flaggedReason !== undefined && file.flaggedReason.length > 0;
  const dimensionText =
    file.width !== undefined && file.height !== undefined ? `${file.width}×${file.height}` : null;

  return (
    <div
      className={cn(
        `
          pointer-events-none flex w-full flex-col overflow-hidden rounded-xl border border-accent
          bg-surface shadow-2xl ring-2 ring-accent/35 select-none
        `,
        !file.kept ? 'opacity-80' : null,
      )}
      data-testid="cloud-manga-drag-overlay"
    >
      <div className="relative aspect-3/4 w-full overflow-hidden bg-surface-secondary">
        {file.previewUrl !== null ? (
          <img
            alt={`拖拽中第 ${index + 1} 页 ${file.originalName}`}
            className={cn('size-full object-cover', !file.kept ? 'opacity-45 grayscale' : null)}
            decoding="async"
            draggable={false}
            src={file.previewUrl}
          />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-1 text-muted">
            <ImageOff aria-hidden="true" className="size-5 opacity-70" strokeWidth={1.5} />
            <span className="text-2xs">暂无预览</span>
          </span>
        )}

        <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
          <span
            className={cn(
              'rounded-md px-1.5 py-0.5 text-2xs font-medium tabular-nums',
              keptOutputNumber !== null
                ? 'bg-accent text-accent-foreground shadow-xs'
                : 'bg-surface/90 text-muted ring-1 ring-border/80',
            )}
          >
            {keptOutputNumber !== null ? formatOutputPageNumber(keptOutputNumber) : '不入库'}
          </span>
        </div>

        <span
          className="
            absolute top-1.5 right-1.5 inline-flex size-7 items-center justify-center rounded-md
            bg-accent text-accent-foreground shadow-xs
          "
        >
          <GripVertical aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </span>

        {isFlagged ? (
          <div className="absolute inset-x-1.5 bottom-1.5 flex justify-end">
            <span
              className="
                inline-flex items-center gap-1 rounded-md bg-warning px-1.5 py-0.5 text-2xs
                font-medium text-warning-foreground shadow-xs
              "
            >
              <AlertTriangle aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
              <span>疑似尾页</span>
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 p-2">
        <p className="truncate text-xs font-medium text-foreground">{file.originalName}</p>
        <p className="truncate text-2xs text-muted tabular-nums">
          {dimensionText !== null ? `${dimensionText} · ` : ''}
          {formatByteSize(file.size)}
        </p>
      </div>
    </div>
  );
};

export const CloudMangaPageCard = ({
  file,
  index,
  total,
  keptOutputNumber,
  keptCount,
  disabled,
  isNewlyAppended = false,
  isOffscreenActive = false,
  measureRef,
  onOpenLightbox,
  onMoveTo,
  onToggleKept,
}: CloudMangaPageCardProps) => {
  const { ref, handleRef, isDragging, isDragSource, isDropping } = useSortableItem({
    id: file.fileId,
    index,
    disabled,
  });

  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDraft, setJumpDraft] = useState(String(index + 1));

  const isFlagged = file.flaggedReason !== undefined && file.flaggedReason.length > 0;
  const isLastKeptPage = file.kept && keptCount <= 1;
  const previewSrc =
    file.previewUrl !== null && failedSrc !== file.previewUrl ? file.previewUrl : null;
  const isImageLoaded = previewSrc !== null && loadedSrc === previewSrc;
  const dimensionText =
    file.width !== undefined && file.height !== undefined ? `${file.width}×${file.height}` : null;

  const commitJump = (): void => {
    const parsed = Number.parseInt(jumpDraft, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= total && parsed - 1 !== index) {
      onMoveTo(index, parsed - 1);
    }
    setJumpOpen(false);
  };

  const handleCardRef = (node: HTMLDivElement | null): void => {
    ref(node);
    measureRef?.(node);
  };

  return (
    <div
      ref={handleCardRef}
      aria-hidden={isOffscreenActive ? 'true' : undefined}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border transition-colors',
        isOffscreenActive ? 'pointer-events-none invisible fixed top-0 left-0' : null,
        isDragSource
          ? 'border-dashed border-accent/70 bg-accent-soft/20'
          : isNewlyAppended
            ? 'border-accent/65 bg-surface ring-1 ring-accent/25'
            : isFlagged
              ? 'border-warning/60 bg-warning-soft/20'
              : 'border-border/80 bg-surface',
        !disabled && !isDragSource
          ? `
            cursor-grab
            active:cursor-grabbing
          `
          : null,
        !file.kept && !isDragSource ? 'opacity-70' : null,
      )}
      data-appended={isNewlyAppended ? 'true' : 'false'}
      data-drag-source={isDragSource ? 'true' : 'false'}
      data-flagged={isFlagged ? 'true' : 'false'}
      data-kept={file.kept ? 'true' : 'false'}
      data-page-index={index + 1}
      data-testid={`cloud-manga-card-${file.fileId}`}
    >
      <div
        className={cn(
          'flex flex-col transition-opacity duration-press',
          isDragSource ? 'opacity-25' : null,
        )}
      >
        <div className="relative aspect-3/4 w-full overflow-hidden bg-surface-secondary">
          <button
            {...SORTABLE_DRAG_SURFACE_ATTR}
            aria-label={`预览第 ${index + 1} 页 ${file.originalName}`}
            className="
              group relative block size-full
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
            "
            type="button"
            onClick={() => {
              if (!isDragging && !isDropping) {
                onOpenLightbox(index);
              }
            }}
          >
            {previewSrc !== null ? (
              <>
                {!isImageLoaded ? (
                  <span
                    aria-hidden="true"
                    className="studio-skeleton-group pointer-events-none absolute inset-0"
                  >
                    <Skeleton className="size-full rounded-none" />
                  </span>
                ) : null}
                <img
                  ref={(node) => {
                    if (
                      node !== null &&
                      node.complete &&
                      node.naturalWidth > 0 &&
                      loadedSrc !== previewSrc
                    ) {
                      setLoadedSrc(previewSrc);
                    }
                  }}
                  alt={`第 ${index + 1} 页 ${file.originalName}`}
                  className={cn(
                    'size-full object-cover transition-opacity duration-state',
                    !isImageLoaded
                      ? 'opacity-0'
                      : !file.kept
                        ? 'opacity-45 grayscale'
                        : 'opacity-100',
                  )}
                  decoding="async"
                  draggable={false}
                  loading="lazy"
                  src={previewSrc}
                  onError={() => setFailedSrc(file.previewUrl)}
                  onLoad={() => setLoadedSrc(previewSrc)}
                />
              </>
            ) : (
              <span className="flex size-full flex-col items-center justify-center gap-1 text-muted">
                <ImageOff aria-hidden="true" className="size-5 opacity-70" strokeWidth={1.5} />
                <span className="text-2xs">暂无预览</span>
              </span>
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

          <div className="pointer-events-none absolute top-1.5 left-1.5 flex items-center gap-1">
            <span
              className={cn(
                'rounded-md px-1.5 py-0.5 text-2xs font-medium tabular-nums',
                keptOutputNumber !== null
                  ? 'bg-scrim/70 text-on-scrim'
                  : 'bg-surface/90 text-muted ring-1 ring-border/80',
              )}
            >
              {keptOutputNumber !== null ? formatOutputPageNumber(keptOutputNumber) : '不入库'}
            </span>
            {isNewlyAppended ? (
              <span
                className="
                  rounded-md bg-accent px-1.5 py-0.5 text-2xs font-medium text-accent-foreground
                  shadow-xs
                "
              >
                新补页
              </span>
            ) : null}
          </div>

          {!disabled ? (
            <button
              ref={handleRef}
              aria-label={`拖拽调整第 ${index + 1} 页顺序`}
              className="
                absolute top-1.5 right-1.5 inline-flex size-7 cursor-grab touch-none items-center
                justify-center rounded-md bg-scrim/60 text-on-scrim/90
                hover:bg-scrim/80
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                active:cursor-grabbing
              "
              type="button"
            >
              <GripVertical aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}

          {isFlagged ? (
            <div className="absolute inset-x-1.5 bottom-1.5 flex justify-end">
              <Tooltip delay={150}>
                <Tooltip.Trigger
                  className="
                    inline-flex items-center gap-1 rounded-md bg-warning px-1.5 py-0.5 text-2xs
                    font-medium text-warning-foreground shadow-xs
                  "
                  role="presentation"
                  tabIndex={-1}
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className="size-3 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span>疑似尾页</span>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="max-w-56 text-xs">{file.flaggedReason}</p>
                </Tooltip.Content>
              </Tooltip>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5 p-2">
          <div className="min-w-0">
            <TruncatedText
              className="text-xs font-medium text-foreground"
              text={file.originalName}
            />
            <p className="truncate text-2xs text-muted tabular-nums">
              {dimensionText !== null ? `${dimensionText} · ` : ''}
              {formatByteSize(file.size)}
            </p>
          </div>

          {jumpOpen && !disabled ? (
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
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-0.5">
                <button
                  aria-label={`前移第 ${index + 1} 页`}
                  className="
                    inline-flex size-6 items-center justify-center rounded-md text-muted
                    transition-colors
                    hover:bg-surface-secondary hover:text-foreground
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    disabled:opacity-35
                  "
                  disabled={disabled || index === 0}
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
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                    disabled:opacity-35
                  "
                  disabled={disabled || index >= total - 1}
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
                      focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                      disabled:opacity-35
                    "
                    disabled={disabled}
                    type="button"
                    onClick={() => {
                      setJumpDraft(String(index + 1));
                      setJumpOpen(true);
                    }}
                  >
                    移至
                  </button>
                ) : null}
              </div>

              <Tooltip delay={150}>
                <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                  <button
                    aria-label={
                      file.kept
                        ? `剔除第 ${index + 1} 页 ${file.originalName}`
                        : `恢复第 ${index + 1} 页 ${file.originalName}`
                    }
                    className={cn(
                      `
                        inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-2xs font-medium
                        transition-colors
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                        disabled:opacity-35
                      `,
                      file.kept
                        ? `
                          text-muted
                          hover:bg-danger/10 hover:text-danger
                        `
                        : `
                          bg-accent-soft text-accent-soft-foreground
                          hover:bg-accent-soft/80
                        `,
                    )}
                    disabled={disabled || isLastKeptPage}
                    type="button"
                    onClick={() => onToggleKept(index)}
                  >
                    {file.kept ? (
                      <>
                        <EyeOff aria-hidden="true" className="size-3" strokeWidth={1.75} />
                        <span>剔除</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw aria-hidden="true" className="size-3" strokeWidth={1.75} />
                        <span>恢复</span>
                      </>
                    )}
                  </button>
                </Tooltip.Trigger>
                <Tooltip.Content showArrow>
                  <Tooltip.Arrow />
                  <p className="text-xs">
                    {isLastKeptPage
                      ? MIN_KEPT_PAGE_MESSAGE
                      : file.kept
                        ? '标记为不入库，转正时跳过此页'
                        : '恢复此页参与转正入库'}
                  </p>
                </Tooltip.Content>
              </Tooltip>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
