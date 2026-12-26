<script setup lang="ts">
import { resolveSiteHostname } from '#shared/utils/site-origin';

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

const canonicalUrl = computed(() => `${siteOrigin.value}${route.path === '/' ? '/' : route.path}`);

useHead({
  titleTemplate: (title) => (title !== undefined && title !== '' ? title : siteMeta.name),
  meta: [{ name: 'twitter:card', content: 'summary_large_image' }],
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
  robots: SEO_ROBOTS.index,
  ogSiteName: siteMeta.name,
  ogTitle: siteMeta.name,
  ogDescription: siteMeta.description,
  ogType: 'website',
  ogLocale: 'zh_CN',
  ogUrl: canonicalUrl,
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
