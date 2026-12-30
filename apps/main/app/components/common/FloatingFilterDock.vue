<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    ariaLabel?: string;
    popoverAriaLabel?: string;
    quickLabel: string;
    quickActive?: boolean;
    quickHint?: string;
    quickSpinStep?: number;
    filterLabel?: string;
    filterActive?: boolean;
    filterAriaLabel?: string;
    hideFilter?: boolean;
    popoverMeta?: string;
    showReset?: boolean;
    resetLabel?: string;
    widePopover?: boolean;
  }>(),
  {
    ariaLabel: '作品排序与筛选',
    popoverAriaLabel: '筛选条件',
    quickHint: undefined,
    quickSpinStep: 0,
    filterLabel: '筛选',
    filterAriaLabel: undefined,
    popoverMeta: undefined,
    resetLabel: '重置',
  },
);

const emit = defineEmits<{
  'quick:click': [];
  reset: [];
}>();

defineSlots<{
  default?(): unknown;
}>();

const popoverOpen = defineModel<boolean>('open', { default: false });

const dockPillRef = useTemplateRef<HTMLDivElement>('dockPillRef');
const popoverRef = useTemplateRef<HTMLDivElement>('popoverRef');
const dockCollapsed = ref(false);
const popoverId = useId();

const hasPeekIndicator = computed(
  () => (!props.hideFilter && props.filterActive) || props.quickActive,
);
const peekExpandLabel = computed(() => {
  if (!hasPeekIndicator.value) return '展开筛选栏';
  if (props.hideFilter) return `展开筛选栏（${props.quickLabel}）`;
  return `展开筛选栏（${props.filterLabel}）`;
});
const hasPopoverHeader = computed(() => Boolean(props.popoverMeta) || props.showReset);
const swapIconStyle = computed(() => ({
  transform: `rotate(${props.quickSpinStep * 180}deg)`,
}));

const collapseDock = () => {
  popoverOpen.value = false;
  dockCollapsed.value = true;
};

const expandDock = () => {
  dockCollapsed.value = false;
};

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && popoverOpen.value) {
    popoverOpen.value = false;
  }
};

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!popoverOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (dockPillRef.value?.contains(target) || popoverRef.value?.contains(target)) return;
  popoverOpen.value = false;
};

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown);
  document.addEventListener('pointerdown', handleDocumentPointerDown);
});

onDeactivated(() => {
  popoverOpen.value = false;
});

onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('keydown', handleWindowKeydown);
    document.removeEventListener('pointerdown', handleDocumentPointerDown);
  }
});
</script>

