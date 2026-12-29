<script setup lang="ts">
import type { HomeContentScope } from '~/utils/homeSections';

const props = withDefaults(
  defineProps<{
    variant: 'elevator' | 'mobile';
    location: 'left top' | 'bottom end';
    offset?: number;
  }>(),
  {
    offset: 6,
  },
);

const emit = defineEmits<{
  select: [scope: HomeContentScope];
}>();

const contentScope = defineModel<HomeContentScope>({ required: true });
const menuOpen = defineModel<boolean>('menuOpen', { default: false });

const activeScopeShortLabel = computed(() => resolveHomeContentScopeShortLabel(contentScope.value));
const isScopeFiltered = computed(() => contentScope.value !== 'all');
const menuContentClass = computed(() =>
  props.variant === 'elevator'
    ? 'home-scope-menu-content home-scope-menu-content--elevator'
    : 'home-scope-menu-content home-scope-menu-content--mobile',
);

const selectScope = (scope: HomeContentScope) => {
  contentScope.value = scope;
  menuOpen.value = false;
  emit('select', scope);
};
</script>

<template>
  <VMenu
    v-model="menuOpen"
    :location="props.location"
    :offset="props.offset"
    scroll-strategy="close"
    transition="home-scope-menu-transition"
    :content-class="menuContentClass"
  >
    <template #activator="{ props: menuProps }">
      <button
        v-bind="menuProps"
        type="button"
        class="home-scope-trigger"
        :class="[
          `home-scope-trigger--${props.variant}`,
          {
            'home-scope-trigger--filtered': isScopeFiltered,
            'home-scope-trigger--open': menuOpen,
          },
        ]"
        aria-label="筛选首页内容类型"
      >
        <svg
          class="home-scope-trigger__icon"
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
          class="home-scope-trigger__caret"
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
</template>

<style scoped>
.home-scope-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: 0;
  background: transparent;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 150ms ease,
    color 150ms ease;
}

.home-scope-trigger:active {
  transform: scale(0.97);
}

.home-scope-trigger:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.home-scope-trigger--elevator {
  width: 100%;
  min-height: 30px;
  padding: 4px;
  border-radius: 10px;
  color: #765b46;
  font-size: 12px;
  line-height: 1.2;
}

.home-scope-trigger--elevator:hover {
  background: #f5ece1;
  color: #4a372f;
}

.home-scope-trigger--elevator:focus-visible {
  outline-offset: 1px;
}

.home-scope-trigger--mobile {
  height: 32px;
  padding: 0 2px;
  border-radius: 6px;
  color: #7a6352;
  font-size: 13px;
  line-height: 1;
}

.home-scope-trigger--filtered {
  color: #4a372f;
  font-weight: 700;
}

.home-scope-trigger--elevator.home-scope-trigger--filtered:hover {
  background: #f5ece1;
  color: #3a2b24;
}

.home-scope-trigger__icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  opacity: 0.8;
}

.home-scope-trigger--mobile .home-scope-trigger__icon {
  width: 13px;
  height: 13px;
  opacity: 0.82;
}

.home-scope-trigger__caret {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  opacity: 0.78;
  transition: transform 160ms ease;
}

.home-scope-trigger--open .home-scope-trigger__caret {
  transform: rotate(180deg);
}

:global(.v-overlay__content.home-scope-menu-content) {
  border-radius: 12px;
  box-shadow: 0 10px 28px rgb(74 55 47 / 16%);
}

:global(.v-overlay__content.home-scope-menu-content--elevator) {
  transform-origin: right top;
}

:global(.v-overlay__content.home-scope-menu-content--mobile) {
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

@media (prefers-reduced-motion: reduce) {
  .home-scope-trigger,
  .home-scope-trigger__caret,
  .home-scope-menu__item {
    transition: none;
  }
}
</style>
