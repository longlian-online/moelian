<script setup lang="ts">
const props = defineProps<{ src?: string | undefined; size: number }>();

const defaultAvatar = publicAssets.orangeLogo;
const failed = ref<string>();
const defaultFailed = ref(false);

const avatar = computed(() =>
  props.src && failed.value !== props.src ? props.src : defaultAvatar,
);
// 本地存储和主站分属不同端口，使用 API 已允许的匿名跨域请求。
const crossOrigin = computed(() =>
  avatar.value.includes('/__dev/storage/') ? 'anonymous' : undefined,
);
</script>

<template>
  <v-avatar :size color="#f4ddc8">
    <img
      v-if="avatar !== defaultAvatar || !defaultFailed"
      :key="avatar"
      :crossorigin="crossOrigin"
      :src="avatar"
      alt=""
      :width="size"
      :height="size"
      @error="avatar === defaultAvatar ? (defaultFailed = true) : (failed = src)"
    />
    <v-icon v-else icon="mdi-account" :size="Math.round(size * 0.62)" color="#7c4d38" />
  </v-avatar>
</template>
