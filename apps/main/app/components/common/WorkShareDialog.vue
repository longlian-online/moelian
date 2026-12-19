<script setup lang="ts">
import type { PublicWorkDetail } from '@moelian/contracts/public';

const props = defineProps<{
  work?: Pick<PublicWorkDetail, 'coverUrl' | 'title' | 'author' | 'group'> | null;
  shareUrl: string;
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
  { immediate: true, flush: 'post' },
);
</script>

<template>
  <VDialog v-model="visible" max-width="420">
    <div class="share-dialog-content">
      <ShareCard
        ref="shareCardRef"
        closable
        :cover-url="work?.coverUrl"
        :share-url
        :title="work?.title"
        :author="work?.author"
        :group="work?.group"
        @close="visible = false"
      />
    </div>
  </VDialog>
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
