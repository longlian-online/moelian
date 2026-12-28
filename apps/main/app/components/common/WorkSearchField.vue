<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue';

import { analyzeWorkSearchMatchWithParsed, parseWorkSearchQuery } from '@moelian/contracts/common';
import defaultCover from '~/assets/images/default.webp';
import shareHands from '~/assets/images/novel-share-yuri-hands.webp';
import type { SearchSuggestion } from '~/composables/useSearchSuggestions';

type TemplateRefTarget = Element | ComponentPublicInstance | null;
type ActivatorRef =
  | ((element: TemplateRefTarget) => void)
  | { value: TemplateRefTarget }
  | undefined;

defineProps<{ loading?: boolean }>();
const emit = defineEmits<{ search: []; clear: []; select: [] }>();
const model = defineModel<string>({ default: '' });
const field = useTemplateRef<{ focus: () => void }>('field');
const listId = `search-suggestions-${useId()}`;
const searchActivator = shallowRef<HTMLElement | null>(null);
const bindActivatorRef = (activatorRef: ActivatorRef, element: TemplateRefTarget) => {
  searchActivator.value = element instanceof HTMLElement ? element : null;
  if (typeof activatorRef === 'function') {
    activatorRef(element);
  } else if (activatorRef && 'value' in activatorRef) {
    activatorRef.value = element;
  }
};
const menuWidth = ref<number>();
let widthObserver: ResizeObserver | undefined;
onMounted(() => {
  const element = searchActivator.value;
  if (!element) return;
  // Vuetify 4 会将 VTextField 的 role prop 同步透传到外层 div.v-field（缺 aria-expanded/aria-controls），
  // 仅在此处向真实 <input> 补写 role="combobox"，其余 aria-* 保持在模板中声明式透传。
  element.querySelector('input')?.setAttribute('role', 'combobox');
  widthObserver = new ResizeObserver(() => {
    menuWidth.value = element.getBoundingClientRect().width;
  });
  widthObserver.observe(element);
  menuWidth.value = element.getBoundingClientRect().width;
});
onBeforeUnmount(() => widthObserver?.disconnect());
const {
  focused,
  isRecommendation,
  composing,
  items,
  settledQuery,
  pending,
  failed,
  activeIndex,
  open,
  close,
  clear,
  reopen,
  move,
} = useSearchSuggestions(model);
const parsedSettledQuery = computed(() => parseWorkSearchQuery(settledQuery.value));
const renderedItems = computed(() => {
  const parsed = parsedSettledQuery.value;
  return items.value.map((item) => ({
    item,
    match: parsed.mode !== 'empty' ? analyzeWorkSearchMatchWithParsed(item, parsed) : null,
  }));
});
const suggestionBgStyle = { '--suggestion-bg': `url('${shareHands}')` };
const { trackSearchSubmit } = useAnalytics();
const choose = (item: SearchSuggestion) => {
  const keyword = model.value.trim();
  if (keyword) trackSearchSubmit(keyword);
  close();
  focused.value = false;
  emit('select');
  void navigateTo(`/${item.contentType === 'Novel' ? 'novel' : 'manga'}/${item.id}`);
};
const search = () => {
  close();
  emit('search');
};
const handleClear = () => {
  clear();
  emit('clear');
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
    <VMenu
      :model-value="open"
      :transition="false"
      :open-on-click="false"
      :open-on-focus="false"
      :target="searchActivator ?? undefined"
      :close-on-content-click="false"
      :retain-focus="false"
      location="bottom start"
      :offset="6"
      max-height="460"
      :width="menuWidth"
      @update:model-value="
        (value) => {
          if (!value) close();
        }
      "
    >
      <template #activator="{ props: activatorProps }">
        <div
          :ref="(element) => bindActivatorRef(activatorProps.ref, element)"
          class="search-activator"
        >
          <VTextField
            ref="field"
            v-model="model"
            :loading="loading || pending"
            class="search-input"
            label="搜索书名、作者、汉化组"
            variant="outlined"
            density="compact"
            hide-details
            single-line
            clearable
            maxlength="100"
            autocomplete="off"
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
            @click:clear="handleClear"
          >
            <template #append-inner>
              <VBtn
                type="button"
                icon="mdi:magnify"
                variant="text"
                size="small"
                aria-label="搜索"
                @click.stop="search"
              />
            </template>
          </VTextField>
        </div>
      </template>
      <div class="search-suggestions" :style="suggestionBgStyle" @mousedown.prevent>
        <p v-if="isRecommendation" class="recommendation-heading">大家都在看</p>
        <p v-if="pending && !items.length" class="search-message" role="status">
          {{ isRecommendation ? '正在加载推荐…' : '正在搜索作品…' }}
        </p>
        <p v-else-if="!pending && failed" class="search-message" role="status">
          {{
            isRecommendation
              ? '推荐暂时不可用，可以输入书名、作者或汉化组搜索'
              : '联想暂时不可用，按回车继续搜索'
          }}
        </p>
        <p v-else-if="!pending && !items.length" class="search-message" role="status">
          {{ isRecommendation ? '暂无可推荐的作品' : '没有匹配的书名、作者或汉化组，按回车搜索' }}
        </p>
        <ul
          v-if="items.length"
          :id="listId"
          role="listbox"
          :aria-label="isRecommendation ? '大家都在看的作品' : '作品联想'"
          class="suggestion-list"
        >
          <li
            v-for="({ item, match }, index) in renderedItems"
            :id="`${listId}-${index}`"
            :key="item.id"
            role="option"
            tabindex="-1"
            :aria-selected="activeIndex === index"
            class="suggestion-item"
            :class="{ 'suggestion-item--active': activeIndex === index }"
            @mousemove="activeIndex = index"
            @click="choose(item)"
            @keydown.enter.prevent="choose(item)"
            @keydown.space.prevent="choose(item)"
          >
            <VImg
              :src="item.coverUrl ?? defaultCover"
              :alt="`${item.title} 封面`"
              width="40"
              height="54"
              cover
              class="suggestion-cover"
            >
              <template #error
                ><VIcon icon="mdi:book-open-page-variant-outline" aria-hidden="true"
              /></template>
            </VImg>
            <span class="suggestion-copy">
              <span class="suggestion-title">
                <HighlightText v-if="match" :segments="match.title" />
                <template v-else>{{ item.title }}</template>
              </span>
              <span class="suggestion-credits">
                <span class="suggestion-author">
                  <HighlightText v-if="match && item.author" :segments="match.author" />
                  <template v-else>{{ item.author || '作者未填写' }}</template>
                </span>
                <span v-if="item.group?.trim()" class="suggestion-group">
                  <HighlightText v-if="match" :segments="match.group" />
                  <template v-else>{{ item.group.trim() }}</template>
                </span>
              </span>
            </span>
            <span
              class="suggestion-type"
              :class="
                item.contentType === 'Novel' ? 'suggestion-type--novel' : 'suggestion-type--manga'
              "
              >{{ item.contentType === 'Novel' ? '小说' : '漫画' }}</span
            >
          </li>
        </ul>
        <ul
          v-else
          :id="listId"
          role="listbox"
          :aria-label="isRecommendation ? '大家都在看的作品' : '作品联想'"
          class="sr-only"
        />
        <button
          v-if="!pending && !isRecommendation"
          type="button"
          class="search-all"
          @click="search"
        >
          搜索全部相关作品 <span aria-hidden="true">→</span>
        </button>
      </div>
    </VMenu>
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
.search-input :deep(.v-field-label) {
  color: #6e5949;
  opacity: 1;
}
.search-input :deep(.v-field__outline) {
  --v-field-border-opacity: 0.18;
}
.search-input :deep(.v-field__input) {
  min-width: 0;
}
.search-input :deep(.v-btn) {
  color: #96745f;
}
.search-suggestions {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  max-height: min(460px, 70vh);
  background: rgb(255 250 241 / 96%);
  backdrop-filter: blur(8px);
  color: #6f5949;
  border: 1px solid rgb(231 216 199 / 90%);
  border-radius: 14px;
  box-shadow: 0 10px 28px rgb(70 45 30 / 15%);
  overflow: hidden;
  width: 100%;
}
.search-suggestions::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: var(--suggestion-bg) center center / 88% auto no-repeat;
  opacity: 0.08;
}
.recommendation-heading {
  flex-shrink: 0;
  margin: 0;
  padding: 9px 14px;
  font-size: 12px;
  line-height: 1.4;
  color: #92755f;
  font-weight: 600;
  border-bottom: 1px solid #eee1d1;
}
.suggestion-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  list-style: none;
  padding: 6px;
  margin: 0;
}
.suggestion-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  min-height: 68px;
}
.suggestion-item--active,
.suggestion-item:hover {
  background: rgb(241 227 210 / 90%);
}
.suggestion-cover {
  flex: 0 0 40px;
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
.suggestion-credits {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.suggestion-author,
.suggestion-group {
  font-size: 12px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.suggestion-author {
  color: #7b6759;
}
.suggestion-group {
  color: #a14d20;
  font-weight: 500;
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
</style>
