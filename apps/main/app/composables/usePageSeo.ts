import type { Graph } from 'schema-dts';
import type { MaybeRefOrGetter } from 'vue';

import {
  OG_BRAND_COPY,
  resolveOgCoverAllowedOrigins,
  sanitizeOgCoverUrl,
} from '#shared/seo/og-card';
import {
  OG_IMAGE_DIMENSIONS,
  PAGE_CANONICAL_LINK_KEY,
  PAGE_SEO_JSONLD_KEY,
  SEO_ROBOTS,
  siteMeta,
} from '#shared/seo/site-meta';
import type { PublicWorkDetail, PublicWorkSummary } from '@moelian/contracts/public';
import {
  buildClassifyTagSeoDescription,
  buildWorkOgDescription,
  buildWorkSeoDescription,
  extractSeoGenreTags,
  formatClassifyTagHeading,
  formatClassifyTagTitle,
  formatPageTitle,
  formatWorkTitle,
  SEO_SECTION_TITLES,
} from '~/lib/seo/metadata';
import type { PageTitlePlacement } from '~/lib/seo/metadata';
import { buildCollectionPageGraph, buildWorkPageGraph } from '~/lib/seo/schema';
import {
  buildCanonicalUrl,
  resolveWorkCanonicalPath,
  resolveWorkSeoCoverUrl,
  toAbsoluteUrl,
} from '~/lib/seo/url';

interface PageSeoWorkOgInput {
  variant: 'work';
  title: string;
  author: string;
  group?: string | null;
  coverUrl?: string | null;
}

interface PageSeoGenericOgInput {
  variant: 'page';
  title: string;
  subtitle?: string;
}

type PageSeoOgCardInput = PageSeoWorkOgInput | PageSeoGenericOgInput;

export interface PageSeoOptions {
  title: MaybeRefOrGetter<string | null | undefined>;
  titlePlacement?: MaybeRefOrGetter<PageTitlePlacement | undefined>;
  description?: MaybeRefOrGetter<string | null | undefined>;
  indexable?: MaybeRefOrGetter<boolean>;
  canonicalPath?: MaybeRefOrGetter<string | null | undefined>;
  ogType?: MaybeRefOrGetter<'website' | 'book'>;
  ogTitle?: MaybeRefOrGetter<string | null | undefined>;
  ogDescription?: MaybeRefOrGetter<string | null | undefined>;
  ogImage?: MaybeRefOrGetter<string | null | undefined>;
  ogImageAlt?: MaybeRefOrGetter<string | null | undefined>;
  ogCard?: MaybeRefOrGetter<PageSeoOgCardInput | false | null | undefined>;
  bookAuthor?: MaybeRefOrGetter<string | null | undefined>;
  bookTags?: MaybeRefOrGetter<ReadonlyArray<string> | undefined>;
  jsonLd?: MaybeRefOrGetter<Graph | null | undefined>;
}

