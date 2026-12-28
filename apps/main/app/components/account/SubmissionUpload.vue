<script setup lang="ts">
import { mangaDropHint, mangaFileAccept } from '@moelian/contracts/common';
import type { SubmissionWork } from '@moelian/contracts/user';
import {
  createReaderUploadEngine,
  defaultUploadIds,
  takeUploadFiles,
  toInspectionContext,
  uploadSelection,
} from '@moelian/upload-engine/reader';
import type {
  ConflictFormatChoice,
  InspectionResult,
  UploadJobSnapshot,
} from '@moelian/upload-engine/reader';

const props = defineProps<{
  work: SubmissionWork;
  disabled: boolean;
}>();
const emit = defineEmits<{ refresh: [] }>();
const auth = useUserAuthStore(),
  owner = auth.user?.id,
  api = useUserApi().submissions;
const target = ref<{ id: number; title: string } | null>(null),
  split = ref(false),
  error = ref('');
const scan = shallowRef<InspectionResult>(),
  job = shallowRef<UploadJobSnapshot>();
const selected = ref(new Set<string>()),
  choices = ref<Record<string, ConflictFormatChoice>>({});
const manga = computed(() => props.work.contentType === 'Manga');
const replacing = computed(() => !!target.value);
const chapters = computed(() =>
  split.value && !replacing.value ? scan.value?.txtSplitPreview?.chapters : undefined,
);
const items = computed(
  () =>
    chapters.value?.map((c) => ({ itemId: String(c.index), title: c.title })) ??
    scan.value?.items ??
    [],
);
const checked = computed(() => uploadSelection(scan.value, selected.value, choices.value));
const scanning = ref(false);
const uploading = computed(() => scanning.value || !!job.value?.capabilities.canCancel);
const locked = computed(() => props.disabled || uploading.value);
const pending = computed(() => !!scan.value || !!job.value?.capabilities.canRetry);
defineExpose({ uploading, pending });
const committing = computed(() => job.value?.units.some((u) => u.status === 'committing'));
let disposed = false;
const engine = createReaderUploadEngine({
  transport: {
    submit: true,
    initChapterUpload: (input, signal) => {
      if (disposed || !owner || auth.user?.id !== owner || input.workId !== props.work.id)
        throw Error('账号或作品已切换');
      return api.initUpload(
        {
          params: { workId: input.workId },
          body: {
            title: input.title,
            targetChapterId: input.targetChapterId,
            files: input.files,
          },
        },
        { signal },
      );
    },
    presignChapterUpload: (input, signal) =>
      api.presignUpload(
        {
          params: { workId: input.workId, resourceId: input.resourceId },
          body: { storageNames: input.storageNames },
        },
        { signal },
      ),
    commitChapterUpload: (input, signal) =>
      api.commitUpload(
        {
          params: { workId: input.workId, resourceId: input.resourceId },
          body: {
            title: input.title,
            targetChapterId: input.targetChapterId,
            originalProductId: input.originalProductId,
            files: input.files,
          },
        },
        { signal },
      ),
  },
  onJobCompleted: () => {
    if (!disposed && auth.user?.id === owner) emit('refresh');
  },
});
const unsubscribe = engine.subscribe(() => {
  job.value = engine.getSnapshot().jobs[0];
});
onBeforeUnmount(() => {
  disposed = true;
  unsubscribe();
  void engine.dispose();
});
const report = (e: unknown) => {
  error.value = e instanceof Error ? e.message : '上传失败，请重试';
};
const inspect = async (input: DragEvent | Array<File>) => {
  if (locked.value || scan.value || job.value) return;
  error.value = '';
  scanning.value = true;
  try {
    scan.value = await engine.inspect(
      input,
      toInspectionContext({
        workId: props.work.id,
        contentType: props.work.contentType,
        replaceChapter: target.value ?? undefined,
      }),
    );
    selected.value = new Set(
      chapters.value ? items.value.map((i) => i.itemId) : defaultUploadIds(scan.value),
    );
  } catch (e) {
    report(e);
  } finally {
    scanning.value = false;
  }
};
const fileInput = useTemplateRef<HTMLInputElement>('fileInput'),
  folderInput = useTemplateRef<HTMLInputElement>('folderInput');
