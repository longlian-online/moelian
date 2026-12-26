<script setup lang="ts">
const props = defineProps<{ bottom?: boolean }>();

const route = useRoute();
const sections = computed(() => (props.bottom ? siteSections : desktopNavSections));
const activeSectionTo = computed(
  () => sections.value.find((link) => isSiteSectionActive(route.path, link.to))?.to ?? null,
);
const animatedSectionTo = ref<string | null>(null);

// 仅在移动端底栏切换分区时播发图标动效，首屏水合与刷新直接呈现终态。
if (import.meta.client && props.bottom) {
  watch(activeSectionTo, (next, prev) => {
    if (next !== prev) {
      animatedSectionTo.value = next;
    }
  });
}
</script>

<template>
  <nav class="section-nav" :class="{ 'section-nav--bottom': bottom }" aria-label="主导航">
    <NuxtLink
      v-for="link in sections"
      :key="link.to"
      :to="link.to"
      class="section-link"
      :aria-current="activeSectionTo === link.to ? 'page' : undefined"
    >
      <SiteSectionIcon
        v-if="bottom"
        :paths="link.iconPaths"
        :active="activeSectionTo === link.to"
        :animate="animatedSectionTo === link.to"
      />
      <span>{{ link.label }}</span>
    </NuxtLink>
  </nav>
</template>

<style scoped>
.section-nav {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.section-link {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 64px;
  height: 36px;
  padding: 0 16px;
  border-radius: 7px 7px 3px 3px;
  color: #88705e;
  font-size: 14px;
  text-decoration: none;
  transition:
    background-color 150ms,
    color 150ms;
}
.section-link:hover {
  background: #f5ece1;
  color: #654a3a;
}
.section-link[aria-current='page'] {
  background: #f5e7e2;
  color: #996866;
}
.section-nav:not(.section-nav--bottom) .section-link[aria-current='page']::after {
  content: '';
  position: absolute;
  bottom: 3px;
  left: calc(50% - 10px);
  width: 20px;
  height: 2px;
  border-radius: 2px;
  background: #c68d85;
}
.section-link:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 3px;
}
@media (min-width: 761px) and (max-width: 1000px) {
  .section-nav {
    gap: 2px;
  }
  .section-link {
    min-width: 54px;
    padding-inline: 12px;
  }
}

.section-nav--bottom {
  position: fixed;
  z-index: 999;
  inset: auto 0 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  align-items: stretch;
  height: var(--site-bottom-nav-offset);
  padding-block: 1px calc(2px + env(safe-area-inset-bottom, 0px));
  padding-inline: max(12px, env(safe-area-inset-left, 0px))
    max(12px, env(safe-area-inset-right, 0px));
  border-top: 1px solid #e7d8c7;
  background: #fffaf1;
  box-shadow: 0 -4px 16px rgb(106 77 51 / 8%);
}
.section-nav--bottom .section-link {
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  height: auto;
  padding: 0 4px;
  border-radius: 8px;
  background: transparent;
  color: var(--site-navigation-muted);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
}
.section-nav--bottom .section-link[aria-current='page'] {
  color: var(--site-navigation-orange);
  font-weight: 700;
}
.section-nav--bottom .section-link[aria-current='page'] :deep(.section-icon-fill-wave) {
  transform: translate(0, -6px);
}
.section-nav--bottom .section-link[aria-current='page'] :deep(.section-icon-details path) {
  stroke: #fffaf1;
}
@media (prefers-reduced-motion: no-preference) {
  .section-nav--bottom .site-section-icon--animate {
    transform-origin: center;
    animation: settle-section-icon 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .section-nav--bottom .site-section-icon--animate :deep(.section-icon-outline path) {
    stroke-dasharray: 1 1.04;
    animation: draw-section-stroke 170ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .section-nav--bottom
    .site-section-icon--animate
    :deep(.section-icon-outline path:not(:only-child)) {
    animation-duration: 125ms;
    animation-delay: calc(var(--outline-index) * 20ms);
  }
  .section-nav--bottom .site-section-icon--animate :deep(.section-icon-accents path) {
    stroke-dasharray: 1 1.04;
    animation: draw-section-stroke 150ms cubic-bezier(0.22, 1, 0.36, 1) 50ms both;
  }
  .section-nav--bottom .site-section-icon--animate :deep(.section-icon-fill-wave) {
    animation: fill-section-wave 165ms cubic-bezier(0.25, 0.9, 0.35, 1) 135ms both;
  }
  .section-nav--bottom .site-section-icon--animate :deep(.section-icon-details path) {
    transform-box: fill-box;
    transform-origin: center;
    animation: pop-section-details 140ms cubic-bezier(0.34, 1.56, 0.64, 1) 240ms both;
  }
}
@keyframes draw-section-stroke {
  from {
    stroke-dashoffset: 1.02;
  }
  to {
    stroke-dashoffset: 0;
  }
}
@keyframes fill-section-wave {
  from {
    transform: translate(-6px, 20px);
  }
  to {
    transform: translate(0, -6px);
  }
}
@keyframes pop-section-details {
  from {
    opacity: 0;
    transform: scale(0.72);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes settle-section-icon {
  0% {
    transform: scale(0.94);
  }
  70% {
    transform: scale(1.05);
  }
  100% {
    transform: scale(1);
  }
}
@media (min-width: 761px) {
  .section-nav--bottom {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .section-link {
    transition: none;
  }
}
</style>
