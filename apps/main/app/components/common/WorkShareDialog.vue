<script setup lang="ts">
import type { AnalyticsShareSurface, PublicWorkDetail } from '@moelian/contracts/public';

const props = defineProps<{
  work?: Pick<PublicWorkDetail, 'id' | 'coverUrl' | 'title' | 'author' | 'group'> | null;
  shareUrl: string;
  chapterId?: number;
  surface?: AnalyticsShareSurface;
}>();
const visible = defineModel<boolean>({ default: false });
const shareCardRef = useTemplateRef<{ generateCard: () => Promise<void> }>('shareCardRef');
watch(
  [visible, shareCardRef, () => props.work, () => props.shareUrl],
  async () => {
    if (!visible.value || !shareCardRef.value) return;
    await nextTick();
    await shareCardRef.value.generateCard();
  },
  { flush: 'post' },
);
</script>

<template>
  <v-dialog v-model="visible" max-width="420">
    <div class="share-dialog-content">
      <ShareCard
        ref="shareCardRef"
        closable
        :work-id="work?.id"
        :chapter-id
        :surface
        :cover-url="work?.coverUrl"
        :share-url
        :title="work?.title"
        :author="work?.author"
        :group="work?.group"
        @close="visible = false"
      />
    </div>
  </v-dialog>
</template>

<style scoped>
.share-dialog-content {
  background: #fffaf4;
  border-radius: 22px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 32px);
  overflow: hidden;
}
</style>
