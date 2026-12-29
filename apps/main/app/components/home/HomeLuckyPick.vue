<script setup lang="ts">
import type { PublicWorkRandomOutput } from '@moelian/contracts/public';
import type { HomeContentScope } from '~/utils/homeSections';

const props = defineProps<{
  contentScope: HomeContentScope;
}>();

const emit = defineEmits<{
  resetScope: [];
}>();

type DrawPhase = 'idle' | 'spinning' | 'revealing';

interface SparkleParticle {
  id: number;
  glyph: string;
  color: string;
  tx: string;
  ty: string;
  rot: string;
}

const SPARKLE_GLYPHS = ['✦', '✧', '●', '◆', '★'] as const;
const SPARKLE_COLORS = ['#d84d70', '#c68d85', '#d99b38', '#8fa876', '#e28743'] as const;

const SPARKLE_PARTICLES: ReadonlyArray<SparkleParticle> = Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * Math.PI * 2 + (index % 2 === 0 ? -0.14 : 0.14);
  const radius = index % 2 === 0 ? 108 : 88;
  return {
    id: index + 1,
    glyph: SPARKLE_GLYPHS[index % SPARKLE_GLYPHS.length] ?? '✦',
    color: SPARKLE_COLORS[index % SPARKLE_COLORS.length] ?? '#c68d85',
    tx: `${Math.round(Math.cos(angle) * radius)}px`,
    ty: `${Math.round(Math.sin(angle) * radius)}px`,
    rot: `${(index % 2 === 0 ? 1 : -1) * (45 + index * 12)}deg`,
  };
});

const SPIN_MIN_DURATION_MS = 320;
const DRAW_UNLOCK_DELAY_MS = 280;
const REVEAL_DURATION_MS = 520;
const MAX_DESKTOP_TAGS = 3;

const publicApi = usePublicApi();
const settingsStore = useSettingsStore();
const tip = useTip();

const currentPick = ref<PublicWorkRandomOutput | null>(null);
const seenWorkIds = ref<Array<number>>([]);
const initialLoading = ref(true);
const drawing = ref(false);
const revealLocked = ref(false);
const emptyCatalog = ref(false);
const errorMessage = ref<string | null>(null);
const phase = ref<DrawPhase>('idle');
const sparkleBurstKey = ref(0);

let activeController: AbortController | null = null;
let drawSequence = 0;
let unlockTimer: ReturnType<typeof setTimeout> | undefined;
let revealTimer: ReturnType<typeof setTimeout> | undefined;

const prefersReducedMotion = () =>
  import.meta.client &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const waitMs = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const clearRevealTimers = () => {
  if (unlockTimer !== undefined) {
    clearTimeout(unlockTimer);
    unlockTimer = undefined;
  }
  if (revealTimer !== undefined) {
    clearTimeout(revealTimer);
    revealTimer = undefined;
  }
  revealLocked.value = false;
};

const readTargetPath = computed(() =>
  currentPick.value ? resolveLuckyPickReadPath(currentPick.value) : '/manga',
);
const detailPath = computed(() =>
  currentPick.value ? resolveLuckyPickDetailPath(currentPick.value) : '/manga',
);
const isNovel = computed(() => currentPick.value?.work.contentType === 'Novel');
const isCompleted = computed(() => currentPick.value?.work.serialStatus === 'Completed');
const contentTypeLabel = computed(() => (isNovel.value ? '小说' : '漫画'));
const chapterCountLabel = computed(() => {
  const pick = currentPick.value;
  if (!pick) return '';
  const unit = pick.work.contentType === 'Novel' ? '章' : '话';
  return `共 ${pick.work.publishedChapterCount}${unit}`;
});
const workAuthor = computed(() => {
  const trimmed = currentPick.value?.work.author.trim();
  return trimmed && trimmed.length > 0 ? trimmed : '暂无';
});
const workGroup = computed(() => currentPick.value?.work.group?.trim() ?? '');
const workDescription = computed(() => {
  const trimmed = currentPick.value?.work.description.trim();
  return trimmed && trimmed.length > 0 ? trimmed : '暂无简介，翻开第一页看看吧。';
});
const visibleTags = computed(() => {
  if (!currentPick.value) return [];
  return filterEndingTags(currentPick.value.work.tags, settingsStore.showEndingTags).slice(
    0,
    MAX_DESKTOP_TAGS,
  );
});
const primaryTag = computed(() => visibleTags.value[0] ?? null);
const isDrawBusy = computed(() => drawing.value || revealLocked.value);

