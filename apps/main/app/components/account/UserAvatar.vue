<script setup lang="ts">
const props = defineProps<{ src?: string | undefined; size: number }>();

const failed = ref<string>();

const avatar = computed(() =>
  props.src && failed.value !== props.src ? props.src : publicAssets.orangeLogo,
);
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
  <v-avatar :size color="#f4ddc8">
    <img
      :key="avatar"
      :crossorigin="crossOrigin"
      :src="avatar"
      alt=""
      :width="size"
      :height="size"
      @error="handleError"
    />
  </v-avatar>
</template>
