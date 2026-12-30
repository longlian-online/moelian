<script setup lang="ts">
import type { HomeContentScope, HomeSectionDefinition, HomeSectionId } from '~/utils/homeSections';

const props = defineProps<{
  tabs: ReadonlyArray<HomeSectionDefinition>;
  modelValue: HomeSectionId;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: HomeSectionId];
}>();

const contentScope = defineModel<HomeContentScope>('contentScope', { required: true });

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

const prefersReducedMotion = () =>
  import.meta.client &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

watch(
  () => props.modelValue,
  async () => {
    await nextTick();
    scrollActiveTabIntoView(prefersReducedMotion() ? 'auto' : 'smooth');
  },
);
</script>

<template>
  <div
    class="home-mobile-tabs-host"
    :class="{ 'home-mobile-tabs-host--header-hidden': !sharedHeaderVisible }"
  >
    <div class="home-mobile-tabs-bar">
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

      <div class="home-mobile-scope">
        <HomeScopeMenu v-model="contentScope" variant="mobile" location="bottom end" :offset="6" />
      </div>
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

  .home-mobile-tabs-bar {
    display: flex;
    align-items: center;
    height: 44px;
  }

  .home-mobile-tabs {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    height: 44px;
    padding: 0 10px 0 16px;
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
    font-size: 14.5px;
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
    transform: scale(1.18);
  }

  .home-mobile-tabs__label {
    display: inline-block;
  }

  .home-mobile-scope {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    padding: 0 12px 0 10px;
  }

  .home-mobile-scope::before {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 1px;
    height: 14px;
    background: rgb(219 202 183 / 80%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-mobile-tabs-host,
  .home-mobile-tabs__item {
    transition: none;
  }
}
</style>
