<script setup lang="ts">
import type { SearchSuggestion } from '~/composables/useSearchSuggestions';

defineProps<{ loading?: boolean }>();
const emit = defineEmits<{ search: []; clear: []; select: [] }>();
const model = defineModel<string>({ default: '' });
const field = useTemplateRef<{ focus: () => void }>('field');
const listId = `search-suggestions-${useId()}`;
const searchActivator = useTemplateRef<HTMLElement>('searchActivator');
const menuWidth = ref<number>();
let widthObserver: ResizeObserver | undefined;
onMounted(() => {
  const element = searchActivator.value;
  if (!element) return;
  widthObserver = new ResizeObserver(() => {
    menuWidth.value = element.getBoundingClientRect().width;
  });
  widthObserver.observe(element);
  menuWidth.value = element.getBoundingClientRect().width;
});
onBeforeUnmount(() => widthObserver?.disconnect());
const {
  focused,
  prefetch,
  isRecommendation,
  composing,
  items,
  pending,
  failed,
  activeIndex,
  open,
  close,
  reopen,
  move,
} = useSearchSuggestions(model);
onMounted(prefetch);
const choose = (item: SearchSuggestion) => {
  close();
  focused.value = false;
  emit('select');
  void navigateTo(`/${item.type === 'Novel' ? 'novel' : 'manga'}/${item.id}`);
};
const search = () => {
  close();
  emit('search');
};
const keydown = (event: KeyboardEvent) => {
  if (event.isComposing || composing.value) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    event.stopPropagation();
    move(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    const selected = open.value ? items.value[activeIndex.value] : undefined;
    if (selected) choose(selected);
    else search();
  }
};
watch(activeIndex, async (index) => {
  if (index < 0) return;
  await nextTick();
  document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
});
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <div class="work-search-field">
    <v-menu
      :model-value="open"
      :transition="false"
      :open-on-click="false"
      :open-on-focus="false"
      :target="searchActivator ?? undefined"
      :close-on-content-click="false"
      :retain-focus="false"
      location="bottom start"
      :offset="6"
      max-height="440"
      :width="menuWidth"
      @update:model-value="
        (value) => {
          if (!value) close();
        }
      "
    >
      <template #activator="{ props: activatorProps }">
        <div v-bind="activatorProps" ref="searchActivator" class="search-activator">
          <v-text-field
            ref="field"
            v-model="model"
            :loading="loading || pending"
            class="search-input"
            label="搜索书名、作者"
            prepend-inner-icon="mdi-magnify"
            variant="outlined"
            density="compact"
            hide-details
            single-line
            clearable
            maxlength="100"
            autocomplete="off"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="open"
            :aria-controls="listId"
            :aria-activedescendant="
              open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
            "
            @click="reopen"
            @update:focused="focused = $event"
            @compositionstart="composing = true"
            @compositionend="composing = false"
            @keydown="keydown"
            @click:clear="
              close();
              emit('clear');
            "
          >
            <template #append-inner>
              <v-btn
                type="button"
                icon="mdi-magnify"
                variant="text"
                size="small"
                aria-label="搜索"
                @click="search"
              />
            </template>
          </v-text-field>
        </div>
      </template>
      <div class="search-suggestions" @mousedown.prevent>
        <p v-if="isRecommendation" class="search-message recommendation-heading">为你推荐</p>
        <p v-if="pending && !items.length" class="search-message" role="status">
          {{ isRecommendation ? '正在加载推荐…' : '正在搜索作品…' }}
        </p>
        <p v-else-if="!pending && failed" class="search-message" role="status">
          {{
            isRecommendation
              ? '推荐暂时不可用，可以输入书名或作者搜索'
              : '联想暂时不可用，按回车继续搜索'
          }}
        </p>
        <p v-else-if="!pending && !items.length" class="search-message" role="status">
          {{ isRecommendation ? '暂无可推荐的作品' : '没有匹配的书名或作者，按回车搜索' }}
        </p>
        <ul
          :id="listId"
          role="listbox"
          :aria-label="isRecommendation ? '为你推荐的作品' : '作品联想'"
          class="suggestion-list"
        >
          <li
            v-for="(item, index) in items"
            :id="`${listId}-${index}`"
            :key="item.id"
            role="option"
            :aria-selected="activeIndex === index"
            class="suggestion-item"
            :class="{ 'suggestion-item--active': activeIndex === index }"
            @mousemove="activeIndex = index"
            @click="choose(item)"
            @keydown.enter.prevent="choose(item)"
            @keydown.space.prevent="choose(item)"
          >
            <v-img
              :src="item.coverUrl || publicAssets.imageError"
              :alt="`${item.title}封面`"
              width="42"
              height="58"
              cover
              class="suggestion-cover"
            >
              <template #error
                ><v-icon icon="mdi-book-open-page-variant-outline" aria-hidden="true"
              /></template>
            </v-img>
            <span class="suggestion-copy">
              <span class="suggestion-title">{{ item.title }}</span>
              <span class="suggestion-author">{{ item.author || '作者未填写' }}</span>
            </span>
            <span
              class="suggestion-type"
              :class="item.type === 'Novel' ? 'suggestion-type--novel' : 'suggestion-type--manga'"
              >{{ item.type === 'Novel' ? '小说' : '漫画' }}</span
            >
          </li>
        </ul>
        <button
          v-if="!pending && !isRecommendation"
          type="button"
          class="search-all"
          @click="search"
        >
          搜索全部相关作品 <span aria-hidden="true">→</span>
        </button>
      </div>
    </v-menu>
  </div>
