<script setup lang="ts">
import { OG_BRAND_COPY } from '#shared/seo/og-card';
import { buildSiteBaseGraph } from '~/lib/seo/schema';
import type { HomeContentScope, HomeSectionId } from '~/utils/homeSections';

defineOptions({
  name: 'HomePage',
});

definePageMeta({
  layoutClass: 'home-layout',
  hideDesktopBackToTop: true,
});

const siteOrigin = useSiteOrigin();
const publicApi = usePublicApi();
const sharedHeaderVisible = useState<boolean>('site-header-visible', () => true);
const activeMobileTab = ref<HomeSectionId>(DEFAULT_HOME_MOBILE_TAB);
const contentScope = useState<HomeContentScope>('home-content-scope', () => 'all');
const viewportRef = useTemplateRef<HTMLElement>('viewportRef');
const containerRef = useTemplateRef<HTMLElement>('containerRef');

const SWIPE_LOCK_DISTANCE_PX = 10;
const SWIPE_DIRECTION_RATIO = 1.15;
const SWIPE_FAST_FLICK_MIN_PX = 28;
const SWIPE_FAST_FLICK_VELOCITY = 0.35;
const EDGE_RUBBER_BAND_FACTOR = 0.26;
const TRANSITION_FALLBACK_MS = 320;

interface SwipeGestureState {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startTime: number;
  lockedAxis: 'x' | 'y' | null;
  ignored: boolean;
}

let swipeState: SwipeGestureState | null = null;
let settleTimer: ReturnType<typeof setTimeout> | undefined;

const dragOffsetX = ref(0);
const isDragging = ref(false);
const isAnimating = ref(false);
const settlingFromTab = ref<HomeSectionId | null>(null);
const isSwiping = computed(() => isDragging.value || isAnimating.value);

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

const allFeaturedItems = computed(() => featuredData.value.items);
const featuredItems = computed(() => {
  const targetType = resolveHomeContentType(contentScope.value);
  if (!targetType) return allFeaturedItems.value;
  return allFeaturedItems.value.filter((item) => item.work.contentType === targetType);
});
const hasFeatured = computed(() => allFeaturedItems.value.length > 0);
const resetContentScope = () => {
  contentScope.value = 'all';
};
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
const activeMobileTabIndex = computed(() => {
  const index = visibleMobileTabs.value.findIndex((tab) => tab.id === activeMobileTab.value);
  return index >= 0 ? index : 0;
});

const mobileTrackStyle = computed(() => ({
  '--home-mobile-tab-index': String(activeMobileTabIndex.value),
  '--home-mobile-drag-x': `${dragOffsetX.value}px`,
}));

const isSectionMobileInactive = (sectionId: HomeSectionId): boolean => {
  if (settlingFromTab.value !== null) {
    return sectionId !== settlingFromTab.value;
  }
  return sectionId !== activeMobileTab.value;
};

