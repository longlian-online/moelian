import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, reactive, ref, toValue } from 'vue';
import type { EffectScope } from 'vue';

import { OG_BRAND_COPY } from '#shared/seo/og-card';
import { PAGE_CANONICAL_LINK_KEY, PAGE_SEO_JSONLD_KEY, SEO_ROBOTS } from '#shared/seo/site-meta';
import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import type { PublicWorkDetail } from '@moelian/contracts/public';
import { useClassifySeo, usePageSeo, useWorkSeo } from '~/composables/usePageSeo';

const headMocks = vi.hoisted(() => {
  const useHead = vi.fn<(input: Record<string, unknown>) => void>();
  const useSeoMeta = vi.fn<(input: Record<string, unknown>) => void>();
  const defineOgImage =
    vi.fn<
      (component: string, props: Record<string, unknown>, options?: Record<string, unknown>) => void
    >();
  return { useHead, useSeoMeta, defineOgImage };
});

const mockRoute = reactive({ path: '/MANGA/101/' });

vi.mock('#app/composables/head', () => ({
  useHead: headMocks.useHead,
  useSeoMeta: headMocks.useSeoMeta,
}));
vi.mock('#og-image/app', () => ({
  defineOgImage: headMocks.defineOgImage,
}));
vi.mock('#app/composables/router', () => ({
  useRoute: () => mockRoute,
}));
vi.mock('#app/composables/url', () => ({
  useRequestURL: () => new URL('http://127.0.0.1:3000/manga/101'),
}));
vi.mock('#app/nuxt', () => ({
  useNuxtApp: () => ({
    runWithContext: <T>(fn: () => T): T => fn(),
  }),
  useRuntimeConfig: () => ({
    // 镜像 Nuxt 客户端私有 runtimeConfig Proxy：若前端误读 apiInternalBaseUrl 立即抛错。
    get apiInternalBaseUrl(): string {
      throw new Error('[NUXT_E1003] private runtimeConfig.apiInternalBaseUrl accessed on client');
    },
    public: {
      siteUrl: 'https://moelian.longlian.online/',
      apiBaseUrl: 'http://localhost:3001',
      ogImageAllowedOrigins: '',
    },
  }),
}));

const resolveField = (value: unknown): unknown => toValue(value);

const makeSampleWork = (id: number, title: string): PublicWorkDetail => ({
  id,
  title,
  coverUrl: `https://storage.moelian.longlian.online/Cover/${id}.webp!cover_md`,
  shareCoverUrl: `https://storage.moelian.longlian.online/Cover/${id}.webp!cover_share`,
  author: '仲谷鳰',
  group: '星尘汉化组',
  contentType: ContentType.Manga,
  lengthType: LengthType.Long,
  serialStatus: SerialStatus.Completed,
  description: '校园百合经典。',
  tags: [
    { id: 1, name: '校园', kind: TagKind.Genre },
    { id: 2, name: 'HE', kind: TagKind.Ending },
  ],
  publishedChapterCount: 45,
  lastChapterSortOrder: 45,
  lastChapterPublishedAt: '2026-12-20T08:00:00.000Z',
  publishedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
  lastChapterTitle: '第四十五话',
  chapters: [{ id: 1001, title: '第一话', sortOrder: 1, pageCount: 32, wordCount: null }],
});

let currentScope: EffectScope | undefined;

const runInScope = <T>(fn: () => T): T => {
  currentScope?.stop();
  const scope = effectScope();
  currentScope = scope;
  const result = scope.run(fn);
  if (result === undefined) {
    throw new Error('effectScope failed to run test setup');
  }
  return result;
};

beforeEach(() => {
  mockRoute.path = '/MANGA/101/';
  headMocks.useHead.mockReset();
  headMocks.useSeoMeta.mockReset();
  headMocks.defineOgImage.mockReset();
});

afterEach(() => {
  currentScope?.stop();
  currentScope = undefined;
  vi.restoreAllMocks();
});

