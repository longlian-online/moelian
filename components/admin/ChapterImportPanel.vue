<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { useChapterImport } from '~/composables/useChapterImport';
import { useConfirm } from '~/composables/useConfirm';
import { NovelIndexSchema } from '~/shared/dto/admin/upload';
import type {
  ImportContentType,
  ImportSource,
  PreparedImportChapter,
  ProcessedImportFile,
} from '~/shared/types/upload-worker';
import { acceptsUploadFile, readDroppedFiles, uploadFileName } from '~/utils/upload/drop';
import { findNovelImage } from '~/utils/upload/novel';
import type { NovelIndexItem } from '~/utils/upload/novel';
import { moveUploadItem } from '~/utils/upload/order';
import { fitPreviewImage } from '~/utils/upload/preview';
import { summarizeUpload } from '~/utils/upload/summary';

const props = defineProps<{
  workId: number;
  contentType: ImportContentType;
  targetChapter?: { id: number; title: string };
}>();
const emit = defineEmits<{ completed: [] }>();

const { $tip } = useNuxtApp();
const { showConfirm } = useConfirm();
const importer = useChapterImport(props.workId, props.contentType, props.targetChapter);
const {
  chapters,
  busy,
  phase,
  error,
  progress,
  total,
  recovery,
  locked,
  canUpload,
  completedCount,
  uploadedCount,
  outputCount,
  fileStates,
} = importer;
const selected = ref<Array<ImportSource>>([]);
const importPanel = useTemplateRef<HTMLElement>('importPanel');
const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
const folderInput = useTemplateRef<HTMLInputElement>('folderInput');
const dragging = ref(false),
  readingDrop = ref(false),
  pages = ref<Record<string, number>>({}),
  preview = ref<number | null>(null);
const expandedMangaChapters = ref<Array<string>>([]);
const novelPreview = ref<PreparedImportChapter | null>(null);
const novelContent = ref<Array<{ key: string; block: NovelIndexItem }>>([]);
const zoom = ref(1),
  rotation = ref(0);
const draggedIndex = ref<number | null>(null),
  dropIndex = ref<number | null>(null);
const draggedChapterId = ref<string>();
const previewChapterId = ref<string>();
const previewChapter = computed(() =>
  chapters.value.find((chapter) => chapter.clientId === previewChapterId.value),
);
const activeImage = computed(() =>
  preview.value === null ? null : previewChapter.value?.files[preview.value],
);
const previewArea = useTemplateRef<HTMLElement>('previewArea');
const imageSize = ref({ width: 1, height: 1 });
const areaSize = ref({ width: 600, height: 600 });
let previewObserver: ResizeObserver | undefined;
watch(previewArea, (element) => {
  previewObserver?.disconnect();
  if (!element) return;
  previewObserver = new ResizeObserver(([entry]) => {
    if (!entry) return;
    areaSize.value = {
      width: entry.contentRect.width,
      height: entry.contentRect.height,
    };
  });
  previewObserver.observe(element);
});
onBeforeUnmount(() => previewObserver?.disconnect());
const previewImageStyle = computed(() => {
  const size = fitPreviewImage(
    imageSize.value.width,
    imageSize.value.height,
    areaSize.value.width,
    areaSize.value.height,
    rotation.value,
  );
  return {
    width: `${size.width * zoom.value}px`,
    height: `${size.height * zoom.value}px`,
    transform: `rotate(${rotation.value}deg)`,
  };
});
const imageLoaded = (event: Event) => {
  if (event.target instanceof HTMLImageElement)
    imageSize.value = {
      width: event.target.naturalWidth,
      height: event.target.naturalHeight,
    };
};
const openImage = (index: number, chapterId = previewChapterId.value) => {
  previewChapterId.value = chapterId;
  preview.value = index;
  zoom.value = 1;
  rotation.value = 0;
};
const startDrag = (event: DragEvent, index: number, chapterId?: string) => {
  if (busy.value || locked.value || !event.dataTransfer) {
    event.preventDefault();
    return;
  }
  draggedIndex.value = index;
  draggedChapterId.value = chapterId;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', String(index));
};
const endDrag = () => {
  draggedIndex.value = null;
  draggedChapterId.value = undefined;
  dropIndex.value = null;
};
const reorder = (index: number, chapter?: PreparedImportChapter) => {
  if (!busy.value && !locked.value && draggedIndex.value !== null) {
    if (chapter) {
      if (draggedChapterId.value === chapter.clientId)
        moveUploadItem(chapter.files, draggedIndex.value, index);
    } else moveUploadItem(chapters.value, draggedIndex.value, index);
  }
  endDrag();
};
const openNovel = async (chapter: PreparedImportChapter) => {
  const file = chapter.files.find((item) => item.sourceName === 'index.json');
  if (!file) return;
  novelPreview.value = chapter;
  novelContent.value = [];
  try {
    const blocks = NovelIndexSchema.parse(JSON.parse(await file.blob.text()));
    if (novelPreview.value === chapter) {
      novelContent.value = blocks.map((block, index) => ({
        key: `${index}:${block.type === 'text' ? block.content.slice(0, 16) : block.url}`,
        block,
      }));
    }
  } catch {
    if (novelPreview.value === chapter) novelPreview.value = null;
    error.value = '无法预览正文，请重新处理该文档';
  }
};
const novelImage = (name: string) => {
  const file = findNovelImage(novelPreview.value?.files ?? [], name);
  return file ? imageUrl(file) : '';
};
const previews = new Map<Blob, string>();
const isManga = computed(() => props.contentType === 'Manga');
const accept = computed(() => (isManga.value ? '.png,.jpg,.jpeg,.webp,.bmp,.avif' : '.docx'));
const processingFailed = computed(() =>
  chapters.value.some((c) => c.error || c.files.some((f) => f.error)),
);
const imagePages = (chapter: PreparedImportChapter) => Math.ceil(chapter.files.length / 24);
const pageFor = (chapter: PreparedImportChapter) =>
  Math.min(pages.value[chapter.clientId] ?? 1, Math.max(1, imagePages(chapter)));
