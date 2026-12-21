<script setup lang="ts">
import type { NuxtError } from '#app';

const props = defineProps<{ error?: NuxtError | null }>();
defineOptions({ name: 'ErrorPage' });
const goHome = () => clearError({ redirect: '/manga' });
const retry = () => window.location.reload();

const isNotFound = computed(
  () => (props.error?.status ?? extractOrpcErrorStatus(props.error)) === 404,
);

useHead(() => ({
  htmlAttrs: {
    style: formatRootSurfaceStyle(
      isNotFound.value ? ROOT_SURFACE_PRESETS.notFound : ROOT_SURFACE_PRESETS.networkError,
    ),
  },
}));
</script>

<template>
  <VApp>
    <NotFoundState v-if="isNotFound" fullscreen @home="goHome" />
    <NetworkErrorState v-else fullscreen @retry="retry" @home="goHome" />
  </VApp>
</template>
