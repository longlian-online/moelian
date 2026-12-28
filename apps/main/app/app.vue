<script setup lang="ts">
import {
  PAGE_CANONICAL_LINK_KEY,
  SITE_RSS_LINK_KEY,
  SITE_SEO_JSONLD_KEY,
} from '#shared/seo/site-meta';
import { resolveSiteHostname } from '#shared/utils/site-origin';
import { buildSiteBaseGraph } from '~/lib/seo/schema';
import { buildCanonicalUrl } from '~/lib/seo/url';

const route = useRoute();
const requestUrl = useRequestURL();
const config = useRuntimeConfig();
const siteOrigin = useSiteOrigin();

const umamiWebsiteId = config.public.umamiWebsiteId.trim();
const umamiScriptUrl = config.public.umamiScriptUrl.trim();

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
const apiPreconnectOrigin = computed(() => {
  try {
    const parsed = new URL(config.public.apiBaseUrl);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin !== siteOrigin.value
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
});

useHead({
  titleTemplate: (title) => (title !== undefined && title !== '' ? title : siteMeta.name),
  link: [
    { key: PAGE_CANONICAL_LINK_KEY, rel: 'canonical', href: canonicalUrl },
    {
      key: SITE_RSS_LINK_KEY,
      rel: 'alternate',
      type: 'application/rss+xml',
      title: siteMeta.rssTitle,
      href: rssFeedUrl,
    },
  ],
  script: [
    {
      key: SITE_SEO_JSONLD_KEY,
      type: 'application/ld+json',
      innerHTML: computed(() => JSON.stringify(buildSiteBaseGraph(siteOrigin.value))),
    },
  ],
});

useHead({
  link: computed(() =>
    apiPreconnectOrigin.value
      ? [
          {
            key: 'moelian-preconnect-api',
            rel: 'preconnect' as const,
            href: apiPreconnectOrigin.value,
            crossorigin: '' as const,
          },
        ]
      : [],
  ),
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