const visibleImages = (chapter: PreparedImportChapter) =>
  chapter.files.slice((pageFor(chapter) - 1) * 24, pageFor(chapter) * 24);
const bytes = (n: number) =>
  n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
const compressionByChapter = computed(() => {
  const summaries: Record<string, { before: number; after: number }> = {};
  for (const chapter of chapters.value) {
    if (!chapter.files.length || chapter.files.some((file) => file.error)) continue;
    let before = 0;
    let after = 0;
    for (const file of chapter.files) {
      before += file.originalSize ?? file.blob.size;
      after += file.blob.size;
    }
    summaries[chapter.clientId] = { before, after };
  }
  return summaries;
});
const megabytes = (size: number) => `${(size / 1024 ** 2).toFixed(2)} MB`;
const reduction = (before: number, after: number) =>
  before > 0 ? ((1 - after / before) * 100).toFixed(1) : '0.0';
const imageUrl = (file: ProcessedImportFile) => {
  if (file.error) return '';
  let url = previews.get(file.blob);
  if (!url) {
    url = URL.createObjectURL(file.blob);
    previews.set(file.blob, url);
  }
  return url;
};
const revokePreviews = () => {
  for (const url of previews.values()) URL.revokeObjectURL(url);
  previews.clear();
  preview.value = null;
  novelPreview.value = null;
  novelContent.value = [];
};
onBeforeUnmount(revokePreviews);
const ignoredCount = ref(0);
const setSelection = (files: Array<ImportSource>) => {
  const accepted = files.filter((source) => {
    if (source.name.split('/').some((part) => part.startsWith('.'))) return false;
    if (source.name.includes('/')) return acceptsUploadFile(source.name, props.contentType);
    return true;
  });
  ignoredCount.value = files.length - accepted.length;
  selected.value = accepted;
  error.value = '';
};
const choose = async (event: Event) => {
  const element = event.target;
  if (!(element instanceof HTMLInputElement)) return;
  setSelection(
    Array.from(element.files ?? [], (file) => ({
      name: file.webkitRelativePath || file.name,
      file,
    })),
  );
  element.value = '';
  await process();
};
const panelDragOver = (event: DragEvent) => {
  event.preventDefault();
  if (draggedIndex.value !== null || busy.value || readingDrop.value) return;
  if (event.dataTransfer?.types.includes('Files')) {
    dragging.value = true;
    event.dataTransfer.dropEffect = 'copy';
  }
};
const panelDragLeave = (event: DragEvent) => {
  if (
    !(event.relatedTarget instanceof Node) ||
    !(event.currentTarget instanceof Node) ||
    !event.currentTarget.contains(event.relatedTarget)
  )
    dragging.value = false;
};
const rowIndexFromEvent = (event: DragEvent): number | null => {
  const target = event.target instanceof Element ? event.target : null;
  const row = target?.closest<HTMLElement>('[data-drag-index]');
  if (!row) return null;
  const value = Number(row.dataset.dragIndex);
  return Number.isNaN(value) ? null : value;
};
const handleListDragStart = (event: DragEvent, chapterId?: string) => {
  const index = rowIndexFromEvent(event);
  if (index === null) return;
  startDrag(event, index, chapterId);
};
const handleListDragOver = (event: DragEvent, chapterId?: string) => {
  const index = rowIndexFromEvent(event);
  if (index === null) return;
  if (chapterId !== undefined) {
    if (draggedChapterId.value === chapterId) dropIndex.value = index;
  } else if (draggedIndex.value !== null) {
    dropIndex.value = index;
  }
};
const handleListDrop = (event: DragEvent, chapter?: PreparedImportChapter) => {
  const index = rowIndexFromEvent(event);
  if (index === null) return;
  rowDrop(event, index, chapter);
};
const rowDrop = (event: DragEvent, index: number, chapter?: PreparedImportChapter) => {
  if (draggedIndex.value !== null) {
    event.stopPropagation();
    reorder(index, chapter);
  }
};
const drop = async (event: DragEvent) => {
  event.preventDefault();
  dragging.value = false;
  if (draggedIndex.value !== null) {
    endDrag();
    return;
  }
  if (busy.value || readingDrop.value || !event.dataTransfer) return;
  readingDrop.value = true;
  try {
    setSelection(await readDroppedFiles(event.dataTransfer));
    await process();
  } catch {
    error.value = '无法读取拖入的文件夹，请使用选择文件夹按钮';
  } finally {
    readingDrop.value = false;
  }
};
const handlePanelDrop = (event: DragEvent) => {
  void drop(event);
};
onMounted(() => {
  importPanel.value?.addEventListener('dragover', panelDragOver);
  importPanel.value?.addEventListener('dragleave', panelDragLeave);
  importPanel.value?.addEventListener('drop', handlePanelDrop);
});
onBeforeUnmount(() => {
  importPanel.value?.removeEventListener('dragover', panelDragOver);
  importPanel.value?.removeEventListener('dragleave', panelDragLeave);
  importPanel.value?.removeEventListener('drop', handlePanelDrop);
});
const process = async () => {
  if (!selected.value.length) {
    error.value = '请选择文件';
    return;
  }
  const invalid = selected.value.find(
    (source) => !acceptsUploadFile(source.name, props.contentType),
  );
  if (invalid) {
    error.value = `不支持的文件：${uploadFileName(invalid.name)}`;
    return;
  }
  revokePreviews();
  pages.value = {};
  expandedMangaChapters.value = [];
  await importer.prepare(selected.value);
};
const discard = async () => {
  revokePreviews();
  selected.value = [];
  await importer.discard();
};
const removeChapter = (index: number) => {
  if (busy.value || locked.value) return;
  chapters.value.splice(index, 1);
};
const removeImage = (chapter: PreparedImportChapter, index: number) => {
  if (busy.value || locked.value) return;
  const removed = chapter.files.splice(index, 1)[0];
  if (removed) {
    const url = previews.get(removed.blob);
    if (url) URL.revokeObjectURL(url);
    previews.delete(removed.blob);
  }
  if (!chapter.files.length && chapters.value.length > 1) {
    removeChapter(chapters.value.indexOf(chapter));
  }
};
/** 使用最终文件名定位上传进度，预处理错误直接显示在对应文件行。 */
const fileState = (chapter: PreparedImportChapter, index: number) => {
  if (chapter.files[index]?.error)
    return {
      state: 'Failed',
      error: chapter.files[index].error,
      progress: undefined,
    };
  const name = importer.filesFor(chapter)[index]?.name;
  return fileStates[`${chapter.clientId}:${name}`];
};
const replacementInput = useTemplateRef<HTMLInputElement>('replacementInput');
const replacementTarget = ref<{ chapterId: string; index?: number } | null>(null);
const chooseReplacement = (chapter: PreparedImportChapter, index?: number) => {
  replacementTarget.value = { chapterId: chapter.clientId, index };
  replacementInput.value?.click();
};
const replaceSelected = async (event: Event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const file = event.target.files?.[0];
  event.target.value = '';
  const target = replacementTarget.value;
  replacementTarget.value = null;
  const chapter = chapters.value.find((item) => item.clientId === target?.chapterId);
  if (file && chapter) await importer.replaceSource(chapter, target?.index, file, isManga.value);
};
const uploading = ref(false);
/** 上传和补传共用进度弹窗，预处理进度在页面内显示。 */
const showUploadProgress = async (action: () => Promise<void>) => {
  if (uploading.value || busy.value) return;
  uploading.value = true;
  try {
    await action();
  } finally {
    uploading.value = false;
  }
};
const confirmUpload = () => {
  showConfirm({
    title: recovery.value ? '继续上传章节' : '确认上传章节',
    message: `本次有 ${chapters.value.length} 个章节、${outputCount.value} 个文件，请确认标题和顺序。`,
    icon: 'mdi-cloud-upload-outline',
    confirmText: '确认上传',
    onConfirm: () => void showUploadProgress(importer.upload),
  });
};
const retryFile = (chapter: PreparedImportChapter, index: number) => {
  const file = chapter.files[index];
  if (file?.error) return importer.retryProcessing(file.sourceName);
  return showUploadProgress(async () => {
    await importer.retryUploadFile(chapter, index);
  });
};
const retryChapter = (chapter: PreparedImportChapter) => {
  if (chapter.error) return importer.retryProcessing(chapter.sourceName);
  return showUploadProgress(async () => {
    await importer.retryUploadFile(chapter);
  });
};
const expandedChapters = ref<Array<string>>([]);
const toggleChapterFiles = (id: string) => {
  expandedChapters.value = expandedChapters.value.includes(id)
    ? expandedChapters.value.filter((item) => item !== id)
    : [...expandedChapters.value, id];
};
const chapterStatus = (chapter: PreparedImportChapter) =>
  summarizeUpload(
    chapter.files.map((file, index) => ({
      size: file.blob.size,
      ...fileState(chapter, index),
    })),
  );
