<script setup lang="ts">
import { OG_BRAND_COPY } from '#shared/seo/og-card';
import {
  buildClassifyOverviewSeoDescription,
  extractSeoGenreTags,
  formatBrandTitle,
  SEO_SECTION_TITLES,
} from '~/lib/seo/metadata';
import { buildCollectionPageGraph } from '~/lib/seo/schema';
import { resolveTagCanonicalPath } from '~/lib/seo/url';

defineOptions({
  name: 'ClassifyIndexPage',
});

definePageMeta({
  layoutClass: 'classify-layout',
});

const siteOrigin = useSiteOrigin();
const { data, pending: isPending, error } = await usePublicTags();

watch(
  error,
  (err) => {
    if (err) {
      showError(
        createError({
          status: 503,
          statusText: 'Service Unavailable',
          message: '服务暂时不可用',
        }),
      );
    }
  },
  { immediate: true },
);

const CATEGORY_SKELETON_COUNT = 6;
const categories = computed(() => (data.value ?? []).filter((category) => category.workTotal > 0));
const classifyDescription = computed(() =>
  buildClassifyOverviewSeoDescription(extractSeoGenreTags(categories.value)),
);
const failedCoverUrls = ref<ReadonlySet<string>>(new Set());
const coverImageRefs = useTemplateRef<Array<HTMLImageElement>>('coverImages');

const markCoverFailed = (coverUrl: string) => {
  if (failedCoverUrls.value.has(coverUrl)) return;
  const next = new Set(failedCoverUrls.value);
  next.add(coverUrl);
  failedCoverUrls.value = next;
};

onMounted(() => {
  for (const img of coverImageRefs.value ?? []) {
    const coverUrl = img.dataset.coverUrl;
    if (coverUrl && img.complete && img.naturalWidth === 0) {
      markCoverFailed(coverUrl);
    }
  }
});

const classifyPageTitle = formatBrandTitle(SEO_SECTION_TITLES.classify);

usePageSeo({
  title: classifyPageTitle,
  description: classifyDescription,
  indexable: true,
  canonicalPath: '/classify',
  ogType: 'website',
  ogCard: {
    variant: 'page',
    title: SEO_SECTION_TITLES.classify,
    subtitle: OG_BRAND_COPY.sectionSubtitle,
  },
  jsonLd: () =>
    buildCollectionPageGraph(siteOrigin.value, {
      name: SEO_SECTION_TITLES.classify,
      description: classifyDescription.value,
      path: '/classify',
      breadcrumbs: [
        { name: siteMeta.name, path: '/' },
        { name: SEO_SECTION_TITLES.classify, path: '/classify' },
      ],
      items: categories.value.map((category) => ({
        name: category.name,
        path: resolveTagCanonicalPath(category.id),
        image: category.coverUrl,
      })),
    }),
});
</script>

<template>
  <div class="category-page">
    <h1 class="sr-only">{{ classifyPageTitle }}</h1>
    <div class="gallery-container">
      <ul
        v-if="isPending"
        class="category-grid"
        role="status"
        aria-busy="true"
        aria-label="正在加载分类"
      >
        <li
          v-for="slot in CATEGORY_SKELETON_COUNT"
          :key="slot"
          class="category-entry"
          :class="{ 'category-entry--skeleton-desktop-only': slot > 3 }"
          aria-hidden="true"
        >
          <div class="cat-card cat-card--skeleton">
            <svg class="cat-ears" aria-hidden="true" viewBox="0 0 180 44">
              <path
                d="M6 44C9 33 9 13 16 7C22 1 29 5 36 12C45 21 53 34 61 44ZM116 44C125 34 135 19 145 11C152 5 159 5 163 10C169 17 169 33 174 44Z"
              />
            </svg>
            <svg class="cat-tail" aria-hidden="true" viewBox="0 0 92 52">
              <path d="M8 4C12 26 24 42 45 44C63 46 77 35 80 23C83 12 76 9 71 14" />
            </svg>
            <div class="tag-caption">
              <span class="tag-skeleton-name moelian-skeleton" />
              <span class="tag-skeleton-count moelian-skeleton" />
            </div>
            <div class="tag-cover-box moelian-skeleton" />
          </div>
        </li>
      </ul>

      <div v-else-if="categories.length === 0" class="state-container">
        <VIcon icon="mdi:tag-off" size="64" color="grey" />
        <p class="empty-text">暂无分类</p>
      </div>

      <ul v-else class="category-grid" role="list" aria-label="分类">
        <li v-for="category in categories" :key="category.id" class="category-entry">
          <NuxtLink :to="`/classify/${category.id}`" class="cat-card">
            <svg class="cat-ears" aria-hidden="true" viewBox="0 0 180 44">
              <path
                d="M6 44C9 33 9 13 16 7C22 1 29 5 36 12C45 21 53 34 61 44ZM116 44C125 34 135 19 145 11C152 5 159 5 163 10C169 17 169 33 174 44Z"
              />
            </svg>
            <svg class="cat-tail" aria-hidden="true" viewBox="0 0 92 52">
              <path d="M8 4C12 26 24 42 45 44C63 46 77 35 80 23C83 12 76 9 71 14" />
            </svg>
            <div class="tag-caption">
              <span class="tag-name" :title="category.name">{{ category.name }}</span>
              <span class="tag-count">{{ category.workTotal }} 部作品</span>
            </div>
            <div class="tag-cover-box">
              <SiteThemeImage variant="orange" class="tag-cover-mark" aria-hidden="true" />
              <img
                v-if="category.coverUrl && !failedCoverUrls.has(category.coverUrl)"
                ref="coverImages"
                :src="category.coverUrl"
                :data-cover-url="category.coverUrl"
                :alt="`${category.name} 分类封面`"
                loading="lazy"
                decoding="async"
                class="tag-cover-img"
                @error="markCoverFailed(category.coverUrl)"
              />
            </div>
          </NuxtLink>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.category-page {
  background: #eee3d3;
  min-height: 100vh;
}

