<script setup lang="ts">
const props = defineProps<{
  expanded: boolean;
  compact?: boolean;
}>();

const emit = defineEmits<{
  expand: [triggerEl: HTMLButtonElement | null];
}>();

const handleClick = (event: MouseEvent) => {
  emit('expand', event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null);
};
</script>

<template>
  <span
    class="description-expand-overlay"
    :class="{ 'description-expand-overlay--compact': props.compact }"
  >
    <span class="description-expand-ellipsis" aria-hidden="true">…</span>
    <button
      type="button"
      class="description-expand-btn"
      aria-haspopup="dialog"
      :aria-expanded="props.expanded"
      aria-label="展开完整简介"
      @click="handleClick"
    >
      <span>展开</span>
      <v-icon icon="mdi-chevron-down" :size="props.compact ? 13 : 14" aria-hidden="true" />
    </button>
  </span>
</template>

<style scoped>
.description-expand-overlay {
  position: absolute;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  padding-left: 22px;
  font: inherit;
  color: inherit;
  background: linear-gradient(
    90deg,
    transparent 0%,
    var(--description-expand-bg, #fff9ef) 28%,
    var(--description-expand-bg, #fff9ef) 100%
  );
}

.description-expand-overlay--compact {
  padding-left: 20px;
}

.description-expand-ellipsis {
  margin-right: 4px;
  font: inherit;
  color: inherit;
  user-select: none;
}

.description-expand-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  height: 22px;
  padding: 0 4px 0 7px;
  border: 1px solid #f7bcc8;
  border-radius: 6px;
  background: #fff0f3;
  color: #e25573;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 1px 2px rgba(255, 117, 140, 0.16);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    transform 150ms ease;
}

.description-expand-overlay--compact .description-expand-btn {
  height: 20px;
  padding: 0 3px 0 6px;
  font-size: 11px;
}

.description-expand-btn::after {
  content: '';
  position: absolute;
  inset: -10px -6px;
}

.description-expand-btn:active {
  background: #ffe1e8;
  border-color: #ff9eb2;
  transform: translateY(0.5px) scale(0.97);
}

.description-expand-btn:focus-visible {
  outline: 2px solid #ff758c;
  outline-offset: 2px;
}
</style>
