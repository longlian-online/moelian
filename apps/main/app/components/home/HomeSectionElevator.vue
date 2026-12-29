<script setup lang="ts">
import type { HomeContentScope, HomeSectionDefinition, HomeSectionId } from '~/utils/homeSections';

const props = defineProps<{
  sections: ReadonlyArray<HomeSectionDefinition>;
}>();

const contentScope = defineModel<HomeContentScope>('contentScope', { required: true });

const SCROLL_TOP_OFFSET = 80;
const elevatorRef = useTemplateRef<HTMLElement>('elevatorRef');
const activeId = ref<HomeSectionId | null>(props.sections[0]?.id ?? null);
const scopeMenuOpen = ref(false);
const compactExpanded = ref(false);

const activeScopeShortLabel = computed(() => resolveHomeContentScopeShortLabel(contentScope.value));
const isScopeFiltered = computed(() => contentScope.value !== 'all');

const blurInsideElevator = () => {
  if (!import.meta.client) return;
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement && elevatorRef.value?.contains(activeElement)) {
    activeElement.blur();
  }
};

const selectScope = (scope: HomeContentScope) => {
  contentScope.value = scope;
  scopeMenuOpen.value = false;
  compactExpanded.value = false;
  blurInsideElevator();
};

const toggleCompactExpanded = () => {
  compactExpanded.value = !compactExpanded.value;
  if (!compactExpanded.value) {
    blurInsideElevator();
  }
};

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
  compactExpanded.value = false;
  blurInsideElevator();
  window.scrollTo({
    top: targetTop,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
};

const scrollToTop = () => {
  if (!import.meta.client) return;
  activeId.value = props.sections[0]?.id ?? null;
  compactExpanded.value = false;
  blurInsideElevator();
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

  const handleElevatorMouseLeave = () => {
    compactExpanded.value = false;
  };

  onMounted(() => {
    syncActiveSection();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
    elevatorRef.value?.addEventListener('mouseleave', handleElevatorMouseLeave);
  });

  onBeforeUnmount(() => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('scroll', scheduleSync);
    window.removeEventListener('resize', scheduleSync);
    elevatorRef.value?.removeEventListener('mouseleave', handleElevatorMouseLeave);
  });
}
</script>

<template>
  <aside
    ref="elevatorRef"
    class="home-elevator"
    :class="{ 'home-elevator--expanded': compactExpanded || scopeMenuOpen }"
    aria-label="首页区块导航"
  >
    <button
      type="button"
      class="home-elevator__handle"
      :aria-expanded="compactExpanded || scopeMenuOpen"
      aria-label="展开首页导航"
      @click="toggleCompactExpanded"
    >
      <svg
        class="home-elevator__handle-icon"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M10.25 4.25 6.5 8l3.75 3.75" />
      </svg>
    </button>

    <nav class="home-elevator__nav">
      <VMenu
        v-model="scopeMenuOpen"
        location="left top"
        :offset="10"
        scroll-strategy="close"
        transition="home-scope-menu-transition"
        content-class="home-elevator-scope-menu-content"
      >
        <template #activator="{ props: menuProps }">
          <button
            v-bind="menuProps"
            type="button"
            class="home-elevator__scope"
            :class="{
              'home-elevator__scope--filtered': isScopeFiltered,
              'home-elevator__scope--open': scopeMenuOpen,
            }"
            aria-label="筛选首页内容类型"
          >
            <svg
              class="home-elevator__scope-icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />
            </svg>
            <span>{{ activeScopeShortLabel }}</span>
            <svg
              class="home-elevator__scope-caret"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M4.5 6.25 8 9.75l3.5-3.5" />
            </svg>
          </button>
        </template>

        <div class="home-elevator-scope-menu" role="menu" aria-label="首页内容类型筛选">
          <button
            v-for="option in HOME_CONTENT_SCOPE_OPTIONS"
            :key="option.value"
            type="button"
            role="menuitemradio"
            class="home-elevator-scope-menu__item"
            :class="{ 'home-elevator-scope-menu__item--active': contentScope === option.value }"
            :aria-checked="contentScope === option.value"
            @click="selectScope(option.value)"
          >
            <span>{{ option.label }}</span>
          </button>
        </div>
      </VMenu>

      <span class="home-elevator__divider" aria-hidden="true" />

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
      <button
        type="button"
        class="home-elevator__item home-elevator__top"
        aria-label="回到顶部"
        title="回到顶部"
        @click="scrollToTop"
      >
        <svg
          class="home-elevator__top-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M4.5 4.5h11" />
          <path d="M10 16V7.5" />
          <path d="M6.25 11.25 10 7.5l3.75 3.75" />
        </svg>
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.home-elevator {
  position: fixed;
  top: 50%;
  right: 0;
  z-index: 40;
  /* 居中对齐在 1152px 纸卡右缘与页面外框右缘之间的右侧留白正中（距视口右缘 G = max(48px, 50vw - 288px - min(25vw, 400px))）。 */
  transform: translate(calc(41px - max(48px, 50vw - 288px - min(25vw, 400px))), -50%);
  width: 82px;
  padding: 8px 6px;
  border: 1px solid #e5d8c7;
  border-radius: 16px;
  background: rgb(255 253 248 / 94%);
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 24px rgb(108 82 57 / 10%);
  transition:
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    border-radius 200ms ease;
}