const drawWork = async (options: { animate: boolean; force?: boolean }) => {
  if (isDrawBusy.value && !options.force) return;
  const sequence = ++drawSequence;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  clearRevealTimers();
  drawing.value = true;
  errorMessage.value = null;

  const shouldAnimate = options.animate && Boolean(currentPick.value) && !prefersReducedMotion();
  if (shouldAnimate) {
    phase.value = 'spinning';
  }

  const excludeWorkIds = seenWorkIds.value.slice(-LUCKY_PICK_EXCLUDE_LIMIT);
  const contentType = resolveHomeContentType(props.contentScope);

  try {
    const requestPromise = publicApi.works.random(
      {
        query: {
          ...(excludeWorkIds.length > 0 ? { excludeWorkIds } : {}),
          ...(contentType ? { contentType } : {}),
        },
      },
      { signal: controller.signal },
    );
    const [picked] = await Promise.all([
      requestPromise,
      shouldAnimate ? waitMs(SPIN_MIN_DURATION_MS) : Promise.resolve(),
    ]);
    if (sequence !== drawSequence) return;

    emptyCatalog.value = false;
    currentPick.value = picked;
    seenWorkIds.value = recordLuckyPickHistory(seenWorkIds.value, picked.work.id);

    if (shouldAnimate) {
      sparkleBurstKey.value++;
      phase.value = 'revealing';
      revealLocked.value = true;
      unlockTimer = setTimeout(() => {
        if (sequence === drawSequence) {
          revealLocked.value = false;
        }
      }, DRAW_UNLOCK_DELAY_MS);
      revealTimer = setTimeout(() => {
        if (sequence === drawSequence) {
          phase.value = 'idle';
        }
      }, REVEAL_DURATION_MS);
    } else {
      phase.value = 'idle';
    }
  } catch (error: unknown) {
    if (controller.signal.aborted || sequence !== drawSequence) return;
    phase.value = 'idle';
    const status = extractOrpcErrorStatus(error);
    if (status === 404) {
      emptyCatalog.value = true;
      currentPick.value = null;
      return;
    }
    const message = '抽取失败，请稍后重试';
    if (currentPick.value) {
      tip.error(message);
    } else {
      errorMessage.value = message;
    }
  } finally {
    if (sequence === drawSequence) {
      initialLoading.value = false;
      drawing.value = false;
    }
  }
};

const handleDrawNext = () => {
  void drawWork({ animate: true });
};

const handleRetry = () => {
  if (emptyCatalog.value && props.contentScope !== 'all') {
    emit('resetScope');
    return;
  }
  initialLoading.value = true;
  void drawWork({ animate: false });
};

watch(
  () => props.contentScope,
  () => {
    seenWorkIds.value = [];
    void drawWork({ animate: false, force: true });
  },
);

onMounted(() => {
  void drawWork({ animate: false });
});

onBeforeUnmount(() => {
  drawSequence++;
  activeController?.abort();
  activeController = null;
  clearRevealTimers();
});
</script>

