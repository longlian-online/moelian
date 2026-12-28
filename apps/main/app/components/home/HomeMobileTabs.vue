<script setup lang="ts">
import type { HomeSectionDefinition, HomeSectionId } from '~/utils/homeSections';

defineProps<{
  tabs: ReadonlyArray<HomeSectionDefinition>;
  modelValue: HomeSectionId;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: HomeSectionId];
}>();

const sharedHeaderVisible = useState<boolean>('site-header-visible', () => true);
</script>

<template>
  <div
    class="home-mobile-tabs-host"
    :class="{ 'home-mobile-tabs-host--header-hidden': !sharedHeaderVisible }"
  >
    <div class="home-mobile-tabs" role="tablist" aria-label="首页频道切换">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        class="home-mobile-tabs__item"
        :class="{ 'home-mobile-tabs__item--active': modelValue === tab.id }"
        :aria-selected="modelValue === tab.id"
        @click="emit('update:modelValue', tab.id)"
      >
        <span>{{ tab.mobileLabel }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.home-mobile-tabs-host {
  display: none;
}

@media (max-width: 760px) {
  .home-mobile-tabs-host {
    display: block;
    position: sticky;
    top: 56px;
    z-index: 20;
    background: #fffaf1;
    border-bottom: 1px solid #e7d8c7;
    transition: top 200ms cubic-bezier(0.23, 1, 0.32, 1);
  }

  .home-mobile-tabs-host--header-hidden {
    top: 0;
  }

  .home-mobile-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 40px;
    padding-inline: 12px;
    overflow-x: auto;
    scrollbar-width: none;
    overscroll-behavior-x: contain;
  }

  .home-mobile-tabs::-webkit-scrollbar {
    display: none;
  }

  .home-mobile-tabs__item {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: #765b46;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 150ms ease,
      color 150ms ease;
  }

  .home-mobile-tabs__item:focus-visible {
    outline: 2px solid #b78079;
    outline-offset: 2px;
  }

  .home-mobile-tabs__item--active {
    background: #f5e7e2;
    color: #d84d70;
    font-weight: 600;
  }

  .home-mobile-tabs__item--active::after {
    content: '';
    position: absolute;
    bottom: -6px;
    left: 50%;
    width: 16px;
    height: 2px;
    border-radius: 2px;
    background: #d84d70;
    transform: translateX(-50%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-mobile-tabs-host,
  .home-mobile-tabs__item {
    transition: none;
  }
}
</style>
