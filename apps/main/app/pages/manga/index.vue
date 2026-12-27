<script setup lang="ts">
defineOptions({
  name: 'MangaListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
  keepalive: true,
});
</script>

<template>
  <BookshelfHome content-type="manga" />
</template>
