<script setup lang="ts">
import { useSiteStayAnalytics } from '~/composables/useAnalytics';
import { siteMeta } from '~/utils/siteMeta';

const TRAILING_SLASH_REGEX = /\/$/;

useSiteStayAnalytics();
const route = useRoute();
const requestUrl = useRequestURL();
const config = useRuntimeConfig();

const umamiWebsiteId = config.public.umamiWebsiteId.trim();

if (umamiWebsiteId) {
  useHead({
    script: [
      {
        key: 'umami',
        defer: true,
        src: 'https://umami.longlian.online/script.js',
        'data-website-id': umamiWebsiteId,
      },
    ],
  });
}

const siteOrigin = computed(() => {
  const configuredUrl = config.public.siteUrl?.trim();
  return (configuredUrl || requestUrl.origin).replace(TRAILING_SLASH_REGEX, '');
});

const canonicalUrl = computed(() => `${siteOrigin.value}${route.path === '/' ? '/' : route.path}`);

useHead({
  titleTemplate: (title) => title || siteMeta.name,
  link: [{ rel: 'canonical', href: canonicalUrl }],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: computed(() =>
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: siteMeta.name,
          description: siteMeta.description,
          url: `${siteOrigin.value}/`,
          inLanguage: 'zh-CN',
        }),
      ),
    },
  ],
});

useSeoMeta({
  description: siteMeta.description,
  robots: 'index, follow, max-image-preview:large',
  ogSiteName: siteMeta.name,
  ogTitle: siteMeta.name,
  ogDescription: siteMeta.description,
  ogType: 'website',
  ogLocale: 'zh_CN',
  ogUrl: canonicalUrl,
  twitterCard: 'summary_large_image',
  twitterTitle: siteMeta.name,
  twitterDescription: siteMeta.description,
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>

<style scoped>
/* 这里的选择器需要作用到 Teleport 至 overlay 的全局 tooltip 容器 */
:global(.custom-tooltip-box),
:global(.custom-tooltip-box > *),
:global(.v-overlay__content:has(.custom-tooltip-box)),
:global(.v-tooltip > .v-overlay__content) {
  max-width: 400px !important;
  width: auto !important;
}

:global(.custom-tooltip-box) {
  white-space: normal !important;
  word-break: break-word !important;
  word-wrap: break-word !important;
  overflow-wrap: break-word !important;
  text-align: center;
  display: block !important;
  box-sizing: border-box !important;
}
</style>