const choose = (event: Event) => {
  const files = takeUploadFiles(event.target as HTMLInputElement);
  if (files.length) void inspect(files);
};
const reset = async () => {
  await engine.resetSession();
  scan.value = undefined;
  choices.value = {};
  target.value = null;
  error.value = '';
};
const upload = async () => {
  const result = scan.value;
  if (!result || locked.value) return;
  error.value = '';
  try {
    await engine.commit(result.inspectionId, {
      ...(chapters.value
        ? {
            selectedItemIds: defaultUploadIds(result),
            txtChapterIndices: Array.from(selected.value, Number),
          }
        : checked.value.selection),
      splitTxt: !!chapters.value,
    });
    scan.value = undefined;
  } catch (e) {
    report(e);
  }
};
const control = (action: 'cancel' | 'retry') => {
  if (!job.value || committing.value || props.disabled) return;
  error.value = '';
  void engine.control(job.value.jobId, action).catch(report);
};
</script>
<template>
  <VSheet border rounded="lg" class="pa-4">
    <h3 class="mb-3">上传章节</h3>
    <VAlert v-if="error" type="error" variant="tonal" class="mb-3">{{ error }}</VAlert>
    <template v-if="job">
      <p>
        {{
          job.status === 'completed'
            ? '已保存至草稿'
            : job.status === 'cancelled'
              ? '已取消'
              : committing
                ? '正在核验'
                : job.capabilities.canRetry
                  ? '部分或全部上传失败'
                  : '上传中'
        }}
        · {{ job.completedUnits }} / {{ job.totalUnits }} 章
      </p>
      <VProgressLinear class="my-3" :model-value="job.progressPercent" color="primary" />
      <p
        v-for="unit in job.units.filter((u) => u.error)"
        :key="unit.unitClientId"
        class="text-error"
      >
        {{ unit.title }} · {{ unit.error }}
      </p>
      <VBtn v-if="job.capabilities.canCancel" :disabled="committing" @click="control('cancel')"
        >取消上传</VBtn
      >
      <VBtn v-if="job.capabilities.canRetry" :disabled="locked" @click="control('retry')"
        >重试失败章节</VBtn
      >
      <VBtn v-if="job.capabilities.canDismiss" variant="text" :disabled="locked" @click="reset"
        >重新选择</VBtn
      >
    </template>
    <fieldset v-else :disabled="locked">
      <VSelect
        v-model="target"
        label="上传方式"
        :disabled="!!scan || locked"
        hide-details
        density="compact"
        :items="[
          { title: '追加章节', value: null },
          ...work.chapters.map((chapter) => ({
            title:
              (chapter.status === 'Published' ? '替换已发布章节 · ' : '重传草稿 · ') +
              chapter.title,
            value: { id: chapter.id, title: chapter.title },
          })),
        ]"
      />
      <template v-if="scan">
        <div class="my-2">
          <VBtn variant="text" @click="reset">重新选择</VBtn
          ><label
            ><input
              type="checkbox"
              :checked="selected.size === items.length"
              @change="
                selected = new Set(selected.size === items.length ? [] : items.map((i) => i.itemId))
              "
            />
            全选（{{ selected.size }} / {{ items.length }}）</label
          >
        </div>
        <div class="overflow-auto mb-4" style="max-height: 16rem">
          <label v-for="item in items" :key="item.itemId" class="d-block pa-1"
            ><input v-model="selected" type="checkbox" :value="item.itemId" />
            {{ item.title }}</label
          >
        </div>
        <VSelect
          v-for="c in checked.conflicts"
          :key="c.conflictId"
          v-model="choices[c.conflictId]"
          :label="c.title + ' · 选择同名文件格式'"
          :items="['txt', 'docx']"
        />
        <VBtn
          color="primary"
          :disabled="locked || (chapters ? !selected.size : !checked.ready)"
          @click="upload"
          >开始上传</VBtn
        ></template
      ><template v-else>
        <VCheckbox
          v-if="!manga && !replacing"
          v-model="split"
          hide-details
          label="单个 TXT 自动分章"
        />
        <VSheet
          class="drop d-flex flex-wrap justify-center text-center mt-3 rounded-lg"
          role="group"
          aria-label="选择或拖入章节文件"
          @dragover.prevent
          @drop.prevent="inspect($event)"
        >
          <p class="w-100">
            {{
              uploading
                ? '正在扫描…'
                : manga
                  ? mangaDropHint(replacing) + ' 每批 100 MB，单话最多 100 页、32 MB。'
                  : replacing
                    ? '选择单个 TXT 或 DOCX 替换章节'
                    : '拖入 TXT、DOCX 或 ZIP，每批最多 100 章、100 MB，单章最多 32 MB'
            }}
          </p>
          <input
            ref="fileInput"
            type="file"
            hidden
            :multiple="manga || !replacing"
            :accept="manga ? mangaFileAccept : replacing ? '.txt,.docx' : '.txt,.docx,.zip'"
            @change="choose"
          />
          <VBtn color="primary" :disabled="locked" @click="fileInput?.click()">选择文件</VBtn>
          <template v-if="manga || !replacing"
            ><input
              ref="folderInput"
              hidden
              type="file"
              webkitdirectory
              multiple
              @change="choose"
            /><VBtn variant="tonal" :disabled="locked" @click="folderInput?.click()"
              >选择文件夹</VBtn
            ></template
          >
        </VSheet></template
      >
    </fieldset></VSheet
  >
</template>
<style scoped>
fieldset {
  border: 0;
  min-width: 0;
}
.drop {
  gap: 0.75rem;
  padding: 1.4rem 0.5rem;
  border: 1px dashed #b8a292;
}
input[type='checkbox'] {
  appearance: auto;
  accent-color: rgb(var(--v-theme-primary));
}
label {
  cursor: pointer;
}
</style>