describe('usePageSeo 统一入口', () => {
  it('原子写入规范 canonical、Open Graph 与动态 robots，不手写冗余 twitter:* 也不硬编码兜底图尺寸', () => {
    const indexable = ref(true);
    const result = runInScope(() =>
      usePageSeo({
        title: '漫画列表',
        description: '精选漫画列表',
        indexable,
      }),
    );

    expect(result.canonicalUrl.value).toBe('https://moelian.longlian.online/manga/101');
    expect(result.title.value).toBe('漫画列表 - moelian');
    expect(result.robots.value).toBe(SEO_ROBOTS.index);

    const seoInput = headMocks.useSeoMeta.mock.calls[0]?.[0];
    const headInput = headMocks.useHead.mock.calls[0]?.[0];
    expect(resolveField(seoInput?.title)).toBe('漫画列表 - moelian');
    expect(resolveField(seoInput?.description)).toBe('精选漫画列表');
    expect(resolveField(seoInput?.ogSiteName)).toBe('moelian');
    expect(resolveField(seoInput?.ogLocale)).toBe('zh_CN');
    expect(resolveField(seoInput?.ogUrl)).toBe('https://moelian.longlian.online/manga/101');
    expect(resolveField(seoInput?.ogImage)).toBe(
      'https://moelian.longlian.online/icons/pwa-512.png',
    );
    expect(seoInput?.ogImageWidth).toBeUndefined();
    expect(seoInput?.ogImageHeight).toBeUndefined();

    const links = headInput?.link as Array<{ key?: string; rel?: string; href?: unknown }>;
    expect(links[0]?.key).toBe(PAGE_CANONICAL_LINK_KEY);
    expect(resolveField(links[0]?.href)).toBe('https://moelian.longlian.online/manga/101');
    expect(headInput?.meta).toBeUndefined();

    indexable.value = false;
    expect(resolveField(seoInput?.robots)).toBe(SEO_ROBOTS.noindex);
  });

  it('支持 titlePlacement: prefix 输出品牌前置标题且不重复追加后缀', () => {
    const result = runInScope(() =>
      usePageSeo({
        title: '百合漫画',
        titlePlacement: 'prefix',
      }),
    );

    expect(result.title.value).toBe('moelian - 百合漫画');
    const seoInput = headMocks.useSeoMeta.mock.calls[0]?.[0];
    expect(resolveField(seoInput?.title)).toBe('moelian - 百合漫画');
    expect(resolveField(seoInput?.ogTitle)).toBe('moelian - 百合漫画');
  });

  it('useWorkSeo 分离搜索摘要与社媒简介、不传多余 description prop、省略静态 alt 并支持异步就绪与 SPA 切页', async () => {
    const work = ref<PublicWorkDetail | undefined>(makeSampleWork(101, '终将成为你'));

    runInScope(() => useWorkSeo({ work, contentType: 'manga' }));

    const seoInput = headMocks.useSeoMeta.mock.calls[0]?.[0];
    const headInput = headMocks.useHead.mock.calls[0]?.[0];

    expect(resolveField(seoInput?.title)).toBe('终将成为你 - 仲谷鳰 - 星尘汉化组 - moelian');
    expect(resolveField(seoInput?.ogType)).toBe('book');
    expect(resolveField(seoInput?.bookAuthor)).toEqual(['仲谷鳰']);
    expect(resolveField(seoInput?.bookTag)).toEqual(['校园']);
    expect(resolveField(seoInput?.ogImage)).toBeUndefined();
    expect(headMocks.defineOgImage).toHaveBeenCalledTimes(1);
    expect(headMocks.defineOgImage).toHaveBeenCalledWith(
      'MoelianCard',
      {
        variant: 'work',
        title: '终将成为你',
        author: '仲谷鳰',
        group: '星尘汉化组',
        cover: 'https://storage.moelian.longlian.online/Cover/101.webp!cover_share',
      },
      {
        width: 1200,
        height: 630,
      },
    );
    expect(resolveField(seoInput?.description)).toBe(
      '长篇漫画·已完结·共45话（校园）。校园百合经典。',
    );
    expect(String(resolveField(seoInput?.description))).not.toContain('终将成为你');
    expect(String(resolveField(seoInput?.description))).not.toContain('HE');
    expect(resolveField(seoInput?.ogDescription)).toBe('校园百合经典。');

    const scripts = resolveField(headInput?.script) as Array<{
      key?: string;
      type?: string;
      innerHTML?: string;
    }>;
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.key).toBe(PAGE_SEO_JSONLD_KEY);
    expect(scripts[0]?.innerHTML).toContain('ComicSeries');
    expect(scripts[0]?.innerHTML).not.toContain('HE');

    // 客户端复用组件切换作品路径时，响应式更新 og:image:alt 与动态 OG。
    mockRoute.path = '/manga/102';
    work.value = makeSampleWork(102, '安达与岛村');
    await nextTick();
    expect(resolveField(seoInput?.ogImageAlt)).toBe('安达与岛村 - 仲谷鳰 封面');
    expect(headMocks.defineOgImage).toHaveBeenCalledTimes(2);
    expect(headMocks.defineOgImage).toHaveBeenLastCalledWith(
      'MoelianCard',
      expect.objectContaining({ title: '安达与岛村' }),
      { width: 1200, height: 630 },
    );
  });

  it('useWorkSeo 支持 SPA 懒加载初始 undefined 后异步就绪触发动态 OG', async () => {
    mockRoute.path = '/manga/103';
    const work = ref<PublicWorkDetail | undefined>(undefined);
    runInScope(() => useWorkSeo({ work, contentType: 'manga' }));

    expect(headMocks.defineOgImage).not.toHaveBeenCalled();

    work.value = makeSampleWork(103, '柑橘味香气');
    await nextTick();

    expect(headMocks.defineOgImage).toHaveBeenCalledTimes(1);
    expect(headMocks.defineOgImage).toHaveBeenCalledWith(
      'MoelianCard',
      expect.objectContaining({ title: '柑橘味香气' }),
      { width: 1200, height: 630 },
    );
  });

  it('useClassifySeo 在可收录时注入 CollectionPage JSON-LD，降级 noindex 时省略 JSON-LD 与 OG', () => {
    mockRoute.path = '/classify/1';
    const indexable = ref(true);
    const tagNames = ref(['校园']);

    runInScope(() =>
      useClassifySeo({
        tagNames,
        totalWorks: 8,
        indexable,
        works: [
          {
            id: 101,
            title: '终将成为你',
            coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_sm',
            author: '仲谷鳰',
            group: null,
            contentType: ContentType.Manga,
            lengthType: LengthType.Long,
            serialStatus: SerialStatus.Completed,
            description: '简介',
            tags: [],
            publishedChapterCount: 45,
            lastChapterSortOrder: 45,
            lastChapterPublishedAt: null,
          },
        ],
      }),
    );

    const seoInput = headMocks.useSeoMeta.mock.calls[0]?.[0];
    const headInput = headMocks.useHead.mock.calls[0]?.[0];

    expect(resolveField(seoInput?.title)).toBe('校园 - 作品分类 - moelian');
    expect(String(resolveField(seoInput?.description))).toContain('8');
    expect(String(resolveField(seoInput?.description))).toContain('校园');
    expect(String(resolveField(seoInput?.description))).toContain('《终将成为你》');
    expect(resolveField(seoInput?.robots)).toBe(SEO_ROBOTS.index);
    expect(headMocks.defineOgImage).toHaveBeenCalledWith(
      'MoelianCard',
      {
        variant: 'page',
        title: '校园',
        subtitle: OG_BRAND_COPY.classifyTagSubtitle,
      },
      {
        width: 1200,
        height: 630,
      },
    );
    const scriptsWhenIndexable = resolveField(headInput?.script) as Array<{ innerHTML?: string }>;
    expect(scriptsWhenIndexable).toHaveLength(1);
    expect(scriptsWhenIndexable[0]?.innerHTML).toContain('CollectionPage');

    // 标签动态切换时标题与 ogImageAlt 同步更新，不被静态 alt 覆盖。
    tagNames.value = ['HE'];
    expect(resolveField(seoInput?.title)).toBe('HE - 作品分类 - moelian');

    tagNames.value = ['校园', '纯爱'];
    expect(resolveField(seoInput?.ogImageAlt)).toBe('校园、纯爱 - 作品分类 - moelian');

    indexable.value = false;
    expect(resolveField(seoInput?.robots)).toBe(SEO_ROBOTS.noindex);
    expect(resolveField(headInput?.script)).toEqual([]);
  });

  it('不可收录页面（如 L2 CSR / 错误页）跳过动态 OG 卡片生成并回退静态兜底图', () => {
    runInScope(() =>
      usePageSeo({
        title: '搜索作品',
        indexable: false,
        ogCard: {
          variant: 'page',
          title: '搜索作品',
          subtitle: '站内搜索',
        },
      }),
    );

    expect(headMocks.defineOgImage).not.toHaveBeenCalled();
    const seoInput = headMocks.useSeoMeta.mock.calls[0]?.[0];
    expect(resolveField(seoInput?.robots)).toBe(SEO_ROBOTS.noindex);
    expect(resolveField(seoInput?.ogImage)).toBe(
      'https://moelian.longlian.online/icons/pwa-512.png',
    );
    expect(seoInput?.ogImageWidth).toBeUndefined();
    expect(seoInput?.ogImageHeight).toBeUndefined();
  });
});
