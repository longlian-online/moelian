<script setup lang="ts">
import type { PublicWorkRandomOutput } from '@moelian/contracts/public';

type DrawPhase = 'idle' | 'flipping' | 'revealing';

interface SparkleParticle {
  id: number;
  x: string;
  y: string;
  delay: string;
  scale: number;
  tone: 'rose' | 'gold' | 'peach';
}

const SPARKLE_PARTICLES: ReadonlyArray<SparkleParticle> = [
  { id: 1, x: '-78px', y: '-68px', delay: '0ms', scale: 1.15, tone: 'gold' },
  { id: 2, x: '84px', y: '-58px', delay: '45ms', scale: 1, tone: 'rose' },
  { id: 3, x: '-92px', y: '10px', delay: '80ms', scale: 0.9, tone: 'peach' },
  { id: 4, x: '96px', y: '18px', delay: '30ms', scale: 1.1, tone: 'gold' },
  { id: 5, x: '-64px', y: '84px', delay: '65ms', scale: 0.85, tone: 'rose' },
  { id: 6, x: '72px', y: '78px', delay: '95ms', scale: 0.95, tone: 'peach' },
  { id: 7, x: '8px', y: '-94px', delay: '20ms', scale: 0.9, tone: 'gold' },
  { id: 8, x: '-12px', y: '96px', delay: '110ms', scale: 0.8, tone: 'rose' },
];

const FLIP_MIN_DURATION_MS = 320;
const REVEAL_DURATION_MS = 680;

const publicApi = usePublicApi();
const tip = useTip();

const currentPick = ref<PublicWorkRandomOutput | null>(null);
const seenWorkIds = ref<Array<number>>([]);
const initialLoading = ref(true);
const drawing = ref(false);
const emptyCatalog = ref(false);
const errorMessage = ref<string | null>(null);
const phase = ref<DrawPhase>('idle');
const sparkleBurstKey = ref(0);

let activeController: AbortController | null = null;
let drawSequence = 0;
let revealTimer: ReturnType<typeof setTimeout> | undefined;

const prefersReducedMotion = () =>
  import.meta.client &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const waitMs = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const clearRevealTimer = () => {
  if (revealTimer !== undefined) {
    clearTimeout(revealTimer);
    revealTimer = undefined;
  }
};

const readTargetPath = computed(() =>
  currentPick.value ? resolveLuckyPickReadPath(currentPick.value) : '/manga',
);
const detailPath = computed(() =>
  currentPick.value ? resolveLuckyPickDetailPath(currentPick.value) : '/manga',
);
const contentTypeLabel = computed(() =>
  currentPick.value?.work.contentType === 'Novel' ? '小说' : '漫画',
);
const serialStatusLabel = computed(() =>
  currentPick.value?.work.serialStatus === 'Completed' ? '已完结' : '连载中',
);
const chapterCountLabel = computed(() => {
  const pick = currentPick.value;
  if (!pick) return '';
  const unit = pick.work.contentType === 'Novel' ? '章' : '话';
  return `${pick.work.publishedChapterCount} ${unit}`;
});
const workDescription = computed(() => {
  const trimmed = currentPick.value?.work.description.trim();
  return trimmed && trimmed.length > 0 ? trimmed : '暂无简介，翻开第一页看看吧。';
});

