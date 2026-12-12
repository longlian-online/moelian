import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState } from 'react';

import type { MangaEditablePage } from './manga-pages';
import { MangaPageCard } from './MangaPageCard';

const VIRTUAL_CARD_HEIGHT_ESTIMATE_PX = 296;
const VIRTUAL_GRID_GAP_PX = 12;
const VIRTUAL_ROW_OVERSCAN = 3;
const INITIAL_GRID_RECT = { width: 960, height: 540 };

export interface MangaVirtualGridProps {
  pages: Array<MangaEditablePage>;
  keptOutputNumbers: Array<number | null>;
  keptCount: number;
  columns: number;
  disabled: boolean;
  activeDragIndex: number;
  highlightedPageIds: Set<string> | null;
  scrollToEndToken: number;
  onOpenLightbox: (index: number) => void;
  onMoveTo: (from: number, to: number) => void;
  onRequestReplace: (pageId: string) => void;
  onToggleKept: (index: number) => void;
  onRemoveAdded: (index: number) => void;
}

interface RenderedMangaCardEntry {
  page: MangaEditablePage;
  index: number;
  isOffscreenActive: boolean;
}

export const MangaVirtualGrid = ({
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
