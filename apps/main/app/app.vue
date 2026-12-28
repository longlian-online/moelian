<script setup lang="ts">
import {
  PAGE_CANONICAL_LINK_KEY,
  SITE_RSS_LINK_KEY,
  SITE_SEO_JSONLD_KEY,
} from '#shared/seo/site-meta';
import { resolveCrossOrigin, resolveSiteHostname } from '#shared/utils/site-origin';
import { buildSiteBaseGraph } from '~/lib/seo/schema';
import { buildCanonicalUrl } from '~/lib/seo/url';

const route = useRoute();
const requestUrl = useRequestURL();
const config = useRuntimeConfig();
const siteOrigin = useSiteOrigin();

const umamiWebsiteId = config.public.umamiWebsiteId.trim();
const umamiScriptUrl = config.public.umamiScriptUrl.trim();
const baiduSiteVerification = config.public.baiduSiteVerification.trim();

if (baiduSiteVerification) {
  useHead({
    meta: [{ name: 'baidu-site-verification', content: baiduSiteVerification }],
  });
}

if (umamiWebsiteId && umamiScriptUrl) {
  useHead({
    script: [
      {
        key: 'umami',
        defer: true,
        src: umamiScriptUrl,
        'data-website-id': umamiWebsiteId,
        'data-errors': 'true',
        'data-performance': 'true',
        'data-release': config.public.appVersion,
        'data-environment': resolveSiteHostname(siteOrigin.value, requestUrl.hostname),
      },
    ],
  });
  if (import.meta.client) {
    useNuxtApp().hook('vue:error', (error) => {
      if (error instanceof Error) void captureClientError(error, { feature: 'vue' });
    });
  }
}

const canonicalUrl = computed(() => buildCanonicalUrl(siteOrigin.value, route.path));
const rssFeedUrl = computed(() => `${siteOrigin.value}${siteMeta.rssPath}`);
const apiPreconnectOrigin = computed(() =>
  resolveCrossOrigin(config.public.apiBaseUrl, siteOrigin.value),
);

useHead({
  titleTemplate: (title) => (title !== undefined && title !== '' ? title : siteMeta.name),
  link: computed(() => [
    // 首屏水合后自动发起的 API 请求为带凭据的会话检查（credentials: 'include'），不附带 crossorigin 以命中凭据连接池。
    ...(apiPreconnectOrigin.value
      ? [
          {
            key: 'moelian-preconnect-api',
            rel: 'preconnect' as const,
            href: apiPreconnectOrigin.value,
          },
        ]
      : []),
    { key: PAGE_CANONICAL_LINK_KEY, rel: 'canonical' as const, href: canonicalUrl.value },
    {
      key: SITE_RSS_LINK_KEY,
      rel: 'alternate' as const,
      type: 'application/rss+xml' as const,
      title: siteMeta.rssTitle,
      href: rssFeedUrl.value,
    },
  ]),
  script: [
    {
      key: SITE_SEO_JSONLD_KEY,
      type: 'application/ld+json',
      innerHTML: computed(() => JSON.stringify(buildSiteBaseGraph(siteOrigin.value))),
    },
  ],
});

useSeoMeta({
  description: siteMeta.description,
  robots: SEO_ROBOTS.index,
  ogSiteName: siteMeta.name,
  ogLocale: siteMeta.ogLocale,
  ogUrl: canonicalUrl,
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
