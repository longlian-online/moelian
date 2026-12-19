<script setup lang="ts">
import type { NuxtError } from '#app';

defineProps<{ error?: NuxtError | null }>();
defineOptions({ name: 'ErrorPage' });
const goHome = () => clearError({ redirect: '/manga' });
const retry = () => window.location.reload();
</script>

<template>
  <VApp>
    <NotFoundState v-if="(error?.status ?? error?.statusCode) === 404" fullscreen @home="goHome" />
    <NetworkErrorState v-else fullscreen @retry="retry" @home="goHome" />
  </VApp>
</template>