const drawWork = async (options: { animate: boolean }) => {
  if (drawing.value) return;
  const sequence = ++drawSequence;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  clearRevealTimer();
  drawing.value = true;
  errorMessage.value = null;

  const shouldAnimate = options.animate && Boolean(currentPick.value) && !prefersReducedMotion();
  if (shouldAnimate) {
    phase.value = 'flipping';
  }

  const excludeWorkIds = seenWorkIds.value.slice(-LUCKY_PICK_EXCLUDE_LIMIT);

  try {
    const requestPromise = publicApi.works.random(
      {
        query: excludeWorkIds.length > 0 ? { excludeWorkIds } : {},
      },
      { signal: controller.signal },
    );
    const [picked] = await Promise.all([
      requestPromise,
      shouldAnimate ? waitMs(FLIP_MIN_DURATION_MS) : Promise.resolve(),
    ]);
    if (sequence !== drawSequence) return;

    emptyCatalog.value = false;
    currentPick.value = picked;
    seenWorkIds.value = recordLuckyPickHistory(seenWorkIds.value, picked.work.id);

    if (shouldAnimate) {
      sparkleBurstKey.value++;
      phase.value = 'revealing';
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
  initialLoading.value = true;
  void drawWork({ animate: false });
};

onMounted(() => {
  void drawWork({ animate: false });
});

onBeforeUnmount(() => {
  drawSequence++;
  activeController?.abort();
  activeController = null;
  clearRevealTimer();
});
</script>

<template>
  <div class="lucky-pick">
    <div class="lucky-pick__shell">
      <header class="lucky-pick__heading">
        <span class="lucky-pick__heading-spark" aria-hidden="true">✦</span>
        <h2 class="lucky-pick__heading-title">随机好书</h2>
      </header>

      <div
        v-if="initialLoading && !currentPick"
        class="lucky-card lucky-card--skeleton"
        role="status"
        aria-busy="true"
        aria-label="正在为你抽取随机好书"
      >
        <div class="lucky-card__cover-col">
          <div class="lucky-skeleton-cover moelian-skeleton" aria-hidden="true" />
        </div>
        <div class="lucky-card__info-col">
          <div class="lucky-skeleton-badges" aria-hidden="true">
            <span class="lucky-skeleton-pill moelian-skeleton" />
            <span class="lucky-skeleton-pill moelian-skeleton" />
            <span class="lucky-skeleton-pill moelian-skeleton" />
          </div>
          <span class="lucky-skeleton-title moelian-skeleton" aria-hidden="true" />
          <span class="lucky-skeleton-meta moelian-skeleton" aria-hidden="true" />
          <span class="lucky-skeleton-line moelian-skeleton" aria-hidden="true" />
          <span
            class="lucky-skeleton-line lucky-skeleton-line--short moelian-skeleton"
            aria-hidden="true"
          />
          <div class="lucky-skeleton-actions" aria-hidden="true">
            <span class="lucky-skeleton-btn moelian-skeleton" />
            <span class="lucky-skeleton-btn moelian-skeleton" />
          </div>
        </div>
      </div>

      <div v-else-if="errorMessage && !currentPick" class="lucky-card lucky-card--state">
        <NetworkErrorState :message="errorMessage" :retrying="drawing" @retry="handleRetry" />
      </div>

      <div v-else-if="emptyCatalog || !currentPick" class="lucky-card lucky-card--state">
        <EmptyState
          title="暂时还没有可抽取的作品"
          description="等书架上新之后再来碰碰运气吧。"
          action-label="重新试试"
          @action="handleRetry"
        />
      </div>

      <article
        v-else
        class="lucky-card"
        :class="{
          'lucky-card--flipping': phase === 'flipping',
          'lucky-card--revealing': phase === 'revealing',
        }"
        :aria-busy="drawing"
      >
        <div class="lucky-card__cover-col">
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
                class="lucky-sparkle"
                :class="`lucky-sparkle--${particle.tone}`"
                :style="{
                  '--tx': particle.x,
                  '--ty': particle.y,
                  '--delay': particle.delay,
                  '--scale': particle.scale,
                }"
                >✦</span
              >
            </div>

            <div class="lucky-stage__book">
              <Book3D
                :homepage="false"
                :cover-url="currentPick.work.coverUrl"
                :title="currentPick.work.title"
                :author="currentPick.work.author"
                :height="272"
                :width="196"
                :spine-width="34"
                :show-title="false"
                show-spine-text
                eager
                :to="detailPath"
              />
            </div>
          </div>
        </div>

        <div
          class="lucky-card__info-col"
          :class="{ 'moelian-refresh-fade--active': drawing && phase === 'idle' }"
        >
          <div class="lucky-badges">
            <span
              class="lucky-badge"
              :class="
                currentPick.work.contentType === 'Novel'
                  ? 'lucky-badge--novel'
                  : 'lucky-badge--manga'
              "
            >
              {{ contentTypeLabel }}
            </span>
            <span class="lucky-badge lucky-badge--status">{{ serialStatusLabel }}</span>
            <span class="lucky-badge lucky-badge--count">{{ chapterCountLabel }}</span>
          </div>

          <h3 class="lucky-title">
            <NuxtLink :to="detailPath" class="lucky-title__link">
              {{ currentPick.work.title }}
            </NuxtLink>
          </h3>

          <p class="lucky-credits">
            <span>{{ currentPick.work.author || '未知作者' }}</span>
            <template v-if="currentPick.work.group?.trim()">
              <span class="lucky-credits__dot" aria-hidden="true">·</span>
              <span class="lucky-credits__group">{{ currentPick.work.group.trim() }}</span>
            </template>
          </p>

          <p class="lucky-desc">{{ workDescription }}</p>

          <div v-if="currentPick.work.tags.length > 0" class="lucky-tags">
            <AnimeTags :tags="currentPick.work.tags" size="small" :max-visible="6" />
          </div>

          <div class="lucky-actions">
            <button
              type="button"
              class="lucky-btn lucky-btn--secondary"
              :disabled="drawing"
              @click="handleDrawNext"
            >
              <VIcon
                icon="mdi:dice-multiple-outline"
                size="17"
                class="lucky-btn__icon"
                :class="{ 'lucky-btn__icon--spinning': drawing }"
                aria-hidden="true"
              />
              <span>再抽一本</span>
            </button>

            <NuxtLink :to="readTargetPath" class="lucky-btn lucky-btn--primary">
              <VIcon icon="mdi:book-open-page-variant-outline" size="17" aria-hidden="true" />
              <span>去观看</span>
            </NuxtLink>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.lucky-pick {
  width: 100%;
  padding: 36px 24px 48px;
  background: var(--moelian-page-bg, #f4eee4);
}

.lucky-pick__shell {
  width: 100%;
  max-width: 960px;
  margin-inline: auto;
}

.lucky-pick__heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
  color: #4a372f;
}

