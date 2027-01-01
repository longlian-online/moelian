import { ORPCError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';

import type { PublicChapterContent } from '@moelian/contracts/public';
import { createChapterPrefetchStore } from '~/lib/reader/chapter-prefetch';
import { extractRateLimitScope, isRateLimitedError } from '~/utils/orpcError';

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
  it('合并同章节并发单飞请求、缓存自然序前 2 页图像供单次接管，并支持强制刷新与 TTL 过期', async () => {
    let clock = 1000;
    const preloadedImages = new Map<string, HTMLImageElement>();
    const store = createChapterPrefetchStore({
      maxEntries: 2,
      ttlMs: 10_000,
      now: () => clock,
      preloadImage: (url) => {
        const fakeImg = { src: url } as unknown as HTMLImageElement;
        preloadedImages.set(url, fakeImg);
        return fakeImg;
      },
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
    expect([...preloadedImages.keys()]).toEqual([
      'https://cdn.example.com/1.webp',
      'https://cdn.example.com/2.webp',
    ]);

    const adoptedFirst = store.consumePrefetchedImage('https://cdn.example.com/1.webp');
    expect(adoptedFirst).toBe(preloadedImages.get('https://cdn.example.com/1.webp'));
    expect(store.consumePrefetchedImage('https://cdn.example.com/1.webp')).toBeUndefined();

    await store.fetchChapter(2, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    const freshFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () =>
      createMangaChapterContent(2, [{ url: 'https://cdn.example.com/1.webp' }]),
    );
    await store.fetchChapter(2, freshFetcher, { bypassCache: true });
    expect(freshFetcher).toHaveBeenCalledTimes(1);

    clock += 11_000;
    expect(store.consumePrefetchedImage('https://cdn.example.com/2.webp')).toBeUndefined();
    await store.fetchChapter(2, freshFetcher);
    expect(freshFetcher).toHaveBeenCalledTimes(2);
  });

  it('省流与弱网时跳过预取，并静默吞掉预取异常不污染缓存', async () => {
    const preloadedUrls: Array<string> = [];
    const store = createChapterPrefetchStore({
      preloadImage: (url) => {
        preloadedUrls.push(url);
        return undefined;
      },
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

    const recoveryFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () =>
      createMangaChapterContent(4, [{ url: 'https://cdn.example.com/1.webp' }]),
    );
    await store.fetchChapter(4, recoveryFetcher);
    expect(recoveryFetcher).toHaveBeenCalledTimes(1);
    expect(preloadedUrls).toEqual([]);
  });

  it('支持小说章节预取前 2 张插画并跳过纯文本块与重复 URL，且支持单次领养', async () => {
    const preloadedUrls: Array<string> = [];
    const preloadedImages = new Map<string, HTMLImageElement>();
    const store = createChapterPrefetchStore({
      preloadImage: (url) => {
        preloadedUrls.push(url);
        const fakeImg = { src: url } as unknown as HTMLImageElement;
        preloadedImages.set(url, fakeImg);
        return fakeImg;
      },
    });

    const novelChapter: PublicChapterContent = {
      chapterId: 10,
      contentType: 'Novel',
      pageCount: null,
      wordCount: 500,
      work: {
        id: 2,
        title: '测试小说',
        author: '作者',
        serialStatus: 'Serializing',
      },
      novel: {
        blocks: [
          { type: 'text', content: '第一章正文' },
          { type: 'img', url: 'https://cdn.example.com/illus-1.webp', width: 900, height: 1200 },
          { type: 'text', content: '第二段正文' },
          { type: 'img', url: 'https://cdn.example.com/illus-2.webp', width: 900, height: 1200 },
          { type: 'img', url: 'https://cdn.example.com/illus-3.webp', width: 900, height: 1200 },
        ],
      },
      chapters: [{ id: 10, title: '第一章', sortOrder: 1, pageCount: null, wordCount: 500 }],
    };

    const fetcher = vi.fn<() => Promise<PublicChapterContent>>(async () => novelChapter);
    await store.prefetchChapter(10, fetcher);

    expect(preloadedUrls).toEqual([
      'https://cdn.example.com/illus-1.webp',
      'https://cdn.example.com/illus-2.webp',
    ]);
    expect(store.consumePrefetchedImage('https://cdn.example.com/illus-1.webp')).toBe(
      preloadedImages.get('https://cdn.example.com/illus-1.webp'),
    );
    expect(store.consumePrefetchedImage('https://cdn.example.com/illus-1.webp')).toBeUndefined();
    expect(store.consumePrefetchedImage('https://cdn.example.com/illus-2.webp')).toBe(
      preloadedImages.get('https://cdn.example.com/illus-2.webp'),
    );

    const fetched = await store.fetchChapter(10, fetcher);
    expect(fetched).toBe(novelChapter);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('跨签名窗口仅 token/t 变化时仍可按稳定资源键领养已预取图像', async () => {
    const preloaded = new Map<string, HTMLImageElement>();
    const store = createChapterPrefetchStore({
      preloadImage: (url) => {
        const fakeImg = { src: url } as unknown as HTMLImageElement;
        preloaded.set(url, fakeImg);
        return fakeImg;
      },
    });
    const oldUrl =
      'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=old&t=100';
    const newUrl =
      'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=new&t=200';
    await store.prefetchChapter(12, async () => createMangaChapterContent(12, [{ url: oldUrl }]));
    expect(store.consumePrefetchedImage(newUrl)).toBe(preloaded.get(oldUrl));
  });

  it('默认可缓存 15 话章节内容，预取命中 429 时按 Retry-After 静默退避且不污染主动拉取', async () => {
    let clock = 1_000;
    const store = createChapterPrefetchStore({
      now: () => clock,
      preloadImage: () => undefined,
    });

    const fetcher = vi.fn<(id: number) => Promise<PublicChapterContent>>(async (id) =>
      createMangaChapterContent(id, [{ url: `https://cdn.example.com/${id}.webp` }]),
    );
    for (let id = 1; id <= 15; id += 1) {
      await store.fetchChapter(id, () => fetcher(id));
    }
    // 第 1 话仍在 15 条默认缓存内，二次读取不再发起请求
    await store.fetchChapter(1, () => fetcher(1));
    expect(fetcher).toHaveBeenCalledTimes(15);

    const rateLimitError = new ORPCError('TOO_MANY_REQUESTS', {
      data: { retryAfterSeconds: 45, scope: 'ip' },
    });
    expect(isRateLimitedError(rateLimitError)).toBe(true);
    expect(extractRateLimitScope(rateLimitError)).toBe('ip');

    const blockedPrefetch = vi
      .fn<() => Promise<PublicChapterContent>>()
      .mockRejectedValue(rateLimitError);
    await expect(store.prefetchChapter(16, blockedPrefetch)).resolves.toBeUndefined();
    expect(blockedPrefetch).toHaveBeenCalledTimes(1);

    // 冷却期（45s）内再次预取应直接静默跳过
    clock += 10_000;
    await store.prefetchChapter(17, blockedPrefetch);
    expect(blockedPrefetch).toHaveBeenCalledTimes(1);

    // 冷却结束后恢复允许预取
    clock += 40_000;
    const recoveredFetcher = vi.fn<() => Promise<PublicChapterContent>>(async () =>
      createMangaChapterContent(17, [{ url: 'https://cdn.example.com/17.webp' }]),
    );
    await store.prefetchChapter(17, recoveredFetcher);
    expect(recoveredFetcher).toHaveBeenCalledTimes(1);
  });
});