<template>
  <div class="lucky-pick">
    <div
      v-if="initialLoading && !currentPick"
      class="lucky-card home-paper-card lucky-card--skeleton"
      role="status"
      aria-busy="true"
      aria-label="正在为你抽取百合盲盒"
    >
      <div class="lucky-card-header" aria-hidden="true">
        <span class="lucky-heading">百合盲盒</span>
      </div>
      <div class="lucky-card__inner">
        <div class="lucky-dot-pattern home-dot-pattern" aria-hidden="true" />
        <div class="lucky-mobile-badges" aria-hidden="true">
          <span class="lucky-skeleton-pill moelian-skeleton" />
          <span class="lucky-skeleton-pill lucky-skeleton-pill--wide moelian-skeleton" />
        </div>
        <div class="lucky-stage">
          <div class="lucky-skeleton-cover moelian-skeleton" aria-hidden="true" />
        </div>
        <div class="lucky-body">
          <div class="lucky-header" aria-hidden="true">
            <span class="lucky-skeleton-pill moelian-skeleton" />
            <span class="lucky-skeleton-pill lucky-skeleton-pill--wide moelian-skeleton" />
          </div>
          <span class="lucky-skeleton-title moelian-skeleton" aria-hidden="true" />
          <div class="lucky-skeleton-meta-row" aria-hidden="true">
            <span class="lucky-skeleton-pill lucky-skeleton-pill--wide moelian-skeleton" />
            <span class="lucky-skeleton-pill lucky-skeleton-pill--wide moelian-skeleton" />
          </div>
          <span class="lucky-skeleton-line moelian-skeleton" aria-hidden="true" />
          <span
            class="lucky-skeleton-line lucky-skeleton-line--short moelian-skeleton"
            aria-hidden="true"
          />
          <div class="lucky-actions" aria-hidden="true">
            <span class="lucky-skeleton-btn lucky-skeleton-btn--primary moelian-skeleton" />
            <span class="lucky-skeleton-btn moelian-skeleton" />
          </div>
        </div>
      </div>
    </div>

    <div
      v-else-if="errorMessage && !currentPick"
      class="lucky-card home-paper-card lucky-card--state"
    >
      <NetworkErrorState :message="errorMessage" :retrying="drawing" @retry="handleRetry" />
    </div>

    <div
      v-else-if="emptyCatalog || !currentPick"
      class="lucky-card home-paper-card lucky-card--state"
    >
      <EmptyState
        title="暂时还没有可抽取的作品"
        :description="
          contentScope === 'all'
            ? '等书架上新之后再来碰碰运气吧。'
            : '当前类型下暂时没有可抽取的作品，试试切回「全部作品」。'
        "
        :action-label="contentScope === 'all' ? '重新试试' : '查看全部作品'"
        @action="handleRetry"
      />
    </div>

    <article v-else class="lucky-card home-paper-card" :aria-busy="isDrawBusy">
      <div class="lucky-card-header">
        <h2 class="lucky-heading">百合盲盒</h2>
      </div>
      <div class="lucky-card__inner">
        <div class="lucky-dot-pattern home-dot-pattern" aria-hidden="true" />

        <div
          class="lucky-mobile-badges lucky-morph"
          :class="{
            'lucky-blur-out': phase === 'spinning',
            'lucky-focus-in-delay': phase === 'revealing',
          }"
        >
          <span
            class="lucky-pill lucky-pill--type"
            :class="isNovel ? 'lucky-pill--novel' : 'lucky-pill--manga'"
          >
            {{ contentTypeLabel }}
          </span>
          <span
            class="lucky-pill"
            :class="isCompleted ? 'lucky-pill--completed' : 'lucky-pill--ongoing'"
          >
            <template v-if="isCompleted">✓ 已完结</template>
            <template v-else> <span class="lucky-pill__dot" aria-hidden="true" />连载中 </template>
          </span>
        </div>

        <div class="lucky-stage">
          <div
            v-if="phase === 'revealing'"
            :key="sparkleBurstKey"
            class="lucky-sparkles"
            aria-hidden="true"
          >
            <span
              v-for="particle in SPARKLE_PARTICLES"
              :key="particle.id"
              class="sparkle-particle"
              :style="{
                color: particle.color,
                '--tx': particle.tx,
                '--ty': particle.ty,
                '--rot': particle.rot,
              }"
            >
              {{ particle.glyph }}
            </span>
          </div>

          <div
            class="lucky-cover-card lucky-morph"
            :class="{
              'lucky-spinning': phase === 'spinning',
              'lucky-focus-in': phase === 'revealing',
            }"
          >
            <Book3D
              homepage
              :cover-url="currentPick.work.coverUrl"
              :title="currentPick.work.title"
              :author="currentPick.work.author"
              :height="286"
              :width="206"
              :show-title="false"
              eager
              :to="readTargetPath"
            />
          </div>
        </div>

        <div class="lucky-body">
          <div class="lucky-header">
            <div
              class="lucky-badges lucky-morph"
              :class="{
                'lucky-blur-out': phase === 'spinning',
                'lucky-focus-in-delay': phase === 'revealing',
              }"
            >
              <span
                class="lucky-pill lucky-pill--type"
                :class="isNovel ? 'lucky-pill--novel' : 'lucky-pill--manga'"
              >
                {{ contentTypeLabel }}
              </span>
              <span
                class="lucky-pill"
                :class="isCompleted ? 'lucky-pill--completed' : 'lucky-pill--ongoing'"
              >
                <template v-if="isCompleted">✓ 已完结</template>
                <template v-else>
                  <span class="lucky-pill__dot" aria-hidden="true" />连载中
                </template>
              </span>
              <span class="lucky-pill lucky-pill--length">{{ chapterCountLabel }}</span>
            </div>
          </div>

          <div
            class="lucky-content lucky-morph"
            :class="{
              'lucky-blur-out': phase === 'spinning',
              'lucky-focus-in-delay': phase === 'revealing',
              'moelian-refresh-fade--active': drawing && phase === 'idle',
            }"
          >
            <h3 class="lucky-title">
              <NuxtLink :to="detailPath" class="lucky-title__link">
                《{{ currentPick.work.title }}》
              </NuxtLink>
            </h3>

            <div class="lucky-desktop-credits">
              <span class="lucky-credit-chip lucky-credit-chip--author">
                <span class="lucky-credit-chip__label">作者</span>
                <span>{{ workAuthor }}</span>
              </span>
              <span v-if="workGroup" class="lucky-credit-chip lucky-credit-chip--group">
                <span class="lucky-credit-chip__label">汉化</span>
                <span>{{ workGroup }}</span>
              </span>
            </div>

            <div class="lucky-mobile-pills">
              <span class="lucky-mobile-pill lucky-mobile-pill--author">
                <span aria-hidden="true">✎</span>
                <span>{{ workAuthor }}</span>
              </span>
              <span class="lucky-mobile-pill lucky-mobile-pill--length">
                {{ chapterCountLabel }}
              </span>
              <span v-if="primaryTag" class="lucky-mobile-pill lucky-mobile-pill--tag">
                #{{ primaryTag.name }}
              </span>
            </div>

            <p class="lucky-desc">{{ workDescription }}</p>

            <div v-if="visibleTags.length > 0" class="lucky-desktop-tags">
              <NuxtLink
                v-for="tag in visibleTags"
                :key="tag.id"
                :to="`/classify/${tag.id}`"
                class="lucky-tag-chip"
              >
                #{{ tag.name }}
              </NuxtLink>
            </div>
          </div>

          <div class="lucky-actions">
            <button
              type="button"
              class="lucky-btn lucky-btn--roll"
              :disabled="isDrawBusy"
              @click="handleDrawNext"
            >
              <VIcon
                v-if="drawing"
                icon="mdi:loading"
                size="15"
                class="lucky-btn__spinner"
                aria-hidden="true"
              />
              <span>再抽一本</span>
            </button>

            <NuxtLink :to="readTargetPath" class="lucky-btn lucky-btn--read">
              <span>去观看</span>
              <svg
                viewBox="0 0 16 16"
                class="lucky-btn__arrow"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M4.5 11.5L11.5 4.5" />
                <path d="M6 4.5H11.5V10" />
              </svg>
            </NuxtLink>
          </div>
        </div>
      </div>
    </article>
  </div>
