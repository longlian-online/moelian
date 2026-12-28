<script setup lang="ts">
import type { HomeSectionDefinition, HomeSectionId } from '~/utils/homeSections';

const props = defineProps<{
  sections: ReadonlyArray<HomeSectionDefinition>;
}>();

const SCROLL_TOP_OFFSET = 80;
const activeId = ref<HomeSectionId | null>(props.sections[0]?.id ?? null);

const prefersReducedMotion = () =>
  import.meta.client && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const syncActiveSection = () => {
  if (!import.meta.client) return;
  const metrics = props.sections.flatMap((section) => {
    const element = document.getElementById(section.anchorId);
    if (!element) return [];
    const rect = element.getBoundingClientRect();
    return [{ id: section.id, top: rect.top, bottom: rect.bottom }];
  });
  activeId.value = resolveActiveElevatorSection(metrics, {
    scrollY: window.scrollY,
    viewportHeight: window.innerHeight,
    documentHeight: document.documentElement.scrollHeight,
  });
};

const scrollToSection = (section: HomeSectionDefinition) => {
  if (!import.meta.client) return;
  const element = document.getElementById(section.anchorId);
  if (!element) return;
  const targetTop = Math.max(
    0,
    window.scrollY + element.getBoundingClientRect().top - SCROLL_TOP_OFFSET,
  );
  activeId.value = section.id;
  window.scrollTo({
    top: targetTop,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
};

const scrollToTop = () => {
  if (!import.meta.client) return;
  activeId.value = props.sections[0]?.id ?? null;
  window.scrollTo({
    top: 0,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
};

if (import.meta.client) {
  let rafId = 0;
  const scheduleSync = () => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      syncActiveSection();
    });
  };

  onMounted(() => {
    syncActiveSection();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
  });

  onBeforeUnmount(() => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('scroll', scheduleSync);
    window.removeEventListener('resize', scheduleSync);
  });
}
</script>

<template>
  <aside class="home-elevator" aria-label="首页区块导航">
    <nav class="home-elevator__nav">
      <button
        v-for="section in sections"
        :key="section.id"
        type="button"
        class="home-elevator__item"
        :class="{ 'home-elevator__item--active': activeId === section.id }"
        :aria-current="activeId === section.id ? 'location' : undefined"
        @click="scrollToSection(section)"
      >
        {{ section.label }}
      </button>
      <span class="home-elevator__divider" aria-hidden="true" />
      <button type="button" class="home-elevator__item home-elevator__top" @click="scrollToTop">
        <VIcon icon="mdi:arrow-up" size="14" aria-hidden="true" />
        <span>顶部</span>
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.home-elevator {
  position: fixed;
  top: 50%;
  right: max(16px, calc(50% - 800px + 16px));
  z-index: 40;
  transform: translateY(-50%);
  width: 82px;
  padding: 8px 6px;
  border: 1px solid #e5d8c7;
  border-radius: 16px;
  background: rgb(255 253 248 / 94%);
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 24px rgb(108 82 57 / 10%);
}

.home-elevator__nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.home-elevator__item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 100%;
  min-height: 32px;
  padding: 5px 6px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #765b46;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.home-elevator__item:hover {
  background: #f5ece1;
  color: #5a463d;
}

.home-elevator__item:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 1px;
}

.home-elevator__item--active {
  background: #f5e7e2;
  color: #d84d70;
  font-weight: 700;
}

.home-elevator__item--active:hover {
  background: #f5e7e2;
  color: #d84d70;
}

.home-elevator__divider {
  height: 1px;
  margin: 2px 8px;
  background: #ebe2d6;
}

.home-elevator__top {
  color: #88705e;
}

@media (max-width: 760px) {
  .home-elevator {
    display: none;
  }
}

@media (max-width: 1320px) {
  .home-elevator {
    right: 10px;
    width: 74px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-elevator__item {
    transition: none;
  }
}
</style>