export const usePageSeo = (options: PageSeoOptions) => {
  const nuxtApp = useNuxtApp();
  const route = useRoute();
  const siteOrigin = useSiteOrigin();
  const runtimeConfig = useRuntimeConfig();

  const indexable = computed(() => toValue(options.indexable) !== false);
  const canonicalUrl = computed(() =>
    buildCanonicalUrl(siteOrigin.value, toValue(options.canonicalPath) ?? route.path),
  );
  const resolvedTitle = computed(() =>
    formatPageTitle(toValue(options.title), toValue(options.titlePlacement)),
  );
  const resolvedDescription = computed(() => {
    const raw = toValue(options.description)?.trim();
    return raw && raw.length > 0 ? raw : siteMeta.description;
  });
  const resolvedRobots = computed(() => (indexable.value ? SEO_ROBOTS.index : SEO_ROBOTS.noindex));
  const resolvedOgType = computed(() => toValue(options.ogType) ?? 'website');
  const resolvedOgTitle = computed(() => {
    const raw = toValue(options.ogTitle)?.trim();
    return raw && raw.length > 0 ? raw : resolvedTitle.value;
  });
  const resolvedOgDescription = computed(() => {
    const raw = toValue(options.ogDescription)?.trim();
    return raw && raw.length > 0 ? raw : resolvedDescription.value;
  });
  const resolvedOgImage = computed(() => {
    const raw = toValue(options.ogImage)?.trim();
    return toAbsoluteUrl(siteOrigin.value, raw && raw.length > 0 ? raw : siteMeta.logoPath);
  });
  const resolvedOgImageAlt = computed(() => {
    const raw = toValue(options.ogImageAlt)?.trim();
    return raw && raw.length > 0 ? raw : resolvedOgTitle.value;
  });
  const resolvedBookAuthor = computed(() => {
    const author = toValue(options.bookAuthor)?.trim();
    return author ? [author] : undefined;
  });
  const resolvedBookTags = computed(() => {
    const tags = toValue(options.bookTags);
    return tags && tags.length > 0 ? [...tags] : undefined;
  });
  const serializedJsonLd = computed(() => {
    const graph = toValue(options.jsonLd);
    return graph ? JSON.stringify(graph) : undefined;
  });

  const resolvedOgCard = computed<PageSeoOgCardInput | null>(() => {
    if (!indexable.value) return null;
    const card = toValue(options.ogCard);
    if (!card) return null;
    return card;
  });
  const hasDynamicOgCard = computed(() => Boolean(resolvedOgCard.value));

  const applyDynamicOgCard = (card: PageSeoOgCardInput) => {
    // 省略 defineOgImage 的静态 alt，避免 tagPriority: high 冻结响应式 og:image:alt。
    if (card.variant === 'work') {
      const safeCover = sanitizeOgCoverUrl(card.coverUrl, {
        allowedOrigins: resolveOgCoverAllowedOrigins({
          siteUrl: siteOrigin.value,
          apiBaseUrl: runtimeConfig.public.apiBaseUrl,
          extraOrigins: runtimeConfig.public.ogImageAllowedOrigins,
        }),
      });
      defineOgImage(
        'MoelianCard',
        {
          variant: 'work',
          title: card.title,
          author: card.author,
          group: card.group?.trim() ?? '',
          cover: safeCover ?? '',
        },
        {
          width: OG_IMAGE_DIMENSIONS.width,
          height: OG_IMAGE_DIMENSIONS.height,
        },
      );
      return;
    }

    defineOgImage(
      'MoelianCard',
      {
        variant: 'page',
        title: card.title,
        subtitle: card.subtitle ?? OG_BRAND_COPY.sectionSubtitle,
      },
      {
        width: OG_IMAGE_DIMENSIONS.width,
        height: OG_IMAGE_DIMENSIONS.height,
      },
    );
  };

  if (resolvedOgCard.value) {
    applyDynamicOgCard(resolvedOgCard.value);
  }

  // SPA 路由复用或懒加载详情就绪后同步刷新客户端 /_og/r/<path>.png 指向。
  if (import.meta.client) {
    watch(
      () => [route.path, resolvedOgCard.value] as const,
      ([nextPath, nextCard], [prevPath, prevCard]) => {
        if (!nextCard) return;
        if (nextPath === prevPath && prevCard !== null) return;
        void nuxtApp.runWithContext(() => {
          applyDynamicOgCard(nextCard);
        });
      },
    );
  }

  useSeoMeta({
    title: resolvedTitle,
    description: resolvedDescription,
    robots: resolvedRobots,
    ogSiteName: siteMeta.name,
    ogLocale: siteMeta.ogLocale,
    ogType: resolvedOgType,
    ogUrl: canonicalUrl,
    ogTitle: resolvedOgTitle,
    ogDescription: resolvedOgDescription,
    ogImageAlt: resolvedOgImageAlt,
    ogImage: computed(() => (hasDynamicOgCard.value ? undefined : resolvedOgImage.value)),
    bookAuthor: resolvedBookAuthor,
    bookTag: resolvedBookTags,
  });

  useHead({
    link: [{ key: PAGE_CANONICAL_LINK_KEY, rel: 'canonical', href: canonicalUrl }],
    script: computed(() =>
      serializedJsonLd.value
        ? [
            {
              key: PAGE_SEO_JSONLD_KEY,
              type: 'application/ld+json',
              innerHTML: serializedJsonLd.value,
            },
          ]
        : [],
    ),
  });

  return {
    canonicalUrl,
    title: resolvedTitle,
    description: resolvedDescription,
    robots: resolvedRobots,
  };
};

export interface UseWorkSeoOptions {
  work: MaybeRefOrGetter<PublicWorkDetail | undefined>;
  contentType: MaybeRefOrGetter<'manga' | 'novel'>;
  fallbackCoverPath?: string;
}

