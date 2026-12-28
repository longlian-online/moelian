<script setup lang="ts">
import type { HomeSectionDefinition, HomeSectionId } from '~/utils/homeSections';

const props = defineProps<{
  tabs: ReadonlyArray<HomeSectionDefinition>;
  modelValue: HomeSectionId;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: HomeSectionId];
}>();

const sharedHeaderVisible = useState<boolean>('site-header-visible', () => true);
const tabListRef = useTemplateRef<HTMLElement>('tabListRef');

const scrollActiveTabIntoView = (behavior: ScrollBehavior) => {
  const activeButton = tabListRef.value?.querySelector<HTMLElement>(
    '.home-mobile-tabs__item--active',
  );
  activeButton?.scrollIntoView({
    inline: 'center',
    block: 'nearest',
    behavior,
  });
};

onMounted(() => {
  scrollActiveTabIntoView('instant');
});

watch(
  () => props.modelValue,
  async () => {
    await nextTick();
    scrollActiveTabIntoView('smooth');
  },
);
</script>

<template>
  <div
    class="home-mobile-tabs-host"
    :class="{ 'home-mobile-tabs-host--header-hidden': !sharedHeaderVisible }"
  >
    <div ref="tabListRef" class="home-mobile-tabs" role="tablist" aria-label="首页频道切换">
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
        <span class="home-mobile-tabs__label">{{ tab.mobileLabel }}</span>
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
    border-bottom: 1px solid rgb(231 216 199 / 60%);
    transition: top 200ms cubic-bezier(0.23, 1, 0.32, 1);
  }

  .home-mobile-tabs-host--header-hidden {
    top: 0;
  }

  .home-mobile-tabs {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    height: 44px;
    padding-inline: 20px;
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
    height: 36px;
    padding: 0 2px;
    border: 0;
    background: transparent;
    color: #8c7461;
    font-size: 15px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition:
      color 160ms ease,
      transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
    transform-origin: center 62%;
  }

  .home-mobile-tabs__item:focus-visible {
    outline: 2px solid #8a6f5e;
    outline-offset: 2px;
    border-radius: 6px;
  }

  .home-mobile-tabs__item--active {
    color: #4a372f;
    font-weight: 700;
    transform: scale(1.22);
  }

  .home-mobile-tabs__label {
    display: inline-block;
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-mobile-tabs-host,
  .home-mobile-tabs__item {
    transition: none;
  }
}
</style>