<template>
  <div class="floating-filter-host">
    <Transition name="dock-float">
      <div v-if="!dockCollapsed" class="filter-dock" role="region" :aria-label="props.ariaLabel">
        <Transition name="dock-pop">
          <div
            v-if="!props.hideFilter && popoverOpen"
            :id="popoverId"
            ref="popoverRef"
            class="filter-popover"
            :class="{ 'filter-popover--wide': props.widePopover }"
            role="dialog"
            :aria-label="props.popoverAriaLabel"
          >
            <div v-if="hasPopoverHeader" class="popover-head">
              <span v-if="props.popoverMeta" class="popover-meta">{{ props.popoverMeta }}</span>
              <button
                v-if="props.showReset"
                type="button"
                class="popover-reset"
                @click="emit('reset')"
              >
                {{ props.resetLabel }}
              </button>
            </div>
            <div class="popover-body">
              <slot />
            </div>
          </div>
        </Transition>

        <div ref="dockPillRef" class="dock-pill">
          <button
            type="button"
            class="dock-quick-btn"
            :class="{ 'dock-quick-btn--active': props.quickActive }"
            :aria-label="props.quickHint ?? props.quickLabel"
            :title="props.quickHint"
            @click="emit('quick:click')"
          >
            <svg
              class="dock-swap-icon"
              :style="swapIconStyle"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.5 5.25H12.5M12.5 5.25L9.75 2.5M12.5 5.25L9.75 8M13.5 10.75H3.5M3.5 10.75L6.25 8M3.5 10.75L6.25 13.5"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <span>{{ props.quickLabel }}</span>
          </button>

          <template v-if="!props.hideFilter">
            <span class="dock-divider" aria-hidden="true" />

            <button
              type="button"
              class="dock-filter-btn"
              :class="{
                'dock-filter-btn--open': popoverOpen && !props.filterActive,
                'dock-filter-btn--active': props.filterActive,
              }"
              :aria-expanded="popoverOpen"
              :aria-controls="popoverId"
              :aria-label="props.filterAriaLabel"
              @click="popoverOpen = !popoverOpen"
            >
              <VIcon icon="mdi:tune-variant" size="15" aria-hidden="true" />
              <span class="dock-filter-text">{{ props.filterLabel }}</span>
            </button>
          </template>

          <button
            type="button"
            class="dock-collapse-btn"
            aria-label="收起到底部"
            title="收起到底部"
            @click="collapseDock"
          >
            <VIcon icon="mdi:chevron-down" size="16" aria-hidden="true" />
          </button>
        </div>
      </div>
    </Transition>

    <Transition name="dock-peek">
      <button
        v-if="dockCollapsed"
        type="button"
        class="dock-peek-tab"
        :class="{ 'dock-peek-tab--active': hasPeekIndicator }"
        :aria-label="peekExpandLabel"
        title="展开筛选栏"
        @click="expandDock"
      >
        <VIcon icon="mdi:chevron-up" size="16" aria-hidden="true" />
        <span v-if="hasPeekIndicator" class="dock-peek-dot" aria-hidden="true" />
      </button>
    </Transition>
  </div>
</template>

<style scoped>
.floating-filter-host {
  width: 0;
  height: 0;
}

.filter-dock {
  position: fixed;
  inset-inline: 12px;
  bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  z-index: 990;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  pointer-events: none;
}

.dock-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  height: 40px;
  padding: 4px 5px;
  border: 1px solid #e2cdb5;
  border-radius: 999px;
  background: rgb(255 250 241 / 92%);
  backdrop-filter: blur(12px);
  color: #594032;
  box-shadow:
    0 8px 28px rgb(89 59 39 / 15%),
    0 1px 3px rgb(89 59 39 / 6%);
}

.dock-quick-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  height: 30px;
  padding: 0 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #644939;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.dock-quick-btn:hover {
  background: #f3e6d5;
  color: #4a3328;
}

.dock-quick-btn--active {
  background: #f5e2d3;
  color: var(--site-navigation-orange);
  font-weight: 600;
}

.dock-swap-icon {
  display: block;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dock-divider {
  width: 1px;
  height: 14px;
  margin-inline: 2px;
  background: #e5d5c1;
  flex-shrink: 0;
}

.dock-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  height: 30px;
  padding: 0 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #644939;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.dock-filter-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dock-filter-btn:hover {
  background: #f3e6d5;
  color: #4a3328;
}

.dock-filter-btn--open {
  background: #f5e2d3;
  color: var(--site-navigation-orange);
  font-weight: 600;
}

.dock-filter-btn--active {
  background: var(--site-navigation-orange);
  color: #fffaf1;
  font-weight: 600;
}

.dock-filter-btn--active:hover {
  background: #9c3f11;
  color: #fffaf1;
}

.dock-collapse-btn {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #937968;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.dock-collapse-btn:hover {
  background: #f3e6d5;
  color: #4a3328;
}

.filter-popover {
  pointer-events: auto;
  width: max-content;
  max-width: min(440px, 100%);
  min-width: min(320px, 100%);
  max-height: min(60dvh, 440px);
  display: flex;
  flex-direction: column;
  border: 1px solid #e4d2bc;
  border-radius: 16px;
  background: rgb(255 251 245 / 97%);
  backdrop-filter: blur(14px);
  color: #594032;
  box-shadow:
    0 14px 36px rgb(74 52 36 / 18%),
    0 2px 8px rgb(74 52 36 / 6%);
  overflow: hidden;
}

