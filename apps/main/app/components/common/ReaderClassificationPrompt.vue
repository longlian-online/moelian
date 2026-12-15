<script setup lang="ts">
import { uuidv7 } from 'uuidv7';

import {
  MAX_READER_CLASSIFICATION_GENRES,
  MIN_READER_CLASSIFICATION_GENRES,
  sceneRequiresEnding,
  splitClassificationTags,
} from '@moelian/contracts/common';
import type { ReaderClassificationScene } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';

const props = defineProps<{
  workId: number;
  chapterId: number;
  scene: ReaderClassificationScene;
  compact?: boolean;
}>();

const emit = defineEmits<{
  dismiss: [];
}>();

defineOptions({ name: 'ReaderClassificationPrompt' });

const { $tip } = useNuxtApp();
const publicApi = usePublicApi();
const cachedTags = useState<Array<PublicTagItem> | null>(
  'reader-classification:web-tags',
  () => null,
);
const loadingTags = ref(false);
const tagsLoadFailed = ref(false);
const dismissed = ref(false);
const submitting = ref(false);
const selectedGenreIds = ref<Array<number>>([]);
const selectedEndingId = ref<number | null>(null);
const validationMessage = ref('');
const staleNotice = ref('');

let pendingRequest: { id: string; signature: string } | undefined;

const requiresEnding = computed(() => sceneRequiresEnding(props.scene));
const splitTags = computed(() => splitClassificationTags(cachedTags.value ?? []));
const genreTags = computed(() => splitTags.value.genreTags);
const endingTags = computed(() => splitTags.value.endingTags);
const hasEnoughGenres = computed(() => genreTags.value.length >= MIN_READER_CLASSIFICATION_GENRES);
const showEndingSection = computed(
  () => requiresEnding.value && splitTags.value.hasCompleteEndings,
);
const showPrompt = computed(
  () => !dismissed.value && (loadingTags.value || tagsLoadFailed.value || hasEnoughGenres.value),
);
const canSubmit = computed(
  () => !loadingTags.value && !tagsLoadFailed.value && hasEnoughGenres.value && !submitting.value,
);

const headingText = computed(() => {
  if (props.scene === 'FirstChapter') return '读完第一章啦，你认为这部作品属于哪种分类？';
  if (props.scene === 'CompletedLastChapter') {
    return showEndingSection.value
      ? '全篇读完啦，你认为这部作品属于哪种分类和结局？'
      : '全篇读完啦，你认为这部作品属于哪种分类？';
  }
  return '追平最新章啦，你认为这部作品属于哪种分类？';
});

const pruneInvalidSelections = () => {
  const validGenreSet = new Set(genreTags.value.map((tag) => tag.id));
  const validEndingSet = new Set(endingTags.value.map((tag) => tag.id));
  selectedGenreIds.value = selectedGenreIds.value.filter((id) => validGenreSet.has(id));
  if (selectedEndingId.value !== null && !validEndingSet.has(selectedEndingId.value)) {
    selectedEndingId.value = null;
  }
};

const loadTags = async (force = false) => {
  if (!force && cachedTags.value !== null) {
    tagsLoadFailed.value = false;
    return;
  }
  loadingTags.value = true;
  tagsLoadFailed.value = false;
  try {
    cachedTags.value = await publicApi.tags.listAll();
    pruneInvalidSelections();
  } catch {
    tagsLoadFailed.value = true;
  } finally {
    loadingTags.value = false;
  }
};

const syncEntryState = () => {
  const alreadySubmitted = hasSubmittedReaderClassification(
    props.workId,
    props.chapterId,
    props.scene,
  );
  dismissed.value = alreadySubmitted;
  selectedGenreIds.value = [];
  selectedEndingId.value = null;
  validationMessage.value = '';
  staleNotice.value = '';
  pendingRequest = undefined;
  if (alreadySubmitted) {
    emit('dismiss');
    return;
  }
  void loadTags();
};

watch(showPrompt, (visible) => {
  if (!visible) emit('dismiss');
});

