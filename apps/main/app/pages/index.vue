<script setup lang="ts">
import { OG_BRAND_COPY } from '#shared/seo/og-card';
import { buildSiteBaseGraph } from '~/lib/seo/schema';
import type { HomeSectionId } from '~/utils/homeSections';

defineOptions({
  name: 'HomePage',
});

definePageMeta({
  layoutClass: 'home-layout',
  hideDesktopBackToTop: true,
});

const siteOrigin = useSiteOrigin();
const publicApi = usePublicApi();
const activeMobileTab = ref<HomeSectionId>(DEFAULT_HOME_MOBILE_TAB);

// 精选接口为公开数据且走 Redis 24h 缓存，随 SSR 一并下发以消除首屏 Tab 与版面跳动。
const { data: featuredData } = await useAsyncData(
  'home-featured',
  async () => {
    try {
      return await publicApi.featured.list(undefined);
    } catch {
      return { items: [] };
    }
  },
  {
    default: () => ({ items: [] }),
  },
);

const featuredItems = computed(() => featuredData.value.items);
const hasFeatured = computed(() => featuredItems.value.length > 0);
const visibleDesktopSections = computed(() =>
  hasFeatured.value
    ? HOME_DESKTOP_SECTIONS
    : HOME_DESKTOP_SECTIONS.filter((section) => section.id !== 'featured'),
);
const visibleMobileTabs = computed(() =>
  hasFeatured.value
    ? HOME_MOBILE_TABS
    : HOME_MOBILE_TABS.filter((section) => section.id !== 'featured'),
);

usePageSeo({
  title: siteMeta.name,
  description: siteMeta.description,
  indexable: true,
  canonicalPath: '/',
  ogType: 'website',
  ogCard: {
    variant: 'page',
    title: OG_BRAND_COPY.homeTitle,
    subtitle: OG_BRAND_COPY.homeSubtitle,
  },
  jsonLd: () => buildSiteBaseGraph(siteOrigin.value),
});
</script>

<template>
  <div class="home-page">
    <h1 class="sr-only">{{ siteMeta.name }} 首页推荐</h1>

    <HomeMobileTabs v-model="activeMobileTab" :tabs="visibleMobileTabs" />

    <div class="home-page__container">
      <section
        id="home-recommend"
        class="home-section home-section--full"
        :class="{ 'home-section--mobile-hidden': activeMobileTab !== 'recommend' }"
        aria-label="推荐书架"
      >
        <HomeRecommendShelf />
      </section>

      <section
        v-if="hasFeatured"
        id="home-featured"
        class="home-section"
        :class="{ 'home-section--mobile-hidden': activeMobileTab !== 'featured' }"
        aria-label="精选轮播"
      >
        <HomeFeaturedCarousel :items="featuredItems" />
      </section>

      <section
        id="home-ranking"
        class="home-section"
        :class="{ 'home-section--mobile-hidden': activeMobileTab !== 'ranking' }"
        aria-label="热度排行榜"
      >
        <HomeHotRanking />
      </section>

      <section
        id="home-timeline"
        class="home-section"
        :class="{ 'home-section--mobile-hidden': activeMobileTab !== 'timeline' }"
        aria-label="更新时间线"
      >
        <HomeUpdateTimeline />
      </section>

      <section
        id="home-lucky"
        class="home-section"
        :class="{ 'home-section--mobile-hidden': activeMobileTab !== 'lucky' }"
        aria-label="随机好书"
      >
        <HomeLuckyPick />
      </section>
    </div>

    <HomeSectionElevator :sections="visibleDesktopSections" />
  </div>
</template>

<style scoped>
.home-page {
  min-height: calc(100vh - 64px);
  background: var(--moelian-page-bg, #f4eee4);
}

.home-page__container {
  width: 100%;
  display: flex;
  flex-direction: column;
}

.home-section {
  scroll-margin-top: 80px;
  width: 100%;
  min-width: 0;
}

@media (max-width: 760px) {
  .home-page {
    min-height: calc(100vh - 57px - var(--site-bottom-nav-offset, 48px));
  }

  .home-section--mobile-hidden {
    display: none;
  }
}
</style>