export const useWorkSeo = (options: UseWorkSeoOptions) => {
  const siteOrigin = useSiteOrigin();
  const fallbackCoverPath = options.fallbackCoverPath ?? siteMeta.logoPath;

  const workRef = computed(() => toValue(options.work));
  const contentTypeRef = computed(() => toValue(options.contentType));
  const genreTags = computed(() => (workRef.value ? extractSeoGenreTags(workRef.value.tags) : []));
  const workDescription = computed(() =>
    workRef.value ? buildWorkSeoDescription(workRef.value) : '在线查看作品简介与最新章节。',
  );
  const workOgDescription = computed(() =>
    workRef.value ? buildWorkOgDescription(workRef.value) : '在线查看作品简介与最新章节。',
  );
  const coverUrl = computed(() =>
    resolveWorkSeoCoverUrl(workRef.value, siteOrigin.value, fallbackCoverPath),
  );

  return usePageSeo({
    title: () => (workRef.value ? formatWorkTitle(workRef.value) : siteMeta.name),
    description: workDescription,
    indexable: true,
    canonicalPath: () =>
      workRef.value ? resolveWorkCanonicalPath(contentTypeRef.value, workRef.value.id) : undefined,
    ogType: 'book',
    ogDescription: workOgDescription,
    ogImage: coverUrl,
    ogImageAlt: () =>
      workRef.value ? `${workRef.value.title} - ${workRef.value.author} 封面` : siteMeta.name,
    ogCard: () =>
      workRef.value
        ? {
            variant: 'work',
            title: workRef.value.title,
            author: workRef.value.author,
            group: workRef.value.group,
            coverUrl: workRef.value.shareCoverUrl ?? workRef.value.coverUrl,
          }
        : null,
    bookAuthor: () => workRef.value?.author,
    bookTags: genreTags,
    jsonLd: () =>
      workRef.value
        ? buildWorkPageGraph(siteOrigin.value, workRef.value, contentTypeRef.value)
        : null,
  });
};

export interface UseClassifySeoOptions {
  tagNames: MaybeRefOrGetter<ReadonlyArray<string>>;
  totalWorks?: MaybeRefOrGetter<number | undefined>;
  indexable: MaybeRefOrGetter<boolean>;
  canonicalPath?: MaybeRefOrGetter<string | null | undefined>;
  works?: MaybeRefOrGetter<ReadonlyArray<PublicWorkSummary> | undefined>;
}

export const useClassifySeo = (options: UseClassifySeoOptions) => {
  const route = useRoute();
  const siteOrigin = useSiteOrigin();

  const tagNames = computed(() =>
    toValue(options.tagNames)
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
  );
  const title = computed(() => formatClassifyTagTitle(tagNames.value));
  const sampleWorkTitles = computed(() => (toValue(options.works) ?? []).map((work) => work.title));
  const description = computed(() =>
    buildClassifyTagSeoDescription(
      tagNames.value,
      toValue(options.totalWorks),
      sampleWorkTitles.value,
    ),
  );
  const canonicalPath = computed(() => toValue(options.canonicalPath) ?? route.path);
  const headingLabel = computed(() => formatClassifyTagHeading(tagNames.value));

  return usePageSeo({
    title,
    description,
    indexable: options.indexable,
    canonicalPath,
    ogType: 'website',
    ogCard: () => ({
      variant: 'page',
      title: tagNames.value.length > 0 ? tagNames.value.join('、') : SEO_SECTION_TITLES.classify,
      subtitle:
        tagNames.value.length > 0
          ? OG_BRAND_COPY.classifyTagSubtitle
          : OG_BRAND_COPY.sectionSubtitle,
    }),
    jsonLd: () => {
      if (!toValue(options.indexable)) return null;
      const listWorks = toValue(options.works) ?? [];
      return buildCollectionPageGraph(siteOrigin.value, {
        name: headingLabel.value,
        description: description.value,
        path: canonicalPath.value,
        breadcrumbs: [
          { name: siteMeta.name, path: '/' },
          { name: SEO_SECTION_TITLES.classify, path: '/classify' },
          ...(tagNames.value.length > 0
            ? [{ name: tagNames.value.join('、'), path: canonicalPath.value }]
            : []),
        ],
        items: listWorks.map((work) => ({
          name: work.title,
          path: resolveWorkCanonicalPath(work.contentType, work.id),
          image: work.coverUrl,
        })),
      });
    },
  });
};
