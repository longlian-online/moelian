<script setup lang="ts">
interface SnowFlake {
  id: number;
  left: string;
  size: string;
  opacity: number;
  duration: string;
  delay: string;
  drift: string;
}

const SNOW_FLAKES: ReadonlyArray<SnowFlake> = Array.from({ length: 24 }, (_, index) => {
  const leftPercent = ((index * 37 + 11) % 96) + 2;
  const sizePx = 4 + (index % 5);
  const durationSec = 10 + (index % 7) * 1.4;
  const delaySec = -((index * 2.3) % 16);
  const driftPx = (index % 2 === 0 ? 1 : -1) * (14 + (index % 4) * 8);

  return {
    id: index,
    left: `${leftPercent}%`,
    size: `${sizePx}px`,
    opacity: Number((0.45 + (index % 4) * 0.14).toFixed(2)),
    duration: `${durationSec.toFixed(1)}s`,
    delay: `${delaySec.toFixed(1)}s`,
    drift: `${driftPx}px`,
  };
});
</script>

<template>
  <div class="site-theme-snow" aria-hidden="true">
    <span
      v-for="flake in SNOW_FLAKES"
      :key="flake.id"
      class="site-theme-snowflake"
      :style="{
        left: flake.left,
        '--flake-size': flake.size,
        '--flake-opacity': flake.opacity,
        '--flake-duration': flake.duration,
        '--flake-delay': flake.delay,
        '--flake-drift': flake.drift,
      }"
    />
  </div>
</template>

<style scoped>
.site-theme-snow {
  position: fixed;
  inset: 0;
  z-index: 900;
  pointer-events: none;
  overflow: hidden;
}
.site-theme-snowflake {
  position: absolute;
  top: -12px;
  width: var(--flake-size);
  height: var(--flake-size);
  border-radius: 50%;
  background: rgb(255 255 255 / 92%);
  box-shadow: 0 0 6px rgb(176 198 218 / 55%);
  opacity: var(--flake-opacity);
  will-change: transform;
  animation: site-theme-snowfall var(--flake-duration) linear var(--flake-delay) infinite;
}
@keyframes site-theme-snowfall {
  0% {
    transform: translate3d(0, -12px, 0);
  }
  50% {
    transform: translate3d(var(--flake-drift), 52vh, 0);
  }
  100% {
    transform: translate3d(0, 106vh, 0);
  }
}
/* TODO(main, 冬季结束后或重新启用季节皮肤前): 恢复 html[data-site-theme='default'] .site-theme-snow { display: none; }。 */
@media (prefers-reduced-motion: reduce) {
  .site-theme-snow {
    display: none;
  }
}
</style>
