import { Button, Modal } from '@heroui/react';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronLeft,
  ChevronRight,
  ImageOff,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/tv';

export interface LightboxImageItem {
  id?: string;
  src: string;
  thumbnailSrc?: string;
  alt: string;
  title?: string;
  subtitle?: string;
}

export interface LightboxProps {
  open: boolean;
  items: Array<LightboxImageItem>;
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onOpenChange: (open: boolean) => void;
  showVirtualThumbnails?: boolean;
  headerActions?: ReactNode;
}

interface ViewTransformState {
  index: number;
  zoom: number;
  rotation: number;
}

interface ImageDimensionState {
  src: string;
  width: number;
  height: number;
}

const MIN_ZOOM = 25;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;
const DEFAULT_STAGE_WIDTH = 920;
const DEFAULT_STAGE_HEIGHT = 600;
const STAGE_PADDING = 48;
const DEFAULT_IMAGE_WIDTH = 800;
const DEFAULT_IMAGE_HEIGHT = 1150;

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

const normalizeRotation = (rotation: number): number => ((rotation % 360) + 360) % 360;

const isQuarterTurnRotation = (rotation: number): boolean => Math.abs(rotation % 180) === 90;

const fitPreviewImage = (
  width: number,
  height: number,
  availableWidth: number,
  availableHeight: number,
  rotated: boolean,
): { width: number; height: number } => {
  const scale = Math.min(
    availableWidth / (rotated ? height : width),
    availableHeight / (rotated ? width : height),
  );
  return { width: width * scale, height: height * scale };
};

const THUMBNAIL_SLOT_WIDTH = 56;
const THUMBNAIL_OVERSCAN = 6;
const INITIAL_STRIP_RECT = { width: 640, height: 64 };

interface LightboxThumbnailStripProps {
  items: Array<LightboxImageItem>;
  currentIndex: number;
  onSelect: (index: number) => void;
}

