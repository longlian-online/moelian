<script setup lang="ts">
import { CircleStencil, Cropper } from 'vue-advanced-cropper';

import { USER_AVATAR_MIN_SIDE, USER_AVATAR_SIDE } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';

import 'vue-advanced-cropper/dist/style.css';

const props = defineProps<{ profile: UserProfile }>();
const emit = defineEmits<{ done: [] }>();
const busy = defineModel<boolean>('busy', { required: true });

const { uploadAvatar, removeAvatar } = useAvatarUpload(props.profile.id);
const { $tip } = useNuxtApp();
const picker = useTemplateRef<HTMLInputElement>('picker');
const crop = useTemplateRef<InstanceType<typeof Cropper>>('crop');
const source = ref('');
const ready = ref(false);
const error = ref('');
const removing = ref(false);
const previewOpen = ref(false);
const output = { width: USER_AVATAR_SIDE, height: USER_AVATAR_SIDE };
const stencilProps = {
  handlers: {},
  lines: {},
  movable: false,
  resizable: false,
  aspectRatio: 1,
};
const stencilSize = ({ boundaries }: { boundaries: { width: number; height: number } }) => {
  const side = Math.round(Math.min(boundaries.width, boundaries.height) * 0.8);
  return { width: side, height: side };
};

const clearImage = () => {
  if (source.value) URL.revokeObjectURL(source.value);
  source.value = '';
  ready.value = false;
};

onBeforeUnmount(clearImage);

const select = async () => {
  const input = picker.value;
  const file = input?.files?.[0];
  if (!file || busy.value) return;
  input.value = '';
  busy.value = true;
  try {
    error.value = await validateAvatar(file);
    if (error.value || !input.isConnected) return;
    clearImage();
    source.value = URL.createObjectURL(file);
  } finally {
    busy.value = false;
  }
};

const saveCrop = () => {
  const result = crop.value?.getResult();
  if (!result?.canvas) throw new Error('裁剪尚未完成');
  const cropKey = JSON.stringify([source.value, result.coordinates]);
  return uploadAvatar(result.canvas, cropKey);
};

const cancel = () => {
  removing.value = false;
  clearImage();
  error.value = '';
};

