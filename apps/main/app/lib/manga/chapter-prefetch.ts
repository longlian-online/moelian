import type { PublicChapterContent } from '@moelian/contracts/public';
import { resolveSortedMangaPages } from '~/utils/parseCosUrl';

const DEFAULT_MAX_ENTRIES = 3;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_PREFETCH_IMAGE_COUNT = 2;

interface CacheEntry {
  data?: PublicChapterContent;
  promise?: Promise<PublicChapterContent>;
  cachedAt: number;
}

export interface ChapterPrefetchStoreOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
  preloadImage?: (url: string) => void;
}

export interface ChapterPrefetchStore {
  fetchChapter: (
    chapterId: number,
    fetcher: () => Promise<PublicChapterContent>,
    options?: { bypassCache?: boolean },
  ) => Promise<PublicChapterContent>;
  prefetchChapter: (
    chapterId: number,
    fetcher: () => Promise<PublicChapterContent>,
    options?: { allowPrefetch?: boolean; prefetchImageCount?: number },
  ) => Promise<void>;
  getCached: (chapterId: number) => PublicChapterContent | undefined;
}

const defaultPreloadLowPriorityImage = (url: string): void => {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.decoding = 'async';
  if ('fetchPriority' in img) {
    img.fetchPriority = 'low';
  }
  img.src = url;
};

export const createChapterPrefetchStore = (
  options: ChapterPrefetchStoreOptions = {},
): ChapterPrefetchStore => {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const preloadImage = options.preloadImage ?? defaultPreloadLowPriorityImage;

  const entries = new Map<number, CacheEntry>();
  const prefetchedImageChapters = new Set<number>();

  const isExpired = (entry: CacheEntry): boolean => now() - entry.cachedAt > ttlMs;

  const prune = () => {
    for (const [id, entry] of entries) {
      if (entry.promise === undefined && isExpired(entry)) {
        entries.delete(id);
        prefetchedImageChapters.delete(id);
      }
    }
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
      prefetchedImageChapters.delete(oldestKey);
    }
  };

  const touch = (chapterId: number, entry: CacheEntry) => {
    entries.delete(chapterId);
    entries.set(chapterId, entry);
    prune();
  };

  const getCached = (chapterId: number): PublicChapterContent | undefined => {
    const entry = entries.get(chapterId);
    if (!entry?.data) return undefined;
    if (isExpired(entry)) {
      entries.delete(chapterId);
      prefetchedImageChapters.delete(chapterId);
      return undefined;
    }
    touch(chapterId, entry);
    return entry.data;
  };

  const fetchChapter = (
    chapterId: number,
    fetcher: () => Promise<PublicChapterContent>,
    fetchOptions?: { bypassCache?: boolean },
  ): Promise<PublicChapterContent> => {
    if (fetchOptions?.bypassCache !== true) {
      const cached = getCached(chapterId);
      if (cached) {
        return Promise.resolve(cached);
      }
      const existing = entries.get(chapterId);
      if (existing?.promise) {
        return existing.promise;
      }
    }

    const request = fetcher()
      .then((data) => {
        touch(chapterId, { data, cachedAt: now() });
        return data;
      })
      .catch((error: unknown) => {
        const current = entries.get(chapterId);
        if (current?.promise === request) {
          entries.delete(chapterId);
        }
        throw error;
      });

    touch(chapterId, { promise: request, cachedAt: now() });
    return request;
  };

  const prefetchChapter = async (
    chapterId: number,
    fetcher: () => Promise<PublicChapterContent>,
    prefetchOptions?: { allowPrefetch?: boolean; prefetchImageCount?: number },
  ): Promise<void> => {
    if (prefetchOptions?.allowPrefetch === false) return;
    if (prefetchedImageChapters.has(chapterId)) return;

    try {
      const content = await fetchChapter(chapterId, fetcher);
      if (prefetchedImageChapters.has(chapterId)) return;
      prefetchedImageChapters.add(chapterId);

      const imageCount = prefetchOptions?.prefetchImageCount ?? DEFAULT_PREFETCH_IMAGE_COUNT;
      const pages = resolveSortedMangaPages(content.manga?.pages, content.manga?.urls);
      for (const page of pages.slice(0, Math.max(0, imageCount))) {
        if (page.url) {
          preloadImage(page.url);
        }
      }
    } catch {
      // pass
    }
  };

  return {
    fetchChapter,
    prefetchChapter,
    getCached,
  };
};

// 仅在浏览器端启用跨章预取缓存，SSR 请求严格绕过以维持跨请求隔离。
const clientChapterPrefetchStore = createChapterPrefetchStore();

export const fetchChapterContentClientCached = (
  chapterId: number,
  fetcher: () => Promise<PublicChapterContent>,
  options?: { bypassCache?: boolean },
): Promise<PublicChapterContent> => {
  if (!import.meta.client) {
    return fetcher();
  }
  return clientChapterPrefetchStore.fetchChapter(chapterId, fetcher, options);
};

export const prefetchNextMangaChapter = (
  chapterId: number,
  fetcher: () => Promise<PublicChapterContent>,
  options?: { allowPrefetch?: boolean; prefetchImageCount?: number },
): Promise<void> => {
  if (!import.meta.client) {
    return Promise.resolve();
  }
  return clientChapterPrefetchStore.prefetchChapter(chapterId, fetcher, options);
};
