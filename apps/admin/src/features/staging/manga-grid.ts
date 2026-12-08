import { useEffect, useState } from 'react';

const DEFAULT_CONTAINER_WIDTH = 960;
const MIN_COLUMN_COUNT = 2;
const MAX_COLUMN_COUNT = 7;
const COLUMN_PITCH_PX = 166;
const COLUMN_GAP_PX = 10;

const resolveCloudGridColumns = (width: number): number =>
  Math.max(
    MIN_COLUMN_COUNT,
    Math.min(MAX_COLUMN_COUNT, Math.floor((width + COLUMN_GAP_PX) / COLUMN_PITCH_PX)),
  );

export const useCloudGridColumns = (element: HTMLElement | null): number => {
  const [columns, setColumns] = useState(() => resolveCloudGridColumns(DEFAULT_CONTAINER_WIDTH));

  useEffect(() => {
    if (element === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined && width > 0) {
        setColumns(resolveCloudGridColumns(Math.floor(width)));
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);

  return columns;
};
