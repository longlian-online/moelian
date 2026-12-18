// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, defineComponent, h, nextTick, ref } from 'vue';
import type { Ref } from 'vue';

import { useDiscreteMangaReader } from '~/composables/useDiscreteMangaReader';
import { useReaderImageLoader } from '~/composables/useReaderImageLoader';
import { useReaderPreloadPolicy } from '~/composables/useReaderPreloadPolicy';
import { buildSinglePagePreloadTargets } from '~/lib/manga/discrete-window';
import { IDLE_IMAGE_LOAD_ENTRY } from '~/lib/reader/preload-scheduler';

const deviceState = vi.hoisted(() => ({
  isMobile: null as Ref<boolean> | null,
}));

vi.mock('#app/composables/state', () => ({
  useState: () => {
    deviceState.isMobile ??= ref(false);
    return deviceState.isMobile;
  },
}));

class FakeImage {
  static instances: Array<FakeImage> = [];

  decoding = '';
  fetchPriority = '';
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  private currentSrc = '';
  private listeners = new Map<string, Set<() => void>>();

  constructor() {
    FakeImage.instances.push(this);
  }

  get src(): string {
    return this.currentSrc;
  }

  set src(value: string) {
    this.currentSrc = value;
  }

  addEventListener(type: string, listener: () => void, options?: { signal?: AbortSignal }) {
    if (options?.signal?.aborted) return;
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(listener);
    options?.signal?.addEventListener('abort', () => bucket.delete(listener), { once: true });
  }

  decode(): Promise<void> {
    return Promise.resolve();
  }

  succeed(width = 1000, height = 1400) {
    this.naturalWidth = width;
    this.naturalHeight = height;
    this.complete = true;
    const bucket = this.listeners.get('load');
    if (!bucket) return;
    this.listeners.delete('load');
    for (const listener of bucket) {
      listener();
    }
  }
}

let dispose: (() => void) | undefined;

const mountComposable = <T>(setup: () => T): T => {
  let result!: T;
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(
    defineComponent({
      setup() {
        result = setup();
        return () => h('div');
      },
    }),
  );
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return result;
};

beforeEach(() => {
  FakeImage.instances = [];
  deviceState.isMobile = ref(false);
  vi.stubGlobal('Image', FakeImage);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useReaderPreloadPolicy & useReaderImageLoader & useDiscreteMangaReader', () => {
  it('响应式跟踪网络切档并在卸载时解绑监听', async () => {
    const listeners = new Set<() => void>();
    const connection = {
      saveData: false,
      effectiveType: '2g',
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal('navigator', { connection });

    const policy = mountComposable(() => useReaderPreloadPolicy());
    expect(policy.value.concurrency).toBe(2);
    expect(policy.value.allowChapterPrefetch).toBe(false);

    connection.effectiveType = '4g';
    for (const listener of listeners) listener();
    await nextTick();

    expect(policy.value.concurrency).toBe(4);
    expect(policy.value.allowChapterPrefetch).toBe(true);

    dispose?.();
    dispose = undefined;
    expect(listeners.size).toBe(0);
  });

  it('章节页表切换时重建调度器，默认返回单一真源初始态', async () => {
    const pages = ref([
      { url: 'https://cdn.example.com/1.webp' },
      { url: 'https://cdn.example.com/2.webp' },
    ]);
    const loader = mountComposable(() => useReaderImageLoader(pages));

    expect(loader.getPageState(99)).toBe(IDLE_IMAGE_LOAD_ENTRY);

    loader.setTargets([{ index: 0, priority: 'high', shouldDecode: true }]);
    expect(FakeImage.instances).toHaveLength(1);
    expect(FakeImage.instances[0]?.src).toBe('https://cdn.example.com/1.webp');

    pages.value = [{ url: 'https://cdn.example.com/next-1.webp' }];
    await nextTick();

    expect(FakeImage.instances[0]?.src).toBe('');
    expect(FakeImage.instances).toHaveLength(2);
    expect(FakeImage.instances[1]?.src).toBe('https://cdn.example.com/next-1.webp');
  });

  it('横屏滑块拖动期间暂停调度且不泄露并发槽，向回拖至首页松手后按顺向重新前瞻', async () => {
    vi.stubGlobal('navigator', {
      connection: {
        saveData: true,
        effectiveType: '2g',
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    const pages = ref(
      Array.from({ length: 12 }, (_, index) => ({
        url: `https://cdn.example.com/${index}.webp`,
      })),
    );
    const totalUnits = computed(() => pages.value.length);
    const reportedPages: Array<number> = [];

    const reader = mountComposable(() =>
      useDiscreteMangaReader({
        pages,
        totalUnits,
        resolveInitialUnit: () => 9,
        buildTargets: ({ currentUnit, direction, policy }) =>
          buildSinglePagePreloadTargets({
            currentIndex: currentUnit,
            totalPages: totalUnits.value,
            direction,
            policy,
          }),
        onUnitChange: (pageIndex) => reportedPages.push(pageIndex),
      }),
    );

    expect(reader.currentUnit.value).toBe(9);
    expect(reportedPages).toEqual([]);
    expect(FakeImage.instances.map((img) => img.src)).toEqual([
      'https://cdn.example.com/9.webp',
      'https://cdn.example.com/10.webp',
    ]);

    reader.onSliderStart();
    reader.onSliderUpdate(5);
    reader.onSliderUpdate(1);
    await nextTick();

    expect(reader.currentUnit.value).toBe(9);
    expect(reader.sliderValue.value).toBe(1);
    expect(FakeImage.instances).toHaveLength(2);

    reader.onSliderEnd(1);
    await nextTick();

    expect(reader.currentUnit.value).toBe(0);
    expect(reportedPages.at(-1)).toBe(0);
    expect(FakeImage.instances[0]?.src).toBe('');
    expect(FakeImage.instances[1]?.src).toBe('');
    expect(FakeImage.instances.slice(2).map((img) => img.src)).toEqual([
      'https://cdn.example.com/0.webp',
      'https://cdn.example.com/1.webp',
    ]);
    expect(reader.loader.getPageState(2).status).toBe('queued');

    FakeImage.instances[2]?.succeed();
    await vi.waitFor(() => {
      expect(reader.loader.getPageState(0).status).toBe('ready');
    });
    expect(FakeImage.instances.at(-1)?.src).toBe('https://cdn.example.com/2.webp');
  });

  it('同章重复插画 URL 按出现序号独立建槽，不互相抢占活 HTMLImageElement', async () => {
    const repeatedIllustrations = ref([
      { url: 'https://cdn.example.com/repeated.webp' },
      { url: 'https://cdn.example.com/repeated.webp' },
    ]);
    const loader = mountComposable(() => useReaderImageLoader(repeatedIllustrations));
    loader.setMountedIndices(new Set([0, 1]));
    loader.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);

    expect(FakeImage.instances).toHaveLength(2);
    FakeImage.instances[0]?.succeed(800, 1200);
    FakeImage.instances[1]?.succeed(800, 1200);

    await vi.waitFor(() => {
      expect(loader.getPageState(0).status).toBe('ready');
      expect(loader.getPageState(1).status).toBe('ready');
    });

    const firstEl = loader.getImageElement(0);
    const secondEl = loader.getImageElement(1);
    expect(firstEl).toBeDefined();
    expect(secondEl).toBeDefined();
    expect(firstEl).not.toBe(secondEl);
  });
});
