<script setup lang="ts">
import { ContentType, formatSiteDateTime } from '@moelian/contracts/common';
import type { PublicWorkDetail } from '@moelian/contracts/public';
import type { UserReadingProgressSummary } from '@moelian/contracts/user';

const props = defineProps<{
  workId: number | null;
  mobile?: boolean;
  recommendedTitle: string;
  contentType: 'manga' | 'novel';
}>();

const router = useRouter();
const { themeConfig } = useSiteTheme();
const validWorkId = computed(() => props.workId !== null);
const workId = computed(() => props.workId ?? 0);
const expectedContentType = computed(() =>
  props.contentType === 'manga' ? ContentType.Manga : ContentType.Novel,
);
const pickArtwork = useRandomArtwork();
const notebookArtwork = computed(() =>
  ['cover', 'info'].map((page) => pickArtwork(`${props.contentType}/${workId.value}:${page}`)),
);
const notebookElement = useTemplateRef<HTMLElement>('notebookElement');
const notebookOpened = ref(false);

// 骨架与内容共用书本节点，进入视口时开书，数据返回时不重复播放。
onMounted(() => {
  watch(
    notebookElement,
    (element, _, onCleanup) => {
      notebookOpened.value = false;
      if (!element) return;
      if (typeof IntersectionObserver === 'undefined') {
        notebookOpened.value = true;
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            notebookOpened.value = true;
            observer.disconnect();
          }
        },
        { threshold: 0.15 },
      );
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    },
    { immediate: true, flush: 'post' },
  );
});

const authStore = useUserAuthStore();
const shelfStore = useUserShelfStore();
const { openDialog: openAccountDialog } = useUserAccountDialogStore();
const showTip = useTip();
const { tooltipListeners } = useGlobalTooltip();
const readCopyrightId = useId();
const workStateLoading = ref(false);
const inShelf = computed(() => shelfStore.isInShelf(workId.value));
const shelfToggling = computed(() => Boolean(shelfStore.togglingWorkIds[workId.value]));
const shelfActionPending = computed(
  () =>
    authStore.loading ||
    (authStore.isLoggedIn && workStateLoading.value && !shelfStore.hasShelfStatus(workId.value)),
);
const readActionPending = computed(
  () =>
    authStore.loading ||
    (authStore.isLoggedIn &&
      workStateLoading.value &&
      (!shelfStore.hasCachedProgress(workId.value) ||
        shelfStore.hasInFlightHistoryWrite(workId.value))),
);

const handleToggleShelf = async () => {
  if (!validWorkId.value || shelfToggling.value || shelfActionPending.value) return;
  if (!authStore.isLoggedIn) {
    showTip('请先登录后加入书架', { color: 'info' });
    openAccountDialog('login');
    return;
  }
  try {
    const savedNow = await shelfStore.toggleShelf(workId.value);
    showTip(savedNow ? '已加入书架' : '已移出书架，阅读记录已保留', {
      color: savedNow ? 'success' : 'info',
    });
  } catch (error: unknown) {
    showTip(resolveOrpcErrorMessage(error, '操作失败，请重试'), { color: 'error' });
  }
};

const showShareDialog = ref(false);
const hasOpenedShare = ref(false);
const descriptionElement = useTemplateRef<HTMLElement>('descriptionElement');
const requestUrl = useRequestURL();
const shareUrl = computed(() => `${requestUrl.origin}/${props.contentType}/${workId.value}`);

const publicApi = usePublicApi();
const { data, pending, status, error, refresh } = await useAsyncData(
  () => `work-detail:${workId.value}`,
  () => publicApi.works.get({ params: { id: workId.value } }),
  { lazy: true, immediate: validWorkId.value },
);
const isDetailLoading = computed(
  () => validWorkId.value && (pending.value || status.value === 'idle'),
);
const workDetail = computed<PublicWorkDetail | undefined>(() => data.value ?? undefined);
const group = computed(() => workDetail.value?.group?.trim());
const {
  isTruncated: isDescriptionTruncated,
  isExpanded: isDescriptionExpanded,
  openSheet: openDescriptionSheet,
} = useWorkDescriptionPreview({
  elementRef: descriptionElement,
  mobile: () => props.mobile,
  sourceKey: workId,
  title: () => workDetail.value?.title,
  description: () => workDetail.value?.description,
});
const formattedUpdatedAt = computed(() =>
  workDetail.value?.lastChapterPublishedAt
    ? formatSiteDateTime(workDetail.value.lastChapterPublishedAt, 'second')
    : '暂无更新',
);
const openWorkShare = () => {
  const work = workDetail.value;
  if (!work) return;

  hasOpenedShare.value = true;
  showShareDialog.value = true;
  trackWorkShare(work.id);
};

const responseStatus = computed(() => {
  if (!validWorkId.value) return 404;
  if (workDetail.value && workDetail.value.contentType !== expectedContentType.value) return 404;
  return getWorkDetailStatus(Boolean(workDetail.value), error.value, isDetailLoading.value);
});
useWorkDetailAnalytics(() => (responseStatus.value === 200 ? workDetail.value?.id : undefined));
const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(responseStatus, (code) => setResponseStatus(requestEvent, code), {
    immediate: true,
  });
}