.lucky-pick__heading-spark {
  color: #c86452;
  font-size: 16px;
  line-height: 1;
}

.lucky-pick__heading-title {
  margin: 0;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.06em;
  line-height: 1.3;
}

.lucky-card {
  position: relative;
  display: grid;
  grid-template-columns: minmax(240px, 290px) minmax(0, 1fr);
  align-items: center;
  gap: 36px;
  padding: 32px 40px;
  border: 1px solid #e5d5c1;
  border-radius: 20px;
  background:
    repeating-linear-gradient(to bottom, transparent 0 27px, rgb(179 148 115 / 14%) 27px 28px),
    linear-gradient(180deg, #fffdf8 0%, #fcf6eb 100%);
  box-shadow:
    0 12px 30px rgb(94 65 44 / 8%),
    inset 0 1px 0 rgb(255 255 255 / 90%);
  overflow: hidden;
}

.lucky-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, #e59d8d, #df9462 52%, #b5be91);
}

.lucky-card--state {
  display: block;
  padding: 24px;
}

.lucky-card__cover-col {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-inline-start: 24px;
  min-width: 0;
}

.lucky-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  perspective: 1100px;
  min-height: 288px;
}

.lucky-stage__book {
  transform-style: preserve-3d;
  transition:
    transform 300ms cubic-bezier(0.23, 1, 0.32, 1),
    filter 280ms ease,
    opacity 240ms ease;
}

.lucky-card__cover-col :deep(.book-3d-container) {
  margin: 0;
}

.lucky-card--flipping .lucky-stage__book {
  transform: rotateY(165deg) scale(0.9);
  filter: blur(4px);
  opacity: 0.72;
}

.lucky-card--revealing .lucky-stage__book {
  animation: lucky-card-reveal 440ms cubic-bezier(0.22, 1.24, 0.36, 1) both;
}

.lucky-sparkles {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
  z-index: 6;
}

.lucky-sparkle {
  position: absolute;
  font-size: 16px;
  line-height: 1;
  opacity: 0;
  animation: lucky-sparkle-burst 640ms cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0ms) forwards;
}

.lucky-sparkle--gold {
  color: #dfa04b;
}

.lucky-sparkle--rose {
  color: #d86e82;
}

.lucky-sparkle--peach {
  color: #d87f54;
}

.lucky-card__info-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  transition:
    opacity 220ms ease,
    transform 220ms ease;
}

.lucky-card--flipping .lucky-card__info-col {
  opacity: 0.45;
  transform: translateY(4px);
}

.lucky-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.lucky-badge {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

.lucky-badge--manga {
  background: #e9eedb;
  color: #4f5935;
}

.lucky-badge--novel {
  background: #f6e4de;
  color: #7c4741;
}

.lucky-badge--status {
  background: #f5ead9;
  color: #6b503c;
}

.lucky-badge--count {
  background: #f2eae0;
  color: #675243;
}

.lucky-title {
  margin: 0;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.35;
  color: #3f2d24;
  max-width: 100%;
}

.lucky-title__link {
  display: -webkit-box;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: inherit;
  text-decoration: none;
  transition: color 150ms ease;
}

.lucky-title__link:hover {
  color: #a65644;
}

.lucky-title__link:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 3px;
  border-radius: 4px;
}

.lucky-credits {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: #6b5446;
  font-size: 13.5px;
  line-height: 1.5;
}

.lucky-credits__dot {
  color: #b49b87;
}

.lucky-credits__group {
  color: #8f4722;
  font-weight: 500;
}