</template>

<style scoped>
.work-search-field,
.search-activator {
  min-width: 0;
  width: 100%;
}
.search-input :deep(.v-field) {
  background: #f7f0e5;
  border-radius: 9px;
  color: #705949;
  font-size: 13px;
}
.search-input :deep(.v-field__outline) {
  --v-field-border-opacity: 0.18;
}
.search-input :deep(.v-field__input) {
  min-width: 0;
}
.search-suggestions {
  position: relative;
  isolation: isolate;
  background: #fffaf1;
  color: #6f5949;
  border: 1px solid #e7d8c7;
  border-radius: 14px;
  box-shadow: 0 8px 24px rgb(70 45 30 / 12%);
  overflow: hidden;
  width: 100%;
}
.search-suggestions::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: url('/novel-share-yuri-hands.webp') center bottom / 100% auto no-repeat;
  opacity: 0.1;
}
.recommendation-heading {
  color: #92755f;
  font-weight: 600;
  border-bottom: 1px solid #eee1d1;
}
.suggestion-list {
  list-style: none;
  padding: 4px;
  margin: 0;
}
.suggestion-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border-radius: 10px;
  cursor: pointer;
  min-height: 78px;
}
.suggestion-item--active {
  background: #f1e3d2;
}
.suggestion-cover {
  flex: 0 0 42px;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.05);
}
.suggestion-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.suggestion-title {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.suggestion-author {
  font-size: 12px;
  opacity: 0.7;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.suggestion-type {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 6px 8px;
  border-radius: 999px;
}
.suggestion-type--novel {
  color: #8b5f58;
  background: #f7e5df;
}
.suggestion-type--manga {
  color: #6f7050;
  background: #edf0df;
}
.search-message {
  font-size: 13px;
  padding: 16px;
  margin: 0;
}
.search-all {
  width: 100%;
  min-height: 44px;
  padding: 10px 16px;
  text-align: left;
  font-size: 13px;
  color: #89644c;
  border-top: 1px solid #e7d8c7;
}
.search-all:hover,
.search-all:focus-visible {
  background: #f7eddf;
}
@media (max-width: 760px) {
  .search-suggestions {
    background: rgb(255 250 241 / 70%);
    border-color: rgb(231 216 199 / 80%);
    box-shadow: 0 10px 28px rgb(70 45 30 / 15%);
  }
  .suggestion-item--active,
  .suggestion-item:hover {
    background: rgb(241 227 210 / 90%);
  }
}
</style>
