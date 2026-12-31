// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, defineComponent, h, nextTick, ref } from 'vue';
import type { Component, Ref } from 'vue';
import { createVuetify } from 'vuetify';

import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterMangaPage } from '@moelian/contracts/public';
import MangaDoublePageReader from '~/components/manga/MangaDoublePageReader.vue';
import MangaSinglePageReader from '~/components/manga/MangaSinglePageReader.vue';
import MangaVerticalReader from '~/components/manga/MangaVerticalReader.vue';
import NovelReadingContent from '~/components/novel/NovelReadingContent.vue';
import { provideMangaReaderContext } from '~/composables/useMangaReaderContext';
import type { NovelReadingBlock } from '~/types/novel-content';

const deviceState = vi.hoisted(() => ({
  isMobile: null as Ref<boolean> | null,
}));

vi.mock('#app/composables/state', () => ({
  useState: () => {
    deviceState.isMobile ??= ref(false);
    return deviceState.isMobile;
  },
}));

interface TrackedImageRecord {
  element: HTMLImageElement;
  getSrc: () => string;
  succeed: (width?: number, height?: number) => void;
  fail: () => void;
}

const trackedImages: Array<TrackedImageRecord> = [];

// 构造真实的 HTMLImageElement，确保 useAttachedReaderImage 可直接 replaceChildren 挂载至 DOM。
const MockImage = function MockImage(): HTMLImageElement {
  const img = document.createElement('img');
  let currentSrc = '';
  let naturalWidth = 0;
  let naturalHeight = 0;
  let complete = false;

  Object.defineProperties(img, {
    src: {
      configurable: true,
      get: () => currentSrc,
      set: (value: string) => {
        currentSrc = value;
        img.setAttribute('data-mock-src', value);
      },
    },
    naturalWidth: { configurable: true, get: () => naturalWidth },
    naturalHeight: { configurable: true, get: () => naturalHeight },
    complete: { configurable: true, get: () => complete },
  });
  img.decode = () => Promise.resolve();

  trackedImages.push({
    element: img,
    getSrc: () => currentSrc,
    succeed: (width = 1000, height = 1400) => {
      naturalWidth = width;
      naturalHeight = height;
      complete = true;
      img.dispatchEvent(new Event('load'));
    },
    fail: () => {
      img.dispatchEvent(new Event('error'));
    },
  });
  return img;
};

const MockImageConstructor = MockImage as unknown as typeof Image;

let ioCreateCount = 0;

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = '0px';
  readonly scrollMargin = '0px';
  readonly thresholds: ReadonlyArray<number> = [0];

  constructor(private readonly callback: IntersectionObserverCallback) {
    ioCreateCount += 1;
  }

  observe(target: Element): void {
    this.callback(
      [
        {
          target,
          isIntersecting: true,
          intersectionRatio: 1,
          boundingClientRect: target.getBoundingClientRect(),
          intersectionRect: target.getBoundingClientRect(),
          rootBounds: null,
          time: 0,
        },
      ],
      this,
    );
  }

  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): Array<IntersectionObserverEntry> {
    return [];
  }
}

class FakeResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const makeSignedMangaPages = (suffix: string): Array<PublicChapterMangaPage> => [
  {
    url: `https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=p1_${suffix}&t=${suffix}`,
    width: 1000,
    height: 1400,
  },
  {
    url: `https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp?token=p2_${suffix}&t=${suffix}`,
    width: 1000,
    height: 1400,
  },
];

const makeSignedNovelBlocks = (suffix: string): Array<NovelReadingBlock> => {
  const url1 = `https://storage.moelian.longlian.online/ExtractNovel/n1/placeholder_1.webp!novel_img?token=i1_${suffix}&t=${suffix}`;
  const url2 = `https://storage.moelian.longlian.online/ExtractNovel/n1/placeholder_2.webp!novel_img?token=i2_${suffix}&t=${suffix}`;
  return [
    { id: 'text-0', type: 'text', content: '第一段正文。' },
    {
      id: `img-1-${normalizeImageResourceKey(url1)}`,
      type: 'img',
      imageIndex: 0,
      url: url1,
      label: '插画1-1',
    },
    {
      id: `img-2-${normalizeImageResourceKey(url2)}`,
      type: 'img',
      imageIndex: 1,
      url: url2,
      label: '插画1-2',
    },
  ];
};

let cleanup: (() => void) | undefined;

const mountWithVuetify = (rootComponent: Component): HTMLDivElement => {
  const host = document.createElement('div');
  document.body.append(host);
  const pinia = createPinia();
  setActivePinia(pinia);
  const vuetify = createVuetify();
  const app = createApp(rootComponent);
  app.use(pinia);
  app.use(vuetify);
  app.mount(host);
  cleanup = () => {
    app.unmount();
    host.remove();
  };
  return host;
};