.lucky-desc {
  margin: 0;
  color: #5c473b;
  font-size: 14px;
  line-height: 1.75;
  display: -webkit-box;
  line-clamp: 3;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.lucky-tags {
  width: 100%;
  margin-top: 2px;
}

.lucky-tags :deep(.book-tags-container) {
  justify-content: flex-start;
}

.lucky-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}

.lucky-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 124px;
  height: 40px;
  padding: 0 20px;
  border-radius: 9999px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    color 160ms ease,
    transform 140ms ease,
    box-shadow 160ms ease;
}

.lucky-btn:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.lucky-btn--primary {
  border: 1px solid #a65644;
  background: #a65644;
  color: #ffffff;
  box-shadow: 0 4px 12px rgb(166 86 68 / 24%);
}

.lucky-btn--primary:hover {
  background: #924736;
  border-color: #924736;
  transform: translateY(-1px);
}

.lucky-btn--primary:active {
  transform: translateY(0);
}

.lucky-btn--secondary {
  border: 1px solid #d7c3ac;
  background: rgb(255 253 248 / 88%);
  color: #5a4437;
}

.lucky-btn--secondary:hover:not(:disabled) {
  background: #f8efe2;
  border-color: #c29e80;
  color: #463329;
}

.lucky-btn--secondary:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.lucky-btn__icon--spinning {
  animation: lucky-icon-spin 640ms linear infinite;
}

.lucky-skeleton-cover {
  width: 196px;
  height: 272px;
  border-radius: 8px;
}

.lucky-skeleton-badges {
  display: flex;
  gap: 8px;
}

.lucky-skeleton-pill {
  width: 54px;
  height: 24px;
  border-radius: 9999px;
}

.lucky-skeleton-title {
  width: 68%;
  height: 30px;
  border-radius: 8px;
}

.lucky-skeleton-meta {
  width: 42%;
  height: 18px;
  border-radius: 6px;
}

.lucky-skeleton-line {
  width: 100%;
  height: 16px;
  border-radius: 6px;
}

.lucky-skeleton-line--short {
  width: 74%;
}

.lucky-skeleton-actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.lucky-skeleton-btn {
  width: 124px;
  height: 40px;
  border-radius: 9999px;
}

@keyframes lucky-card-reveal {
  0% {
    transform: rotateY(-120deg) scale(0.92);
    filter: blur(3px);
    opacity: 0.78;
  }
  70% {
    transform: rotateY(8deg) scale(1.02);
    filter: blur(0);
    opacity: 1;
  }
  100% {
    transform: rotateY(0deg) scale(1);
    filter: blur(0);
    opacity: 1;
  }
}

@keyframes lucky-sparkle-burst {
  0% {
    opacity: 0;
    transform: translate(0, 0) scale(0.4) rotate(0deg);
  }
  25% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(var(--tx), var(--ty)) scale(var(--scale, 1)) rotate(95deg);
  }
}

@keyframes lucky-icon-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 760px) {
  .lucky-pick {
    padding: 18px 14px 32px;
  }

  .lucky-pick__heading {
    margin-bottom: 12px;
  }

  .lucky-pick__heading-title {
    font-size: 18px;
  }

  .lucky-card {
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
    padding: 24px 18px 22px;
    border-radius: 16px;
  }

  .lucky-card__cover-col {
    padding-inline-start: 20px;
  }

  .lucky-card__cover-col :deep(.book-3d-container) {
    height: 228px !important;
    --spine-width: 28px !important;
  }

  .lucky-stage {
    min-height: 238px;
  }

  .lucky-card__info-col {
    align-items: center;
    text-align: center;
  }

  .lucky-badges,
  .lucky-credits {
    justify-content: center;
  }

  .lucky-title {
    font-size: 20px;
  }

  .lucky-desc {
    text-align: left;
    width: 100%;
  }

  .lucky-tags :deep(.book-tags-container) {
    justify-content: center;
  }

  .lucky-actions {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .lucky-btn {
    min-width: 0;
    width: 100%;
    padding: 0 12px;
  }

  .lucky-skeleton-cover {
    width: 166px;
    height: 228px;
  }

  .lucky-skeleton-actions {
    width: 100%;
    justify-content: center;
  }
}

@media (prefers-reduced-motion: reduce) {
  .lucky-stage__book,
  .lucky-card__info-col,
  .lucky-btn,
  .lucky-title__link {
    transition: none;
  }

  .lucky-card--flipping .lucky-stage__book,
  .lucky-card--flipping .lucky-card__info-col {
    transform: none;
    filter: none;
  }

  .lucky-card--revealing .lucky-stage__book,
  .lucky-sparkle,
  .lucky-btn__icon--spinning {
    animation: none;
  }

  .lucky-sparkles {
    display: none;
  }
}
</style>