.gallery-container {
  max-width: 1248px;
  margin: 0 auto;
  padding: 32px 24px 64px;
  font-family: 'Songti SC', 'STSong', 'Noto Serif CJK SC', 'SimSun', serif;
}

.category-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 100px clamp(34px, 5vw, 64px);
  margin: 0 auto;
  padding: 36px 22px 24px;
  list-style: none;
}

.category-entry {
  --paper: #fff9ef;
  --accent: #e9a879;
  --wash: #f7e0cc;
  min-width: 0;
}

.category-entry:nth-child(3n + 2) {
  --accent: #c995a4;
  --wash: #f4e0e5;
}

.category-entry:nth-child(3n) {
  --accent: #9da882;
  --wash: #e8ead9;
}

.cat-card {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 9px;
  border-radius: 14px 14px 20px 20px;
  background: var(--paper);
  box-shadow:
    0 2px 0 #d8c3aa,
    0 12px 24px -13px #80604478;
  color: #533b2f;
  text-decoration: none;
  transform: rotate(3deg);
}

.cat-card--skeleton {
  pointer-events: none;
}

.cat-card--skeleton .tag-cover-box {
  background: var(--moelian-skeleton-base);
}

.tag-skeleton-name {
  flex: 0 1 46%;
  height: clamp(1.45rem, 2.6vw, 1.8rem);
  margin-block: 0.25rem;
  border-radius: 6px;
}

.tag-skeleton-count {
  flex: none;
  width: 64px;
  height: 24px;
  margin-inline-start: auto;
  border-radius: 5px 11px 11px 5px;
}

.cat-card:focus-visible {
  outline: 2px solid #9e5736;
  outline-offset: 4px;
}

.cat-ears {
  position: absolute;
  bottom: calc(100% - 2px);
  left: 50%;
  width: min(57%, 204px);
  height: auto;
  fill: var(--paper);
  transform: translateX(-50%);
  pointer-events: none;
}

.cat-tail {
  position: absolute;
  z-index: -1;
  right: 8%;
  bottom: -38px;
  width: 84px;
  height: 48px;
  fill: none;
  stroke: var(--accent);
  stroke-width: 8;
  stroke-linecap: round;
  transform-origin: 8% 10%;
  pointer-events: none;
}

.tag-cover-box {
  position: relative;
  /* 与后台标签封面的 4:3 裁剪框保持一致。 */
  aspect-ratio: 4 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: radial-gradient(ellipse at top left, var(--paper), var(--wash));
}

.tag-cover-img {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tag-cover-mark {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 24%;
  height: 48%;
  object-fit: contain;
  opacity: 0.65;
}

.tag-caption {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 7px;
  padding: 7px 8px 7px 12px;
  border-radius: 8px;
  background: linear-gradient(105deg, var(--wash), var(--paper) 78%);
}

.tag-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: #3d2a23;
  font-size: clamp(1.625rem, 3vw, 2rem);
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag-count {
  flex: none;
  padding: 3px 9px;
  border-radius: 5px 11px 11px 5px;
  background: var(--wash);
  font-family: system-ui, sans-serif;
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

@media (prefers-reduced-motion: no-preference) {
  .cat-card {
    transition:
      transform 0.25s ease,
      filter 0.25s ease;
  }

  .cat-card:active {
    transform: translateY(-4px) rotate(4deg) scale(1.01);
  }
}

@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .category-entry:hover .cat-card:not(.cat-card--skeleton) {
    z-index: 1;
    transform: translateY(-11px) rotate(5deg) scale(1.025);
    filter: drop-shadow(8px 14px 9px #80604442);
  }
}

.state-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 80px 20px;
}

.empty-text {
  font-size: 1.2rem;
  font-weight: 500;
  color: #c9c1ab;
}

@media (width < 1024px) {
  .category-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    max-width: 900px;
  }
}

@media (width < 640px) {
  .gallery-container {
    padding: 12px 15px 48px;
  }

  .category-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 84px;
    max-width: 440px;
    padding-inline: 17px 21px;
  }

  .category-entry--skeleton-desktop-only {
    display: none;
  }
}
</style>
