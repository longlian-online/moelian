<script setup lang="ts">
import {
  areWorkFormValuesEqual,
  buildBaseWorkPayload,
  CONTENT_TYPE_OPTIONS,
  DEFAULT_CREATE_WORK_VALUES,
  LENGTH_TYPE_OPTIONS,
  SERIAL_STATUS_OPTIONS,
  splitClassificationTags,
  WORK_AUTHOR_MAX_LENGTH,
  WORK_DESCRIPTION_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_TITLE_MAX_LENGTH,
  workDetailToFormValues,
  WorkEntrySchema,
} from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';
import type { SubmissionWork } from '@moelian/contracts/user';

import SubmissionCover from './SubmissionCover.vue';

const props = defineProps<{ activeWork?: SubmissionWork; busy: boolean; stale: boolean }>();
const emit = defineEmits<{
  save: [task: (signal: AbortSignal) => Promise<{ id: number }>];
  error: [message: string];
}>();
const api = import.meta.client ? useUserApi().submissions : null;
const activeWork = computed(() => props.activeWork);
const busy = computed(() => props.busy);
const cover = ref<File>();
const coverEditor = useTemplateRef<{ cropping: boolean; prepare: () => Promise<boolean> }>(
  'coverEditor',
);
const coverBusy = ref(false);

const savedBeforeCover = shallowRef<{ id: number; entry: string }>();

const toFormValues = (work?: SubmissionWork) =>
  work ? workDetailToFormValues(work) : { ...DEFAULT_CREATE_WORK_VALUES, genreTagIds: [] };

const savedFormValues = computed(() => toFormValues(activeWork.value));
const form = ref(toFormValues(activeWork.value));
const parsedForm = computed(() => WorkEntrySchema.safeParse(buildBaseWorkPayload(form.value)));
const isDirty = computed(
  () =>
    !!cover.value ||
    !!coverEditor.value?.cropping ||
    !areWorkFormValuesEqual(form.value, savedFormValues.value),
);

const availableTags = shallowRef<Array<WorkTagBadge>>();
const tagsLoading = ref(false);
const classifiedTags = computed(() =>
  splitClassificationTags(availableTags.value ?? activeWork.value?.tags ?? []),
);

const loadTags = async (open: boolean) => {
  if (!open || availableTags.value || tagsLoading.value) {
    return;
  }
  tagsLoading.value = true;
  try {
    availableTags.value = await usePublicApi().tags.listAll();
  } catch {
    emit('error', '无法加载标签，请重新打开标签列表');
  } finally {
    tagsLoading.value = false;
  }
};

const uploadCover = async (workId: number, file: File, signal: AbortSignal) => {
  if (!api) return;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'webp';
  const created = await api.createCoverUpload(
    { params: { id: workId }, body: { ext, size: file.size } },
    { signal },
  );
  const response = await fetch(created.url, { method: 'PUT', body: file, signal });
  if (!response.ok) throw Error('封面上传失败');
  await api.bindCover({ params: { id: workId }, body: { resourceId: created.id } }, { signal });
};

const saveWork = async () => {
  const result = parsedForm.value;
  if (busy.value || !result.success || !isDirty.value || coverEditor.value?.cropping) {
    return;
  }
  if (coverEditor.value && !(await coverEditor.value.prepare())) {
    return;
  }
  const work = activeWork.value;
  if (!api) {
    return;
  }
  emit('save', async (signal: AbortSignal) => {
    const previous = savedBeforeCover.value;
    const entry = JSON.stringify(result.data);
    const workId = previous?.id ?? work?.id;
    const saved =
      previous?.entry === entry
        ? previous
        : workId
          ? await api.edit({ params: { id: workId }, body: result.data }, { signal })
          : await api.create({ body: result.data }, { signal });
    if (cover.value) {
      savedBeforeCover.value = { id: saved.id, entry };
      try {
        await uploadCover(saved.id, cover.value, signal);
      } catch (error) {
        if (extractOrpcErrorStatus(error) === 403) throw error;
        throw new Error('作品资料已保存，封面上传失败，请重试。', { cause: error });
      }
    }
    savedBeforeCover.value = undefined;
    return { id: saved.id };
  });
};

defineExpose({ isDirty, coverBusy });
</script>
<template>
  <details :open="!activeWork">
    <summary>作品资料</summary>
    <form class="entry mt-3" @submit.prevent="saveWork">
      <SubmissionCover
        ref="coverEditor"
        :key="activeWork?.id ?? 0"
        v-model="cover"
        v-model:processing="coverBusy"
        :title="form.title"
        :author="form.author"
        :existing="activeWork?.coverUrl"
        :disabled="busy"
      />
      <div class="entry-fields">
        <VSelect
          v-if="!activeWork && !savedBeforeCover"
          v-model="form.contentType"
          label="作品类型"
          :items="CONTENT_TYPE_OPTIONS"
          item-title="label"
        />
        <VTextField v-model="form.title" label="书名" :maxlength="WORK_TITLE_MAX_LENGTH" required />
        <VTextField
          v-model="form.author"
          label="作者"
          :maxlength="WORK_AUTHOR_MAX_LENGTH"
          required
        />
        <VSelect
          v-model="form.lengthType"
          label="篇幅"
          :items="LENGTH_TYPE_OPTIONS"
          item-title="label"
        />
        <VSelect
          v-model="form.serialStatus"
          label="连载状态"
          :items="SERIAL_STATUS_OPTIONS"
          item-title="label"
        />
        <VTextField
          v-model="form.group"
          label="汉化组（可选）"
          :maxlength="WORK_GROUP_MAX_LENGTH"
        />
        <VAutocomplete
          v-model="form.genreTagIds"
          label="题材标签"
          :items="classifiedTags.genreTags"
          item-title="name"
          item-value="id"
          multiple
          chips
          closable-chips
          :loading="tagsLoading"
          @update:menu="loadTags"
        />
        <VAutocomplete
          v-model="form.endingTagId"
          label="结局标签"
          :items="classifiedTags.endingTags"
          item-title="name"
          item-value="id"
          clearable
          :loading="tagsLoading"
          @update:menu="loadTags"
        />
        <VTextarea
          v-model="form.description"
          label="简介"
          :maxlength="WORK_DESCRIPTION_MAX_LENGTH"
          rows="3"
        />
        <p v-if="isDirty && !parsedForm.success" class="text-error">
          {{ parsedForm.error.issues[0]?.message }}
        </p>
        <VBtn
          type="submit"
          color="primary"
          :disabled="busy || stale || coverEditor?.cropping || !parsedForm.success || !isDirty"
        >
          {{ savedBeforeCover ? '重试保存' : activeWork ? '保存资料' : '创建作品' }}
        </VBtn>
      </div>
    </form>
  </details>
</template>
<style scoped>
.entry-fields {
  min-width: 0;
}
.entry {
  display: grid;
  gap: 24px;
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 760px) {
  .entry {
    grid-template-columns: 220px minmax(0, 1fr);
  }
}

summary {
  cursor: pointer;
  margin-block: 0.6rem;
}

p {
  white-space: pre-wrap;
}
</style>