onMounted(() => {
  let stateRequestSeq = 0;
  watch(
    [() => authStore.user?.id ?? null, workId],
    async ([userId, nextWorkId]) => {
      const seq = ++stateRequestSeq;
      if (userId === null || nextWorkId <= 0) {
        workStateLoading.value = false;
        return;
      }
      workStateLoading.value = true;
      try {
        await shelfStore.fetchWorkState(nextWorkId);
      } finally {
        if (seq === stateRequestSeq) {
          workStateLoading.value = false;
        }
      }
    },
    { immediate: true },
  );
});

const sortedChapterList = computed(() => workDetail.value?.chapters.slice() ?? []);

const continueProgress = computed<UserReadingProgressSummary | null>(() => {
  if (!authStore.isLoggedIn) return null;
  const progress = shelfStore.getCachedProgress(workId.value);
  if (!progress?.chapterAvailable || progress.chapterId === null) return null;
  if (progress.position.kind !== props.contentType) return null;
  if (!sortedChapterList.value.some((chapter) => chapter.id === progress.chapterId)) return null;
  return progress;
});

const continueProgressLabel = computed(() =>
  formatReadingProgressLabel(continueProgress.value, sortedChapterList.value),
);

const primaryReadTo = computed(() => {
  const chapterId = continueProgress.value?.chapterId ?? sortedChapterList.value[0]?.id;
  return chapterId ? `/${props.contentType}/chapter/${chapterId}` : undefined;
});

const {
  data: recommendationList,
  pending: recommendationPending,
  error: recommendationError,
  refresh: refreshRecommendations,
} = await useAsyncData(
  () => `work-popular:${props.contentType}:${workId.value}`,
  () =>
    publicApi.works.popular({
      query: {
        contentType: expectedContentType.value,
        excludeId: workId.value,
        limit: 4,
      },
    }),
  { lazy: true, immediate: validWorkId.value },
);
const recommendationsData = computed(() => recommendationList.value ?? []);

const handleCoverClick = () => {
  const firstChapterId = sortedChapterList.value[0]?.id;
  if (firstChapterId) {
    void router.push(`/${props.contentType}/chapter/${firstChapterId}`);
  }
};

useSeoMeta({
  robots: () =>
    responseStatus.value === 200 ? 'index, follow, max-image-preview:large' : 'noindex, follow',
  title: () =>
    responseStatus.value === 404
      ? `作品不存在 - ${siteMeta.name}`
      : [workDetail.value?.title, workDetail.value?.author].filter(Boolean).join(' - ') ||
        siteMeta.name,
  description: () =>
    workDetail.value
      ? workDetail.value.description ||
        `${workDetail.value.title}，作者：${workDetail.value.author}。在线查看作品简介与最新章节。`
      : '在线查看作品简介与最新章节。',
  ogTitle: () => workDetail.value?.title,
  ogDescription: () => workDetail.value?.description,
  ogImage: () => workDetail.value?.coverUrl ?? `${requestUrl.origin}${publicAssets.defaultCover}`,
});
</script>