</template>

<style scoped>
.lucky-pick {
  width: 100%;
  padding: 0 24px 48px;
}

.lucky-card {
  border-color: var(--home-border-soft);
  border-radius: 14px;
  box-shadow: 0 6px 20px rgb(108 82 57 / 6%);
  overflow: hidden;
}

.lucky-card--state {
  padding: 24px;
}

.lucky-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 14px;
  border-bottom: 1px solid #e5dacb;
}

.lucky-card__inner {
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 36px;
  padding: 22px 8px 8px;
  text-align: left;
}

.lucky-dot-pattern {
  top: 0;
  right: 0;
  width: 176px;
  height: 176px;
  background-size: 11px 11px;
  opacity: 0.45;
  pointer-events: none;
}

.lucky-mobile-badges {
  display: none;
}

.lucky-stage {
  position: relative;
  flex-shrink: 0;
  width: 206px;
  height: 286px;
  display: flex;
  align-items: center;
  justify-content: center;
  perspective: 900px;
}

.lucky-cover-card {
  width: 100%;
  height: 100%;
  transition:
    transform 0.34s cubic-bezier(0.34, 1.56, 0.64, 1),
    filter 0.22s ease,
    opacity 0.22s ease;
}

@media (hover: hover) and (pointer: fine) {
  .lucky-cover-card:hover {
    transform: translateY(-3px);
  }
}

