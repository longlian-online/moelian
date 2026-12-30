<script setup lang="ts">
const props = defineProps<{
  recent?: boolean;
}>();
</script>

<template>
  <svg
    class="timeline-lily-icon"
    :class="{ 'timeline-lily-icon--recent': props.recent }"
    viewBox="0 0 100 108"
    fill="none"
  >
    <!-- 茎与左右双叶 -->
    <g
      class="timeline-lily-icon__foliage"
      stroke-width="1.35"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path
        class="timeline-lily-icon__leaf"
        d="M6.8 65.6C16.2 64.2 24.4 68.4 29 83.2L29.2 87C23.4 81.2 17.8 79.4 14.4 73.2C12 69.2 9.4 66.8 6.8 65.6Z"
      />
      <path
        class="timeline-lily-icon__leaf-hi"
        stroke="none"
        d="M9.5 66.4C16.8 65.8 23.2 69.4 27.6 81C22.8 75 16.4 69.6 9.5 66.4Z"
      />
      <path
        class="timeline-lily-icon__vein"
        d="M28.4 84.8C23.2 76.2 16.6 69.6 9.2 66.4"
        fill="none"
        stroke-width="0.9"
      />
      <path
        class="timeline-lily-icon__leaf timeline-lily-icon__leaf--shade"
        d="M32.4 87.2C33.8 79.6 39.8 73.4 49.8 73C45.8 76.8 43.4 82.6 38.4 85.8C36 87.4 34 89.4 32.8 91.6Z"
      />
      <path
        class="timeline-lily-icon__leaf-hi"
        stroke="none"
        d="M33.6 86C35 79.8 40.4 74.8 47.6 74C43.2 77.6 38.4 81.8 33.6 86Z"
      />
      <path
        class="timeline-lily-icon__vein"
        d="M33.2 89C37 83 41.6 77.6 47.4 74.2"
        fill="none"
        stroke-width="0.9"
      />
      <path
        class="timeline-lily-icon__stem"
        d="M32.2 65.4C28.8 72.2 28.2 82.4 30.2 91.6C31.2 96 32.8 100.2 34.8 103C35.8 104 37.4 103.2 37 101.8C35.4 98 33.6 93.6 32.8 89.4C31.4 81.6 31.8 73.6 35.4 67.2Z"
      />
      <path
        class="timeline-lily-icon__stem-hi"
        d="M33.6 67.4C30.8 74.2 30.4 83.2 32.4 92.4"
        fill="none"
        stroke-width="0.9"
      />
    </g>

    <!-- 花萼底座 -->
    <g>
      <path
        class="timeline-lily-icon__calyx"
        stroke-width="1.35"
        stroke-linejoin="round"
        d="M33.6 54.8C32.6 58.8 31 62.6 32.2 65.6C33.8 68.4 38.2 68.2 42 64.4C44.4 62 46.2 60.4 48 59.4L45.6 51.4Z"
      />
      <path
        class="timeline-lily-icon__blush"
        opacity="0.7"
        d="M34.2 55.6L45.2 52.6L47.2 59C43.6 61.2 40.4 64.6 36.4 66.2C38.6 62.6 37.8 58.8 34.2 55.6Z"
      />
      <path
        class="timeline-lily-icon__calyx-vein"
        d="M35.2 58.4C34.2 61.2 33.8 63.6 34.4 65.6M39.4 58.2C38 61.6 36.6 64.2 35.6 66"
        stroke-width="0.85"
        stroke-linecap="round"
      />
    </g>

    <!-- 六片反卷百合花瓣（由后至前叠层） -->
    <g
      class="timeline-lily-icon__petals"
      stroke-width="1.35"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <!-- 后上瓣（瓣尖向左回卷） -->
      <path
        class="timeline-lily-icon__petal"
        d="M42 42C39 33 37.4 22.8 38.8 18.2C40.4 13.6 42.2 10.6 40 7.4C38.4 5.4 36.6 7.8 36.8 10.4C37.6 10.6 39.6 9.8 40.6 9.8C40.6 8.2 39.8 6.4 38.4 6C40.2 5.4 42.8 6.8 44.6 6.8C48.2 6.2 52.8 9.2 55.4 15.8C57.6 21.4 56.6 30.8 50.4 44.2Z"
      />
      <path
        class="timeline-lily-icon__blush"
        stroke="none"
        opacity="0.58"
        d="M38.2 6.6C40.8 6.6 44.8 9 47.6 13.2C44.4 10.4 41.8 9.2 39.8 9.6C38.6 9.8 37.6 10.2 37.2 9.8C37 8.4 37.4 7.2 38.2 6.6Z"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M45 41.6C48 31.2 49.6 19.6 45.6 9.4"
        fill="none"
        stroke-width="0.95"
      />

      <!-- 右上瓣（瓣尖向右微卷） -->
      <path
        class="timeline-lily-icon__petal"
        d="M44.2 45.2C49.2 30.8 59.6 20.6 71.8 18.8C75.2 18.4 76.6 20.4 77.6 22.4C78.8 24 81.4 24.4 82.2 26.2C82.8 27.6 81.6 29.4 79.4 29.2C78.2 29.2 77.4 28.8 77.2 29.6C73.4 36.8 68.4 42.4 59.8 45.4C55.4 46.8 51.6 48.2 48.6 50.2Z"
      />
      <path
        class="timeline-lily-icon__blush-fold"
        stroke-width="1"
        d="M77.4 28.8C78.6 26.4 80.6 25.4 82 26.2C82.4 27.8 81 29.4 78.6 29.2Z"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M50 47.2C59 34.4 67.2 26.4 76.6 23.6"
        fill="none"
        stroke-width="0.95"
      />

      <!-- 右下瓣（宽瓣舒展、瓣尖下垂） -->
      <path
        class="timeline-lily-icon__petal"
        d="M49.6 50C56.8 45.2 66.2 38.6 74.2 39.2C82.4 39.8 88.2 46.2 88.8 52.2C89.2 55 87.8 57.6 86.8 59.4C86 60.2 85.2 59.6 85.2 58.6C84.6 55.4 82 53.6 78.4 54.2C73.8 55 68.4 56 61.2 53.8C56.4 52.4 52.6 51.6 49.6 50Z"
      />
      <path
        class="timeline-lily-icon__blush"
        stroke="none"
        opacity="0.52"
        d="M51.4 49.8C58.8 46.4 67.4 45.8 75.8 47.4C81.8 48.6 86.2 52.4 86.4 58.4C84.4 54.2 79.4 53 71.2 54.4C64 55.2 57.2 52.8 51.4 49.8Z"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M51.6 49.4C63.6 44.8 76.2 45.4 85.4 52.4"
        fill="none"
        stroke-width="0.95"
      />

      <!-- 左上瓣（大弧度左展、瓣尖微卷） -->
      <path
        class="timeline-lily-icon__petal timeline-lily-icon__petal--front"
        d="M42.8 47.4C45.2 36.2 43.2 26.8 36.2 21.2C29.4 15.8 20.4 15.6 16.4 19.6C14.8 21.2 12.6 22.2 11.8 23.8C11.4 24.8 12.2 25.6 13.6 25.4C17.2 24.8 20.6 26.2 23 30.8C25.4 35.4 28.4 39.2 33.8 42.4C37.2 44.4 40 46.2 42.8 47.4Z"
      />
      <path
        class="timeline-lily-icon__blush"
        stroke="none"
        opacity="0.58"
        d="M12.4 24.6C15.8 22.8 19.6 24.2 22.4 27.6C19.6 25.2 16.2 24.4 12.4 24.6Z"
      />
      <path
        class="timeline-lily-icon__petal-fold"
        d="M12.6 23.6C16.2 22.8 19.6 24.2 22.2 27.6"
        fill="none"
        stroke-width="0.95"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M41.4 46.2C37.6 33.2 29.4 24.6 17.6 21.4"
        fill="none"
        stroke-width="0.95"
      />

      <!-- 花喉嫩绿过渡 -->
      <path
        class="timeline-lily-icon__throat"
        stroke="none"
        opacity="0.7"
        d="M41.2 48.2C43 43.2 46.8 39.6 50.8 39.8C51.6 43.4 49.4 48.2 46.2 50.8C44 50.8 42 49.8 41.2 48.2Z"
      />

      <!-- 左下前瓣（圆润杯状前兜） -->
      <path
        class="timeline-lily-icon__petal timeline-lily-icon__petal--front"
        d="M45.6 51.2C43.2 48.8 39.6 47 38.6 43.8C37 39.2 31.8 37.2 26.2 38.8C20.8 40.4 18.2 46.6 16.4 52.4C15.6 55 16.4 56.6 17.6 57.6C17.8 59.2 19 60.4 20.8 59.6C25.2 57.2 28.8 54.8 35.2 55.2C39.8 55.4 43.8 55 45.6 51.2Z"
      />
      <path
        class="timeline-lily-icon__blush"
        stroke="none"
        opacity="0.52"
        d="M17.2 55.6C18.8 58.8 21.8 58.2 26.8 55.4C31.8 52.8 38.6 53.4 44.2 52.6C40.4 55 34.4 54.6 28.4 55.6C23.8 56.6 20.2 60.2 17.8 58.2Z"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M43.4 50.4C34.4 44.8 24.4 46.6 19 56.2"
        fill="none"
        stroke-width="0.95"
      />

      <!-- 前下垂瓣（前景宽水滴瓣） -->
      <path
        class="timeline-lily-icon__petal timeline-lily-icon__petal--front"
        d="M45.8 51.2C52.6 48.2 61.6 49.4 66.8 55.2C71.4 60.4 71.2 70.6 66 76.2C64.8 77.6 63.4 77.4 62.6 78.2C61.6 79.4 60 79.6 59.4 77.6C58.8 73.6 57.2 70 52.8 66.4C47.8 62.2 44.2 58.2 45.8 51.2Z"
      />
      <path
        class="timeline-lily-icon__blush"
        stroke="none"
        opacity="0.55"
        d="M52.8 65.4C58.4 69.8 59.6 74.2 60.6 78.2C63 77.8 65.8 75.8 67.8 71.4C64.2 73.6 60.6 72.2 52.8 65.4Z"
      />
      <path
        class="timeline-lily-icon__petal-vein"
        d="M48.8 52C57.6 55.4 62.8 63 63.2 74.2"
        fill="none"
        stroke-width="0.95"
      />
    </g>

    <!-- 花丝、中央雌蕊与金琥珀花药 -->
    <g stroke-linecap="round" stroke-linejoin="round">
      <g class="timeline-lily-icon__filaments" stroke-width="1.05">
        <path d="M43 48.2C44.4 42.4 45.4 37.2 46.8 32.8" />
        <path d="M44.2 48.6C47.2 41.2 49.6 35.4 51.8 30.2" />
        <path d="M46.2 49.4C51.8 43.2 56.2 38.8 60.6 35.2" />
        <path d="M47.2 50C52.6 45.8 56.4 42.8 59.6 40.6" />
      </g>
      <path
        class="timeline-lily-icon__pistil"
        stroke-width="1"
        d="M44.6 49.2C49.6 42.6 53.8 36 57.2 29.6L59.4 30.6C55.4 37.4 51 43.8 46.2 50Z"
      />
      <path
        class="timeline-lily-icon__stigma"
        stroke-width="0.95"
        d="M56.6 29.6C55.8 28 57 26.2 58.6 26.6C60.2 26.4 61.6 28 60.8 29.4C60.2 30.6 58.8 30.8 57.6 30.4Z"
      />
      <g class="timeline-lily-icon__anthers" stroke-width="0.95">
        <ellipse cx="47.2" cy="31.2" rx="1.6" ry="3.3" transform="rotate(24 47.2 31.2)" />
        <ellipse cx="52.2" cy="28" rx="1.5" ry="3.4" transform="rotate(-6 52.2 28)" />
        <ellipse cx="62.4" cy="34" rx="1.5" ry="3.4" transform="rotate(62 62.4 34)" />
        <ellipse cx="61.2" cy="39.8" rx="1.5" ry="3.2" transform="rotate(32 61.2 39.8)" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.timeline-lily-icon {
  display: block;
  width: 28px;
  height: 30px;
}

