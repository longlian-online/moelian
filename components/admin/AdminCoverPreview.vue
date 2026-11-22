<script setup lang="ts">
import { publicAssets } from '~/utils/assets';

defineProps<{ src: string | null }>();
const open = defineModel<boolean>({ required: true });

const showFallback = (event: Event) => {
  const image = event.currentTarget;
  if (image instanceof HTMLImageElement && image.getAttribute('src') !== publicAssets.imageError) {
    image.src = publicAssets.imageError;
  }
};
</script>

<template>
  <v-dialog v-model="open" width="fit-content" max-width="min(960px, calc(100% - 48px))">
    <v-card rounded="xl" class="overflow-hidden">
      <v-toolbar density="compact" color="surface">
        <v-toolbar-title class="text-title-medium">封面原图</v-toolbar-title>
        <v-btn icon="mdi-close" variant="text" aria-label="关闭封面预览" @click="open = false" />
      </v-toolbar>
      <img
        :key="src ?? ''"
        :src="src || publicAssets.imageError"
        alt="封面原图"
        class="cover-preview-image"
        @error="showFallback"
      />
    </v-card>
  </v-dialog>
</template>

<style scoped>
.cover-preview-image {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 80dvh;
  margin-inline: auto;
}
</style>
