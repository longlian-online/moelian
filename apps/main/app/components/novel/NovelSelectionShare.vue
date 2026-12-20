<script setup lang="ts">
const emit = defineEmits<{
  share: [quote: string];
}>();

defineSlots<{ default(): unknown }>();

const container = useTemplateRef<HTMLElement>('container');
const menu = useTemplateRef<HTMLElement>('menu');
const selectedQuote = ref('');
const isMenuVisible = ref(false);
const menuPosition = ref({ left: 0, top: 0, above: false });
const theme = useTheme();
const isDark = computed(() => theme.current.value.dark);

const menuStyle = computed(() => ({
  left: `${menuPosition.value.left}px`,
  top: `${menuPosition.value.top}px`,
}));

const getSelectionQuote = () => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return '';
  const root = container.value;
  if (
    !root ||
    !selection.anchorNode ||
    !selection.focusNode ||
    !root.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  ) {
    return '';
  }
  return normalizeNovelQuote(selection.toString());
};

const showMenu = (position?: ReturnType<typeof getNovelSelectionMenuPosition>) => {
  const quote = getSelectionQuote();
  if (!quote) {
    hideMenu();
    return;
  }

  selectedQuote.value = quote;
  if (position) {
    menuPosition.value = position;
  } else {
    const selection = window.getSelection();
    const rect = selection?.getRangeAt(0).getBoundingClientRect();
    if (!rect) return;
    menuPosition.value = getNovelSelectionMenuPosition(
      rect,
      getLayoutViewportWidth(),
      window.innerHeight,
    );
  }
  isMenuVisible.value = true;
};

const openContextMenu = (event: MouseEvent) => {
  const quote = getSelectionQuote();
  if (!quote) return;
  event.preventDefault();
  showMenu(
    getNovelSelectionMenuPosition(
      {
        left: event.clientX,
        right: event.clientX + 136,
        top: event.clientY,
        bottom: event.clientY,
      },
      getLayoutViewportWidth(),
      window.innerHeight,
    ),
  );
};

const handleSelectionChange = () => {
  const quote = getSelectionQuote();
  if (!quote) {
    hideMenu();
    return;
  }
  showMenu();
};

const handlePointerDown = (event: PointerEvent) => {
  const target = event.target as Node | null;
  if (target && (container.value?.contains(target) || menu.value?.contains(target))) {
    return;
  }
  hideMenu();
};

const handleScroll = () => {
  hideMenu();
};

const hideMenu = () => {
  isMenuVisible.value = false;
};

const shareSelection = () => {
  if (!selectedQuote.value) return;
  emit('share', selectedQuote.value);
  hideMenu();
};

onMounted(() => {
  container.value?.addEventListener('contextmenu', openContextMenu);
  document.addEventListener('selectionchange', handleSelectionChange);
  document.addEventListener('pointerdown', handlePointerDown);
  window.addEventListener('scroll', handleScroll, true);
});

onBeforeUnmount(() => {
  container.value?.removeEventListener('contextmenu', openContextMenu);
  document.removeEventListener('selectionchange', handleSelectionChange);
  document.removeEventListener('pointerdown', handlePointerDown);
  window.removeEventListener('scroll', handleScroll, true);
});
</script>

<template>
  <div ref="container" class="novel-selection-share">
    <slot />
  </div>
  <ClientOnly>
    <Teleport to="body">
      <VFadeTransition>
        <div
          v-if="isMenuVisible"
          ref="menu"
          class="novel-selection-share__menu"
          :class="{
            'novel-selection-share__menu--above': menuPosition.above,
            'novel-selection-share__menu--dark': isDark,
          }"
          :style="menuStyle"
          @pointerdown.prevent
        >
          <button type="button" class="quote-card-action" @click="shareSelection">
            <VIcon icon="mdi:card-text-outline" size="18" />
            <span>安利选段</span>
            <VIcon class="quote-card-action__arrow" icon="mdi:arrow-right" size="16" />
          </button>
        </div>
      </VFadeTransition>
    </Teleport>
  </ClientOnly>
</template>

<style scoped>
.novel-selection-share {
  min-width: 0;
  max-width: 100%;
}
.novel-selection-share__menu {
  position: fixed;
  z-index: 3000;
  --quote-action-surface: #fffaf3;
  --quote-action-text: #593b29;
  --quote-action-border: #e4d4c3;
  --quote-action-hover: #f7ecdf;
  isolation: isolate;
}
.novel-selection-share__menu--dark {
  --quote-action-surface: #38312b;
  --quote-action-text: #fff0df;
  --quote-action-border: #625044;
  --quote-action-hover: #493d33;
}
.novel-selection-share__menu::before {
  position: absolute;
  top: -4px;
  left: calc(50% - 4px);
  z-index: -1;
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
  border: 1px solid var(--quote-action-border);
  background: var(--quote-action-surface);
  content: '';
}
.novel-selection-share__menu--above::before {
  top: auto;
  bottom: -4px;
}
.quote-card-action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 136px;
  height: 44px;
  border: 1px solid var(--quote-action-border);
  border-radius: 12px;
  background: var(--quote-action-surface);
  color: var(--quote-action-text);
  box-shadow: 0 4px 14px rgba(46, 29, 16, 0.16);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.quote-card-action:hover,
.quote-card-action:active {
  background: var(--quote-action-hover);
}
.quote-card-action:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.quote-card-action__arrow {
  opacity: 0.7;
}
</style>