watch(error, (message) => {
  if (message) $tip(message, { color: 'error', icon: 'mdi-alert-circle' });
});
watch(recovery, (saved) => {
  if (saved && !busy.value && !chapters.value.length) {
    $tip('有未完成的上传批次。重新选择原文件即可继续，已上传的文件会自动跳过。', {
      color: 'warning',
      icon: 'mdi-information-outline',
    });
  }
});
let lastResult = '';
watch(
  [phase, busy],
  ([message, working]) => {
    if (working || message === '等待选择文件') {
      lastResult = '';
      return;
    }
    if (error.value || message === lastResult) return;
    lastResult = message;
    const completed = completedCount.value > 0 && completedCount.value === chapters.value.length;
    const failed =
      processingFailed.value ||
      chapters.value.some((chapter) => !!chapter.uploadError) ||
      Object.values(fileStates).some((file) => file.state === 'Failed');
    const succeeded =
      !failed && (completed || message.startsWith('处理完成') || message.startsWith('文件已替换'));
    $tip(message, {
      color: failed ? 'error' : succeeded ? 'success' : 'warning',
      icon: succeeded ? 'mdi-check' : 'mdi-alert-circle',
    });
  },
  { flush: 'post' },
);
watch(
  [busy, completedCount],
  ([working, count]) => {
    // 等上传流程完成清理后再通知父级，避免跳转卸载时中断批次收尾。
    if (!working && !error.value && count > 0 && count === chapters.value.length) emit('completed');
  },
  { flush: 'post' },
);
</script>

