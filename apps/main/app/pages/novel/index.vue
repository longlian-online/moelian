<script setup lang="ts">
defineOptions({
  name: 'NovelListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
  keepalive: true,
});
</script>

<template>
  <BookshelfHome content-type="novel" />
</template>
