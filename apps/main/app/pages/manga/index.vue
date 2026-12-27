<script setup lang="ts">
defineOptions({
  name: 'MangaListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
});
</script>

<template>
  <BookshelfHome content-type="manga" />
</template>
