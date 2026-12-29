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
const scopeMenuOpen = ref(false);

const activeScopeShortLabel = computed(() => resolveHomeContentScopeShortLabel(contentScope.value));
const isScopeFiltered = computed(() => contentScope.value !== 'all');

const selectScope = (scope: HomeContentScope) => {
  contentScope.value = scope;
  scopeMenuOpen.value = false;
};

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
        <VMenu
          v-model="scopeMenuOpen"
          location="bottom end"
          :offset="6"
          scroll-strategy="close"
          transition="home-scope-menu-transition"
          content-class="home-scope-menu-content"
        >
          <template #activator="{ props: menuProps }">
            <button
              v-bind="menuProps"
              type="button"
              class="home-mobile-scope__btn"
              :class="{
                'home-mobile-scope__btn--filtered': isScopeFiltered,
                'home-mobile-scope__btn--open': scopeMenuOpen,
              }"
              aria-label="筛选首页内容类型"
            >
              <svg
                class="home-mobile-scope__icon"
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
                class="home-mobile-scope__caret"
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

          <div class="home-scope-menu" role="menu" aria-label="首页内容类型筛选">
            <button
              v-for="option in HOME_CONTENT_SCOPE_OPTIONS"
              :key="option.value"
              type="button"
              role="menuitemradio"
              class="home-scope-menu__item"
              :class="{ 'home-scope-menu__item--active': contentScope === option.value }"
              :aria-checked="contentScope === option.value"
              @click="selectScope(option.value)"
            >
              <span>{{ option.label }}</span>
            </button>
          </div>
        </VMenu>
      </div>
    </div>
  </div>
</template>

<style scoped>
.home-mobile-tabs-host {
  display: none;
}

:global(.v-overlay__content.home-scope-menu-content) {
  border-radius: 12px;
  box-shadow: 0 10px 28px rgb(74 55 47 / 16%);
  transform-origin: top right;
}

.home-scope-menu {
  min-width: 104px;
  padding: 5px;
  border: 1px solid #eadcc9;
  border-radius: 12px;
  background: #fffdf8;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.home-scope-menu__item {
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

.home-scope-menu__item:hover {
  background: #f5ece1;
  color: #4a372f;
}

.home-scope-menu__item--active {
  background: #efe3d2;
  color: #4a372f;
  font-weight: 700;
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

  .home-mobile-scope__btn {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 32px;
    padding: 0 2px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: #7a6352;
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition:
      transform 140ms cubic-bezier(0.23, 1, 0.32, 1),
      color 150ms ease;
  }

  .home-mobile-scope__btn:active {
    transform: scale(0.97);
  }

  .home-mobile-scope__btn--filtered {
    color: #4a372f;
    font-weight: 700;
  }

  .home-mobile-scope__btn:focus-visible {
    outline: 2px solid #b78079;
    outline-offset: 2px;
  }

  .home-mobile-scope__icon {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
    opacity: 0.82;
  }

  .home-mobile-scope__caret {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
    opacity: 0.78;
    transition: transform 160ms ease;
  }

  .home-mobile-scope__btn--open .home-mobile-scope__caret {
    transform: rotate(180deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .home-mobile-tabs-host,
  .home-mobile-tabs__item,
  .home-mobile-scope__btn,
  .home-mobile-scope__caret,
  .home-scope-menu__item {
    transition: none;
  }
}
</style>
