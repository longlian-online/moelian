import { Button, Modal } from '@heroui/react';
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
import { useCallback, useEffect, useState } from 'react';

import { fitPreviewImage } from '@/features/upload/kernel/preview';

export interface LightboxImageItem {
  readonly id?: string;
  readonly src: string;
  readonly alt: string;
  readonly title?: string;
  readonly subtitle?: string;
}

export interface LightboxProps {
  readonly open: boolean;
  readonly items: ReadonlyArray<LightboxImageItem>;
  readonly index: number;
  readonly onIndexChange: (nextIndex: number) => void;
  readonly onOpenChange: (open: boolean) => void;
}

interface ViewTransformState {
  readonly index: number;
  readonly zoom: number;
  readonly rotation: number;
}

interface ImageDimensionState {
  readonly src: string;
  readonly width: number;
  readonly height: number;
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

export const Lightbox = ({ open, items, index, onIndexChange, onOpenChange }: LightboxProps) => {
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
  const fitted = fitPreviewImage(
    naturalWidth,
    naturalHeight,
    stageSize.width,
    stageSize.height,
    rotation,
  );
  const renderedWidth = Math.max(1, Math.round((fitted.width * zoom) / 100));
  const renderedHeight = Math.max(1, Math.round((fitted.height * zoom) / 100));
  const isRotatedQuarter = Math.abs(rotation % 180) === 90;
  const visualWidth = isRotatedQuarter ? renderedHeight : renderedWidth;
  const visualHeight = isRotatedQuarter ? renderedWidth : renderedHeight;

  return (
    <Modal.Backdrop isDismissable isOpen={open} variant="blur" onOpenChange={onOpenChange}>
      <Modal.Container placement="center" size="full">
        <Modal.Dialog
          aria-label="图片核验灯箱"
          className="flex h-dvh w-screen flex-col rounded-none bg-foreground/94 p-0 text-white shadow-none"
        >
          <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/10 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-medium text-white/90 tabular-nums"
                data-testid="lightbox-counter"
              >
                {total > 0 ? `${safeIndex + 1} / ${total}` : '0 / 0'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">
                  {currentItem?.title ?? currentItem?.alt ?? '图片核验'}
                </p>
                {currentItem?.subtitle ? (
                  <p className="truncate text-xs text-white/60">{currentItem.subtitle}</p>
                ) : null}
              </div>
            </div>
            <Button
              aria-label="关闭灯箱"
              className="text-white/85 hover:bg-white/10 hover:text-white"
              isIconOnly
              size="sm"
              variant="ghost"
              onPress={() => onOpenChange(false)}
            >
              <X className="size-4" />
            </Button>
          </header>

          <div
            ref={setStageElement}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
          >
            {currentItem === undefined || isImageFailed ? (
              <div
                className="flex flex-col items-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-8 py-10 text-center"
                data-testid="lightbox-fallback"
              >
                <ImageOff aria-hidden="true" className="size-7 text-white/70" />
                <p className="text-sm font-medium text-white">图片加载失败</p>
                <p className="text-xs text-white/60">
                  {currentItem?.title ?? currentItem?.alt ?? '当前无可预览图片'}
                </p>
              </div>
            ) : (
              <div
                className="relative flex shrink-0 items-center justify-center"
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

          <footer className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 px-4 py-3">
            <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/35 px-2 py-1">
              <Button
                aria-label="上一张"
                className="text-white/90 hover:bg-white/10"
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
                className="text-white/90 hover:bg-white/10"
                isDisabled={!canGoNext}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={handleNext}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>

            <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/35 px-2 py-1">
              <Button
                aria-label="缩小"
                className="text-white/90 hover:bg-white/10"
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
                className="min-w-14 rounded-full px-2 py-1 text-center text-xs font-medium text-white/90 tabular-nums transition-colors hover:bg-white/10"
                data-testid="lightbox-zoom-value"
                type="button"
                onClick={handleReset}
              >
                {zoom}%
              </button>
              <Button
                aria-label="放大"
                className="text-white/90 hover:bg-white/10"
                isDisabled={zoom >= MAX_ZOOM}
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleZoomBy(ZOOM_STEP)}
              >
                <ZoomIn className="size-4" />
              </Button>
            </div>

            <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/35 px-2 py-1">
              <Button
                aria-label="逆时针旋转 90°"
                className="text-white/90 hover:bg-white/10"
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleRotateBy(-90)}
              >
                <RotateCcw className="size-4" />
              </Button>
              <span
                className="min-w-10 text-center text-xs text-white/80 tabular-nums"
                data-testid="lightbox-rotation-value"
              >
                {rotation}°
              </span>
              <Button
                aria-label="顺时针旋转 90°"
                className="text-white/90 hover:bg-white/10"
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={() => handleRotateBy(90)}
              >
                <RotateCw className="size-4" />
              </Button>
            </div>

            <span className="hidden text-[11px] text-white/50 md:inline">
              ←/→ 翻页 · +/- 缩放 · 0 重置 · R 旋转 · ESC 关闭
            </span>
          </footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