.lucky-stage .lucky-cover-card :deep(.book-3d-container.book-3d-home) {
  width: 100% !important;
  height: 100% !important;
  margin: 0;
}

.lucky-stage .lucky-cover-card :deep(.book-3d-container.book-3d-home .book-3d-wrapper) {
  width: 100% !important;
  max-width: 100% !important;
  height: 100% !important;
}

.lucky-sparkles {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 30;
}

.sparkle-particle {
  position: absolute;
  left: 50%;
  top: 50%;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  pointer-events: none;
  animation: sparkle-burst 0.52s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.lucky-morph {
  transition:
    filter 0.22s ease,
    opacity 0.22s ease,
    transform 0.22s ease;
  will-change: filter, opacity, transform;
}

.lucky-spinning {
  animation: lucky-spin-blur 0.32s cubic-bezier(0.4, 0, 0.2, 1) forwards;
  transform-style: preserve-3d;
}

.lucky-blur-out {
  filter: blur(5px);
  opacity: 0.25;
  transform: scale(0.97);
}

.lucky-focus-in {
  animation: lucky-reveal-focus 0.28s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.lucky-focus-in-delay {
  animation: lucky-text-focus 0.25s ease 0.03s both;
}

.lucky-body {
  position: relative;
  z-index: 10;
  flex: 1;
  min-width: 0;
  min-height: 286px;
  padding-block: 4px 10px;
  display: flex;
  flex-direction: column;
}

.lucky-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.lucky-heading {
  margin: 0;
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  color: #765b46;
}

.lucky-badges {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.lucky-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.lucky-pill--manga {
  background: #edf0df;
  color: #6f7050;
}

.lucky-pill--novel {
  background: #f7e5df;
  color: #8b5f58;
}

.lucky-pill--completed {
  background: #fdf4df;
  color: #a14d20;
}

.lucky-pill--ongoing {
  background: #fff0f3;
  color: #d84d70;
}

.lucky-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: #d84d70;
}

.lucky-pill--length {
  background: #fffdf8;
  border: 1px solid #e5d8c7;
  color: #765b46;
  font-weight: 400;
}

.lucky-title {
  margin: 12px 0 0;
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.35;
  color: #4a372f;
}

.lucky-title__link {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: inherit;
  text-decoration: none;
  transition: color 150ms ease;
}

.lucky-title__link:hover {
  color: #996866;
}

.lucky-title__link:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 3px;
  border-radius: 4px;
}

.lucky-desktop-credits {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.lucky-credit-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
}

.lucky-credit-chip--author {
  background: #f5ede0;
  color: #654e40;
}

.lucky-credit-chip--author .lucky-credit-chip__label {
  opacity: 0.65;
}

.lucky-credit-chip--group {
  background: #fdf4df;
  color: #a14d20;
}

.lucky-credit-chip--group .lucky-credit-chip__label {
  opacity: 0.7;
}

.lucky-mobile-pills {
  display: none;
}

.lucky-desc {
  margin: 14px 0 0;
  max-width: 640px;
  color: #7c6554;
  font-size: 14px;
  line-height: 1.75;
  display: -webkit-box;
  line-clamp: 3;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.lucky-desktop-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.lucky-tag-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 6px;
  background: #f4eee4;
  color: #765b46;
  font-size: 12px;
  line-height: 1.5;
  text-decoration: none;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.lucky-tag-chip:hover {
  background: #ebd8c8;
  color: #4a372f;
}

.lucky-tag-chip:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.lucky-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: auto;
  padding-top: 20px;
}

.lucky-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 40px;
  box-sizing: border-box;
  border-radius: 12px;
  font-size: 14px;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  transition:
    transform 160ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 160ms ease,
    border-color 160ms ease,
    box-shadow 180ms ease;
}

