<script setup lang="ts">
import type { ChapterAdminListItem } from '#shared/dto/admin/chapter';

const props = defineProps<{ itemData: ChapterAdminListItem }>();
const dialog = ref(false);
const chapterStore = useAdminChapterStore();
const uploaded = () => {
  dialog.value = false;
  void chapterStore.refreshList();
};
</script>

<template>
  <v-dialog v-model="dialog" max-width="1100" scrollable>
    <template #activator="{ props: activatorProps }">
      <v-btn
        v-bind="activatorProps"
        prepend-icon="mdi-upload"
        stacked
        size="x-small"
        color="primary"
        variant="text"
        >上传</v-btn
      >
    </template>
    <v-card>
      <v-card-title class="d-flex align-center ga-2">
        <span class="text-truncate">替换章节内容 · {{ props.itemData.title }}</span>
        <v-spacer /><v-btn
          icon="mdi-close"
          variant="text"
          aria-label="关闭章节上传"
          @click="dialog = false"
        />
      </v-card-title>
      <v-card-text class="pa-0">
        <ChapterImportPanel
          v-if="dialog"
          :work-id="props.itemData.workId"
          :content-type="props.itemData.contentType"
          :target-chapter="{
            id: props.itemData.id,
            title: props.itemData.title,
          }"
          @completed="uploaded"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>
