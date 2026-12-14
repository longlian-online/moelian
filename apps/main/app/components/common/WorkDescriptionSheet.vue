<script setup lang="ts">
const props = defineProps<{
  title?: string;
  description?: string;
  returnFocusTo?: HTMLElement | null;
}>();

const visible = defineModel<boolean>({ default: false });
const headingId = useId();

watch(visible, async (open, prevOpen) => {
  if (prevOpen && !open) {
    const target = props.returnFocusTo;
    await nextTick();
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
    }
  }
});
</script>

<template>
  <v-bottom-sheet
    v-model="visible"
    :aria-labelledby="headingId"
    content-class="work-description-sheet-content"
    scrollable
  >
    <section class="work-description-sheet">
      <div class="sheet-handle-bar" aria-hidden="true">
        <span class="sheet-handle" />
      </div>

      <header class="sheet-header">
        <div class="sheet-heading">
          <template v-if="props.title?.trim()">
            <span class="sheet-eyebrow">作品简介</span>
            <h2 :id="headingId" class="sheet-title">{{ props.title }}</h2>
          </template>
          <h2 v-else :id="headingId" class="sheet-title">作品简介</h2>
        </div>
        <button
          type="button"
          class="sheet-close-btn"
          aria-label="关闭简介"
          @click="visible = false"
        >
          <v-icon icon="mdi-close" size="18" />
        </button>
      </header>

      <div class="sheet-body">
        <p class="sheet-description">{{ props.description }}</p>
      </div>
    </section>
  </v-bottom-sheet>
</template>

<style scoped>
:global(
  .v-bottom-sheet > .v-bottom-sheet__content.v-overlay__content.work-description-sheet-content
) {
  width: 100%;
  max-width: 100%;
  margin: 0;
  border-radius: 20px 20px 0 0;
  overflow: hidden;
}

.work-description-sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: min(46dvh, 360px);
  max-height: min(62dvh, calc(100dvh - 48px));
  background: #fffaf4;
  border-top: 1px solid #f0e2ce;
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -8px 28px rgba(105, 72, 55, 0.14);
  overflow: hidden;
}

.sheet-handle-bar {
  display: flex;
  justify-content: center;
  padding: 10px 0 4px;
  flex-shrink: 0;
}

.sheet-handle {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: #dfd0bf;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 20px 14px;
  border-bottom: 1px solid #efe3d2;
  flex-shrink: 0;
}

.sheet-heading {
  min-width: 0;
  flex: 1;
}

.sheet-eyebrow {
  display: block;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #ff758c;
}

.sheet-title {
  margin: 2px 0 0;
  font-size: 17px;
  font-weight: 800;
  line-height: 1.35;
  color: #5a463d;
  overflow-wrap: anywhere;
}

.sheet-close-btn {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1.5px solid #e6d6c4;
  background: #fff9ef;
  color: #7d5a5a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.sheet-close-btn:hover,
.sheet-close-btn:active {
  background: #fff0f3;
  color: #ff758c;
  border-color: #ffcad4;
}

.sheet-close-btn:focus-visible {
  outline: 2px solid #ff758c;
  outline-offset: 2px;
}

.sheet-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 16px 20px calc(24px + env(safe-area-inset-bottom));
}

.sheet-description {
  margin: 0;
  font-size: 15px;
  line-height: 1.85;
  color: #6e5248;
  white-space: pre-line;
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