.lucky-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.lucky-btn:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.lucky-btn--roll {
  min-width: 126px;
  padding: 0 24px;
  border: 1px solid transparent;
  background: #ae604e;
  color: #ffffff;
  font-weight: 600;
  box-shadow: 0 4px 12px rgb(174 96 78 / 26%);
}

.lucky-btn__spinner {
  flex-shrink: 0;
  animation: lucky-btn-spin 700ms linear infinite;
}

@media (hover: hover) and (pointer: fine) {
  .lucky-btn--roll:hover:not(:disabled) {
    transform: translateY(-2px);
    background: #9a5140;
    box-shadow: 0 6px 16px rgb(154 81 64 / 30%);
  }

  .lucky-btn--read:hover {
    transform: translateY(-2px);
    border-color: #d3bfa9;
  }
}

.lucky-btn--roll:disabled {
  opacity: 0.52;
  box-shadow: none;
  cursor: not-allowed;
}

.lucky-btn--read {
  padding: 0 20px;
  border: 1px solid #e2d5c4;
  background: #fffdf8;
  color: #654e40;
  font-weight: 500;
}

.lucky-btn__arrow {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.lucky-skeleton-cover {
  width: 100%;
  height: 100%;
  border-radius: 6px;
}

.lucky-skeleton-pill {
  display: inline-block;
  width: 48px;
  height: 22px;
  border-radius: 9999px;
}

.lucky-skeleton-pill--wide {
  width: 72px;
}

.lucky-skeleton-title {
  display: block;
  width: 56%;
  height: 30px;
  margin-top: 12px;
  border-radius: 8px;
}

.lucky-skeleton-meta-row {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.lucky-skeleton-line {
  display: block;
  width: 100%;
  max-width: 560px;
  height: 15px;
  margin-top: 10px;
  border-radius: 6px;
}

.lucky-skeleton-line--short {
  width: 70%;
}

.lucky-skeleton-btn {
  display: inline-block;
  width: 104px;
  height: 40px;
  border-radius: 12px;
}

.lucky-skeleton-btn--primary {
  width: 112px;
}

@keyframes lucky-spin-blur {
  0% {
    transform: rotateY(0deg) scale(1);
    filter: blur(0px);
    opacity: 1;
  }
  45% {
    transform: rotateY(170deg) scale(0.93);
    filter: blur(4px);
    opacity: 0.65;
  }
  100% {
    transform: rotateY(360deg) scale(0.94);
    filter: blur(6px);
    opacity: 0.45;
  }
}

@keyframes lucky-reveal-focus {
  0% {
    transform: scale(0.9) rotate(-2.5deg) translateY(5px);
    filter: blur(6px);
    opacity: 0.4;
  }
  65% {
    transform: scale(1.03) rotate(1deg) translateY(-2px);
    filter: blur(0.5px);
    opacity: 0.98;
  }
  100% {
    transform: scale(1) rotate(0deg) translateY(0);
    filter: blur(0px);
    opacity: 1;
  }
}

@keyframes lucky-text-focus {
  0% {
    filter: blur(5px);
    opacity: 0.25;
    transform: translateY(4px);
  }
  100% {
    filter: blur(0px);
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes lucky-btn-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes sparkle-burst {
  0% {
    transform: translate(-50%, -50%) scale(0.3);
    opacity: 1;
  }
  70% {
    opacity: 1;
  }
  100% {
    transform: translate(calc(-50% + var(--tx)), calc(-50% + var(--ty))) scale(1.15)
      rotate(var(--rot));
    opacity: 0;
  }
}

@media (max-width: 760px) {
  .lucky-pick {
    padding: 0;
  }

  .lucky-card {
    max-width: none;
    min-height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
    padding: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    display: flex;
    flex-direction: column;
  }

  .lucky-card--state {
    justify-content: center;
    padding: 24px 16px;
  }

  .lucky-card__inner {
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 0;
    padding: 14px 20px 16px;
    text-align: center;
  }

  .lucky-dot-pattern {
    top: 12px;
    right: 12px;
    width: 112px;
    height: 112px;
    opacity: 0.5;
  }

  .lucky-mobile-badges {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .lucky-stage {
    margin-top: 12px;
    width: min(56%, 214px);
    height: auto;
    aspect-ratio: 266 / 369;
  }

  .lucky-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    max-width: 336px;
    min-height: 0;
    padding-block: 0;
    margin-top: 14px;
  }

  .lucky-content {
    width: 100%;
  }

  .lucky-card-header,
  .lucky-header,
  .lucky-desktop-credits,
  .lucky-desktop-tags {
    display: none;
  }

  .lucky-title {
    margin-top: 0;
    font-size: 20px;
  }

  .lucky-mobile-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin-top: 8px;
  }

  .lucky-mobile-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 10px;
    border-radius: 9999px;
    font-size: 11px;
    line-height: 1.5;
  }

  .lucky-mobile-pill--author {
    background: #f5ede0;
    color: #6d5443;
    font-weight: 500;
  }

  .lucky-mobile-pill--length {
    background: #fffdf8;
    border: 1px solid #e5d8c7;
    color: #88705e;
  }

  .lucky-mobile-pill--tag {
    background: #f9f3eb;
    color: #996866;
    font-weight: 500;
  }

  .lucky-desc {
    max-width: none;
    margin-top: 8px;
    font-size: 12px;
    line-height: 1.65;
    line-clamp: 3;
    -webkit-line-clamp: 3;
    text-align: center;
  }

  .lucky-actions {
    width: 100%;
    gap: 10px;
    margin-top: auto;
    padding-top: 14px;
  }

  .lucky-btn {
    height: 44px;
    border-radius: 16px;
  }

  .lucky-btn--roll {
    flex: 1;
    padding: 0 16px;
    box-shadow: 0 4px 12px rgb(174 96 78 / 28%);
  }

  .lucky-btn--read {
    padding: 0 20px;
    gap: 4px;
  }

  .lucky-skeleton-title {
    margin-inline: auto;
    width: 72%;
  }

  .lucky-skeleton-meta-row {
    justify-content: center;
  }

  .lucky-skeleton-line {
    margin-inline: auto;
  }

  .lucky-skeleton-btn {
    height: 44px;
    border-radius: 16px;
  }

  .lucky-skeleton-btn--primary {
    flex: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .lucky-cover-card,
  .lucky-morph,
  .lucky-btn,
  .lucky-title__link,
  .lucky-tag-chip {
    transition: none;
  }

  .lucky-spinning,
  .lucky-focus-in,
  .lucky-focus-in-delay,
  .sparkle-particle,
  .lucky-btn__spinner {
    animation: none;
  }

  .lucky-blur-out {
    filter: none;
    transform: none;
  }

  .lucky-sparkles {
    display: none;
  }
}
</style>