onMounted(() => {
  let lastImpressionKey = '';
  watch([() => props.workId, () => props.chapterId, () => props.scene], syncEntryState, {
    immediate: true,
  });
  watch(
    () =>
      !dismissed.value && !loadingTags.value && !tagsLoadFailed.value && hasEnoughGenres.value
        ? `${props.workId}:${props.chapterId}:${props.scene}`
        : '',
    (readyKey) => {
      if (!readyKey || readyKey === lastImpressionKey) return;
      lastImpressionKey = readyKey;
      trackClassificationPromptAction({
        workId: props.workId,
        chapterId: props.chapterId,
        scene: props.scene,
        action: 'impression',
        compact: props.compact,
      });
    },
    { immediate: true, flush: 'post' },
  );
});

const toggleGenre = (tagId: number) => {
  if (submitting.value) return;
  validationMessage.value = '';
  staleNotice.value = '';
  const current = selectedGenreIds.value;
  if (current.includes(tagId)) {
    selectedGenreIds.value = current.filter((id) => id !== tagId);
    return;
  }
  if (current.length >= MAX_READER_CLASSIFICATION_GENRES) {
    validationMessage.value = `最多选择 ${MAX_READER_CLASSIFICATION_GENRES} 个题材标签`;
    return;
  }
  selectedGenreIds.value = [...current, tagId];
};

const selectEnding = (tagId: number) => {
  if (submitting.value) return;
  validationMessage.value = '';
  staleNotice.value = '';
  selectedEndingId.value = selectedEndingId.value === tagId ? null : tagId;
};

const handleDismiss = () => {
  trackClassificationPromptAction({
    workId: props.workId,
    chapterId: props.chapterId,
    scene: props.scene,
    action: 'skip',
    compact: props.compact,
  });
  dismissed.value = true;
  emit('dismiss');
};

const getStableRequestId = (genreIds: Array<number>, endingId: number | null) => {
  const signature = JSON.stringify([
    props.workId,
    props.chapterId,
    props.scene,
    genreIds.toSorted((a, b) => a - b),
    endingId,
  ]);
  if (!pendingRequest || pendingRequest.signature !== signature) {
    pendingRequest = { id: uuidv7(), signature };
  }
  return pendingRequest.id;
};

