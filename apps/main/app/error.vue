<script setup lang="ts">
import type { NuxtError } from '#app';

const props = defineProps<{ error?: NuxtError | null }>();
defineOptions({ name: 'ErrorPage' });

const WORK_DETAIL_PATH_RE = /^\/(?:manga|novel)\/[^/]+/;

const route = useRoute();
const errorPath = computed(() => route.path);
const statusCode = computed(
  () => props.error?.status ?? extractOrpcErrorStatus(props.error) ?? 500,
);
const isNotFound = computed(() => statusCode.value === 404);
const homePath = computed(() => {
  if (errorPath.value.startsWith('/manga')) return '/manga';
  if (errorPath.value.startsWith('/novel')) return '/novel';
  if (errorPath.value.startsWith('/classify')) return '/classify';
  return '/';
});
const pageTitle = computed(() => {
  if (isNotFound.value) {
    if (errorPath.value.startsWith('/classify')) return '分类不存在';
    if (WORK_DETAIL_PATH_RE.test(errorPath.value)) return '作品不存在';
    return '页面不存在';
  }
  return '服务暂时不可用';
});

const goHome = () => clearError({ redirect: homePath.value });
const retry = () => {
  if (import.meta.client) window.location.reload();
};

usePageSeo({
  title: pageTitle,
  indexable: false,
});
</script>

<template>
  <NuxtLayout name="default">
    <NotFoundState v-if="isNotFound" @home="goHome" />
    <NetworkErrorState v-else @retry="retry" @home="goHome" />
  </NuxtLayout>
</template>
