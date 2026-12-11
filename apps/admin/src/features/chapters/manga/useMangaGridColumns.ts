import { useEffect, useState } from 'react';

import { DEFAULT_MANGA_GRID_CONTAINER_WIDTH, resolveMangaGridColumns } from './manga-pages';

export const useMangaGridColumns = (element: HTMLElement | null): number => {
  const [columns, setColumns] = useState(() =>
    resolveMangaGridColumns(DEFAULT_MANGA_GRID_CONTAINER_WIDTH),
  );

  useEffect(() => {
    if (element === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined && width > 0) {
        setColumns(resolveMangaGridColumns(Math.floor(width)));
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);

  return columns;
};