<template>
  <NotFoundState v-if="responseStatus === 404" @home="navigateTo(`/${props.contentType}`)" />
  <NetworkErrorState
    v-else-if="responseStatus === 503"
    :retrying="pending"
    @retry="refresh()"
    @home="navigateTo(`/${props.contentType}`)"
  />
  <div
    v-else
    class="detail-main-container"
    :class="{ 'detail-main-container--mobile': props.mobile }"
  >
    <main class="detail-left-panel">
      <section
        :key="workId"
        ref="notebookElement"
        class="detail-main-card"
        :class="{
          'notebook-opening': notebookOpened,
          'detail-loading-card': pending || !workDetail,
        }"
      >
        <div class="detail-cover-wrapper">
          <NuxtLink
            :to="`/${props.contentType}`"
            class="detail-back-button"
            aria-label="返回主页"
            title="返回书架"
          >
            <svg viewBox="0 0 36 24" fill="none" aria-hidden="true">
              <path
                d="M31 13C23 11.5 15 12.7 5 12M12 5C9.5 7.2 7.4 9.7 4.5 12.1C7.5 14 9.2 16.9 12.5 19"
              />
            </svg>
            <span>书架</span>
          </NuxtLink>
          <div v-if="workDetail && !pending" class="detail-cover-inner">
            <span
              v-for="corner in ['tl', 'tr', 'bl', 'br']"
              :key="corner"
              class="photo-corner"
              :class="`photo-corner--${corner}`"
              aria-hidden="true"
            />
            <Book3D
              homepage
              :cover-url="workDetail.coverUrl"
              :title="workDetail.title"
              :author="workDetail.author"
              :height="400"
              :width="280"
              :spine-width="50"
              :show-title="false"
              show-spine-text
              @click="handleCoverClick"
            />
          </div>
          <div v-else class="detail-loading-cover" aria-hidden="true" />
          <AnimeTags
            v-if="workDetail && !pending"
            :tags="workDetail.tags"
            class="detail-cover-tags"
          />
          <img
            v-if="workDetail && !pending"
            class="notebook-doodle notebook-doodle--cover"
            :src="notebookArtwork[0]"
            alt=""
            aria-hidden="true"
            width="600"
            height="600"
          />
          <div v-if="workDetail && !pending" class="notebook-page-footer" aria-hidden="true">
            <img :src="themeConfig.logo" class="notebook-logo" alt="" />
            <span class="notebook-page-number">01</span>
          </div>
        </div>

        <div class="notebook-binding" aria-hidden="true">
          <svg
            v-for="ring in 7"
            :key="ring"
            class="notebook-ring"
            viewBox="0 0 64 38"
            xmlns="http://www.w3.org/2000/svg"
          >
            <circle cx="7" cy="29" r="5.5" fill="#b98b88" />
            <circle cx="57" cy="29" r="5.5" fill="#b98b88" />
            <path
              d="M7 28C-2 0 66 0 57 28"
              fill="none"
              stroke="#cda9a0"
              stroke-width="7"
              stroke-linecap="round"
              transform="translate(0 1.5)"
            />
            <path
              d="M7 28C-2 0 66 0 57 28"
              fill="none"
              stroke="#fff9ee"
              stroke-width="6"
              stroke-linecap="round"
            />
          </svg>
        </div>
        <div class="detail-info-wrapper">
          <div v-if="workDetail && !pending" class="detail-info-content">
            <div class="detail-title-row">
              <h1
                v-bind="tooltipListeners(workDetail.title, { copy: workDetail.title })"
                class="yuri-title"
              >
                {{ workDetail.title }}
              </h1>
              <VBtn
                prepend-icon="mdi:share"
                variant="text"
                size="small"
                class="share-btn"
                @click="openWorkShare"
              >
                分享
              </VBtn>
            </div>

            <div class="detail-info-row">
              <div class="detail-credits">
                <div class="color-pink detail-info-item">
                  <span class="info-label">BY</span>
                  <span
                    v-bind="tooltipListeners('右键复制作者', { copy: workDetail.author })"
                    class="info-content"
                  >
                    {{ workDetail.author }}
                  </span>
                  <div class="info-underline" />
                </div>
                <div v-if="group" class="color-orange detail-info-item">
                  <span class="info-label">STAFF</span>
                  <span class="info-content">{{ group }}</span>
                  <div class="info-underline" />
                </div>
              </div>
              <div class="detail-tags-group">
                <span class="yuri-tag length-tag">
                  {{
                    workDetail.lengthType === 'Long'
                      ? '长篇'
                      : workDetail.lengthType === 'Medium'
                        ? '中篇'
                        : '短篇'
                  }}{{ props.contentType === 'manga' ? '漫画' : '小说' }}
                </span>
                <span
                  class="yuri-tag"
                  :class="
                    workDetail.serialStatus === 'Serializing' ? 'serializing-tag' : 'finished-tag'
                  "
                >
                  {{ workDetail.serialStatus === 'Serializing' ? '连载中' : '已完结' }}
                </span>
              </div>
            </div>

            <div class="color-purple detail-info-item detail-info-item-full">
              <span class="info-label">LAST</span>
              <span
                v-bind="
                  tooltipListeners(workDetail.lastChapterTitle || '暂无', {
                    copy: workDetail.lastChapterTitle || '暂无',
                  })
                "
                class="info-content"
              >
                {{ workDetail.lastChapterTitle || '暂无' }}
              </span>
              <div class="info-underline" />
            </div>

            <div class="color-cyan detail-info-item detail-info-item-full">
              <span class="info-label">UPDATE</span>
              <span
                v-bind="tooltipListeners(formattedUpdatedAt, { copy: formattedUpdatedAt })"
                class="info-content"
              >
                {{ formattedUpdatedAt }}
              </span>
              <div class="info-underline" />
            </div>

            <div class="detail-description">
              <p ref="descriptionElement" class="line-clamp-4 detail-description-text">
                <strong class="description-label">简介：</strong>
                <span
                  v-bind="
                    tooltipListeners(workDetail.description, { copy: workDetail.description })
                  "
                >
                  {{ workDetail.description }}
                </span>
              </p>
              <WorkDescriptionExpand
                v-if="props.mobile && isDescriptionTruncated"
                :expanded="isDescriptionExpanded"
                @expand="openDescriptionSheet"
              />
            </div>

            <div class="yuri-concentration-box">
              <div class="yuri-concentration-header">
                <div class="yuri-concentration-label">
                  <svg
                    class="yuri-heart-icon"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                    width="16"
                    height="16"
                  >
                    <path
                      d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z"
                    />
                  </svg>
                  <span class="yuri-concentration-text">章节数</span>
                </div>
                <span class="yuri-concentration-value">{{ workDetail.chapters.length }}</span>
              </div>
              <div class="yuri-progress-bar">
                <div
                  class="yuri-progress-fill"
                  :style="{
                    width: `${Math.min(100, workDetail.chapters.length)}%`,
                  }"
                />
              </div>
            </div>
          </div>

          <VSkeletonLoader v-else type="heading, text, text, paragraph, paragraph, button" />
          <div v-if="workDetail && !pending" class="detail-action-button">
            <div class="detail-action-row">
              <VBtn
                class="start-read-btn"
                :class="{ 'has-progress': continueProgress }"
                :to="readActionPending ? undefined : primaryReadTo"
                :loading="readActionPending"
                :disabled="!primaryReadTo || readActionPending"
                :aria-describedby="readCopyrightId"
              >
                <div v-if="continueProgress" class="continue-read-content">
                  <span class="continue-read-title">继续阅读</span>
                  <span class="continue-read-progress">
                    <span class="continue-read-label">READ</span>
                    <span class="continue-read-value">{{ continueProgressLabel }}</span>
                    <span class="continue-read-underline" />
                  </span>
                </div>
                <template v-else>开始阅读</template>
              </VBtn>
              <VBtn
                class="btn-shelf"
                :class="{ 'is-saved': inShelf }"
                variant="flat"
                :elevation="0"
                :loading="shelfToggling || shelfActionPending"
                :disabled="shelfToggling || shelfActionPending"
                :aria-pressed="inShelf"
                @click="handleToggleShelf"
              >
                <VIcon
                  class="btn-shelf-icon"
                  start
                  :icon="inShelf ? 'mdi:star' : 'mdi:star-outline'"
                  size="19"
                />
                <span>{{ inShelf ? '已收藏' : '收藏' }}</span>
              </VBtn>
            </div>
            <div class="detail-action-footer">
              <p :id="readCopyrightId" class="read-copyright">
                仅个人学习，禁止转载。<br />
                原作版权归作者，有条件请支持原作者。
              </p>
              <img
                class="notebook-doodle notebook-doodle--info"
                :src="notebookArtwork[1]"
                alt=""
                aria-hidden="true"
                width="600"
                height="600"
              />
            </div>
          </div>
        </div>
      </section>

      <WorkChapterList
        v-if="workDetail && !pending"
        :key="workId"
        :chapters="sortedChapterList"
        :content-type="props.contentType"
        :mobile="props.mobile"
      />
      <VSkeletonLoader v-else type="heading, list-item-three-line" />
    </main>

    <WorkRecommendations
      :works="recommendationsData"
      :content-type="props.contentType"
      :title="props.recommendedTitle"
      :mobile="props.mobile"
      :pending="recommendationPending"
      :error="recommendationError"
      @retry="refreshRecommendations()"
    />
  </div>

  <LazyWorkShareDialog
    v-if="hasOpenedShare"
    v-model="showShareDialog"
    :work="workDetail"
    :share-url
  />
