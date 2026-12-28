<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';

const props = defineProps<{ selectedTags: Array<string> }>();
const emit = defineEmits<{ select: [tag: string | undefined] }>();

const { data, status, error, refresh } = usePublicTags();
const categories = computed(() => data.value ?? []);
const { ready, shortcuts, visibleIds, restore, toggle } = useCategoryShortcuts(categories);
const managing = ref(false);
const visibleIdSet = computed(() => new Set(visibleIds.value));
const recommendation: PublicTagItem = {
  id: 0,
  kind: 'Genre',
  name: '最近更新',
  coverUrl: null,
  thumbnailUrl: null,
  workTotal: 0,
};
const entries = computed(() => [recommendation, ...(ready.value ? shortcuts.value : [])]);
const shortcutItems = computed(() =>
  entries.value.map((category) => ({
    category,
    thumbnailSrc: category.thumbnailUrl ?? category.coverUrl,
  })),
);
const managerCategories = computed(() =>
  categories.value.map((category) => ({
    category,
    thumbnailSrc: category.thumbnailUrl ?? category.coverUrl,
  })),
);
const loadingShortcuts = computed(
  () => !ready.value || (!data.value && (status.value === 'idle' || status.value === 'pending')),
);
const SHORTCUT_END_EPSILON = 2;
const SHORTCUT_CENTER_EPSILON = 1;

const shortcutList = useTemplateRef<HTMLDivElement>('shortcutList');
const managerTitleId = useId();
const atShortcutEnd = ref(false);
const animateOutline = ref(false);
const isActive = ref(true);
const showAddTile = computed(
  () => ready.value && atShortcutEnd.value && status.value === 'success',
);

const isSelected = (category: PublicTagItem) =>
  category.id === recommendation.id
    ? props.selectedTags.length === 0
    : props.selectedTags.length === 1 && props.selectedTags[0] === category.name;

const isAtShortcutEnd = (list: HTMLDivElement) =>
  list.scrollWidth - list.clientWidth - list.scrollLeft <= SHORTCUT_END_EPSILON;

let layoutSyncFrame: number | null = null;
let pendingCenterSelected = false;

const cancelLayoutSync = () => {
  if (layoutSyncFrame !== null) {
    cancelAnimationFrame(layoutSyncFrame);
    layoutSyncFrame = null;
  }
  pendingCenterSelected = false;
};

const flushLayoutSync = () => {
  layoutSyncFrame = null;
  const shouldCenter = pendingCenterSelected;
  pendingCenterSelected = false;
  if (!isActive.value) return;
  const list = shortcutList.value;
  if (!list) return;

  if (shouldCenter) {
    const selected = list.querySelector('[aria-pressed="true"]');
    if (selected) {
      const listBounds = list.getBoundingClientRect();
      const selectedBounds = selected.getBoundingClientRect();
      const listCenter = listBounds.left + listBounds.width / 2;
      const selectedCenter = selectedBounds.left + selectedBounds.width / 2;
      const targetLeft = Math.max(0, list.scrollLeft + selectedCenter - listCenter);
      if (Math.abs(targetLeft - list.scrollLeft) > SHORTCUT_CENTER_EPSILON) {
        list.scrollTo({ left: targetLeft });
      }
    }
  }
  atShortcutEnd.value = isAtShortcutEnd(list);
};

// 将挂载、数据变更与容器尺寸变化触发的几何测量合并到下一帧，避免切页期同步强制回流。
const scheduleLayoutSync = (centerSelected = false) => {
  if (!import.meta.client || !isActive.value) return;
  pendingCenterSelected ||= centerSelected;
  if (layoutSyncFrame !== null) return;
  layoutSyncFrame = requestAnimationFrame(flushLayoutSync);
};

const updateShortcutEnd = () => {
  const list = shortcutList.value;
  if (!list) return;
  atShortcutEnd.value = isAtShortcutEnd(list);
};