.timeline-lily-icon__foliage {
  stroke: #7b8d69;
}

.timeline-lily-icon__leaf {
  fill: #a6b891;
}

.timeline-lily-icon__leaf--shade {
  fill: #9fb28a;
}

.timeline-lily-icon__leaf-hi {
  fill: #bdcaa8;
}

.timeline-lily-icon__stem {
  fill: #a8b993;
}

.timeline-lily-icon__stem-hi {
  stroke: #c0cda9;
}

.timeline-lily-icon__vein {
  stroke: #859872;
}

.timeline-lily-icon__calyx {
  fill: #e8e6cb;
  stroke: #a28d7d;
}

.timeline-lily-icon__calyx-vein {
  stroke: #c9c6a8;
}

.timeline-lily-icon__petals {
  stroke: #a28d7d;
}

.timeline-lily-icon__petal {
  fill: #fffaf3;
}

.timeline-lily-icon__petal--front {
  fill: #fffcf7;
}

.timeline-lily-icon__blush {
  fill: #f5d8cc;
}

.timeline-lily-icon__blush-fold {
  fill: #f4cfc2;
}

.timeline-lily-icon__petal-fold {
  stroke: #b9a393;
}

.timeline-lily-icon__petal-vein {
  stroke: #e4cfc2;
}

.timeline-lily-icon__throat {
  fill: #dfe3c1;
}

.timeline-lily-icon__filaments {
  stroke: #9e8762;
}

.timeline-lily-icon__pistil {
  fill: #ebe4b9;
  stroke: #9f8963;
}

.timeline-lily-icon__stigma {
  fill: #f3c674;
  stroke: #a57c41;
}

.timeline-lily-icon__anthers {
  fill: #e5ae58;
  stroke: #9d743a;
}

.timeline-lily-icon--recent .timeline-lily-icon__petals {
  stroke: #b87c8a;
}

.timeline-lily-icon--recent .timeline-lily-icon__petal {
  fill: #fff3f5;
}

.timeline-lily-icon--recent .timeline-lily-icon__petal--front {
  fill: #fff8f9;
}

.timeline-lily-icon--recent .timeline-lily-icon__blush,
.timeline-lily-icon--recent .timeline-lily-icon__blush-fold {
  fill: #f3bcc8;
}

.timeline-lily-icon--recent .timeline-lily-icon__petal-vein {
  stroke: #e5b7c1;
}
</style>