<template>
  <section ref="importPanel" class="pa-4">
    <input
      ref="replacementInput"
      type="file"
      :accept
      hidden
      aria-label="选择替换文件"
      @change="replaceSelected"
    />
    <div class="d-flex align-center justify-space-between mb-4 ga-3 flex-wrap">
      <div>
        <h2 class="text-title-large">上传{{ isManga ? '漫画' : '小说' }}</h2>
        <p class="text-body-medium text-medium-emphasis">
          {{
            isManga
              ? '支持图片与文件夹 · WebP 质量 90'
              : '支持 DOCX 与文件夹 · 每个文件生成一个章节'
          }}
        </p>
      </div>
    </div>
    <v-btn
      v-if="recovery"
      class="mb-4"
      size="small"
      variant="outlined"
      :disabled="busy"
      @click="discard"
      >放弃恢复</v-btn
    >
    <v-card
      variant="tonal"
      :color="dragging ? 'primary' : undefined"
      rounded="lg"
      class="drop-zone pa-6 text-center"
    >
      <v-icon size="28" color="primary">mdi-cloud-upload-outline</v-icon>
      <p class="my-3">
        {{ isManga ? '拖入图片或图片文件夹' : '拖入 DOCX 文件或文件夹' }}
      </p>
      <div class="d-flex flex-wrap justify-center ga-3">
        <v-btn variant="tonal" :disabled="busy || readingDrop" @click="fileInput?.click()"
          >选择{{ isManga ? '文件' : 'DOCX' }}</v-btn
        >
        <v-btn variant="outlined" :disabled="busy || readingDrop" @click="folderInput?.click()"
          >选择文件夹</v-btn
        >
        <v-btn
          variant="text"
          :disabled="busy || readingDrop || (!selected.length && !chapters.length)"
          @click="discard"
          >清空列表</v-btn
        >
      </div>
      <input
        ref="fileInput"
        type="file"
        :accept
        :multiple="isManga || !targetChapter"
        hidden
        aria-label="选择章节文件"
        @change="choose"
      />
      <input
        ref="folderInput"
        type="file"
        webkitdirectory
        multiple
        hidden
        aria-label="选择章节文件夹"
        @change="choose"
      />
      <p v-if="selected.length" class="mt-3 text-body-medium">
        已选择 {{ selected.length }} 个文件 ·
        {{ bytes(selected.reduce((n, s) => n + s.file.size, 0)) }}
      </p>
      <p v-if="ignoredCount" class="mt-2 text-body-small">
        已忽略 {{ ignoredCount }} 个隐藏文件或不支持的文件
      </p>
      <p v-if="readingDrop" class="mt-3">正在读取文件夹…</p>
    </v-card>
    <v-list
      v-if="selected.length && !chapters.length"
      class="source-list border rounded-lg mt-3"
      density="compact"
      aria-label="已选择的文件"
    >
      <v-list-item
        v-for="(source, index) in selected"
        :key="`${source.name}:${index}`"
        :title="uploadFileName(source.name)"
        :subtitle="bytes(source.file.size)"
        prepend-icon="mdi-file-outline"
      >
        <template #append
          ><v-btn
            icon="mdi-close"
            variant="text"
            size="x-small"
            :aria-label="`移除 ${source.name}`"
            :disabled="busy || readingDrop"
            @click="selected.splice(index, 1)"
        /></template>
      </v-list-item>
    </v-list>

    <div v-if="busy" class="d-flex flex-wrap ga-3 mt-4">
      <v-btn color="warning" variant="outlined" @click="importer.cancel">取消</v-btn>
    </div>
    <p v-if="busy" class="my-3 text-body-medium text-medium-emphasis" aria-live="polite">
      {{ phase }}
    </p>
    <v-progress-linear
      v-if="busy"
      :model-value="total ? (progress / total) * 100 : 0"
      :indeterminate="!total"
      color="primary"
      class="mb-4"
    />
    <v-card v-if="chapters.length" class="mt-4">
      <v-card-title>文件列表</v-card-title>
      <v-card-subtitle class="text-wrap"
        >支持拖拽文件或文件夹上传，拖动列表行可调整顺序。</v-card-subtitle
      >
      <v-card-text>
        <v-expansion-panels v-if="isManga" v-model="expandedMangaChapters" multiple>
          <v-expansion-panel
            v-for="chapter in chapters"
            :key="chapter.clientId"
            :value="chapter.clientId"
          >
            <div class="d-flex flex-column align-stretch ga-1 px-6 py-3">
              <v-text-field
                v-model="chapter.title"
                label="章节标题"
                class="chapter-title-input"
                variant="outlined"
                hide-details
                density="compact"
                maxlength="128"
                :disabled="busy || locked || chapter.completed || !!targetChapter"
              />
              <v-expansion-panel-title class="chapter-subtitle px-0 py-1">
                <div class="d-flex flex-column align-start ga-1">
                  <span
                    v-if="compressionByChapter[chapter.clientId]"
                    class="d-inline-flex align-center ga-2 text-body-small text-medium-emphasis"
                    :title="`原始大小 ${megabytes(compressionByChapter[chapter.clientId]?.before ?? 0)}`"
                  >
                    {{ megabytes(compressionByChapter[chapter.clientId]?.after ?? 0) }}
                    <v-chip
                      v-if="
                        (compressionByChapter[chapter.clientId]?.after ?? 0) <
                        (compressionByChapter[chapter.clientId]?.before ?? 0)
                      "
                      color="success"
                      variant="tonal"
                      size="x-small"
                      prepend-icon="mdi-arrow-bottom-right"
                    >
                      <span class="d-sr-only">减少</span>
                      {{
                        reduction(
                          compressionByChapter[chapter.clientId]?.before ?? 0,
                          compressionByChapter[chapter.clientId]?.after ?? 0,
                        )
                      }}%
                    </v-chip>
                  </span>
                  <span
                    v-if="chapter.uploadError || chapter.files.some((file) => file.error)"
                    class="text-error text-body-small"
                  >
                    有失败项
                  </span>
                </div>
              </v-expansion-panel-title>
            </div>
            <v-expansion-panel-text>
              <p v-if="chapter.uploadError" class="text-error text-body-medium mb-3">
                {{ chapter.uploadError }}
              </p>
              <TransitionGroup
                name="upload-order"
                tag="div"
                class="upload-list"
                @dragstart="handleListDragStart($event, chapter.clientId)"
                @dragend="endDrag"
                @dragover.prevent="handleListDragOver($event, chapter.clientId)"
                @drop.prevent="handleListDrop($event, chapter)"
              >
                <div
                  v-for="(file, offset) in visibleImages(chapter)"
                  :key="`${file.sourceName}:${file.hash}`"
                  class="upload-row"
                  :data-drag-index="(pageFor(chapter) - 1) * 24 + offset"
                  :draggable="!busy && !locked"
                  :class="{
                    'upload-row--target':
                      draggedChapterId === chapter.clientId &&
                      dropIndex === (pageFor(chapter) - 1) * 24 + offset,
                    'upload-row--error':
                      fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.state === 'Failed',
                    'upload-row--moving':
                      draggedChapterId === chapter.clientId &&
                      draggedIndex === (pageFor(chapter) - 1) * 24 + offset,
                  }"
                >
                  <span
                    class="drag-handle"
                    :draggable="!busy && !locked"
                    :aria-disabled="busy || locked"
                    title="拖动调整顺序"
                    ><v-icon>mdi-drag</v-icon></span
                  >
                  <span class="text-body-small text-medium-emphasis row-number">{{
                    (pageFor(chapter) - 1) * 24 + offset + 1
                  }}</span>
                  <button
                    type="button"
                    class="thumbnail"
                    :disabled="!!file.error"
                    :aria-label="`预览 ${uploadFileName(file.sourceName)}`"
                    @click="openImage((pageFor(chapter) - 1) * 24 + offset, chapter.clientId)"
                  >
                    <v-icon v-if="file.error" color="error">mdi-image-broken</v-icon>
                    <v-img
                      v-else
                      :src="imageUrl(file)"
                      :draggable="false"
                      width="44"
                      height="52"
                      cover
                    />
                  </button>
                  <div class="row-content">
                    <button
                      type="button"
                      class="file-name text-body-medium"
                      :title="file.sourceName"
                      :disabled="!!file.error"
                      @click="openImage((pageFor(chapter) - 1) * 24 + offset, chapter.clientId)"
                    >
                      {{ uploadFileName(file.sourceName) }}
                    </button>
                    <p class="text-body-small text-medium-emphasis">
                      {{ bytes(file.blob.size) }}
                      <template v-if="file.originalSize && !file.error">
                        <template v-if="file.original"> · 未缩小，保留原图</template>
                        <span
                          v-else
                          class="d-inline-flex align-center text-success ml-1"
                          title="压缩后减少"
                        >
                          <v-icon icon="mdi-arrow-bottom-right" size="small" />
                          <span class="d-sr-only">减少</span>
                          {{ ((1 - file.blob.size / file.originalSize) * 100).toFixed(1) }}%
                        </span>
                      </template>
                      <template v-else-if="file.original"> · 原图</template>
                    </p>
                    <UploadFileStatus
                      :state="fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.state"
                      :progress="fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.progress"
                      :error="fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.error"
                    />
                  </div>
                  <div class="row-actions">
                    <v-btn
                      v-if="
                        fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.state === 'Failed'
                      "
                      stacked
                      class="upload-action"
                      variant="text"
                      color="primary"
                      size="small"
                      :disabled="busy"
                      @click="chooseReplacement(chapter, (pageFor(chapter) - 1) * 24 + offset)"
                      ><v-icon size="20">mdi-file-replace-outline</v-icon
                      ><span class="text-body-small">原图</span></v-btn
                    >
                    <v-btn
                      v-if="
                        fileState(chapter, (pageFor(chapter) - 1) * 24 + offset)?.state === 'Failed'
                      "
                      stacked
                      class="upload-action"
                      variant="text"
                      color="error"
                      size="small"
                      :disabled="busy"
                      @click="retryFile(chapter, (pageFor(chapter) - 1) * 24 + offset)"
                      ><v-icon size="20">mdi-refresh</v-icon
                      ><span class="text-body-small">重试</span></v-btn
                    >
                    <v-btn
                      size="small"
                      variant="text"
                      aria-label="向前移动图片"
                      :disabled="busy || locked || (pageFor(chapter) - 1) * 24 + offset === 0"
                      stacked
                      class="upload-action"
                      @click="importer.moveFile(chapter, (pageFor(chapter) - 1) * 24 + offset, -1)"
                      ><v-icon size="20">mdi-arrow-up</v-icon
                      ><span class="text-body-small">上移</span></v-btn
                    >
                    <v-btn
                      size="small"
                      variant="text"
                      aria-label="向后移动图片"
                      :disabled="
                        busy ||
                        locked ||
                        (pageFor(chapter) - 1) * 24 + offset === chapter.files.length - 1
                      "
                      stacked
                      class="upload-action"
                      @click="importer.moveFile(chapter, (pageFor(chapter) - 1) * 24 + offset, 1)"
                      ><v-icon size="20">mdi-arrow-down</v-icon
                      ><span class="text-body-small">下移</span></v-btn
                    >
                    <v-btn
                      size="small"
                      variant="text"
                      aria-label="移除图片"
                      :disabled="busy || locked"
                      color="error"
                      stacked
                      class="upload-action"
                      @click="removeImage(chapter, (pageFor(chapter) - 1) * 24 + offset)"
                      ><v-icon size="20">mdi-delete-outline</v-icon
                      ><span class="text-body-small">删除</span></v-btn
                    >
                  </div>
                </div>
              </TransitionGroup>
              <v-pagination
                v-if="imagePages(chapter) > 1"
                :model-value="pageFor(chapter)"
                :length="imagePages(chapter)"
                :total-visible="5"
                class="my-3"
                @update:model-value="pages[chapter.clientId] = $event"
              />
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
        <TransitionGroup
          v-else
          name="upload-order"
          tag="div"
          @dragstart="handleListDragStart($event)"
          @dragend="endDrag"
          @dragover.prevent="handleListDragOver($event)"
          @drop.prevent="handleListDrop($event)"
        >
          <div
            v-for="(chapter, index) in chapters"
            :key="chapter.clientId"
            class="novel-upload-row"
            :data-drag-index="index"
            :draggable="!busy && !locked"
            :class="{
              'upload-row--target': dropIndex === index,
              'upload-row--error':
                !!chapter.error ||
                !!chapter.uploadError ||
                chapterStatus(chapter).state === 'Failed',
              'upload-row--moving': draggedIndex === index,
            }"
          >
            <div class="d-flex align-center ga-2 flex-wrap">
              <span class="drag-handle" title="拖动调整章节顺序"><v-icon>mdi-drag</v-icon></span>
              <span class="row-number text-body-small text-medium-emphasis">{{ index + 1 }}</span>
              <v-icon color="primary" size="28">mdi-file-word-outline</v-icon>
              <div class="row-content novel-row-content">
                <v-text-field
                  v-model="chapter.title"
                  aria-label="章节标题"
                  label="章节标题"
                  variant="outlined"
                  class="mb-1"
                  :draggable="false"
                  density="compact"
                  hide-details
                  maxlength="128"
                  :disabled="busy || locked || chapter.completed || !!targetChapter"
                  @dragstart.stop.prevent
                />
                <p class="text-body-small text-medium-emphasis" :title="chapter.sourceName">
                  {{ uploadFileName(chapter.sourceName) }} ·
                  {{ bytes(chapter.files.reduce((sum, file) => sum + file.blob.size, 0)) }}
                </p>
                <UploadFileStatus
                  v-bind="chapterStatus(chapter)"
                  :error="chapter.error || chapter.uploadError"
                />
              </div>
              <div class="row-actions">
                <v-btn
                  v-if="
                    chapter.error ||
                    chapter.uploadError ||
                    chapterStatus(chapter).state === 'Failed'
                  "
                  stacked
                  class="upload-action"
                  variant="text"
                  color="primary"
                  size="small"
                  :disabled="busy"
                  @click="chooseReplacement(chapter)"
                  ><v-icon size="20">mdi-file-replace-outline</v-icon
                  ><span class="text-body-small">替换</span></v-btn
                >
                <v-btn
                  v-if="
                    chapter.error ||
                    chapter.uploadError ||
                    chapterStatus(chapter).state === 'Failed'
                  "
                  stacked
                  class="upload-action"
                  variant="text"
                  color="error"
                  size="small"
                  :disabled="busy"
                  @click="retryChapter(chapter)"
                  ><v-icon size="20">mdi-refresh</v-icon
                  ><span class="text-body-small">重试</span></v-btn
                >
                <v-btn
                  v-if="chapter.files.length > 1"
                  variant="text"
                  size="small"
                  aria-label="展开或收起文件明细"
                  :aria-expanded="expandedChapters.includes(chapter.clientId)"
                  stacked
                  class="upload-action"
                  @click="toggleChapterFiles(chapter.clientId)"
                  ><v-icon
                    :icon="
                      expandedChapters.includes(chapter.clientId)
                        ? 'mdi-chevron-up'
                        : 'mdi-chevron-down'
                    "
                    size="20"
                  /><span class="text-body-small">{{
                    expandedChapters.includes(chapter.clientId) ? '收起' : '明细'
                  }}</span></v-btn
                >
                <v-btn
                  variant="text"
                  size="small"
                  aria-label="预览正文"
                  :disabled="!!chapter.error || !chapter.files.length"
                  stacked
                  class="upload-action"
                  @click="openNovel(chapter)"
                  ><v-icon size="20">mdi-eye-outline</v-icon
                  ><span class="text-body-small">预览</span></v-btn
                >
                <v-btn
                  variant="text"
                  size="small"
                  aria-label="上移章节"
                  :disabled="busy || locked || index === 0"
                  stacked
                  class="upload-action"
                  @click="importer.moveChapter(index, -1)"
                  ><v-icon size="20">mdi-arrow-up</v-icon
                  ><span class="text-body-small">上移</span></v-btn
                >
                <v-btn
                  variant="text"
                  size="small"
                  aria-label="下移章节"
                  :disabled="busy || locked || index === chapters.length - 1"
                  stacked
                  class="upload-action"
                  @click="importer.moveChapter(index, 1)"
                  ><v-icon size="20">mdi-arrow-down</v-icon
                  ><span class="text-body-small">下移</span></v-btn
                >
                <v-btn
                  variant="text"
                  size="small"
                  aria-label="移除章节"
                  :disabled="busy || locked"
                  color="error"
                  stacked
                  class="upload-action"
                  @click="removeChapter(index)"
                  ><v-icon size="20">mdi-delete-outline</v-icon
                  ><span class="text-body-small">删除</span></v-btn
                >
              </div>
            </div>
            <v-expand-transition>
              <div
                v-if="chapter.files.length > 1 && expandedChapters.includes(chapter.clientId)"
                class="novel-file-details"
              >
                <div v-for="(file, fileIndex) in chapter.files" :key="file.sourceName" class="py-2">
                  <p class="text-body-small">
                    {{
                      file.sourceName === 'index.json' ? '正文' : uploadFileName(file.sourceName)
                    }}
                    · {{ bytes(file.blob.size) }}
                  </p>
                  <v-btn
                    v-if="fileState(chapter, fileIndex)?.state === 'Failed'"
                    size="small"
                    variant="text"
                    color="error"
                    prepend-icon="mdi-refresh"
                    :disabled="busy"
                    @click="retryFile(chapter, fileIndex)"
                    >重试此文件</v-btn
                  >
                  <UploadFileStatus
                    :state="fileState(chapter, fileIndex)?.state"
                    :progress="fileState(chapter, fileIndex)?.progress"
                    :error="fileState(chapter, fileIndex)?.error"
                  />
                </div>
              </div>
            </v-expand-transition>
            <p
              v-if="
                (chapter.error || chapter.uploadError) && chapterStatus(chapter).state !== 'Failed'
              "
              class="text-error text-body-small mt-1"
            >
              {{ chapter.error || chapter.uploadError }}
            </p>
          </div>
        </TransitionGroup>
      </v-card-text>
      <v-divider />
      <v-card-actions class="upload-footer pa-4 ga-3">
        <p class="text-body-medium text-medium-emphasis">
          {{ chapters.length }} 个章节 · {{ outputCount }} 个输出文件
        </p>
        <v-spacer />
        <v-btn
          color="primary"
          variant="flat"
          size="large"
          :disabled="busy || !canUpload || completedCount === chapters.length"
          @click="confirmUpload"
          >{{
            recovery
              ? '重试上传 / 继续确认'
              : isManga && chapters.length > 1
                ? `确认并上传 ${chapters.length} 个章节`
                : '确认顺序并上传'
          }}</v-btn
        >
      </v-card-actions>
      <v-card-text class="pt-0 text-body-small text-medium-emphasis"
        >只有全部文件通过服务端校验，章节才可发布。关闭或刷新页面后，需要重新选择原文件恢复。单章节最多1000个输出文件。</v-card-text
      >
    </v-card>
    <UploadProgressOverlay
      :model-value="uploading && busy"
      :progress="outputCount ? Math.floor((uploadedCount / outputCount) * 100) : 0"
      :message="phase"
      speed=""
      @cancel="importer.cancel"
    >
      <v-list
        class="w-100 mt-3 overflow-y-auto bg-transparent text-white"
        max-height="40dvh"
        rounded
      >
        <v-list-item v-for="chapter in chapters" :key="chapter.clientId" :title="chapter.title">
          <UploadFileStatus
            :state="
              chapter.completed
                ? 'Uploaded'
                : chapter.uploadError
                  ? 'Failed'
                  : chapterStatus(chapter).state === 'Uploaded'
                    ? 'Verifying'
                    : chapterStatus(chapter).state
            "
            :progress="chapterStatus(chapter).progress"
            :error="chapter.uploadError"
          />
        </v-list-item>
      </v-list>
    </UploadProgressOverlay>
    <v-dialog :model-value="preview !== null" max-width="1200" @update:model-value="preview = null">
      <v-card>
        <div class="preview-toolbar d-flex align-center flex-wrap ga-1 pa-2 border-b">
          <span class="text-body-medium row-content text-truncate px-2"
            >{{ uploadFileName(activeImage?.sourceName ?? '') }} · {{ (preview ?? 0) + 1 }} /
            {{ previewChapter?.files.length }}</span
          >
          <v-btn
            icon="mdi-minus"
            variant="text"
            size="small"
            aria-label="缩小"
            :disabled="zoom <= 0.25"
            @click="zoom = Math.max(0.25, zoom - 0.25)"
          />
          <v-btn
            variant="text"
            size="small"
            @click="
              zoom = 1;
              rotation = 0;
            "
            >{{ Math.round(zoom * 100) }}%</v-btn
          >
          <v-btn
            icon="mdi-plus"
            variant="text"
            size="small"
            aria-label="放大"
            :disabled="zoom >= 4"
            @click="zoom = Math.min(4, zoom + 0.25)"
          />
          <v-btn
            icon="mdi-rotate-right"
            variant="text"
            size="small"
            aria-label="旋转"
            @click="rotation = (rotation + 90) % 360"
          />
          <v-btn
            icon="mdi-close"
            variant="text"
            size="small"
            aria-label="关闭预览"
            @click="preview = null"
          />
        </div>
        <div class="preview-layout">
          <v-btn
            class="preview-arrow"
            icon="mdi-chevron-left"
            variant="text"
            aria-label="上一张"
            :disabled="preview === 0"
            @click="openImage((preview ?? 0) - 1)"
          />
          <div ref="previewArea" class="image-preview">
            <img
              v-if="activeImage && !activeImage.error"
              :key="imageUrl(activeImage)"
              :src="imageUrl(activeImage)"
              :alt="activeImage.sourceName"
              :style="previewImageStyle"
              @load="imageLoaded"
            />
            <p v-else class="pa-6 text-error">当前图片处理失败，无法预览</p>
          </div>
          <v-btn
            class="preview-arrow"
            icon="mdi-chevron-right"
            variant="text"
            aria-label="下一张"
            :disabled="preview === (previewChapter?.files.length ?? 0) - 1"
            @click="openImage((preview ?? 0) + 1)"
          />
        </div>
      </v-card>
    </v-dialog>
    <v-dialog
      :model-value="novelPreview !== null"
      max-width="900"
      scrollable
      @update:model-value="novelPreview = null"
    >
      <v-card>
        <v-card-title class="d-flex align-center"
          ><span class="text-truncate">{{ novelPreview?.title }}</span><v-spacer /><v-btn
            icon="mdi-close"
            variant="text"
            aria-label="关闭正文预览"
            @click="novelPreview = null"
        /></v-card-title>
        <v-divider />
        <v-card-text class="novel-preview">
          <template v-for="entry in novelContent" :key="entry.key">
            <p v-if="entry.block.type === 'text'">{{ entry.block.content }}</p>
            <img v-else :src="novelImage(entry.block.url)" alt="章节插图" />
          </template>
        </v-card-text>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.chapter-title-input {
  width: 100%;
  max-width: 20rem;
}

