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

<style scoped>
.site-section-icon--active .section-icon-fill-wave {
  transform: translate(0, -6px);
}
.site-section-icon--active .section-icon-details path {
  stroke: var(--section-icon-cutout, #fffaf1);
}
@media (prefers-reduced-motion: no-preference) {
  .site-section-icon--animate {
    transform-origin: center;
    animation: settle-section-icon 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .site-section-icon--animate .section-icon-outline path {
    stroke-dasharray: 1 1.04;
    animation: draw-section-stroke 170ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .site-section-icon--animate .section-icon-outline path:not(:only-child) {
    animation-duration: 125ms;
    animation-delay: calc(var(--outline-index) * 20ms);
  }
  .site-section-icon--animate .section-icon-accents path {
    stroke-dasharray: 1 1.04;
    animation: draw-section-stroke 150ms cubic-bezier(0.22, 1, 0.36, 1) 50ms both;
  }
  .site-section-icon--animate .section-icon-fill-wave {
    animation: fill-section-wave 165ms cubic-bezier(0.25, 0.9, 0.35, 1) 135ms both;
  }
  .site-section-icon--animate .section-icon-details path {
    transform-box: fill-box;
    transform-origin: center;
    animation: pop-section-details 140ms cubic-bezier(0.34, 1.56, 0.64, 1) 240ms both;
  }
}
@keyframes draw-section-stroke {
  from {
    stroke-dashoffset: 1.02;
  }
  to {
    stroke-dashoffset: 0;
  }
}
@keyframes fill-section-wave {
  from {
    transform: translate(-6px, 20px);
  }
  to {
    transform: translate(0, -6px);
  }
}
@keyframes pop-section-details {
  from {
    opacity: 0;
    transform: scale(0.72);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes settle-section-icon {
  0% {
    transform: scale(0.94);
  }
  70% {
    transform: scale(1.05);
  }
  100% {
    transform: scale(1);
  }
}
</style>
