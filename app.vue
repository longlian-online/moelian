<script setup lang="ts">
import { useSiteStayAnalytics } from '~/composables/useAnalytics';
import { siteMeta } from '~/utils/siteMeta';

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
  return (configuredUrl || requestUrl.origin).replace(/\/$/, '');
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
    <NuxtPage></NuxtPage>
  </NuxtLayout>
</template>

<style>
/* 移除 scoped */
/* 这里的选择器要精准打击到文本容器和所有内部元素 */
.custom-tooltip-box,
.custom-tooltip-box > *,
.v-overlay__content:has(.custom-tooltip-box),
.v-tooltip > .v-overlay__content {
  max-width: 400px !important;
  width: auto !important;
}

.custom-tooltip-box {
  white-space: normal !important;
  word-break: break-word !important;
  word-wrap: break-word !important;
  overflow-wrap: break-word !important;
  text-align: center;
  display: block !important;
  box-sizing: border-box !important;
}
</style>
