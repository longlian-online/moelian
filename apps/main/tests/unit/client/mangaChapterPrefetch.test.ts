import { describe, expect, it, vi } from 'vitest';

import type { PublicChapterContent } from '@moelian/contracts/public';
import { createChapterPrefetchStore } from '~/lib/manga/chapter-prefetch';

const createMangaChapterContent = (
  chapterId: number,
  pages: Array<{ url: string; width?: number; height?: number }>,
): PublicChapterContent => ({
  chapterId,
  contentType: 'Manga',
  pageCount: pages.length,
  wordCount: null,
  work: {
    id: 1,
    title: '测试漫画',
    author: '作者',
    serialStatus: 'Serializing',
  },
  manga: {
    urls: pages.map((page) => page.url),
    pages,
  },
  chapters: [
    {
      id: chapterId,
      title: `第${chapterId}话`,
      sortOrder: chapterId,
      pageCount: pages.length,
      wordCount: null,
    },
  ],
});

describe('createChapterPrefetchStore', () => {
  it('合并同章节并发单飞请求、预热自然序前 2 页图片，并支持 TTL 过期与强制刷新', async () => {
    let clock = 1000;
    const preloadedUrls: Array<string> = [];
    const store = createChapterPrefetchStore({
      maxEntries: 2,
      ttlMs: 10_000,
      now: () => clock,
      preloadImage: (url) => preloadedUrls.push(url),
    });

    const pending: { resolve?: (value: PublicChapterContent) => void } = {};
    const fetcher = vi.fn<() => Promise<PublicChapterContent>>(
      () =>
        new Promise((resolve) => {
          pending.resolve = resolve;
        }),
    );

    const prefetchPromise = store.prefetchChapter(2, fetcher);
    const activePromise = store.fetchChapter(2, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    pending.resolve?.(
      createMangaChapterContent(2, [
        { url: 'https://cdn.example.com/10.webp', width: 800, height: 1200 },
        { url: 'https://cdn.example.com/2.webp', width: 800, height: 1200 },
        { url: 'https://cdn.example.com/1.webp', width: 800, height: 1200 },
      ]),
    );

    const [content] = await Promise.all([activePromise, prefetchPromise]);
    expect(content.chapterId).toBe(2);
    expect(preloadedUrls).toEqual([
      'https://cdn.example.com/1.webp',
      'https://cdn.example.com/2.webp',
    ]);

    // 命中缓存不重复请求
    await store.fetchChapter(2, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // bypassCache 强制重新请求
    const freshFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () =>
      createMangaChapterContent(2, [{ url: 'https://cdn.example.com/1.webp' }]),
    );
    await store.fetchChapter(2, freshFetcher, { bypassCache: true });
    expect(freshFetcher).toHaveBeenCalledTimes(1);

    // 超过 TTL 自动失效
    clock += 11_000;
    expect(store.getCached(2)).toBeUndefined();
  });

  it('省流/弱网时跳过预取，且静默吞掉预取异常不打断当前阅读', async () => {
    const preloadedUrls: Array<string> = [];
    const store = createChapterPrefetchStore({
      preloadImage: (url) => preloadedUrls.push(url),
    });

    const skippedFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () =>
      createMangaChapterContent(3, [{ url: 'https://cdn.example.com/1.webp' }]),
    );
    await store.prefetchChapter(3, skippedFetcher, { allowPrefetch: false });
    expect(skippedFetcher).not.toHaveBeenCalled();

    const failingFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () => {
      throw new Error('network down');
    });
    await expect(store.prefetchChapter(4, failingFetcher)).resolves.toBeUndefined();
    expect(store.getCached(4)).toBeUndefined();
    expect(preloadedUrls).toEqual([]);
  });
});
