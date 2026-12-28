import { Button, Input, Skeleton, Tooltip } from '@heroui/react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  GripVertical,
  ImageOff,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';

import { SORTABLE_DRAG_SURFACE_ATTR, useSortableItem } from '@/components/dnd/SortableProvider';
import { TruncatedText } from '@/components/TruncatedText';
import { formatByteSize } from '@/lib/format';
import { cn } from '@/lib/tv';

import { formatOutputPageNumber, MIN_KEPT_PAGE_MESSAGE } from './manga-pages';
import type { MangaEditablePage } from './manga-pages';

export interface MangaPageCardProps {
  page: MangaEditablePage;
  index: number;
  total: number;
  keptOutputNumber: number | null;
  keptCount: number;
  disabled: boolean;
  isHighlighted?: boolean;
  isOffscreenActive?: boolean;
  measureRef?: (element: HTMLDivElement | null) => void;
  onOpenLightbox: (index: number) => void;
  onMoveTo: (from: number, to: number) => void;
  onRequestReplace: (pageId: string) => void;
  onToggleKept: (index: number) => void;
  onRemoveAdded: (index: number) => void;
}

export interface MangaPageCardOverlayProps {
  page: MangaEditablePage;
  index: number;
  keptOutputNumber: number | null;
}

const formatPageDimensionMeta = (page: MangaEditablePage): string => {
  const sizeText = formatByteSize(page.size);
  if (
    page.width === undefined ||
    page.height === undefined ||
    page.width <= 0 ||
    page.height <= 0
  ) {
    return sizeText;
  }
  return `${page.width}×${page.height} · ${sizeText}`;
};

const resolveLocalBadgeLabel = (page: MangaEditablePage): string | null => {
  if (page.kind === 'added') return '新补页';
  if (page.kind === 'replaced') return '已替换';
  return null;
};

const resolveCardImageUrl = (page: MangaEditablePage): string =>
  page.kind === 'existing' ? page.thumbnailUrl : page.previewUrl;

export const MangaPageCardOverlay = ({
  page,
  index,
  keptOutputNumber,
}: MangaPageCardOverlayProps) => {
  const badgeLabel = resolveLocalBadgeLabel(page);
  const cardImageUrl = resolveCardImageUrl(page);

  return (
    <div
      className={cn(
        `
          pointer-events-none flex w-full flex-col overflow-hidden rounded-xl border border-accent
          bg-surface shadow-2xl ring-2 ring-accent/35 select-none
        `,
        !page.kept ? 'opacity-80' : null,
      )}
      data-testid="manga-page-drag-overlay"
    >
      <div className="relative aspect-3/4 w-full overflow-hidden bg-surface-secondary">
        <img
          alt={`拖拽中第 ${index + 1} 页 ${page.displayName}`}
          className={cn('size-full object-cover', !page.kept ? 'opacity-45 grayscale' : null)}
          decoding="async"
          draggable={false}
          src={cardImageUrl}
        />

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
          {badgeLabel !== null ? (
            <span
              className="
                rounded-md bg-accent px-1.5 py-0.5 text-2xs font-medium text-accent-foreground
                shadow-xs
              "
            >
              {badgeLabel}
            </span>
          ) : null}
        </div>

        <span
          className="
            absolute top-1.5 right-1.5 inline-flex size-7 items-center justify-center rounded-md
            bg-accent text-accent-foreground shadow-xs
          "
        >
          <GripVertical aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </span>
      </div>

      <div className="flex flex-col gap-1 p-2">
        <p className="truncate text-xs font-medium text-foreground">{page.displayName}</p>
        <p className="truncate text-2xs text-muted tabular-nums">{formatPageDimensionMeta(page)}</p>
      </div>
    </div>
  );
};

