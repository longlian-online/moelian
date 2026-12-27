<script setup lang="ts">
import { analyzeWorkSearchMatchWithParsed } from '@moelian/contracts/common';
import type { ParsedWorkSearchQuery } from '@moelian/contracts/common';
import type { PublicWorkSummary } from '@moelian/contracts/public';

const props = defineProps<{
  work: PublicWorkSummary;
  showType?: boolean;
  parsedQuery?: ParsedWorkSearchQuery;
}>();

const searchMatch = computed(() =>
  props.parsedQuery && props.parsedQuery.mode !== 'empty'
    ? analyzeWorkSearchMatchWithParsed(props.work, props.parsedQuery)
    : null,
);

const workPath = computed(
  () => `/${props.work.contentType === 'Novel' ? 'novel' : 'manga'}/${props.work.id}`,
);
const { isMobile } = useDevice();
const descriptionElement = useTemplateRef<HTMLElement>('descriptionElement');
const {
  isTruncated: isDescriptionTruncated,
  isExpanded: isDescriptionExpanded,
  openSheet: openDescriptionSheet,
} = useWorkDescriptionPreview({
  elementRef: descriptionElement,
  mobile: isMobile,
  sourceKey: () => props.work.id,
  title: () => props.work.title,
  description: () => props.work.description,
});
</script>

<template>
  <article class="work-paper-item">
    <div class="work-paper-content">
      <div class="work-paper-cover">
        <Book3D
          homepage
          :cover-url="work.coverUrl"
          :title="work.title"
          :author="work.author"
          :height="110"
          :width="78"
          :show-title="false"
          :show-spine-text="false"
        />
      </div>
      <div class="work-paper-info">
        <h3 class="work-paper-title">
          <NuxtLink class="work-paper-link" :to="workPath">
            <HighlightText v-if="searchMatch" :segments="searchMatch.title" />
            <template v-else>{{ work.title }}</template>
          </NuxtLink>
        </h3>
        <div class="work-paper-credits">
          <span class="work-paper-author" :title="work.author">
            <HighlightText v-if="searchMatch && work.author" :segments="searchMatch.author" />
            <template v-else>{{ work.author || '未知作者' }}</template>
          </span>
          <span v-if="work.group?.trim()" class="work-paper-group" :title="work.group">
            <HighlightText v-if="searchMatch" :segments="searchMatch.group" />
            <template v-else>{{ work.group.trim() }}</template>
          </span>
        </div>
        <div class="work-paper-description-box">
          <p ref="descriptionElement" class="work-paper-description">
            {{ work.description || '暂无简介，点击了解作品详情。' }}
          </p>
          <WorkDescriptionExpand
            v-if="isMobile && isDescriptionTruncated"
            compact
            :expanded="isDescriptionExpanded"
            @expand="openDescriptionSheet"
          />
        </div>
        <div class="work-paper-meta">
          <span
            v-if="showType"
            class="work-paper-type-tag"
            :class="
              work.contentType === 'Novel'
                ? 'work-paper-type-tag--novel'
                : 'work-paper-type-tag--manga'
            "
            >{{ work.contentType === 'Novel' ? '小说' : '漫画' }}</span
          >
          <span
            class="work-paper-status-tag"
            :class="{
              'work-paper-status-tag--finished': work.serialStatus !== 'Serializing',
            }"
            >{{ work.serialStatus === 'Serializing' ? '连载中' : '已完结' }}</span
          >
          <span>共 {{ work.publishedChapterCount }} 章</span>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.work-paper-item {
  position: relative;
  display: block;
  width: 100%;
  min-width: 0;
  padding: 17px 0;
  margin: 0;
  border-bottom: 1px dashed #e5dacb;
  text-decoration: none;
  color: inherit;
  cursor: pointer;
}

.work-paper-item:last-child {
  border-bottom: 0;
}

.work-paper-item:focus-visible,
.work-paper-item:has(.work-paper-link:focus-visible) {
  outline: 2px solid #c3c6af;
  outline-offset: 3px;
}

.work-paper-link {
  color: inherit;
  text-decoration: none;
}

.work-paper-link::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
}

.work-paper-link:focus-visible {
  outline: none;
}

.work-paper-content {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 12px;
  width: 100%;
  min-width: 0;
  align-items: center;
}

.work-paper-cover {
  position: relative;
  z-index: 0;
  isolation: isolate;
  width: 104px;
  height: 144px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 2px 4px 4px 2px;
  overflow: visible;
  box-shadow: none;
  transition: transform 180ms ease;
}

.work-paper-cover :deep(.book-3d-container) {
  width: 100%;
  height: 144px;
  margin: 0;
}

.work-paper-cover :deep(.book-3d-container.book-3d-home .book-3d-wrapper) {
  width: 100% !important;
  max-width: 100%;
}

@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .work-paper-item:hover .work-paper-cover {
    transform: translateY(-3px);
  }
}

.work-paper-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  justify-content: flex-start;
  align-self: stretch;
  padding: 4px 0;
}

.work-paper-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.6;
  color: #5a463d;
  transition: color 0.2s ease;
  overflow: hidden;
  text-overflow: ellipsis;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
}

.work-paper-item:hover .work-paper-title {
  color: #ff758c;
  --moelian-highlight-bg: #ffe5ea;
  --moelian-highlight-color: #b52b4c;
}

.work-paper-credits {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.work-paper-author,
.work-paper-group {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.work-paper-author {
  color: #654e40;
}

.work-paper-group {
  color: #a14d20;
}

.work-paper-description-box {
  --description-expand-bg: var(--work-paper-bg, #fffdf8);
  position: relative;
  margin: 0 0 auto;
  font-size: 12px;
  line-height: 1.7;
  color: #9b8674;
}

.work-paper-description {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  margin: 0;
  overflow-wrap: anywhere;
}

.work-paper-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: #6b5645;
}

.work-paper-meta > span {
  white-space: nowrap;
}

.work-paper-type-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
}

.work-paper-type-tag--manga {
  border: 1px solid #d7ddc0;
  background: #edf0df;
  color: #6f7050;
}

.work-paper-type-tag--novel {
  border: 1px solid #ebd1c9;
  background: #f7e5df;
  color: #8b5f58;
}

.work-paper-status-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid #ffc2cc;
  border-radius: 7px;
  background: #fff0f3;
  color: #d84d70;
  font-size: 12px;
}

.work-paper-status-tag--finished {
  border-color: #c5d8bb;
  background: #f0f7eb;
  color: #536b48;
}

@media (max-width: 380px) {
  .work-paper-content {
    gap: 10px;
    grid-template-columns: 92px minmax(0, 1fr);
  }
  .work-paper-cover {
    width: 92px;
  }
}
</style>