const LightboxThumbnailStrip = ({ items, currentIndex, onSelect }: LightboxThumbnailStripProps) => {
  'use no memo';

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // oxlint-disable-next-line react/incompatible-library -- 独立叶组件已声明 'use no memo' 隔离 TanStack Virtual 可变实例
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => THUMBNAIL_SLOT_WIDTH,
    horizontal: true,
    overscan: THUMBNAIL_OVERSCAN,
    initialRect: INITIAL_STRIP_RECT,
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => {
        if (rect.width > 0 || rect.height > 0) {
          cb(rect);
        }
      }),
  });

  useEffect(() => {
    if (items.length > 0 && currentIndex >= 0 && currentIndex < items.length) {
      virtualizer.scrollToIndex(currentIndex, { align: 'auto' });
    }
  }, [currentIndex, items.length, virtualizer]);

  return (
    <div
      ref={scrollRef}
      aria-label="页面缩略图快速跳转"
      className="
        h-18.5 shrink-0 overflow-x-auto overflow-y-hidden border-t border-on-scrim/10 bg-scrim/30
        px-4 py-1.5
      "
      data-testid="lightbox-virtual-thumbnails"
    >
      <div className="relative h-full" style={{ width: `${virtualizer.getTotalSize()}px` }}>
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const item = items[virtualItem.index];
          if (item === undefined) {
            return null;
          }
          const isCurrent = virtualItem.index === currentIndex;
          const thumbSrc = (item.thumbnailSrc ?? item.src).trim();
          return (
            <button
              key={item.id ?? `${virtualItem.index}-${item.src}`}
              aria-current={isCurrent ? 'true' : undefined}
              aria-label={`跳转到第 ${virtualItem.index + 1} 页`}
              className={cn(
                `
                  absolute top-0 left-0 flex h-15 w-12 flex-col items-center justify-center
                  overflow-hidden rounded-md border transition-colors
                  focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none
                `,
                isCurrent
                  ? 'border-accent ring-2 ring-accent/70'
                  : `
                    border-on-scrim/15 opacity-70
                    hover:border-on-scrim/40 hover:opacity-100
                  `,
              )}
              style={{ transform: `translateX(${virtualItem.start}px)` }}
              type="button"
              onClick={() => onSelect(virtualItem.index)}
            >
              {thumbSrc.length > 0 ? (
                <img
                  alt={item.alt}
                  className="size-full object-cover"
                  decoding="async"
                  draggable={false}
                  loading="lazy"
                  src={thumbSrc}
                />
              ) : (
                <ImageOff aria-hidden="true" className="size-3.5 text-on-scrim/50" />
              )}
              <span
                className="
                  pointer-events-none absolute inset-x-0 bottom-0 bg-scrim/65 text-center
                  text-2xs/tight text-on-scrim tabular-nums
                "
              >
                {virtualItem.index + 1}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const Lightbox = ({
  open,
  items,
  index,
  onIndexChange,
  onOpenChange,
  showVirtualThumbnails = false,
  headerActions,
}: LightboxProps) => {
  const total = items.length;
  const safeIndex = total === 0 ? 0 : Math.min(Math.max(index, 0), total - 1);
  const currentItem = items[safeIndex];
  const currentSrc = currentItem?.src.trim() ?? '';

  const [viewState, setViewState] = useState<ViewTransformState>({
    index: safeIndex,
    zoom: 100,
    rotation: 0,
  });
  const [imageDimensions, setImageDimensions] = useState<ImageDimensionState | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({
    width: DEFAULT_STAGE_WIDTH,
    height: DEFAULT_STAGE_HEIGHT,
  });

  const zoom = viewState.index === safeIndex ? viewState.zoom : 100;
  const rotation = viewState.index === safeIndex ? viewState.rotation : 0;
  const isImageFailed = currentSrc.length === 0 || failedSrc === currentSrc;

  const canGoPrev = safeIndex > 0;
  const canGoNext = safeIndex < total - 1;

  const handlePrev = useCallback(() => {
    if (safeIndex > 0) {
      onIndexChange(safeIndex - 1);
    }
  }, [onIndexChange, safeIndex]);

  const handleNext = useCallback(() => {
    if (safeIndex < total - 1) {
      onIndexChange(safeIndex + 1);
    }
  }, [onIndexChange, safeIndex, total]);

  const handleZoomBy = useCallback(
    (delta: number) => {
      setViewState((prev) => {
        const baseZoom = prev.index === safeIndex ? prev.zoom : 100;
        const baseRotation = prev.index === safeIndex ? prev.rotation : 0;
        return {
          index: safeIndex,
          zoom: clampZoom(baseZoom + delta),
          rotation: baseRotation,
        };
      });
    },
    [safeIndex],
  );

  const handleRotateBy = useCallback(
    (delta: number) => {
      setViewState((prev) => {
        const baseZoom = prev.index === safeIndex ? prev.zoom : 100;
        const baseRotation = prev.index === safeIndex ? prev.rotation : 0;
        return {
          index: safeIndex,
          zoom: baseZoom,
          rotation: normalizeRotation(baseRotation + delta),
        };
      });
    },
    [safeIndex],
  );

  const handleReset = useCallback(() => {
    setViewState({ index: safeIndex, zoom: 100, rotation: 0 });
  }, [safeIndex]);

  useEffect(() => {
    if (!open || stageElement === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      const nextWidth = Math.max(240, Math.floor(entry.contentRect.width - STAGE_PADDING));
      const nextHeight = Math.max(200, Math.floor(entry.contentRect.height - STAGE_PADDING));
      setStageSize({ width: nextWidth, height: nextHeight });
    });
    observer.observe(stageElement);
    return () => {
      observer.disconnect();
    };
  }, [open, stageElement]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handlePrev();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleNext();
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        handleZoomBy(ZOOM_STEP);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        handleZoomBy(-ZOOM_STEP);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        handleReset();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        handleRotateBy(event.shiftKey ? -90 : 90);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleNext, handlePrev, handleReset, handleRotateBy, handleZoomBy, open]);

  const naturalWidth =
    imageDimensions?.src === currentSrc ? imageDimensions.width : DEFAULT_IMAGE_WIDTH;
  const naturalHeight =
    imageDimensions?.src === currentSrc ? imageDimensions.height : DEFAULT_IMAGE_HEIGHT;
  const isRotatedQuarter = isQuarterTurnRotation(rotation);
  const fitted = fitPreviewImage(
    naturalWidth,
    naturalHeight,
    stageSize.width,
    stageSize.height,
    isRotatedQuarter,
  );
  const renderedWidth = Math.max(1, Math.round((fitted.width * zoom) / 100));
  const renderedHeight = Math.max(1, Math.round((fitted.height * zoom) / 100));
  const visualWidth = isRotatedQuarter ? renderedHeight : renderedWidth;
  const visualHeight = isRotatedQuarter ? renderedWidth : renderedHeight;

  return (
    <Modal.Backdrop isDismissable isOpen={open} variant="blur" onOpenChange={onOpenChange}>
      <Modal.Container placement="center" size="full">
        <Modal.Dialog
          aria-label="图片核验灯箱"
          className="
            flex h-dvh w-screen flex-col rounded-none bg-foreground/94 p-0 text-on-scrim shadow-none
          "
        >
          <header
            className="
              flex h-14 shrink-0 items-center justify-between gap-4 border-b border-on-scrim/10 px-4
              sm:px-6
            "
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="
                  rounded-md bg-on-scrim/10 px-2 py-0.5 text-xs font-medium text-on-scrim/90
                  tabular-nums
                "
                data-testid="lightbox-counter"
              >
                {total > 0 ? `${safeIndex + 1} / ${total}` : '0 / 0'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-on-scrim">
                  {currentItem?.title ?? currentItem?.alt ?? '图片核验'}
                </p>
                {currentItem?.subtitle ? (
                  <p className="truncate text-xs text-on-scrim/60">{currentItem.subtitle}</p>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
              <Button
                aria-label="关闭灯箱"
                className="
                  text-on-scrim/85
                  hover:bg-on-scrim/10 hover:text-on-scrim
                "
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => onOpenChange(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
          </header>

          <div ref={setStageElement} className="relative flex min-h-0 flex-1 overflow-auto p-6">
            {currentItem === undefined || isImageFailed ? (
              <div
                className="
                  m-auto flex flex-col items-center gap-2 rounded-2xl border border-on-scrim/15
                  bg-on-scrim/5 px-8 py-10 text-center
                "
                data-testid="lightbox-fallback"
              >
                <ImageOff aria-hidden="true" className="size-7 text-on-scrim/70" />
                <p className="text-sm font-medium text-on-scrim">图片加载失败</p>
                <p className="text-xs text-on-scrim/60">
                  {currentItem?.title ?? currentItem?.alt ?? '当前无可预览图片'}
                </p>
              </div>
            ) : (
              <div
                className="relative m-auto flex shrink-0 items-center justify-center"
                data-rotation={rotation}
                data-testid="lightbox-stage-frame"
                data-zoom={zoom}
                style={{ width: visualWidth, height: visualHeight }}
              >
                <img
                  alt={currentItem.alt}
                  className="block rounded-md shadow-2xl select-none"
                  draggable={false}
                  src={currentSrc}
                  style={{
                    width: renderedWidth,
                    height: renderedHeight,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: rotation === 0 ? undefined : `rotate(${rotation}deg)`,
                  }}
                  onError={() => setFailedSrc(currentSrc)}
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setImageDimensions({
                        src: currentSrc,
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                  }}
                />
              </div>
            )}
          </div>

          {showVirtualThumbnails && total > 1 ? (
            <LightboxThumbnailStrip
              currentIndex={safeIndex}
              items={items}
              onSelect={onIndexChange}
            />
          ) : null}

          <footer
            className="
              flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-on-scrim/10
              px-4 py-3
            "
          >
            <div
              className="
                flex items-center gap-1 rounded-full border border-on-scrim/15 bg-scrim/35 px-2 py-1
              "
            >
              <Button
                aria-label="上一张"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isDisabled={!canGoPrev}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={handlePrev}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                aria-label="下一张"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isDisabled={!canGoNext}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={handleNext}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>

            <div
              className="
                flex items-center gap-1 rounded-full border border-on-scrim/15 bg-scrim/35 px-2 py-1
              "
            >
              <Button
                aria-label="缩小"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isDisabled={zoom <= MIN_ZOOM}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleZoomBy(-ZOOM_STEP)}
              >
                <ZoomOut className="size-4" />
              </Button>
              <button
                aria-label="重置视图"
                className="
                  min-w-14 rounded-full px-2 py-1 text-center text-xs font-medium text-on-scrim/90
                  tabular-nums transition-colors
                  hover:bg-on-scrim/10
                "
                data-testid="lightbox-zoom-value"
                type="button"
                onClick={handleReset}
              >
                {zoom}%
              </button>
              <Button
                aria-label="放大"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isDisabled={zoom >= MAX_ZOOM}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleZoomBy(ZOOM_STEP)}
              >
                <ZoomIn className="size-4" />
              </Button>
            </div>

            <div
              className="
                flex items-center gap-1 rounded-full border border-on-scrim/15 bg-scrim/35 px-2 py-1
              "
            >
              <Button
                aria-label="逆时针旋转 90°"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleRotateBy(-90)}
              >
                <RotateCcw className="size-4" />
              </Button>
              <span
                className="min-w-10 text-center text-xs text-on-scrim/80 tabular-nums"
                data-testid="lightbox-rotation-value"
              >
                {rotation}°
              </span>
              <Button
                aria-label="顺时针旋转 90°"
                className="
                  text-on-scrim/90
                  hover:bg-on-scrim/10
                "
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleRotateBy(90)}
              >
                <RotateCw className="size-4" />
              </Button>
            </div>

            <span
              className="
                hidden text-2xs text-on-scrim/50
                md:inline
              "
            >
              ←/→ 翻页 · +/- 缩放 · 0 重置 · R 旋转 · ESC 关闭
            </span>
          </footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
