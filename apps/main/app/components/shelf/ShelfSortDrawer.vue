<script setup lang="ts">
import type { UserShelfSort } from '@moelian/contracts/user';

const props = defineProps<{
  modelValue: UserShelfSort;
  options: Array<{ value: UserShelfSort; title: string }>;
  compact: boolean;
}>();

const emit = defineEmits<{
  select: [value: UserShelfSort];
}>();

const open = defineModel<boolean>('open', { required: true });

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && open.value) {
    open.value = false;
  }
};

watch(
  () => props.compact,
  (isCompact) => {
    if (!isCompact) {
      open.value = false;
    }
  },
);

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown);
});

onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('keydown', handleWindowKeydown);
  }
});
</script>

<template>
  <Transition name="shelf-sort-drop">
    <div v-if="compact && open" class="shelf-sort-overlay" role="region" aria-label="书架排序选项">
      <button
        type="button"
        class="shelf-sort-backdrop"
        aria-label="关闭排序选项"
        @click="open = false"
      />
      <div class="shelf-sort-drawer">
        <button
          v-for="opt in options"
          :key="opt.value"
          type="button"
          class="shelf-sort-drawer-item"
          :class="{ 'shelf-sort-drawer-item--active': modelValue === opt.value }"
          @click="emit('select', opt.value)"
        >
          <span>{{ opt.title }}</span>
          <VIcon v-if="modelValue === opt.value" icon="mdi:check" size="18" />
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.shelf-sort-overlay {
  position: absolute;
  inset: 0;
  z-index: 25;
  overflow: hidden;
}

.shelf-sort-backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  padding: 0;
  background: rgb(56 36 25 / 32%);
  touch-action: none;
  overscroll-behavior: none;
  cursor: pointer;
}

.shelf-sort-drawer {
  position: relative;
  z-index: 1;
  background: #fffdf8;
  border-top: 1px solid #ece3d5;
  border-radius: 0 0 18px 18px;
  box-shadow: 0 12px 28px rgb(80 58 48 / 14%);
  padding: 4px 18px 10px;
  display: flex;
  flex-direction: column;
}

.shelf-sort-drawer-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 4px;
  border: 0;
  background: transparent;
  color: #503a30;
  font-size: 15px;
  cursor: pointer;
}

.shelf-sort-drawer-item + .shelf-sort-drawer-item {
  border-top: 1px solid #f0e6d8;
}

.shelf-sort-drawer-item--active {
  color: #ab6254;
  font-weight: 600;
}

.shelf-sort-drop-enter-active,
.shelf-sort-drop-leave-active {
  transition: opacity 180ms ease;
}

.shelf-sort-drop-enter-active .shelf-sort-drawer,
.shelf-sort-drop-leave-active .shelf-sort-drawer {
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.shelf-sort-drop-enter-from,
.shelf-sort-drop-leave-to {
  opacity: 0;
}

.shelf-sort-drop-enter-from .shelf-sort-drawer,
.shelf-sort-drop-leave-to .shelf-sort-drawer {
  transform: translateY(-100%);
}

@media (prefers-reduced-motion: reduce) {
  .shelf-sort-drop-enter-active,
  .shelf-sort-drop-leave-active,
  .shelf-sort-drop-enter-active .shelf-sort-drawer,
  .shelf-sort-drop-leave-active .shelf-sort-drawer {
    transition: none;
  }
}
</style>
