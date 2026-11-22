<template>
  <AdminWorkList />
</template>

<script setup lang="ts">
defineOptions({
  name: 'AdminWorksPage',
});

definePageMeta({
  layout: 'admin',
});

useHead({
  title: '项目管理',
});
</script>