const handleSubmit = async () => {
  if (!canSubmit.value) return;
  staleNotice.value = '';

  const genreIds = [...new Set(selectedGenreIds.value)];
  if (
    genreIds.length < MIN_READER_CLASSIFICATION_GENRES ||
    genreIds.length > MAX_READER_CLASSIFICATION_GENRES
  ) {
    validationMessage.value = `请选择 ${MIN_READER_CLASSIFICATION_GENRES}–${MAX_READER_CLASSIFICATION_GENRES} 个题材标签`;
    return;
  }

  const endingId = showEndingSection.value ? selectedEndingId.value : null;
  if (showEndingSection.value && endingId === null) {
    validationMessage.value = '请选择作品结局';
    return;
  }

  validationMessage.value = '';
  submitting.value = true;
  try {
    const requestId = getStableRequestId(genreIds, endingId);
    await publicApi.readerClassifications.submit({
      body: {
        workId: props.workId,
        chapterId: props.chapterId,
        genreTagIds: genreIds,
        endingTagId: endingId,
        requestId,
      },
    });
    pendingRequest = undefined;
    markReaderClassificationSubmitted(props.workId, props.chapterId, props.scene);
    trackClassificationPromptAction({
      workId: props.workId,
      chapterId: props.chapterId,
      scene: props.scene,
      action: 'submit',
      compact: props.compact,
    });
    dismissed.value = true;
    emit('dismiss');
    $tip('感谢你的补充！', { color: 'success' });
  } catch (error: unknown) {
    const code = extractOrpcErrorCode(error);
    if (code === 'TOO_MANY_REQUESTS' || extractOrpcErrorStatus(error) === 429) {
      $tip(formatRetryAfterMessage(extractRetryAfterSeconds(error)), {
        color: 'error',
        icon: 'mdi-alert-circle',
      });
      return;
    }

    if (code === 'CLASSIFICATION_TAG_STALE') {
      pendingRequest = undefined;
      await loadTags(true);
      staleNotice.value = '部分分类已更新，已为你保留仍有效的选择，请重新确认后再提交。';
      $tip('部分分类已更新，请重新确认后再提交', { color: 'warning', icon: 'mdi-alert-circle' });
      return;
    }

    $tip('似乎出了些问题...', { color: 'error', icon: 'mdi-alert-circle' });
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <div>
    <section
      v-if="showPrompt"
      class="reader-classification-prompt"
      :class="{ 'reader-classification-prompt--compact': compact }"
      aria-label="读者分类补充"
      @click.stop
      @pointerdown.stop
    >
      <div class="rcp-body">
        <div class="rcp-header">
          <div class="rcp-title">{{ headingText }}</div>
          <v-btn size="x-small" variant="text" class="rcp-skip" @click="handleDismiss">跳过</v-btn>
        </div>

        <div v-if="loadingTags" class="rcp-state">
          <v-progress-circular indeterminate size="18" width="2" color="primary" />
          <span>正在加载分类选项…</span>
        </div>

        <div v-else-if="tagsLoadFailed" class="rcp-state">
          <span>分类加载失败，不影响继续阅读</span>
          <v-btn size="x-small" variant="outlined" color="primary" @click="loadTags(true)"
            >重试</v-btn
          >
        </div>

        <template v-else>
          <div class="rcp-group">
            <div class="rcp-group-label">
              <span>题材标签</span>
              <span class="rcp-group-hint"
                >可选 {{ MIN_READER_CLASSIFICATION_GENRES }}–{{
                  MAX_READER_CLASSIFICATION_GENRES
                }}
                个（已选 {{ selectedGenreIds.length }}/{{
                  MAX_READER_CLASSIFICATION_GENRES
                }}）</span
              >
            </div>
            <div class="rcp-chips" role="group" aria-label="选择题材标签">
              <v-chip
                v-for="tag in genreTags"
                :key="tag.id"
                :color="selectedGenreIds.includes(tag.id) ? 'primary' : undefined"
                :variant="selectedGenreIds.includes(tag.id) ? 'flat' : 'outlined'"
                size="small"
                :disabled="submitting"
                :aria-pressed="selectedGenreIds.includes(tag.id)"
                @click="toggleGenre(tag.id)"
              >
                {{ tag.name }}
              </v-chip>
            </div>
          </div>

          <div v-if="showEndingSection" class="rcp-group">
            <div class="rcp-group-label">
              <span>作品结局</span>
              <span class="rcp-group-hint">单选</span>
            </div>
            <div class="rcp-chips" role="radiogroup" aria-label="选择作品结局">
              <v-chip
                v-for="tag in endingTags"
                :key="tag.id"
                :color="selectedEndingId === tag.id ? 'primary' : undefined"
                :variant="selectedEndingId === tag.id ? 'flat' : 'outlined'"
                size="small"
                :disabled="submitting"
                :aria-checked="selectedEndingId === tag.id"
                role="radio"
                @click="selectEnding(tag.id)"
              >
                {{ tag.name }}
              </v-chip>
            </div>
          </div>

          <p v-if="staleNotice" class="rcp-warning" role="status">{{ staleNotice }}</p>
          <p v-if="validationMessage" class="rcp-error" role="alert">{{ validationMessage }}</p>

          <div class="rcp-actions">
            <v-btn
              color="primary"
              variant="flat"
              size="small"
              :loading="submitting"
              :disabled="!canSubmit"
              @click="handleSubmit"
            >
              提交
            </v-btn>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.reader-classification-prompt {
  margin-block: 20px 12px;
  padding: 16px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.reader-classification-prompt--compact {
  margin-block: 0;
  padding: 12px 14px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
}

.rcp-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rcp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rcp-title {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.rcp-skip {
  flex-shrink: 0;
  opacity: 0.72;
}

.rcp-state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  opacity: 0.8;
}

.rcp-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rcp-group-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
}

.rcp-group-hint {
  font-size: 12px;
  font-weight: 400;
  opacity: 0.72;
}

.rcp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 132px;
  overflow-y: auto;
}

.rcp-error {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
}

.rcp-warning {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-warning));
}

.rcp-actions {
  display: flex;
  justify-content: flex-end;
}
</style>
