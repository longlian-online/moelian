<script setup lang="ts">
import type { SiteSectionIconPaths } from '~/utils/siteSections';

defineProps<{ paths: SiteSectionIconPaths }>();
</script>

<template>
  <svg
    class="site-section-icon"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g class="section-icon-outline">
      <path
        v-for="(path, index) in paths.outline"
        :key="path"
        :d="path"
        pathLength="1"
        :style="{ '--outline-index': index }"
      />
    </g>
    <g class="section-icon-details">
      <path v-for="path in paths.details" :key="path" :d="path" pathLength="1" />
    </g>
  </svg>
</template>
