<script setup lang="ts">
defineOptions({
  name: 'NovelListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
});
</script>

<template>
  <BookshelfHome content-type="novel" />
</template>