.home-elevator__nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.home-elevator__scope {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-height: 30px;
  padding: 4px 4px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #765b46;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition:
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 150ms ease,
    color 150ms ease;
}

.home-elevator__scope:active {
  transform: scale(0.97);
}

.home-elevator__scope:hover {
  background: #f5ece1;
  color: #4a372f;
}

.home-elevator__scope--filtered {
  color: #4a372f;
  font-weight: 700;
}

.home-elevator__scope--filtered:hover {
  background: #f5ece1;
  color: #3a2b24;
}

.home-elevator__scope:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 1px;
}

.home-elevator__scope-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  opacity: 0.8;
}

.home-elevator__scope-caret {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  opacity: 0.75;
  transition: transform 160ms ease;
}

.home-elevator__scope--open .home-elevator__scope-caret {
  transform: rotate(180deg);
}

:global(.v-overlay__content.home-elevator-scope-menu-content) {
  border-radius: 12px;
  box-shadow: 0 10px 28px rgb(74 55 47 / 16%);
  transform-origin: right top;
}

.home-elevator-scope-menu {
  min-width: 104px;
  padding: 5px;
  border: 1px solid #eadcc9;
  border-radius: 12px;
  background: #fffdf8;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.home-elevator-scope-menu__item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #654e40;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.home-elevator-scope-menu__item:hover {
  background: #f5ece1;
  color: #4a372f;
}

.home-elevator-scope-menu__item--active {
  background: #efe3d2;
  color: #4a372f;
  font-weight: 700;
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
  min-height: 36px;
  color: #88705e;
}

.home-elevator__handle {
  position: absolute;
  top: 50%;
  left: -24px;
  transform: translate(8px, -50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 60px;
  padding: 0;
  border: 1px solid #e5d8c7;
  border-right: 0;
  border-radius: 12px 0 0 12px;
  background: rgb(255 253 248 / 94%);
  backdrop-filter: blur(10px);
  color: #765b46;
  box-shadow: -4px 4px 14px rgb(108 82 57 / 10%);
  cursor: pointer;
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 180ms ease,
    visibility 180ms ease,
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease,
    color 150ms ease;
}

.home-elevator__handle:hover {
  background: #fffdf8;
  color: #4a372f;
}

.home-elevator__handle-icon {
  width: 14px;
  height: 14px;
  transition: transform 200ms ease;
}

.home-elevator__top-icon {
  width: 18px;
  height: 18px;
  display: block;
}

@media (max-width: 1320px) and (min-width: 761px) {
  /* 较窄桌屏右侧无留白时默认贴边折叠，悬停、聚焦或点击拉手后滑出完整电梯。 */
  .home-elevator {
    border-radius: 16px 0 0 16px;
    border-right-color: transparent;
    transform: translate(100%, -50%);
  }

  .home-elevator__handle {
    visibility: visible;
    opacity: 1;
    pointer-events: auto;
    transform: translate(0, -50%);
  }

  .home-elevator:hover,
  .home-elevator:focus-within,
  .home-elevator--expanded {
    transform: translate(0, -50%);
  }

  .home-elevator:hover .home-elevator__handle-icon,
  .home-elevator:focus-within .home-elevator__handle-icon,
  .home-elevator--expanded .home-elevator__handle-icon {
    transform: rotate(180deg);
  }
}

@media (max-width: 760px) {
  .home-elevator {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-elevator,
  .home-elevator__handle,
  .home-elevator__handle-icon,
  .home-elevator__item,
  .home-elevator__scope,
  .home-elevator__scope-caret,
  .home-elevator-scope-menu__item {
    transition: none;
  }
}
</style>
