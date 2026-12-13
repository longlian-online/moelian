<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    expanded: boolean;
    variant?: 'detail' | 'paper';
  }>(),
  {
    variant: 'detail',
  },
);

const emit = defineEmits<{
  expand: [];
}>();
</script>

<template>
  <span class="description-expand-overlay" :class="`description-expand-overlay--${props.variant}`">
    <span class="description-expand-ellipsis" aria-hidden="true">…</span>
    <button
      type="button"
      class="description-expand-btn"
      aria-haspopup="dialog"
      :aria-expanded="props.expanded"
      aria-label="展开完整简介"
      @click="emit('expand')"
    >
      <span>展开</span>
      <v-icon
        icon="mdi-chevron-down"
        :size="props.variant === 'paper' ? 13 : 14"
        aria-hidden="true"
      />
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
}

.description-expand-overlay--detail {
  height: 1.6em;
  padding-left: 22px;
  background: linear-gradient(90deg, rgba(255, 249, 239, 0) 0%, #fff9ef 28%, #fff9ef 100%);
}

.description-expand-overlay--paper {
  height: 1.7em;
  padding-left: 20px;
  background: linear-gradient(90deg, rgba(255, 253, 248, 0) 0%, #fffdf8 28%, #fffdf8 100%);
}

.description-expand-ellipsis {
  margin-right: 4px;
  user-select: none;
}

.description-expand-overlay--detail .description-expand-ellipsis {
  color: #7d5a5a;
  font-size: 14px;
  line-height: 1.6;
}

.description-expand-overlay--paper .description-expand-ellipsis {
  color: #9b8674;
  font-size: 12px;
  line-height: 1.7;
}

.description-expand-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  border: 1px solid #f7bcc8;
  border-radius: 6px;
  background: #fff0f3;
  color: #e25573;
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

.description-expand-overlay--detail .description-expand-btn {
  height: 22px;
  padding: 0 4px 0 7px;
  font-size: 12px;
}

.description-expand-overlay--paper .description-expand-btn {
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