.filter-popover--wide {
  width: min(560px, 100%);
  max-width: min(560px, 100%);
}

.popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px 8px;
  border-bottom: 1px solid #f0e4d4;
  flex-shrink: 0;
}

.popover-meta {
  font-size: 12px;
  color: #937968;
  font-variant-numeric: tabular-nums;
}

.popover-reset {
  margin-left: auto;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #9e5736;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.popover-reset:hover {
  background: #efe1ce;
}

.popover-body {
  padding: 12px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.dock-peek-tab {
  position: fixed;
  left: 50%;
  bottom: 0;
  z-index: 990;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 22px;
  padding: 0;
  border: 1px solid #e2cdb5;
  border-bottom: 0;
  border-radius: 12px 12px 0 0;
  background: rgb(255 250 241 / 94%);
  backdrop-filter: blur(10px);
  color: #8c7260;
  box-shadow: 0 -2px 12px rgb(89 59 39 / 12%);
  cursor: pointer;
  transition:
    height 150ms ease,
    background-color 150ms ease,
    color 150ms ease;
}

.dock-peek-tab:hover {
  height: 26px;
  background: #fffaf1;
  color: #4e372a;
}

.dock-peek-tab--active {
  color: var(--site-navigation-orange);
  border-color: #e4b58f;
}

.dock-peek-dot {
  position: absolute;
  top: 4px;
  right: 9px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--site-navigation-orange);
}

.dock-pop-enter-active,
.dock-pop-leave-active {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dock-pop-enter-from,
.dock-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}

.dock-float-enter-active,
.dock-float-leave-active,
.dock-peek-enter-active,
.dock-peek-leave-active {
  transition:
    opacity 170ms ease,
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dock-float-enter-from,
.dock-float-leave-to {
  opacity: 0;
  transform: translateY(24px) scale(0.96);
}

.dock-peek-enter-from,
.dock-peek-leave-to {
  opacity: 0;
  transform: translate(-50%, 100%);
}

.dock-quick-btn:focus-visible,
.dock-filter-btn:focus-visible,
.dock-collapse-btn:focus-visible,
.dock-peek-tab:focus-visible,
.popover-reset:focus-visible {
  outline: 2px solid var(--site-navigation-orange);
  outline-offset: 2px;
}

@media (max-width: 760px) {
  .filter-dock {
    bottom: calc(14px + var(--site-bottom-nav-offset, env(safe-area-inset-bottom, 0px)));
    gap: 8px;
  }

  .dock-pill {
    height: 36px;
    padding: 3px 4px;
    gap: 2px;
  }

  .dock-quick-btn {
    height: 28px;
    padding: 0 9px;
    gap: 4px;
    font-size: 12px;
  }

  .dock-swap-icon {
    width: 13px;
    height: 13px;
  }

  .dock-filter-btn {
    height: 28px;
    padding: 0 9px;
    gap: 4px;
    font-size: 12px;
  }

  .dock-collapse-btn {
    width: 26px;
    height: 26px;
  }

  .filter-popover {
    min-width: 0;
    max-height: min(56dvh, 400px);
  }

  .popover-head {
    padding: 9px 12px 7px;
  }

  .popover-body {
    padding: 10px 12px;
    gap: 9px;
  }

  .dock-peek-tab {
    bottom: var(--site-bottom-nav-offset, env(safe-area-inset-bottom, 0px));
    width: 44px;
    height: 20px;
  }

  .dock-peek-tab:hover {
    height: 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dock-quick-btn,
  .dock-swap-icon,
  .dock-filter-btn,
  .dock-collapse-btn,
  .dock-peek-tab,
  .dock-pop-enter-active,
  .dock-pop-leave-active,
  .dock-float-enter-active,
  .dock-float-leave-active,
  .dock-peek-enter-active,
  .dock-peek-leave-active {
    transition: none;
  }
}
</style>