.chapter-subtitle {
  min-height: 28px;
}

.upload-row--error {
  background: rgba(var(--v-theme-error), 0.12);
}

.novel-upload-row {
  padding: 12px 0;
}
.novel-upload-row + .novel-upload-row {
  border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.novel-row-content {
  min-width: 180px;
}
.novel-file-details {
  padding: 8px 12px 0 76px;
}

.drop-zone {
  border: 2px dashed rgba(var(--v-theme-primary), 0.45);
}

.chapter-title {
  min-width: 160px;
  flex: 1;
}

.source-list {
  max-height: 240px;
  overflow-y: auto;
}
.upload-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
}
.upload-row + .upload-row {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.upload-row--target {
  box-shadow: inset 0 3px rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.06);
}
.drag-handle {
  cursor: grab;
  color: rgb(var(--v-theme-on-surface-variant));
  padding: 8px 0;
}
.drag-handle[aria-disabled='true'] {
  cursor: default;
  opacity: 0.35;
}
.row-number {
  min-width: 24px;
  text-align: center;
}
.row-content {
  flex: 1;
  min-width: 0;
}
.file-name {
  text-align: left;
  overflow-wrap: anywhere;
}
.thumbnail {
  flex-shrink: 0;
  border-radius: 4px;
  overflow: hidden;
}
.row-actions {
  display: flex;
  flex-shrink: 0;
}
.preview-layout {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 4px;
}
.preview-arrow {
  flex-shrink: 0;
}
.image-preview {
  height: 75vh;
  flex: 1;
  min-width: 0;
  overflow: auto;
  display: grid;
  place-items: center;
}
.image-preview img {
  display: block;
  max-width: none;
  object-fit: contain;
}
.novel-preview {
  max-height: 75vh;
  font-size: 17px;
  line-height: 1.9;
}
.novel-preview p {
  white-space: pre-wrap;
  margin-bottom: 1em;
}
.novel-preview img {
  display: block;
  max-width: 100%;
  margin: 16px auto;
}
@media (max-width: 600px) {
  .upload-row {
    gap: 6px;
    padding: 8px 4px;
    flex-wrap: wrap;
  }
  .row-actions {
    margin-left: auto;
  }
  .row-content {
    min-width: 100px;
  }
}

:is(.upload-row, .novel-upload-row)[draggable='true'] {
  cursor: grab;
}
:is(.upload-row, .novel-upload-row)[draggable='true']:active {
  cursor: grabbing;
}
:is(.upload-row, .novel-upload-row)[draggable='true']:hover:not(
    .upload-row--target,
    .upload-row--error
  ) {
  background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity, 0.04));
}
:is(.upload-row, .novel-upload-row)[draggable='true']:hover .drag-handle {
  color: rgb(var(--v-theme-primary));
}
.novel-upload-row :deep(input) {
  cursor: text;
}
:is(.upload-row, .novel-upload-row)[draggable='false'] .drag-handle {
  cursor: default;
  opacity: 0.35;
}
.row-actions .upload-action {
  min-width: 44px;
  width: auto;
  height: 52px;
  padding-inline: 8px;
}

.upload-order-move {
  transition: transform 180ms ease;
}
.upload-row--moving {
  opacity: 0.5;
}
@media (prefers-reduced-motion: reduce) {
  .upload-order-move {
    transition: none;
  }
}

.upload-footer {
  flex-wrap: wrap;
}
@media (max-width: 600px) {
  .upload-footer > p {
    flex-basis: 100%;
  }
}
</style>
