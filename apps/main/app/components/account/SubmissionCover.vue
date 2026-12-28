<script setup lang="ts">
import { UPLOAD_LIMITS, WORK_COVER_DIMENSIONS } from '@moelian/contracts/common';
import { generateDefaultCoverFile, loadImageElement } from '@moelian/upload-engine/cover';
import { prepareReaderCover } from '@moelian/upload-engine/reader';
import defaultCoverUrl from '~/assets/images/default-cover.webp';

const props = defineProps<{
  title: string;
  author: string;
  existing?: string | null;
  disabled: boolean;
}>();
const value = defineModel<File | undefined>();
const processing = defineModel<boolean>('processing', { required: true });
const source = shallowRef<{ image: HTMLImageElement; file: File }>();
const input = useTemplateRef<HTMLInputElement>('input');
const error = ref('');
const preview = ref<string>();
const horizontal = ref(50),
  vertical = ref(50),
  zoom = ref(1);
const { width, height } = WORK_COVER_DIMENSIONS;
const crop = computed(() => {
  const image = source.value?.image;
  if (!image) return undefined;
  const scale = Math.min(image.naturalWidth / width, image.naturalHeight / height) / zoom.value;
  return {
    width: width * scale,
    height: height * scale,
    x: ((image.naturalWidth - width * scale) * horizontal.value) / 100,
    y: ((image.naturalHeight - height * scale) * vertical.value) / 100,
  };
});
const shown = computed(() => preview.value ?? props.existing);
const generated = ref('');
const signature = computed(() => JSON.stringify([props.title.trim(), props.author.trim()]));
const update = async (task: () => Promise<void>) => {
  processing.value = true;
  error.value = '';
  try {
    await task();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '封面处理失败';
  } finally {
    processing.value = false;
  }
};
const setFile = (file: File) => {
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = URL.createObjectURL(file);
  value.value = file;
};
const generate = () =>
  update(async () => {
    const title = props.title.trim(),
      author = props.author.trim();
    const prepared = await generateDefaultCoverFile(
      { title, author, backgroundUrl: defaultCoverUrl },
      prepareReaderCover,
    );
    setFile(prepared);
    generated.value = JSON.stringify([title, author]);
    source.value = undefined;
  });
watch(value, (file) => {
  if (!file) {
    generated.value = '';
    if (preview.value) URL.revokeObjectURL(preview.value);
    preview.value = undefined;
  }
});
const prepare = async () => {
  if (generated.value && generated.value !== signature.value) await generate();
  return !generated.value || generated.value === signature.value;
};
const choose = () =>
  update(async () => {
    const el = input.value,
      file = el?.files?.[0];
    if (!el || !file) return;
    el.value = '';
    if (file.size > UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES) throw Error('图片不能超过 10 MB');
    const url = URL.createObjectURL(file);
    try {
      source.value = { image: await loadImageElement(url), file };
      horizontal.value = 50;
      vertical.value = 50;
      zoom.value = 1;
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  });
watch(source, (_, old) => {
  if (old) URL.revokeObjectURL(old.image.src);
});
onBeforeUnmount(() => {
  if (source.value) URL.revokeObjectURL(source.value.image.src);
  if (preview.value) URL.revokeObjectURL(preview.value);
});
const apply = () =>
  update(async () => {
    const image = source.value,
      area = crop.value;
    if (!image || !area) return;
    const prepared = await prepareReaderCover(image.file, { profile: 'workCover', crop: area });
    setFile(prepared.file);
    generated.value = '';
    source.value = undefined;
  });
defineExpose({ prepare, cropping: computed(() => !!source.value) });
</script>
<template>
  <div class="cover">
    <div class="frame">
      <img
        v-if="source && crop"
        :src="source.image.src"
        alt="封面裁剪预览"
        :style="{
          width: (source.image.naturalWidth / crop.width) * 100 + '%',
          left: (-crop.x / crop.width) * 100 + '%',
          top: (-crop.y / crop.height) * 100 + '%',
        }"
      />
      <img v-else-if="shown" :src="shown" alt="作品封面" />
      <span v-else>封面（可选）</span>
    </div>
    <input
      ref="input"
      type="file"
      hidden
      accept="image/jpeg,image/png,image/webp,image/avif"
      @change="choose"
    />
    <template v-if="source">
      <VSlider v-model="zoom" label="缩放" :min="1" :max="3" hide-details />
      <VSlider v-model="horizontal" label="左右" :min="0" :max="100" hide-details />
      <VSlider v-model="vertical" label="上下" :min="0" :max="100" hide-details />
      <VBtn :disabled @click="apply">使用裁剪结果</VBtn>
      <VBtn variant="text" :disabled @click="source = undefined">取消裁剪</VBtn>
    </template>
    <template v-else>
      <VBtn variant="tonal" :disabled @click="input?.click()">选择封面</VBtn>
      <VBtn
        variant="outlined"
        :disabled="disabled || !title.trim() || !author.trim()"
        @click="generate"
        >生成默认封面</VBtn
      >
      <VBtn v-if="value" variant="text" :disabled @click="value = undefined">还原</VBtn>
    </template>
    <small v-if="error" role="alert">{{ error }}</small>
  </div>
</template>
<style scoped>
.cover {
  display: grid;
  gap: 10px;
  align-content: start;
}
.frame {
  width: min(100%, 210px);
  aspect-ratio: 278/400;
  margin: auto;
  overflow: hidden;
  position: relative;
  display: grid;
  place-items: center;
  background: rgba(128, 100, 80, 0.08);
  border-radius: 8px;
}
.frame img {
  width: 100%;
  max-width: none;
  position: absolute;
  left: 0;
  top: 0;
}
</style>