const selectShortcut = (category: PublicTagItem) => {
  if (isSelected(category)) {
    scheduleLayoutSync(true);
  } else {
    animateOutline.value = true;
  }
  emit('select', category.id === recommendation.id ? undefined : category.name);
};

const toggleShortcut = (category: PublicTagItem) => {
  const removingSelected = visibleIdSet.value.has(category.id) && isSelected(category);
  toggle(category.id);
  if (removingSelected) {
    animateOutline.value = true;
    emit('select', undefined);
  }
};

const hideBrokenCover = (event: Event) => {
  if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true;
};

const showLoadedCover = (event: Event) => {
  if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = false;
};

watch([shortcutList, entries, () => props.selectedTags], () => scheduleLayoutSync(true), {
  flush: 'post',
});
watch(
  shortcutList,
  (list) => {
    if (!list) return;
    const observer = new ResizeObserver(() => scheduleLayoutSync(false));
    observer.observe(list);
    onWatcherCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
onMounted(restore);
onActivated(() => {
  isActive.value = true;
  scheduleLayoutSync(true);
});
onDeactivated(() => {
  isActive.value = false;
  managing.value = false;
  animateOutline.value = false;
  cancelLayoutSync();
});
onBeforeUnmount(cancelLayoutSync);
</script>

<template>
  <section class="shortcut-bar" aria-label="作品分类" :aria-busy="loadingShortcuts">
    <VDialog v-model="managing" fullscreen :aria-labelledby="managerTitleId">
      <template #activator="{ props: activatorProps }">
        <div
          ref="shortcutList"
          class="shortcut-list"
          role="group"
          aria-label="快捷分类"
          @scroll.passive="updateShortcutEnd"
        >
          <button
            v-for="{ category, thumbnailSrc } in shortcutItems"
            :key="category.id"
            type="button"
            class="shortcut"
            :aria-pressed="isSelected(category)"
            @click="selectShortcut(category)"
          >
            <span class="shortcut-thumbnail" aria-hidden="true">
              <span class="shortcut-cover">
                <SiteThemeImage
                  variant="orange"
                  class="shortcut-mark"
                  :class="{ 'shortcut-mark--recommendation': category.id === recommendation.id }"
                />
                <img
                  v-if="thumbnailSrc"
                  :key="normalizeImageResourceKey(thumbnailSrc)"
                  :src="thumbnailSrc"
                  alt=""
                  width="56"
                  height="56"
                  loading="lazy"
                  decoding="async"
                  class="shortcut-art"
                  @load="showLoadedCover"
                  @error="hideBrokenCover"
                />
              </span>
              <svg
                v-if="isSelected(category)"
                class="shortcut-outline"
                :class="{ 'shortcut-outline--animate': animateOutline }"
                viewBox="0 0 64 64"
              >
                <path
                  d="M62 52A10 10 0 0 1 52 62H12A10 10 0 0 1 2 52V12A10 10 0 0 1 12 2H52A10 10 0 0 1 62 12V52"
                  pathLength="1"
                />
              </svg>
            </span>
            <span
              class="shortcut-name"
              :class="{ 'shortcut-name--wide': category.id === recommendation.id }"
              >{{ category.name }}</span
            >
          </button>
          <template v-if="loadingShortcuts">
            <span
              v-for="slot in 4"
              :key="slot"
              class="shortcut shortcut-skeleton"
              aria-hidden="true"
            >
              <span class="shortcut-thumbnail"
                ><span class="shortcut-cover moelian-skeleton"
              /></span>
              <span class="shortcut-name" />
            </span>
          </template>
          <button
            type="button"
            class="shortcut shortcut-add-tile"
            :class="{ 'shortcut-add-tile--visible': showAddTile }"
            :inert="!showAddTile"
            :aria-hidden="!showAddTile || undefined"
            v-bind="activatorProps"
          >
            <span class="shortcut-thumbnail" aria-hidden="true">
              <span class="shortcut-cover shortcut-add-cover">
                <VIcon icon="mdi:plus" size="24" />
              </span>
            </span>
            <span class="shortcut-name">添加分类</span>
          </button>
        </div>
        <button
          type="button"
          class="shortcut shortcut-add"
          :class="{ 'shortcut-add--hidden': showAddTile }"
          :inert="showAddTile"
          :aria-hidden="showAddTile || undefined"
          aria-label="添加分类"
          aria-haspopup="dialog"
          @click="activatorProps.onClick"
        >
          <span class="shortcut-add-icon" aria-hidden="true">
            <VIcon icon="mdi:plus" size="15" />
          </span>
        </button>
      </template>
      <VCard class="category-manager" color="#fffbf4">
        <VToolbar color="#f4e6d3">
          <VBtn icon="mdi:arrow-left" aria-label="返回书架" @click="managing = false" />
          <VToolbarTitle :id="managerTitleId">全部分类</VToolbarTitle>
          <VBtn @click="managing = false">完成</VBtn>
        </VToolbar>
        <VList
          v-if="status === 'idle' || status === 'pending'"
          class="category-manager-list"
          bg-color="transparent"
          role="status"
          aria-busy="true"
          aria-label="正在加载分类"
        >
          <VListItem v-for="slot in 6" :key="slot" aria-hidden="true">
            <template #prepend>
              <span class="shortcut-cover manager-cover moelian-skeleton" />
            </template>
            <VListItemTitle>
              <span class="manager-skeleton-title moelian-skeleton" />
            </VListItemTitle>
            <VListItemSubtitle>
              <span class="manager-skeleton-subtitle moelian-skeleton" />
            </VListItemSubtitle>
            <template #append>
              <span class="manager-skeleton-action moelian-skeleton" />
            </template>
          </VListItem>
        </VList>
        <div v-else-if="error" class="category-manager-status" role="alert">
          分类加载失败 <VBtn variant="text" @click="refresh()">重试</VBtn>
        </div>
        <p v-else-if="categories.length === 0" class="category-manager-status">暂无分类</p>
        <VList v-else class="category-manager-list" bg-color="transparent" aria-label="全部分类">
          <VListItem v-for="{ category, thumbnailSrc } in managerCategories" :key="category.id">
            <template #prepend>
              <span class="shortcut-cover manager-cover" aria-hidden="true">
                <SiteThemeImage variant="orange" class="shortcut-mark" />
                <VImg v-if="thumbnailSrc" :src="thumbnailSrc" alt="" cover />
              </span>
            </template>
            <VListItemTitle>{{ category.name }}</VListItemTitle>
            <VListItemSubtitle>{{ category.workTotal }} 部作品</VListItemSubtitle>
            <template #append>
              <VBtn
                :icon="visibleIdSet.has(category.id) ? 'mdi:minus' : 'mdi:plus'"
                :variant="visibleIdSet.has(category.id) ? 'text' : 'tonal'"
                :aria-label="`${visibleIdSet.has(category.id) ? '移除' : '添加'}${category.name}`"
                @click="toggleShortcut(category)"
              />
            </template>
          </VListItem>
        </VList>
      </VCard>
    </VDialog>
  </section>
</template>

<style scoped>
.shortcut-bar {
  --shortcut-cover-size: 56px;
  --shortcut-cover-offset: 10px;
  --shortcut-label-height: 1.21875rem;
  --shortcut-label-gap: 9px;
  --shortcut-bar-background: #f8efe1;
  display: grid;
  padding: 8px 0 5px;
  background: var(--shortcut-bar-background);
  color: #594032;
}

.shortcut-list {
  grid-area: 1 / 1;
  display: flex;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  padding: var(--shortcut-cover-offset) 8px 3px 12px;
  scrollbar-width: none;
}

.shortcut-list::-webkit-scrollbar {
  display: none;
}

.shortcut {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  align-content: start;
  gap: var(--shortcut-label-gap);
  min-width: 0;
  padding: 0 4px;
  border-radius: 10px;
  font-size: 0.8125rem;
}

.shortcut-list > .shortcut {
  flex: 0 0 min(74px, calc(100% / 6));
  padding-inline: 7px;
}

.shortcut[aria-pressed='true'] .shortcut-name {
  color: var(--site-navigation-orange);
  font-weight: 700;
}

.shortcut:focus-visible {
  outline: 2px solid var(--site-navigation-orange);
  outline-offset: 1px;
}

.shortcut-thumbnail {
  position: relative;
  display: block;
  width: 100%;
  max-width: var(--shortcut-cover-size);
}

.shortcut-outline {
  position: absolute;
  inset: -5px;
  width: calc(100% + 10px);
  height: calc(100% + 10px);
  fill: none;
  stroke: var(--site-navigation-orange);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-dasharray: 1;
  pointer-events: none;
}

@media (prefers-reduced-motion: no-preference) {
  .shortcut-list {
    scroll-behavior: smooth;
  }

  .shortcut-outline--animate path {
    animation: draw-shortcut-outline 700ms linear both;
  }

  .shortcut-add,
  .shortcut-add-tile {
    transition: opacity 180ms ease-out;
  }
}

@keyframes draw-shortcut-outline {
  from {
    stroke-dashoffset: 0.988;
  }
  to {
    stroke-dashoffset: 0;
  }
}

.shortcut-cover {
  position: relative;
  display: block;
  width: var(--shortcut-cover-size, 56px);
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 6px;
  background: #eedcc7;
}

.shortcut-thumbnail .shortcut-cover {
  width: 100%;
}

.shortcut-cover :deep(.v-img) {
  height: 100%;
}

.shortcut-art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.shortcut-mark {
  position: absolute;
  inset: 0;
  width: 20px;
  height: 20px;
  margin: auto;
  object-fit: contain;
}

.shortcut-mark--recommendation {
  width: 34px;
  height: 34px;
}

.shortcut-name {
  width: 100%;
  overflow: hidden;
  line-height: var(--shortcut-label-height);
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shortcut-skeleton .shortcut-cover {
  background: var(--moelian-skeleton-base);
}

.shortcut-skeleton .shortcut-name {
  display: grid;
  place-items: center;
  height: var(--shortcut-label-height);
}

.shortcut-skeleton .shortcut-name::after {
  content: '';
  width: 60%;
  height: 6px;
  border-radius: 4px;
  background: #e0cfba;
}

.shortcut-add {
  z-index: 1;
  grid-area: 1 / 1;
  align-self: stretch;
  justify-self: end;
  align-content: end;
  width: 32px;
  margin-top: var(--shortcut-cover-offset);
  padding: 0 0 calc(var(--shortcut-label-height) + var(--shortcut-label-gap) + 3px);
  border-radius: 0;
  background: linear-gradient(to right, transparent, var(--shortcut-bar-background) 72%);
}

.shortcut-add--hidden,
.shortcut-add-tile {
  opacity: 0;
}

.shortcut-add-tile--visible {
  opacity: 1;
}

.shortcut-add-cover {
  display: grid;
  place-items: center;
  border: 1px solid #ead4bc;
  background: #fff8ec;
  color: var(--site-navigation-orange);
}

.shortcut-add-tile .shortcut-name,
.shortcut-name--wide {
  width: calc(100% + 14px);
  font-size: 0.75rem;
}

.shortcut-add-icon {
  display: grid;
  place-items: center;
  align-self: end;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  background: #eedcc7;
  color: var(--site-navigation-orange);
}

.category-manager {
  color: #594032;
}

.category-manager-list {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.category-manager-status {
  padding: 24px 16px;
  text-align: center;
}

.manager-cover {
  margin-inline-end: 12px;
}

.manager-skeleton-title {
  display: block;
  width: 96px;
  height: 16px;
  border-radius: 5px;
}

.manager-skeleton-subtitle {
  display: block;
  width: 60px;
  height: 13px;
  margin-top: 6px;
  border-radius: 5px;
}

.manager-skeleton-action {
  display: block;
  width: 36px;
  height: 36px;
  border-radius: 50%;
}
</style>