/** 避开内部自带横向滚动的子容器（如时间线日期条），防止左右切 Tab 与横向滑条抢手势。 */
const isInsideHorizontalScroller = (target: EventTarget | null, boundary: HTMLElement | null) => {
  if (!(target instanceof HTMLElement)) return false;
  let current: HTMLElement | null = target;
  while (current && current !== boundary) {
    if (current.scrollWidth > current.clientWidth + 2) {
      const overflowX = window.getComputedStyle(current).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
};

/** 以移动端 Tab 栏是否实际渲染高度为准，单一真源复用 CSS 断点，避免脚本硬编码媒体查询。 */
const isMobileTabMode = () => {
  const host = viewportRef.value
    ?.closest('.home-page')
    ?.querySelector<HTMLElement>('.home-mobile-tabs-host');
  return Boolean(host && host.offsetHeight > 0);
};

const clearSettleTimer = () => {
  if (settleTimer !== undefined) {
    clearTimeout(settleTimer);
    settleTimer = undefined;
  }
};

const finishTrackAnimation = () => {
  clearSettleTimer();
  const hadTabSwitch = settlingFromTab.value !== null;
  settlingFromTab.value = null;
  isAnimating.value = false;
  if (hadTabSwitch && isMobileTabMode() && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
};

const startTrackAnimation = (previousTab: HomeSectionId | null) => {
  clearSettleTimer();
  settlingFromTab.value = previousTab;
  isAnimating.value = true;
  settleTimer = setTimeout(() => {
    finishTrackAnimation();
  }, TRANSITION_FALLBACK_MS);
};

let switchedBySwipe = false;

watch(activeMobileTab, (_nextId, prevId) => {
  if (!isMobileTabMode()) return;
  const fromSwipe = switchedBySwipe;
  switchedBySwipe = false;
  dragOffsetX.value = 0;
  // 点击顶部 Tab 切换时若页面已滚出顶部，先立即回到顶部，避免页脚滞留在视口下半区参与横滑。
  if (!fromSwipe && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  startTrackAnimation(prevId);
});

const handleTrackTransitionEnd = (event: TransitionEvent) => {
  if (event.target !== containerRef.value || event.propertyName !== 'transform') return;
  finishTrackAnimation();
};

const handleContainerTouchStart = (event: TouchEvent) => {
  if (!isMobileTabMode() || event.touches.length !== 1) {
    swipeState = null;
    return;
  }
  const touch = event.touches[0];
  if (!touch) return;
  if (isAnimating.value) {
    finishTrackAnimation();
  }
  swipeState = {
    startX: touch.clientX,
    startY: touch.clientY,
    lastX: touch.clientX,
    lastY: touch.clientY,
    startTime: performance.now(),
    lockedAxis: null,
    ignored: isInsideHorizontalScroller(event.target, containerRef.value),
  };
};

const handleContainerTouchMove = (event: TouchEvent) => {
  if (!swipeState || swipeState.ignored || event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (!touch) return;
  swipeState.lastX = touch.clientX;
  swipeState.lastY = touch.clientY;

  const rawDeltaX = touch.clientX - swipeState.startX;
  const rawDeltaY = touch.clientY - swipeState.startY;

  if (swipeState.lockedAxis === null) {
    const absX = Math.abs(rawDeltaX);
    const absY = Math.abs(rawDeltaY);
    if (Math.max(absX, absY) < SWIPE_LOCK_DISTANCE_PX) return;
    swipeState.lockedAxis = absX > absY * SWIPE_DIRECTION_RATIO ? 'x' : 'y';
  }

  if (swipeState.lockedAxis !== 'x') return;

  isDragging.value = true;
  if (event.cancelable) {
    event.preventDefault();
  }

  const index = activeMobileTabIndex.value;
  const maxIndex = visibleMobileTabs.value.length - 1;
  const isPullingPastEdge = (index === 0 && rawDeltaX > 0) || (index === maxIndex && rawDeltaX < 0);
  dragOffsetX.value = isPullingPastEdge ? rawDeltaX * EDGE_RUBBER_BAND_FACTOR : rawDeltaX;
};

const settleSwipeGesture = (cancelled: boolean) => {
  const state = swipeState;
  swipeState = null;
  isDragging.value = false;
  if (!state || state.ignored || state.lockedAxis !== 'x') {
    dragOffsetX.value = 0;
    return;
  }

  const rawDeltaX = state.lastX - state.startX;
  const elapsedMs = Math.max(1, performance.now() - state.startTime);
  const velocity = Math.abs(rawDeltaX) / elapsedMs;
  const viewportWidth = viewportRef.value?.clientWidth ?? 375;
  const distanceThreshold = Math.min(96, Math.max(48, viewportWidth * 0.22));
  const shouldSwitch =
    !cancelled &&
    (Math.abs(rawDeltaX) >= distanceThreshold ||
      (Math.abs(rawDeltaX) >= SWIPE_FAST_FLICK_MIN_PX && velocity >= SWIPE_FAST_FLICK_VELOCITY));

  if (shouldSwitch) {
    const offset = rawDeltaX < 0 ? 1 : -1;
    const nextTab = visibleMobileTabs.value[activeMobileTabIndex.value + offset];
    if (nextTab) {
      switchedBySwipe = true;
      activeMobileTab.value = nextTab.id;
      return;
    }
  }

  if (dragOffsetX.value !== 0) {
    dragOffsetX.value = 0;
    startTrackAnimation(null);
  }
};

const handleContainerTouchEnd = () => {
  settleSwipeGesture(false);
};

const handleContainerTouchCancel = () => {
  settleSwipeGesture(true);
};

onBeforeUnmount(() => {
  clearSettleTimer();
});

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
  <div class="home-page" :class="{ 'home-page--header-hidden': !sharedHeaderVisible }">
    <h1 class="sr-only">{{ siteMeta.name }} 首页推荐</h1>

    <HomeMobileTabs
      v-model="activeMobileTab"
      v-model:content-scope="contentScope"
      :tabs="visibleMobileTabs"
    />

    <div ref="viewportRef" class="home-page__viewport">
      <div
        ref="containerRef"
        class="home-page__container"
        :class="{ 'is-animating': isAnimating, 'is-swiping': isSwiping }"
        :style="mobileTrackStyle"
        @touchstart.passive="handleContainerTouchStart"
        @touchmove="handleContainerTouchMove"
        @touchend.passive="handleContainerTouchEnd"
        @touchcancel.passive="handleContainerTouchCancel"
        @transitionend="handleTrackTransitionEnd"
      >
        <section
          v-if="hasFeatured"
          id="home-featured"
          class="home-section home-section--mobile-featured"
          :class="{ 'home-section--mobile-inactive': isSectionMobileInactive('featured') }"
          aria-label="精选轮播"
        >
          <HomeFeaturedCarousel
            :items="featuredItems"
            :content-scope
            @reset-scope="resetContentScope"
          />
        </section>

        <section
          id="home-recommend"
          class="home-section home-section--mobile-recommend"
          :class="{ 'home-section--mobile-inactive': isSectionMobileInactive('recommend') }"
          aria-label="推荐书架"
        >
          <HomeRecommendShelf :content-scope @reset-scope="resetContentScope" />
        </section>

        <section
          id="home-ranking"
          class="home-section home-section--mobile-ranking"
          :class="{ 'home-section--mobile-inactive': isSectionMobileInactive('ranking') }"
          aria-label="热度排行榜"
        >
          <HomeHotRanking :content-scope />
        </section>

        <section
          id="home-timeline"
          class="home-section home-section--mobile-timeline"
          :class="{ 'home-section--mobile-inactive': isSectionMobileInactive('timeline') }"
          aria-label="更新时间线"
        >
          <HomeUpdateTimeline :content-scope />
        </section>

        <section
          id="home-lucky"
          class="home-section home-section--mobile-lucky"
          :class="{ 'home-section--mobile-inactive': isSectionMobileInactive('lucky') }"
          aria-label="百合盲盒"
        >
          <HomeLuckyPick :content-scope @reset-scope="resetContentScope" />
        </section>
      </div>
    </div>

    <HomeSectionElevator v-model:content-scope="contentScope" :sections="visibleDesktopSections" />
  </div>
</template>

<style scoped>
.home-page {
  min-height: calc(100vh - 64px);
  background: var(--moelian-page-bg, #f4eee4);
  --home-mobile-sticky-top: 101px;
}

.home-page--header-hidden {
  --home-mobile-sticky-top: 45px;
}

.home-page__viewport {
  width: 100%;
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
    min-height: 0;
  }

  .home-page__viewport {
    overflow-x: clip;
    min-height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
  }

  .home-page__container {
    flex-direction: row;
    align-items: flex-start;
    touch-action: pan-y;
    will-change: transform;
    transform: translate3d(
      calc(var(--home-mobile-tab-index, 0) * -100% + var(--home-mobile-drag-x, 0px)),
      0,
      0
    );
  }

  .home-page__container.is-animating {
    transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .home-section {
    flex: 0 0 100%;
    width: 100%;
    min-width: 100%;
  }

  /* 保证每个激活频道首屏至少占满可视区，页脚自然落在首屏之下（可继续下拉查看，不会在短频道首屏露半截）。 */
  .home-section:not(.home-section--mobile-inactive) {
    min-height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
  }

  /* 移动端轨道顺序与 HOME_MOBILE_TABS 严格一致：时间线 · 精选 · 推荐(默认居中) · 热榜 · 百合盲盒。 */
  .home-section--mobile-timeline {
    order: 1;
  }

  .home-section--mobile-featured {
    order: 2;
  }

  .home-section--mobile-recommend {
    order: 3;
  }

  .home-section--mobile-ranking {
    order: 4;
  }

  .home-section--mobile-lucky {
    order: 5;
  }

  /* 静止浏览时折叠非激活频道高度，避免隐藏顶栏或切视口高度时撑出底部页脚空白；仅在横向拖拽/过渡期间展开为视口高度。 */
  .home-section--mobile-inactive {
    height: 0;
    overflow: hidden;
  }

  .home-page__container.is-swiping .home-section--mobile-inactive {
    position: sticky;
    top: var(--home-mobile-sticky-top, 101px);
    height: calc(100svh - 102px - var(--site-bottom-nav-offset, 48px));
    overflow: hidden;
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-page__container.is-animating {
    transition: none;
  }
}
</style>
