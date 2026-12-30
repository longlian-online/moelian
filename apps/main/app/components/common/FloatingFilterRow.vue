<script setup lang="ts" generic="T extends string = string">
export interface FloatingFilterOption<T extends string = string> {
  key: T;
  label: string;
  active: boolean;
  title?: string;
}

const props = withDefaults(
  defineProps<{
    label: string;
    ariaLabel?: string;
    options: Array<FloatingFilterOption<T>>;
    loading?: boolean;
    skeletonWidths?: ReadonlyArray<string>;
  }>(),
  {
    ariaLabel: undefined,
    skeletonWidths: () => ['54px', '64px', '58px'],
  },
);

const emit = defineEmits<{
  select: [key: T];
}>();
</script>

<template>
  <div class="filter-row">
    <span class="filter-row-label">{{ props.label }}</span>
    <div v-if="props.loading" class="filter-row-options" aria-hidden="true">
      <span
        v-for="(width, index) in props.skeletonWidths"
        :key="`${width}-${index}`"
        class="filter-option-skeleton moelian-skeleton"
        :style="{ width }"
      />
    </div>
    <div
      v-else
      class="filter-row-options"
      role="group"
      :aria-label="props.ariaLabel ?? props.label"
    >
      <button
        v-for="option in props.options"
        :key="option.key"
        type="button"
        class="filter-option"
        :title="option.title"
        :aria-pressed="option.active"
        @click="emit('select', option.key)"
      >
        {{ option.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.filter-row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  align-items: start;
  gap: 10px;
}

.filter-row-label {
  padding-top: 5px;
  font-size: 12px;
  font-weight: 600;
  color: #967d6a;
  white-space: nowrap;
}

.filter-row-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.filter-option {
  height: 27px;
  padding: 0 11px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #644939;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.filter-option:hover {
  background: #f2e5d4;
  color: #4a3328;
}

.filter-option[aria-pressed='true'] {
  background: #f5e2d4;
  color: #a24d37;
  font-weight: 600;
}

.filter-option:focus-visible {
  outline: 2px solid var(--site-navigation-orange);
  outline-offset: 2px;
}

.filter-option-skeleton {
  flex: 0 0 auto;
  height: 27px;
  border-radius: 999px;
}

@media (max-width: 760px) {
  .filter-row {
    gap: 8px;
  }

  .filter-option {
    height: 26px;
    padding: 0 9px;
    font-size: 12.5px;
  }

  .filter-option-skeleton {
    height: 26px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .filter-option {
    transition: none;
  }
}
</style>
