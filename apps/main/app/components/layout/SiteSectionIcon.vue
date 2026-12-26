<script setup lang="ts">
import type { SiteSectionIconPaths } from '~/utils/siteSections';

defineProps<{
  paths: SiteSectionIconPaths;
  active?: boolean;
  animate?: boolean;
}>();

const fillClipId = useId();
</script>

<template>
  <svg
    class="site-section-icon"
    :class="{
      'site-section-icon--active': active,
      'site-section-icon--animate': active && animate,
    }"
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
    <defs>
      <clipPath :id="fillClipId">
        <path v-for="path in paths.outline" :key="path" :d="path" />
      </clipPath>
    </defs>
    <g v-if="active" class="section-icon-fill" :clip-path="`url(#${fillClipId})`" stroke="none">
      <path class="section-icon-fill-wave" d="M-8 6Q0 2 8 6T24 6T40 6V36H-8Z" fill="currentColor" />
    </g>
    <g class="section-icon-outline">
      <path
        v-for="(path, index) in paths.outline"
        :key="path"
        :d="path"
        pathLength="1"
        :style="{ '--outline-index': index }"
      />
    </g>
    <g v-if="paths.accents?.length" class="section-icon-accents">
      <path v-for="path in paths.accents" :key="path" :d="path" pathLength="1" />
    </g>
    <g v-if="paths.details.length" class="section-icon-details">
      <path v-for="path in paths.details" :key="path" :d="path" />
    </g>
  </svg>
</template>