</template>

<style scoped>
.detail-back-button {
  position: absolute;
  top: 10px;
  left: 18px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  padding: 0 6px;
  color: #956e64;
  text-decoration: none;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: 14px;
  letter-spacing: 0.14em;
  transition: color 180ms ease;
}
.detail-back-button svg {
  width: 30px;
  height: 24px;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.detail-back-button:hover {
  color: #8b6259;
}
.detail-back-button:focus-visible {
  outline: 2px dashed #b58d83;
  outline-offset: 2px;
  border-radius: 4px;
}
.detail-main-container {
  display: flex;
  width: 100%;
  margin: 0 auto;
  min-height: 100vh;
  align-items: stretch;
  padding: 24px 16px;
  box-sizing: border-box;
}
.detail-left-panel {
  width: 75%;
  flex-shrink: 0;
  padding-right: 12px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.detail-right-panel {
  width: 25%;
  flex-shrink: 0;
  padding-left: 12px;
  display: flex;
}
.yuri-title {
  font-size: 32px;
  font-weight: 900;
  color: #5a463d;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
  display: block;
  margin: 0;
}
.detail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 24px;
}
.share-btn {
  flex-shrink: 0;
  color: #ff758c !important;
  border: 2px solid #ff758c !important;
  border-radius: 12px !important;
  font-weight: 900 !important;
  letter-spacing: 0.05em !important;
  padding: 0 16px !important;
  font-size: 14px !important;
}
.share-btn:hover {
  color: #ffffff !important;
  background: #ff758c !important;
}
.detail-main-card {
  flex-direction: row;
  flex-shrink: 0;
}
.detail-cover-wrapper {
  width: 33.333%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.detail-cover-tags {
  position: relative;
  z-index: 2;
  max-width: 320px;
  padding-inline: 8px;
}
.detail-cover-tags :deep(.book-tags-container) {
  margin-top: 28px;
}
.detail-cover-inner {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 400px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.detail-cover-inner :deep(.book-3d-container) {
  width: 100%;
  margin: 0;
}
.detail-cover-inner :deep(.book-3d-wrapper) {
  width: 100%;
  max-width: 280px;
}
.cover-badge {
  position: absolute;
  bottom: 12px;
  left: 12px;
  background: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(4px);
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 900;
  color: #ff758c;
  box-shadow: 0 4px 12px rgba(255, 117, 140, 0.2);
  border: 1px solid rgba(255, 202, 212, 0.5);
  pointer-events: none;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 6px;
}
.cover-badge-dot {
  width: 6px;
  height: 6px;
  background: #ff758c;
  border-radius: 50%;
  animation: pulse 2s ease-in-out infinite;
}
.cover-badge-small {
  transform: scale(0.75);
  transform-origin: bottom left;
  margin-left: -4px;
  margin-bottom: -4px;
}
@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.5;
  }
}
.detail-info-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
}
.detail-info-content {
  flex: 1;
  min-width: 0;
}
.info-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  display: block;
  margin-bottom: -2px;
}
.info-content {
  font-size: 16px;
  font-weight: 700;
  color: #7d5a5a;
}
.info-underline {
  margin-top: 4px;
  width: 100%;
  height: 3px;
  border-radius: 9999px;
}
.color-pink .info-label {
  color: #ff9a9e;
}
.color-pink .info-underline {
  background: linear-gradient(to right, #ff9a9e, transparent);
}
.color-orange .info-label {
  color: #a14d20;
}
.color-orange .info-underline {
  background: linear-gradient(to right, #efb27f, transparent);
}
.color-purple .info-label {
  color: #a78bfa;
}
.color-purple .info-underline {
  background: linear-gradient(to right, #a78bfa, transparent);
}
.color-cyan .info-label {
  color: #4dd0e1;
}
.color-cyan .info-underline {
  background: linear-gradient(to right, #4dd0e1, transparent);
}
.detail-info-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 20px;
}
.detail-credits {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: flex-end;
  min-width: 0;
}
.detail-credits .info-content {
  overflow-wrap: anywhere;
}
.detail-info-item {
  position: relative;
  display: inline-block;
}
.detail-info-item-full {
  margin-bottom: 20px;
  min-width: 240px;
}
.detail-tags-group {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.yuri-tag {
  padding: 4px 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  border: 1px solid;
  display: inline-flex;
  align-items: center;
}
.serializing-tag {
  background: #fff0f3;
  color: #ff758c;
  border-color: #ffcad4;
}
.finished-tag {
  background: #f0fff4;
  color: #2ed573;
  border-color: #b7ebc6;
}
.length-tag {
  background: #fcf8f2;
  color: #c9c1ab;
  border-color: #e8dfd5;
}
.detail-description {
  --description-expand-bg: var(--detail-paper-bg, #fff9ef);
  position: relative;
  font-size: 14px;
  line-height: 1.6;
  color: #7d5a5a;
  margin-bottom: 24px;
}
.detail-description-text {
  margin: 0;
  overflow-wrap: anywhere;
}
.description-label {
  color: #9a8471;
  margin-right: 4px;
}
.line-clamp-4 {
  /* 简介不足四行时仍保留空间，稳定下方章节数的位置。 */
  min-height: 6.4em;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  overflow: hidden;
}
.yuri-concentration-box {
  background: #fefcf9;
  padding: 16px;
  border-radius: 16px;
  border: 1px solid #f2ece6;
  margin-bottom: 24px;
}
.yuri-concentration-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.yuri-concentration-label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #ff758c;
}
.yuri-heart-icon {
  width: 16px;
  height: 16px;
}
.yuri-concentration-text {
  font-size: 11px;
  font-weight: 900;
  color: #9a8471;
  letter-spacing: 0.1em;
}
.yuri-concentration-value {
  font-size: 16px;
  font-weight: 900;
  color: #ff758c;
}
.yuri-progress-bar {
  height: 8px;
  width: 100%;
  background: #f2ece6;
  border-radius: 9999px;
  overflow: hidden;
  padding: 2px;
}
.yuri-progress-fill {
  height: 100%;
  background: linear-gradient(to right, #ff9a9e, #ff758c, #fecfef);
  border-radius: 9999px;
  transition: width 0.7s ease;
}
.detail-action-button {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
}
.detail-action-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}
.read-copyright {
  border-inline-start: 2px solid rgb(var(--v-theme-warning));
  padding-inline-start: 8px;
  color: #7d5a5a;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.5;
  margin: 0;
}
.continue-read-content {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  max-width: 100%;
}
.continue-read-title {
  flex-shrink: 0;
  white-space: nowrap;
}
.continue-read-progress {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
  padding: 0 0 4px 12px;
  border-left: 1px solid rgba(255, 255, 255, 0.35);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.continue-read-label {
  flex-shrink: 0;
  font-size: 9px;
  font-weight: 900;
  opacity: 0.72;
}
.continue-read-value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.continue-read-underline {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 12px;
  height: 2px;
  border-radius: 9999px;
  background: linear-gradient(to right, rgba(255, 255, 255, 0.9), transparent);
}
.start-read-btn {
  height: 48px !important;
  min-width: 0;
  flex: 0 1 auto;
  max-width: 100%;
  background: #ff758c !important;
  color: white !important;
  font-weight: 900 !important;
  padding: 0 40px !important;
  border-radius: 12px !important;
  box-shadow: 0 10px 20px rgba(255, 117, 140, 0.2) !important;
  transition: all 0.2s ease !important;
  letter-spacing: 0.08em !important;
  font-size: 15px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}
.start-read-btn :deep(.v-btn__content) {
  min-width: 0;
  max-width: 100%;
}
.start-read-btn:hover {
  background: #ff5e78 !important;
  transform: scale(0.98);
}
.start-read-btn.has-progress {
  padding-right: 22px !important;
  padding-left: 22px !important;
}
.detail-action-row {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 12px;
  width: 100%;
  max-width: 100%;
}
.btn-shelf {
  position: relative;
  overflow: hidden;
  height: 48px !important;
  padding-inline: 20px !important;
  border-radius: 12px !important;
  background: #fffdf9 !important;
  border: 1.5px solid #e4d6c5 !important;
  color: #5a463d !important;
  box-shadow: 0 2px 8px rgba(105, 72, 55, 0.06) !important;
  font-size: 14px !important;
  font-weight: 700 !important;
  letter-spacing: 0.06em;
  text-transform: none !important;
  flex-shrink: 0;
  white-space: nowrap;
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease !important;
}
.btn-shelf :deep(.v-btn__overlay) {
  opacity: 0 !important;
}
.btn-shelf-icon {
  color: #8c6b58;
  transition:
    color 0.2s ease,
    transform 0.2s ease;
}
.btn-shelf:hover {
  border-color: #d3bea6 !important;
  background: #f8f1e6 !important;
  box-shadow: 0 4px 12px rgba(105, 72, 55, 0.1) !important;
  transform: translateY(-1px);
}
.btn-shelf:hover .btn-shelf-icon {
  transform: scale(1.08);
}
.btn-shelf:active {
  transform: scale(0.98);
}
.btn-shelf:focus-visible {
  outline: 2px solid #c4695a;
  outline-offset: 2px;
}
.btn-shelf.is-saved {
  background: #f6ede2 !important;
  border-color: #d8bea2 !important;
  color: #5a463d !important;
  box-shadow: 0 2px 8px rgba(105, 72, 55, 0.08) !important;
}
.btn-shelf.is-saved .btn-shelf-icon {
  color: #e59a3a;
}
.btn-shelf.is-saved:hover {
  background: #f1e4d5 !important;
  border-color: #c8a888 !important;
  box-shadow: 0 4px 12px rgba(105, 72, 55, 0.12) !important;
}
@media (prefers-reduced-motion: reduce) {
  .btn-shelf,
  .btn-shelf-icon {
    transition: none !important;
  }
  .btn-shelf:hover,
  .btn-shelf:active,
  .btn-shelf:hover .btn-shelf-icon {
    transform: none;
  }
}
.detail-main-container--mobile .detail-action-row {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  width: 100%;
}
.detail-main-container--mobile .btn-shelf {
  width: 100%;
  height: 44px !important;
}
@media (max-width: 960px) {
  .detail-main-container {
    flex-direction: column;
    padding: 16px;
  }

  .detail-left-panel {
    width: 100%;
    padding-right: 0;
  }

  .detail-right-panel {
    width: 100%;
    padding-left: 0;
  }

  .detail-cover-wrapper {
    width: 100%;
  }

  .detail-cover-inner {
    min-height: 300px;
  }
}
.detail-main-container {
  max-width: 1440px;
}
.detail-main-card {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  gap: 12px;
  padding: 8px;
  align-items: stretch;
  background: #c19c99;
  border: 5px solid #d5bcb0;
  border-radius: 10px;
  box-shadow:
    0 4px 0 -1px #b58d8b,
    0 12px 24px rgba(105, 72, 55, 0.1) !important;
  overflow: visible;
}
.detail-main-card .detail-cover-wrapper,
.detail-main-card .detail-info-wrapper {
  --detail-paper-bg: #fff9ef;
  width: auto;
  min-width: 0;
  background: var(--detail-paper-bg);
  border: 3px solid #f0e2ce;
  box-shadow: inset 0 0 0 1px rgba(177, 142, 107, 0.12);
}
.detail-main-card .detail-cover-wrapper {
  border-radius: 3px 0 0 3px;
}
.detail-main-card .detail-info-wrapper {
  padding: 32px 28px 28px 34px;
  border-radius: 0 3px 3px 0;
}
.notebook-binding {
  position: absolute;
  left: 45.45%;
  top: 42px;
  bottom: 42px;
  width: 62px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  z-index: 2;
  pointer-events: none;
}
.notebook-ring {
  display: block;
  width: 62px;
  height: 38px;
  flex-shrink: 0;
  overflow: visible;
}
@media (max-width: 1100px) {
  .detail-main-card {
    gap: 8px;
    padding: 6px;
  }
  .detail-main-card .detail-cover-wrapper {
    padding: 32px 16px;
  }
  .detail-main-card .detail-info-wrapper {
    padding: 26px 18px 24px 24px;
  }
  .notebook-binding {
    width: 52px;
  }
  .notebook-ring {
    width: 52px;
    height: 32px;
  }
}
.detail-main-card .detail-cover-wrapper {
  position: relative;
  border: 0;
  box-shadow: none;
  padding: 56px 26px 74px;
  background: #fff9ef;
}
.detail-main-card .detail-cover-wrapper::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  right: -6px;
  width: 42px;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(151, 112, 89, 0.06) 60%,
    rgba(124, 88, 72, 0.17)
  );
  pointer-events: none;
}
.detail-main-card .detail-cover-inner {
  width: 94%;
  max-width: 290px;
  height: auto;
  min-height: 0;
  aspect-ratio: 266 / 369;
  transform: rotate(-4deg);
  background: #fffcf6;
  border: 9px solid #fffcf6;
  box-shadow: 2px 7px 12px rgba(112, 81, 54, 0.14);
}
.detail-cover-inner :deep(.book-3d-container) {
  height: 100%;
}
.detail-cover-inner :deep(.book-3d-container.book-3d-home .book-3d-wrapper) {
  width: 100% !important;
  max-width: 100%;
}
.photo-corner {
  position: absolute;
  width: 25px;
  height: 25px;
  background: #e9ddc6;
  clip-path: polygon(0 0, 100% 0, 0 100%);
  z-index: 3;
  pointer-events: none;
}
.photo-corner--tl {
  top: -11px;
  left: -11px;
}
.photo-corner--tr {
  top: -11px;
  right: -11px;
  transform: rotate(90deg);
}
.photo-corner--bl {
  bottom: -11px;
  left: -11px;
  transform: rotate(-90deg);
}
.photo-corner--br {
  bottom: -11px;
  right: -11px;
  transform: rotate(180deg);
}
.notebook-page-footer {
  position: absolute;
  left: 24px;
  right: 24px;
  bottom: 20px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #b59c82;
  font-family: Georgia, serif;
  font-size: 12px;
  letter-spacing: 2px;
}
.notebook-logo {
  width: 88px;
  height: auto;
  object-fit: contain;
}
.notebook-page-number {
  margin-left: auto;
}
@keyframes notebook-arrive {
  0% {
    transform: translate(5%, 15%);
    opacity: 0;
    background-color: transparent;
    border-color: transparent;
    box-shadow: none;
  }
  60% {
    transform: translate(-1%, -2%);
    opacity: 1;
    background-color: transparent;
    border-color: transparent;
    box-shadow: none;
  }
  100% {
    transform: translate(0, 0);
    opacity: 1;
    background-color: #c19c99;
    border-color: #d5bcb0;
    box-shadow:
      0 4px 0 -1px #b58d8b,
      0 12px 24px rgba(105, 72, 55, 0.1);
  }
}
@keyframes notebook-open-left {
  from {
    transform: perspective(3000px) rotateY(60deg);
  }
  to {
    transform: perspective(3000px) rotateY(0deg);
  }
}
@keyframes notebook-open-right {
  from {
    transform: perspective(3000px) rotateY(-60deg);
  }
  to {
    transform: perspective(3000px) rotateY(0deg);
  }
}
@keyframes notebook-open-rings {
  from {
    transform: translateX(-50%) scaleX(0.7);
  }
  to {
    transform: translateX(-50%) scaleX(1);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .detail-main-card.notebook-opening {
    animation: notebook-arrive 1s ease-in-out both;
  }
  .notebook-opening .detail-cover-wrapper {
    transform-origin: right bottom;
    animation: notebook-open-left 0.9s ease-in-out both;
  }
  .notebook-opening .detail-info-wrapper {
    transform-origin: left bottom;
    animation: notebook-open-right 1.2s ease-in-out both;
  }
  .notebook-opening .notebook-binding {
    animation: notebook-open-rings 1s ease-out both;
  }
}
.detail-right-panel {
  align-items: flex-start;
}
.detail-main-container--mobile {
  flex-direction: column;
  padding: 24px 12px;
  min-height: 0;
  gap: 24px;
}
.detail-main-container--mobile .detail-left-panel {
  width: 100%;
  padding-right: 0;
  gap: 24px;
}
.detail-main-container--mobile .detail-main-card {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  padding: 5px;
  border-width: 4px;
  border-radius: 9px;
}
.detail-main-container--mobile .detail-main-card .detail-cover-wrapper {
  padding: 32px 30px 62px;
  min-height: 360px;
  border-radius: 2px 2px 0 0;
}
.detail-main-container--mobile .detail-main-card .detail-cover-inner {
  width: 80%;
  max-width: 240px;
}
.detail-main-container--mobile .detail-cover-wrapper::after {
  top: auto;
  bottom: 0;
  left: 0;
  right: 0;
  width: 100%;
  height: 28px;
  background: linear-gradient(transparent, rgba(124, 88, 72, 0.13));
}
.detail-main-container--mobile .notebook-binding {
  position: relative;
  left: auto;
  top: auto;
  bottom: auto;
  width: 100%;
  height: 24px;
  transform: none;
  flex-direction: row;
  align-items: center;
  justify-content: space-evenly;
}
.detail-main-container--mobile .notebook-ring {
  width: 39px;
  height: 24px;
  transform: rotate(90deg);
  flex-shrink: 1;
}
.detail-main-container--mobile .detail-main-card .detail-info-wrapper {
  padding: 36px 18px 24px;
  border-width: 2px;
  border-radius: 0 0 2px 2px;
}
.detail-main-container--mobile .detail-title-row {
  gap: 8px;
  margin-bottom: 20px;
}
.detail-main-container--mobile .yuri-title {
  font-size: 24px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.detail-main-container--mobile .share-btn {
  padding: 0 8px !important;
  font-size: 12px !important;
}
.detail-main-container--mobile .detail-info-item-full {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  margin-bottom: 20px;
}
.detail-main-container--mobile .detail-info-content .info-content {
  overflow-wrap: anywhere;
}
.detail-main-container--mobile .line-clamp-4 {
  min-height: 0;
}
.detail-main-container--mobile .detail-action-button {
  justify-content: center;
}
.detail-main-container--mobile .start-read-btn {
  flex: none;
  width: 100%;
  padding-inline: 12px !important;
}
.detail-main-container--mobile .notebook-page-footer {
  left: 18px;
  right: 18px;
  bottom: 16px;
}
.detail-main-container--mobile .detail-right-panel {
  width: 100%;
  padding-left: 0;
}
@keyframes notebook-open-top {
  from {
    transform: perspective(1000px) rotateX(-50deg);
  }
  to {
    transform: perspective(1000px) rotateX(0deg);
  }
}
@keyframes notebook-open-bottom {
  from {
    transform: perspective(1000px) rotateX(50deg);
  }
  to {
    transform: perspective(1000px) rotateX(0deg);
  }
}
@keyframes notebook-open-rings-mobile {
  from {
    transform: scaleY(0.55);
  }
  to {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .detail-main-container--mobile .notebook-opening .detail-cover-wrapper {
    transform-origin: center bottom;
    animation-name: notebook-open-top;
  }
  .detail-main-container--mobile .notebook-opening .detail-info-wrapper {
    transform-origin: center top;
    animation-name: notebook-open-bottom;
  }
  .detail-main-container--mobile .notebook-opening .notebook-binding {
    animation-name: notebook-open-rings-mobile;
  }
}
.detail-main-container--mobile {
  min-width: 0;
  max-width: 100%;
  overflow-x: clip;
}
.detail-main-container--mobile .detail-left-panel,
.detail-main-container--mobile .detail-right-panel,
.detail-main-container--mobile .detail-main-card {
  min-width: 0;
  max-width: 100%;
}
.notebook-doodle {
  display: block;
  object-fit: contain;
  pointer-events: none;
  user-select: none;
}
.detail-main-card .detail-cover-wrapper {
  padding-bottom: 112px;
}
.notebook-doodle--cover {
  position: absolute;
  right: 32px;
  bottom: 36px;
  width: 80px;
  height: 80px;
}
.notebook-doodle--info {
  margin-left: auto;
  width: clamp(56px, 6.5vw, 76px);
  height: auto;
  aspect-ratio: 1;
  flex-shrink: 0;
  align-self: flex-end;
}
.detail-main-container--mobile .detail-main-card .detail-cover-wrapper {
  padding-bottom: 104px;
}
.detail-main-container--mobile .notebook-doodle--cover {
  right: 24px;
  bottom: 30px;
  width: 64px;
  height: 64px;
}
.detail-main-container--mobile .notebook-doodle--info {
  display: none;
}
.detail-loading-card {
  min-height: 560px;
}
.detail-loading-card .detail-cover-wrapper {
  padding: 40px 26px;
}
.detail-loading-cover {
  width: 266px;
  max-width: 100%;
  height: 369px;
  flex-shrink: 0;
  border-radius: 6px;
  background: #e8ded0;
  animation: detail-cover-pulse 1.5s ease-in-out infinite alternate;
}
@keyframes detail-cover-pulse {
  to {
    opacity: 0.55;
  }
}
@media (prefers-reduced-motion: reduce) {
  .detail-loading-cover {
    animation: none;
  }
}
.detail-loading-card :deep(.v-skeleton-loader) {
  background-color: transparent;
}
.detail-main-container--mobile .detail-loading-card {
  min-height: 0;
}
.detail-main-card .detail-cover-wrapper,
.detail-main-container--mobile .detail-main-card .detail-cover-wrapper {
  position: relative;
  padding-top: 60px;
}
</style>