const save = async () => {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const saved = removing.value ? await removeAvatar() : await saveCrop();
    if (!saved) return;
    emit('done');
    $tip(removing.value ? '已恢复默认头像' : '头像已更新', { color: 'success' });
  } catch (cause: unknown) {
    error.value = resolveOrpcErrorMessage(
      cause,
      removing.value ? '删除失败，请稍后重试。' : '头像保存失败，请检查网络或重新选择图片。',
    );
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div class="avatar-editor">
    <input
      ref="picker"
      type="file"
      hidden
      accept="image/jpeg,image/png,image/webp"
      @change="select"
    />
    <template v-if="source">
      <Cropper
        ref="crop"
        :key="source"
        class="crop"
        :src="source"
        :stencil-component="CircleStencil"
        :stencil-props
        :stencil-size
        :canvas="output"
        :min-width="USER_AVATAR_MIN_SIDE"
        :min-height="USER_AVATAR_MIN_SIDE"
        image-restriction="stencil"
        @ready="ready = true"
        @error="error = '图片加载失败，请重新选择。'"
      />
      <div class="tools">
        <v-btn
          icon="mdi-minus"
          variant="text"
          size="small"
          aria-label="缩小"
          @click="crop?.zoom(0.8)"
        />
        <span>拖动图片调整位置</span>
        <v-btn
          icon="mdi-plus"
          variant="text"
          size="small"
          aria-label="放大"
          @click="crop?.zoom(1.25)"
        />
      </div>
    </template>
    <template v-else>
      <v-dialog
        v-if="profile.avatarUrl"
        v-model="previewOpen"
        :max-width="USER_AVATAR_SIDE"
        width="min(90vw, 80svh)"
        aria-label="头像原图"
      >
        <template #activator="{ props: trigger }">
          <button
            v-bind="trigger"
            type="button"
            class="portrait-preview"
            aria-label="查看头像原图"
            title="查看头像原图"
            :disabled="busy"
          >
            <UserAvatar :src="profile.avatarUrl" :size="112" />
            <v-icon class="preview-icon" icon="mdi-magnify-plus-outline" size="18" />
          </button>
        </template>
        <button
          type="button"
          class="portrait-full"
          aria-label="关闭头像预览"
          @click="previewOpen = false"
        >
          <UserAvatar :src="profile.avatarUrl" :size="USER_AVATAR_SIDE" rounded="0" />
          <v-icon class="preview-icon" icon="mdi-close" size="22" />
        </button>
      </v-dialog>
      <div v-else class="portrait-preview portrait-preview--static" aria-hidden="true">
        <UserAvatar :size="112" />
      </div>
      <p>{{ removing ? '删除当前头像并恢复默认头像？' : 'JPG、PNG 或 WebP，小于 2 MB' }}</p>
      <p v-if="!removing">图片宽高至少为 128 像素</p>
    </template>
    <p v-if="error" role="alert" class="text-error">{{ error }}</p>
    <div class="tools actions">
      <v-btn v-if="removing || source" variant="text" :disabled="busy" @click="cancel">取消</v-btn>
      <v-btn
        v-else-if="profile.avatarUrl"
        variant="text"
        color="error"
        :disabled="busy"
        @click="
          removing = true;
          error = '';
        "
        >删除头像</v-btn
      >
      <v-btn
        v-if="!removing"
        :variant="source ? 'text' : 'flat'"
        :color="source ? undefined : '#df9462'"
        :class="{ 'avatar-primary-btn': !source }"
        rounded="lg"
        :elevation="0"
        :disabled="busy"
        @click="picker?.click()"
        >{{ source ? '重选' : '选择图片' }}</v-btn
      >
      <v-btn
        v-if="source || removing"
        :color="removing ? 'error' : '#df9462'"
        :class="{ 'avatar-primary-btn': !removing }"
        variant="flat"
        rounded="lg"
        :elevation="0"
        :loading="busy"
        :disabled="!removing && !ready"
        @click="save"
        >{{ removing ? '确认删除' : '保存' }}</v-btn
      >
    </div>
  </div>
</template>

<style scoped>
.avatar-editor {
  text-align: center;
  color: #806653;
  font-size: 14px;
  line-height: 1.7;
}
.portrait-preview {
  position: relative;
  cursor: zoom-in;
  display: grid;
  place-items: center;
  border-radius: 50%;
  height: 112px;
  width: 112px;
  margin: 0 auto 20px;
  background: #f4ddc8;
  color: #7c4d38;
  font-size: 42px;
}
.portrait-preview--static {
  cursor: default;
}
.preview-icon {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: rgb(53 45 40 / 82%);
  color: white;
}
.portrait-full {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1;
  cursor: zoom-out;
  background: #fff;
}
.portrait-full :deep(.v-avatar),
.portrait-full :deep(img) {
  width: 100% !important;
  height: 100% !important;
  object-fit: contain;
}
.portrait-full .preview-icon {
  inset: 8px 8px auto auto;
  width: 36px;
  height: 36px;
}
.crop {
  height: min(320px, 42svh);
  background: #352d28;
  border-radius: 16px;
  overflow: hidden;
}
.crop :deep(.vue-advanced-cropper__background),
.crop :deep(.vue-advanced-cropper__foreground) {
  background: #352d28;
}
.crop :deep(.vue-circle-stencil__preview) {
  border: 2px solid rgb(255 255 255 / 80%);
}
.tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
}
.actions {
  margin-top: 20px;
}
.avatar-primary-btn {
  color: #fff;
  font-weight: 500;
  text-transform: none;
}
</style>
