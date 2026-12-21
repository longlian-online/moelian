<script setup lang="ts">
const props = defineProps<{ bottom?: boolean }>();

const route = useRoute();
const sections = computed(() => (props.bottom ? siteSections : desktopNavSections));
</script>

<template>
  <nav class="section-nav" :class="{ 'section-nav--bottom': bottom }" aria-label="主导航">
    <NuxtLink
      v-for="link in sections"
      :key="link.to"
      :to="link.to"
      class="section-link"
      :aria-current="isSiteSectionActive(route.path, link.to) ? 'page' : undefined"
    >
      <SiteSectionIcon v-if="bottom" :paths="link.iconPaths" />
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
@media (prefers-reduced-motion: no-preference) {
  .section-nav--bottom .section-link[aria-current='page'] {
    --outline-duration: 300ms;
    --details-duration: 165ms;
  }
  .section-nav--bottom .section-link[aria-current='page'] .site-section-icon {
    animation: deepen-section-icon 120ms ease-out
      calc(var(--outline-duration) + var(--details-duration)) both;
  }
  .section-nav--bottom .section-link[aria-current='page'] :deep(path) {
    stroke-dasharray: 1 1;
    animation: draw-section-stroke var(--outline-duration) linear both;
  }
  .section-nav--bottom
    .section-link[aria-current='page']
    :deep(.section-icon-outline path:not(:only-child)) {
    animation-duration: 105ms;
    animation-delay: calc(var(--outline-index) * 65ms);
  }
  .section-nav--bottom .section-link[aria-current='page'] :deep(.section-icon-details path) {
    animation-duration: var(--details-duration);
    animation-delay: var(--outline-duration);
    animation-timing-function: ease-out;
  }
}
@keyframes draw-section-stroke {
  from {
    stroke-dashoffset: 1;
  }
  to {
    stroke-dashoffset: 0;
  }
}
@keyframes deepen-section-icon {
  from {
    color: #e49c5b;
  }
  to {
    color: var(--site-navigation-orange);
  }
}
@media (min-width: 761px) {
  .section-nav--bottom {
    display: none;
  }
}
@media (max-width: 760px) {
  .section-nav:not(.section-nav--bottom) {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .section-link {
    transition: none;
  }
}
</style>