const provideDefaultMangaContext = () => {
  provideMangaReaderContext({
    readerMenu: ref(false),
    boundaryMessage: ref(''),
    chapterEndVisible: ref(false),
    toggleFullscreen: () => {},
    topVisible: ref(false),
    chapterId: computed(() => 101),
    doublePageActive: computed(() => false),
    scrollDirection: ref(false),
    readingMode: ref(false),
  });
};

beforeEach(() => {
  trackedImages.length = 0;
  ioCreateCount = 0;
  deviceState.isMobile = ref(false);
  vi.stubGlobal('Image', MockImageConstructor);
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('阅读器全页跨签名窗口换签 DOM 保活回归', () => {
  it('MangaVerticalReader 全页更换 token/t 时不卸载已就绪画页容器与 <img> DOM', async () => {
    const pages = ref(makeSignedMangaPages('100'));
    const host = mountWithVuetify(
      defineComponent({
        setup() {
          provideDefaultMangaContext();
          return () => h(MangaVerticalReader, { pages: pages.value, chapters: [] });
        },
      }),
    );

    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(2);
    });
    const firstSheetBefore = host.querySelectorAll('.manga-page-sheet')[0];
    expect(firstSheetBefore).toBeTruthy();

    // 第 1 页就绪并挂载到真实 DOM
    trackedImages[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });
    const attachedImgBefore = firstSheetBefore?.querySelector('img');
    expect(attachedImgBefore).toBe(trackedImages[0]?.element);

    // 模拟跨 2 小时窗口续签：整章所有页的 token 与 t 同时变化
    pages.value = makeSignedMangaPages('200');
    await nextTick();
    await nextTick();

    const firstSheetAfter = host.querySelectorAll('.manga-page-sheet')[0];
    expect(firstSheetAfter).toBe(firstSheetBefore);
    expect(firstSheetAfter?.querySelector('img')).toBe(attachedImgBefore);
    expect(attachedImgBefore?.isConnected).toBe(true);
  });

  it('MangaVerticalReader 追加下一章时保活前章 DOM 并在章间渲染零高预留黑框', async () => {
    const firstChapterPages = makeSignedMangaPages('100');
    const secondChapterPages: Array<PublicChapterMangaPage> = [
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000101.webp?token=c2_1&t=100',
        width: 1000,
        height: 1400,
      },
    ];
    const segments = ref([{ chapterId: 101, pages: firstChapterPages }]);
    const host = mountWithVuetify(
      defineComponent({
        setup() {
          provideDefaultMangaContext();
          return () =>
            h(MangaVerticalReader, {
              pages: firstChapterPages,
              segments: segments.value,
              chapters: [],
              hasNextChapter: segments.value.length === 1,
            });
        },
      }),
    );

    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(2);
    });
    const firstSheetBefore = host.querySelectorAll('.manga-page-sheet')[0];
    trackedImages[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });
    const attachedImgBefore = firstSheetBefore?.querySelector('img');
    expect(host.querySelectorAll('.manga-chapter-interstitial')).toHaveLength(0);

    segments.value = [
      { chapterId: 101, pages: firstChapterPages },
      { chapterId: 102, pages: secondChapterPages },
    ];
    await nextTick();
    await nextTick();

    const sheetsAfter = host.querySelectorAll('.manga-page-sheet');
    expect(sheetsAfter).toHaveLength(3);
    expect(sheetsAfter[0]).toBe(firstSheetBefore);
    expect(sheetsAfter[0]?.querySelector('img')).toBe(attachedImgBefore);
    expect(attachedImgBefore?.isConnected).toBe(true);

    const interstitial = host.querySelector('.manga-chapter-interstitial');
    expect(interstitial).toBeTruthy();
    expect(interstitial?.getAttribute('data-chapter-interstitial-after')).toBe('101');
    expect(interstitial?.getAttribute('data-chapter-interstitial-before')).toBe('102');
    expect(interstitial?.getAttribute('aria-hidden')).toBe('true');

    await vi.waitFor(() => {
      expect(trackedImages.some((item) => item.getSrc().includes('000101.webp'))).toBe(true);
    });
  });

  it('MangaVerticalReader 前插上一章时保活当前章 DOM、插入零高黑框并补偿锚点滚动位移', async () => {
    const currentChapterPages = makeSignedMangaPages('100');
    const prevChapterPages: Array<PublicChapterMangaPage> = [
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000099.webp?token=c0_1&t=100',
        width: 1000,
        height: 1400,
      },
    ];
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const segments = ref([{ chapterId: 101, pages: currentChapterPages }]);
    const host = mountWithVuetify(
      defineComponent({
        setup() {
          provideDefaultMangaContext();
          return () =>
            h(MangaVerticalReader, {
              pages: currentChapterPages,
              segments: segments.value,
              chapters: [],
              hasPrevChapter: segments.value.length === 1,
            });
        },
      }),
    );

    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(2);
    });
    const currentFirstSheet = host.querySelectorAll('.manga-page-sheet')[0];
    if (!currentFirstSheet) throw new Error('expected current first sheet');
    trackedImages[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });
    const attachedImgBefore = currentFirstSheet.querySelector('img');

    // 模拟前插上一章 DOM 落地后使当前锚点页下移 1400px，验证在 patch 前采基准并在 patch 后补偿滚动
    vi.spyOn(currentFirstSheet, 'getBoundingClientRect').mockImplementation(() => {
      const prepended = host.querySelectorAll('.manga-page-sheet').length > 2;
      return new DOMRect(0, prepended ? 1400 : 0, 720, 1400);
    });
    segments.value = [
      { chapterId: 100, pages: prevChapterPages },
      { chapterId: 101, pages: currentChapterPages },
    ];
    await nextTick();
    await nextTick();

    const sheetsAfter = host.querySelectorAll('.manga-page-sheet');
    expect(sheetsAfter).toHaveLength(3);
    expect(sheetsAfter[1]).toBe(currentFirstSheet);
    expect(sheetsAfter[1]?.querySelector('img')).toBe(attachedImgBefore);
    expect(attachedImgBefore?.isConnected).toBe(true);
    expect(scrollBySpy).toHaveBeenCalledWith(0, 1400);

    const interstitial = host.querySelector('.manga-chapter-interstitial');
    expect(interstitial?.getAttribute('data-chapter-interstitial-after')).toBe('100');
    expect(interstitial?.getAttribute('data-chapter-interstitial-before')).toBe('101');

    // 模拟继续向下滑：2 章窗口向前滑至 [101, 102]，释放 100 并补偿负向滚动位移、保活 101 DOM
    scrollBySpy.mockClear();
    const nextChapterPages: Array<PublicChapterMangaPage> = [
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000102.webp?token=c2_1&t=100',
        width: 1000,
        height: 1400,
      },
    ];
    vi.spyOn(currentFirstSheet, 'getBoundingClientRect').mockImplementation(() => {
      const hasPrev = host.querySelector('[data-chapter-id="100"]') !== null;
      return new DOMRect(0, hasPrev ? 1400 : 0, 720, 1400);
    });
    segments.value = [
      { chapterId: 101, pages: currentChapterPages },
      { chapterId: 102, pages: nextChapterPages },
    ];
    await nextTick();
    await nextTick();

    expect(host.querySelector('[data-chapter-id="100"]')).toBeNull();
    const forwardSheets = host.querySelectorAll('.manga-page-sheet');
    expect(forwardSheets).toHaveLength(3);
    expect(forwardSheets[0]).toBe(currentFirstSheet);
    expect(forwardSheets[0]?.querySelector('img')).toBe(attachedImgBefore);
    expect(attachedImgBefore?.isConnected).toBe(true);
    expect(scrollBySpy).toHaveBeenCalledWith(0, -1400);
  });

  it('MangaSinglePageReader 与 MangaDoublePageReader 全页换签时不重建画页槽位 DOM', async () => {
    const singlePages = ref(makeSignedMangaPages('100'));
    const singleHost = mountWithVuetify(
      defineComponent({
        setup() {
          provideDefaultMangaContext();
          return () => h(MangaSinglePageReader, { pages: singlePages.value, chapters: [] });
        },
      }),
    );
    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(1);
    });
    trackedImages[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });
    const singleFrameBefore = singleHost.querySelector('.manga-page-frame');
    const singleImgBefore = trackedImages[0]?.element;

    singlePages.value = makeSignedMangaPages('200');
    await nextTick();
    await nextTick();

    expect(singleHost.querySelector('.manga-page-frame')).toBe(singleFrameBefore);
    expect(singleImgBefore?.isConnected).toBe(true);
    cleanup?.();
    cleanup = undefined;

    trackedImages.length = 0;
    const doublePages = ref(makeSignedMangaPages('100'));
    const doubleHost = mountWithVuetify(
      defineComponent({
        setup() {
          provideDefaultMangaContext();
          return () => h(MangaDoublePageReader, { pages: doublePages.value, chapters: [] });
        },
      }),
    );
    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(1);
    });
    trackedImages[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });
    const doubleSlotBefore = doubleHost.querySelector('.double-page-slot');
    const doubleImgBefore = trackedImages[0]?.element;

    doublePages.value = makeSignedMangaPages('200');
    await nextTick();
    await nextTick();

    expect(doubleHost.querySelector('.double-page-slot')).toBe(doubleSlotBefore);
    expect(doubleImgBefore?.isConnected).toBe(true);
  });

  it('NovelReadingContent 全插画换签时不重建 IntersectionObserver 且保留老章实测宽高比', async () => {
    const blocks = ref(makeSignedNovelBlocks('100'));
    const host = mountWithVuetify(
      defineComponent({
        setup() {
          return () => h(NovelReadingContent, { loadedContent: blocks.value });
        },
      }),
    );

    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(1);
    });
    const ioCountBefore = ioCreateCount;
    const blockBefore = host.querySelectorAll('.novel-reading-block')[1];

    // 老章无后端尺寸，第 1 张插画按 800×1200 完成加载并写入客户端 measuredRatios
    trackedImages[0]?.succeed(800, 1200);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
      const frame = host.querySelector<HTMLElement>('.novel-illustration-frame');
      expect(frame?.style.aspectRatio).toContain(String(800 / 1200));
    });
    const attachedImgBefore = trackedImages[0]?.element;
    const aspectRatioBefore = host.querySelector<HTMLElement>('.novel-illustration-frame')?.style
      .aspectRatio;

    // 模拟跨窗口续签：全部插画 URL 同时更换 token 与 t
    blocks.value = makeSignedNovelBlocks('200');
    await nextTick();
    await nextTick();

    expect(ioCreateCount).toBe(ioCountBefore);
    expect(host.querySelectorAll('.novel-reading-block')[1]).toBe(blockBefore);
    expect(attachedImgBefore?.isConnected).toBe(true);
    expect(host.querySelector<HTMLElement>('.novel-illustration-frame')?.style.aspectRatio).toBe(
      aspectRatioBefore,
    );
  });

  it('NovelReadingContent 2 章滑动窗口前插与释放旧章时保活当前章插画并补偿锚点滚动', async () => {
    const ch1Blocks = makeSignedNovelBlocks('100');
    const ch0Blocks: Array<NovelReadingBlock> = [
      { id: '10:text-0', type: 'text', content: '上一章末尾段落。' },
    ];
    const ch2Blocks: Array<NovelReadingBlock> = [
      { id: '12:text-0', type: 'text', content: '下一章开头段落。' },
    ];
    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const segments = ref([{ chapterId: 11, chapterTitle: '第十一章', blocks: ch1Blocks }]);
    const host = mountWithVuetify(
      defineComponent({
        setup() {
          return () =>
            h(NovelReadingContent, {
              loadedContent: ch1Blocks,
              segments: segments.value,
            });
        },
      }),
    );

    await vi.waitFor(() => {
      expect(trackedImages.length).toBeGreaterThanOrEqual(1);
    });
    trackedImages[0]?.succeed(900, 1200);
    await vi.waitFor(() => {
      expect(trackedImages[0]?.element.isConnected).toBe(true);
    });

    const anchorParagraph = host.querySelector<HTMLElement>(
      '[data-novel-chapter="11"] [data-reading-block="0"]',
    );
    const ch1ImgBefore = trackedImages[0]?.element;
    if (!anchorParagraph) throw new Error('expected anchor paragraph');

    // 前插第 10 章：锚点段落下移 900px，应补偿 +900px 且保留第 11 章插画 DOM
    vi.spyOn(anchorParagraph, 'getBoundingClientRect').mockImplementation(() => {
      const hasCh10 = host.querySelector('[data-novel-chapter="10"]') !== null;
      return new DOMRect(0, hasCh10 ? 920 : 20, 600, 40);
    });
    segments.value = [
      { chapterId: 10, chapterTitle: '第十章', blocks: ch0Blocks },
      { chapterId: 11, chapterTitle: '第十一章', blocks: ch1Blocks },
    ];
    await nextTick();
    await nextTick();

    expect(scrollBySpy).toHaveBeenCalledWith(0, 900);
    expect(ch1ImgBefore?.isConnected).toBe(true);
    const interstitial = host.querySelector('.novel-chapter-interstitial');
    expect(interstitial?.getAttribute('data-chapter-interstitial-after')).toBe('10');
    expect(interstitial?.getAttribute('data-chapter-interstitial-before')).toBe('11');

    // 向前滑动释放第 10 章并追加第 12 章：锚点段落上移 900px，应补偿 -900px 且释放第 10 章 DOM
    scrollBySpy.mockClear();
    segments.value = [
      { chapterId: 11, chapterTitle: '第十一章', blocks: ch1Blocks },
      { chapterId: 12, chapterTitle: '第十二章', blocks: ch2Blocks },
    ];
    await nextTick();
    await nextTick();

    expect(host.querySelector('[data-novel-chapter="10"]')).toBeNull();
    expect(host.querySelector('[data-novel-chapter="12"]')).toBeTruthy();
    expect(ch1ImgBefore?.isConnected).toBe(true);
    expect(scrollBySpy).toHaveBeenCalledWith(0, -900);
  });
});
