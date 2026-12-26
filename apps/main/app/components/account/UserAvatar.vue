<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';

const props = defineProps<{ src?: string | undefined; size: number }>();

const failed = ref<string>();
const { themeConfig } = useSiteTheme();

const avatar = computed(() =>
  props.src && failed.value !== props.src ? props.src : themeConfig.value.orangeLogo,
);
const avatarKey = computed(() => normalizeImageResourceKey(avatar.value));
const isFallback = computed(() => avatar.value === themeConfig.value.orangeLogo);
// 本地存储和主站分属不同端口，使用 API 已允许的匿名跨域请求。
const crossOrigin = computed(() =>
  avatar.value.includes('/__dev/storage/') ? 'anonymous' : undefined,
);

const handleError = () => {
  if (props.src && avatar.value === props.src) {
    failed.value = props.src;
  }
};
</script>

<template>
  <VAvatar :size color="#f4ddc8">
    <img
      :key="avatarKey"
      :crossorigin="crossOrigin"
      :src="avatar"
      alt=""
      :width="size"
      :height="size"
      class="user-avatar-img"
      :class="{ 'user-avatar-img--fallback': isFallback }"
      @error="handleError"
    />
  </VAvatar>
</template>

<style scoped>
.user-avatar-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.user-avatar-img--fallback {
  object-fit: contain;
  padding: 12%;
}
</style>
