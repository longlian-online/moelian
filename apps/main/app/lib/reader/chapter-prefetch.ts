import { ContentType, normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterContent } from '@moelian/contracts/public';
import { extractRetryAfterSeconds, isRateLimitedError } from '~/utils/orpcError';
import { resolveSortedMangaPages } from '~/utils/parseCosUrl';

import { createConfiguredImage } from './preload-scheduler';

const DEFAULT_MAX_ENTRIES = 15;
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PREFETCH_IMAGE_COUNT = 2;
const DEFAULT_RATE_LIMIT_BACKOFF_SECONDS = 60;

interface CacheEntry {
  data?: PublicChapterContent;
  promise?: Promise<PublicChapterContent>;
  cachedAt: number;
}

export interface ChapterPrefetchStoreOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
  preloadImage?: (url: string) => HTMLImageElement | undefined;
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
  consumePrefetchedImage: (url: string) => HTMLImageElement | undefined;
}

const defaultPreloadLowPriorityImage = (url: string): HTMLImageElement | undefined => {
  if (typeof Image === 'undefined') return undefined;
  const img = createConfiguredImage('low');
  img.src = url;
  return img;
};

const extractPrefetchImageUrls = (content: PublicChapterContent): Array<string> => {
  if (content.contentType === ContentType.Manga) {
    return resolveSortedMangaPages(content.manga?.pages, content.manga?.urls)
      .map((page) => page.url)
      .filter((url) => url.length > 0);
  }
  const urls: Array<string> = [];
  for (const block of content.novel?.blocks ?? []) {
    if (block.type === 'img' && block.url.length > 0) {
      urls.push(block.url);
    }
  }
  return urls;
};

export const createChapterPrefetchStore = (
  options: ChapterPrefetchStoreOptions = {},
): ChapterPrefetchStore => {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? (() => performance.now());
  const preloadImage = options.preloadImage ?? defaultPreloadLowPriorityImage;

  const entries = new Map<number, CacheEntry>();
  const prefetchedImageChapters = new Set<number>();
  const prefetchedImagesByChapter = new Map<number, Map<string, HTMLImageElement>>();
  let prefetchBlockedUntilMs: number | null = null;

  const isExpired = (entry: CacheEntry): boolean => now() - entry.cachedAt > ttlMs;

  const evictChapter = (chapterId: number) => {
    entries.delete(chapterId);
    prefetchedImageChapters.delete(chapterId);
    prefetchedImagesByChapter.delete(chapterId);
  };

  const prune = () => {
    for (const [id, entry] of entries) {
      if (entry.promise === undefined && isExpired(entry)) {
        evictChapter(id);
      }
    }
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      evictChapter(oldestKey);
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
      evictChapter(chapterId);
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
          evictChapter(chapterId);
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
    if (prefetchBlockedUntilMs !== null && now() < prefetchBlockedUntilMs) return;
    if (prefetchedImageChapters.has(chapterId)) return;

    try {
      const content = await fetchChapter(chapterId, fetcher);
      if (prefetchedImageChapters.has(chapterId)) return;
      prefetchedImageChapters.add(chapterId);

      const imageCount = prefetchOptions?.prefetchImageCount ?? DEFAULT_PREFETCH_IMAGE_COUNT;
      const urls = extractPrefetchImageUrls(content);
      const chapterImages = new Map<string, HTMLImageElement>();
      for (const url of urls.slice(0, Math.max(0, imageCount))) {
        const key = normalizeImageResourceKey(url);
        if (chapterImages.has(key)) continue;
        const img = preloadImage(url);
        if (img) {
          chapterImages.set(key, img);
        }
      }
      if (chapterImages.size > 0 && entries.has(chapterId)) {
        prefetchedImagesByChapter.set(chapterId, chapterImages);
      }
    } catch (error: unknown) {
      if (isRateLimitedError(error)) {
        const backoffSeconds =
          extractRetryAfterSeconds(error) ?? DEFAULT_RATE_LIMIT_BACKOFF_SECONDS;
        prefetchBlockedUntilMs = now() + backoffSeconds * 1000;
      }
    }
  };

  const consumePrefetchedImage = (url: string): HTMLImageElement | undefined => {
    prune();
    const key = normalizeImageResourceKey(url);
    for (const [chapterId, chapterImages] of prefetchedImagesByChapter) {
      const img = chapterImages.get(key);
      if (!img) continue;
      chapterImages.delete(key);
      if (chapterImages.size === 0) {
        prefetchedImagesByChapter.delete(chapterId);
      }
      return img;
    }
    return undefined;
  };

  return {
    fetchChapter,
    prefetchChapter,
    consumePrefetchedImage,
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

export const prefetchNextChapter = (
  chapterId: number,
  fetcher: () => Promise<PublicChapterContent>,
  options?: { allowPrefetch?: boolean; prefetchImageCount?: number },
): Promise<void> => {
  if (!import.meta.client) {
    return Promise.resolve();
  }
  return clientChapterPrefetchStore.prefetchChapter(chapterId, fetcher, options);
};

export const consumePrefetchedChapterImage = (url: string): HTMLImageElement | undefined => {
  if (!import.meta.client) {
    return undefined;
  }
  return clientChapterPrefetchStore.consumePrefetchedImage(url);
};