export const MangaPageCard = ({
  page,
  index,
  total,
  keptOutputNumber,
  keptCount,
  disabled,
  isHighlighted = false,
  isOffscreenActive = false,
  measureRef,
  onOpenLightbox,
  onMoveTo,
  onRequestReplace,
  onToggleKept,
  onRemoveAdded,
}: MangaPageCardProps) => {
  const { ref, handleRef, isDragging, isDragSource, isDropping } = useSortableItem({
    id: page.pageId,
    index,
    disabled,
  });

  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpDraft, setJumpDraft] = useState(String(index + 1));

  const isLocalPage = page.kind !== 'existing';
  const isAddedPage = page.kind === 'added';
  const badgeLabel = resolveLocalBadgeLabel(page);
  const isLastKeptPage = page.kept && keptCount <= 1;
  const cardImageUrl = resolveCardImageUrl(page);
  const cardImageSrc = failedSrc !== cardImageUrl ? cardImageUrl : null;
  const isImageLoaded = cardImageSrc !== null && loadedSrc === cardImageSrc;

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
          : isHighlighted || isLocalPage
            ? 'border-accent/65 bg-surface ring-1 ring-accent/25'
            : 'border-border/80 bg-surface',
        !disabled && !isDragSource
          ? `
            cursor-grab
            active:cursor-grabbing
          `
          : null,
        !page.kept && !isDragSource ? 'opacity-70' : null,
      )}
      data-drag-source={isDragSource ? 'true' : 'false'}
      data-kept={page.kept ? 'true' : 'false'}
      data-page-index={index + 1}
      data-page-kind={page.kind}
      data-testid={`manga-page-card-${index + 1}`}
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
            aria-label={`预览第 ${index + 1} 页 ${page.displayName}`}
            className="
              group relative block size-full
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              focus-visible:ring-inset
            "
            type="button"
            onClick={() => {
              if (!isDragging && !isDropping) {
                onOpenLightbox(index);
              }
            }}
          >
            {cardImageSrc !== null ? (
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
                      loadedSrc !== cardImageSrc
                    ) {
                      setLoadedSrc(cardImageSrc);
                    }
                  }}
                  alt={`第 ${index + 1} 页 ${page.displayName}`}
                  className={cn(
                    'size-full object-cover transition-opacity duration-state',
                    !isImageLoaded
                      ? 'opacity-0'
                      : !page.kept
                        ? 'opacity-45 grayscale'
                        : 'opacity-100',
                  )}
                  decoding="async"
                  draggable={false}
                  loading="lazy"
                  src={cardImageSrc}
                  onError={() => setFailedSrc(cardImageUrl)}
                  onLoad={() => setLoadedSrc(cardImageSrc)}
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
            {badgeLabel !== null ? (
              <span
                className="
                  rounded-md bg-accent px-1.5 py-0.5 text-2xs font-medium text-accent-foreground
                  shadow-xs
                "
              >
                {badgeLabel}
              </span>
            ) : null}
          </div>

          {/* 始终挂载 handleRef，避免 disabled 切换卸载把手导致 dnd-kit 将 aria-disabled 残留到卡片根节点。 */}
          <button
            ref={handleRef}
            aria-label={`拖拽调整第 ${index + 1} 页顺序`}
            className="
              absolute top-1.5 right-1.5 inline-flex size-7 cursor-grab touch-none items-center
              justify-center rounded-md bg-scrim/60 text-on-scrim/90 transition-opacity
              hover:bg-scrim/80
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              active:cursor-grabbing
              disabled:pointer-events-none disabled:opacity-0
            "
            disabled={disabled}
            type="button"
          >
            <GripVertical aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5 p-2">
          <div className="min-w-0">
            <TruncatedText
              className="text-xs font-medium text-foreground"
              text={page.displayName}
            />
            <p className="truncate text-2xs text-muted tabular-nums">
              {formatPageDimensionMeta(page)}
            </p>
          </div>

          {jumpOpen ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                commitJump();
              }}
            >
              <Input
                ref={(node) => {
                  node?.focus();
                }}
                aria-label={`将第 ${index + 1} 页移至`}
                className="h-6 min-w-0 flex-1 px-1.5 text-xs tabular-nums"
                inputMode="numeric"
                max={total}
                min={1}
                type="number"
                value={jumpDraft}
                variant="secondary"
                onChange={(event) => setJumpDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setJumpOpen(false);
                  }
                }}
              />
              <Button size="sm" type="submit" variant="primary">
                定
              </Button>
            </form>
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

              <div className="flex items-center gap-0.5">
                <Tooltip delay={150}>
                  <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                    <button
                      aria-label={`替换第 ${index + 1} 页 ${page.displayName}`}
                      className="
                        inline-flex size-6 items-center justify-center rounded-md text-muted
                        transition-colors
                        hover:bg-surface-secondary hover:text-foreground
                        focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                        disabled:opacity-35
                      "
                      disabled={disabled}
                      type="button"
                      onClick={() => onRequestReplace(page.pageId)}
                    >
                      <RefreshCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    </button>
                  </Tooltip.Trigger>
                  <Tooltip.Content showArrow>
                    <Tooltip.Arrow />
                    <p className="text-xs">单页替换</p>
                  </Tooltip.Content>
                </Tooltip>

                {isAddedPage ? (
                  <Tooltip delay={150}>
                    <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                      <button
                        aria-label={`移除第 ${index + 1} 页 ${page.displayName}`}
                        className="
                          inline-flex size-6 items-center justify-center rounded-md text-muted
                          transition-colors
                          hover:bg-danger/10 hover:text-danger
                          focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                          disabled:opacity-35
                        "
                        disabled={disabled || isLastKeptPage}
                        type="button"
                        onClick={() => onRemoveAdded(index)}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                      </button>
                    </Tooltip.Trigger>
                    <Tooltip.Content showArrow>
                      <Tooltip.Arrow />
                      <p className="text-xs">
                        {isLastKeptPage ? MIN_KEPT_PAGE_MESSAGE : '移除此新增页'}
                      </p>
                    </Tooltip.Content>
                  </Tooltip>
                ) : (
                  <Tooltip delay={150}>
                    <Tooltip.Trigger className="inline-flex" role="presentation" tabIndex={-1}>
                      <button
                        aria-label={
                          page.kept
                            ? `剔除第 ${index + 1} 页 ${page.displayName}`
                            : `恢复第 ${index + 1} 页 ${page.displayName}`
                        }
                        className={cn(
                          `
                            inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-2xs
                            font-medium transition-colors
                            focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                            disabled:opacity-35
                          `,
                          page.kept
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
                        {page.kept ? (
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
                          : page.kept
                            ? '标记为不入库，保存时跳过此页'
                            : '恢复此页保留入库'}
                      </p>
                    </Tooltip.Content>
                  </Tooltip>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
