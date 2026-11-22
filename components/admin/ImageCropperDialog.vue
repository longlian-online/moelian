<template>
  <v-dialog :model-value="modelValue" max-width="880" persistent>
    <v-card rounded="xl">
      <v-card-title class="d-flex align-center pa-5">
        <v-icon icon="mdi-crop" class="mr-2" />
        {{ title }}
      </v-card-title>

      <v-card-text class="px-5">
        <div class="cropper-shell">
          <Cropper
            ref="cropperRef"
            class="cover-cropper"
            :src="src"
            :stencil-props="{ aspectRatio }"
            :resize-image="{ adjustStencil: false }"
            image-restriction="stencil"
          />
        </div>

        <div class="d-flex flex-wrap justify-center ga-2 mt-4">
          <v-btn
            prepend-icon="mdi-magnify-minus-outline"
            variant="tonal"
            @click="cropperRef?.zoom(0.85)"
          >
            缩小
          </v-btn>
          <v-btn
            prepend-icon="mdi-magnify-plus-outline"
            variant="tonal"
            @click="cropperRef?.zoom(1.15)"
          >
            放大
          </v-btn>
          <v-btn prepend-icon="mdi-rotate-left" variant="tonal" @click="cropperRef?.rotate(-90)">
            左转
          </v-btn>
          <v-btn prepend-icon="mdi-rotate-right" variant="tonal" @click="cropperRef?.rotate(90)">
            右转
          </v-btn>
          <v-btn prepend-icon="mdi-restore" variant="text" @click="cropperRef?.reset()">
            重置
          </v-btn>
        </div>
      </v-card-text>

      <v-card-actions class="pa-5 pt-2">
        <v-spacer />
        <v-btn variant="text" :disabled="isProcessing" @click="cancel"> 取消 </v-btn>
        <v-btn
          color="primary"
          variant="flat"
          prepend-icon="mdi-check"
          :loading="isProcessing"
          @click="confirmCrop"
        >
          使用裁剪结果
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { Cropper } from 'vue-advanced-cropper';

import { croppedCoverFile } from '~/utils/upload/cover';

import 'vue-advanced-cropper/dist/style.css';

type CropperInstance = {
  getResult: () => { canvas?: HTMLCanvasElement };
  reset: () => void;
  rotate: (angle: number) => void;
  zoom: (factor: number) => void;
};

const { $tip } = useNuxtApp();
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    src: string;
    fileName: string;
    title?: string;
    aspectRatio?: number;
  }>(),
  { title: '裁剪封面', aspectRatio: 4 / 3 },
);

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  cancel: [];
  confirm: [file: File];
}>();

const cropperRef = ref<CropperInstance | null>(null);
const isProcessing = ref(false);

const cancel = () => {
  emit('update:modelValue', false);
  emit('cancel');
};

const confirmCrop = async () => {
  const canvas = cropperRef.value?.getResult().canvas;
  if (!canvas) return;

  isProcessing.value = true;
  try {
    emit('confirm', await croppedCoverFile(canvas, props.fileName));
    emit('update:modelValue', false);
  } catch (error) {
    $tip(error instanceof Error ? error.message : '封面裁剪失败', {
      color: 'error',
    });
  } finally {
    isProcessing.value = false;
  }
};
</script>

<style scoped>
.cropper-shell {
  height: min(58vh, 520px);
  min-height: 320px;
  overflow: hidden;
  border-radius: 12px;
  background: #171717;
}

.cover-cropper {
  height: 100%;
  width: 100%;
}
</style>
