<script setup lang="ts">
defineProps<{
  vertical: boolean;
  rightToLeft: boolean;
  doublePage: boolean;
}>();

const visible = defineModel<boolean>({ required: true });
</script>

<template>
  <VDialog
    v-model="visible"
    fullscreen
    persistent
    :scrim="false"
    scroll-strategy="none"
    content-class="manga-reading-guide-overlay"
    aria-label="漫画阅读手势"
  >
    <div class="reading-guide">
      <VContainer
        class="reading-guide-header manga-reader-frame"
        :class="{ 'manga-reader-frame--double': doublePage }"
      >
        <h2>漫画阅读手势</h2>
        <span class="reading-guide-settings-icon" aria-hidden="true">
          <VIcon icon="mdi:cog-outline" size="24" />
        </span>
        <div class="reading-guide-settings-tip">
          <VIcon icon="mdi:arrow-up" size="20" aria-hidden="true" />
          <p>点右上角的设置，可切换纵向单页、横向单页或双页。</p>
          <p>左右滚动或双页时，可在「翻页方向」开启日漫模式。</p>
        </div>
      </VContainer>
      <VContainer
        class="reading-guide-map manga-reader-frame"
        :class="{
          'reading-guide-map--horizontal': !vertical,
          'manga-reader-frame--double': doublePage,
        }"
      >
        <div v-if="vertical" class="reading-guide-zone reading-guide-zone--menu">
          <VIcon icon="mdi:gesture-tap" size="32" />
          <strong>点按画面</strong>
          <span>显示或隐藏菜单</span>
        </div>
        <template v-else>
          <div class="reading-guide-zone">
            <VIcon icon="mdi:chevron-left" size="32" />
            <strong>左侧</strong>
            <span>{{ rightToLeft ? '下一页' : '上一页' }}</span>
          </div>
          <div class="reading-guide-zone reading-guide-zone--menu">
            <VIcon icon="mdi:gesture-tap" size="32" />
            <strong>中间</strong>
            <span>开关菜单</span>
          </div>
          <div class="reading-guide-zone">
            <VIcon icon="mdi:chevron-right" size="32" />
            <strong>右侧</strong>
            <span>{{ rightToLeft ? '上一页' : '下一页' }}</span>
          </div>
        </template>
      </VContainer>
      <div class="reading-guide-actions">
        <p>{{ vertical ? '上下拖动画面阅读。' : '也可以左右滑动翻页。' }}</p>
        <VBtn color="white" variant="flat" @click="visible = false"> 知道了 </VBtn>
      </div>
    </div>
  </VDialog>
</template>

<style scoped>
:global(.manga-reading-guide-overlay) {
  overscroll-behavior: contain;
}
.reading-guide {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 100%;
  background: rgb(12 12 16 / 76%);
  color: #fff;
  text-align: center;
}
.reading-guide h2 {
  min-height: 40px;
  padding-inline: 88px;
  font-size: clamp(16px, 3vw, 24px);
  line-height: 40px;
}
.reading-guide-header {
  position: relative;
  padding: calc(8px + env(safe-area-inset-top)) 0 8px;
}
.reading-guide-settings-icon {
  position: absolute;
  top: calc(8px + env(safe-area-inset-top));
  right: 48px;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 2px solid currentColor;
  border-radius: 50%;
  background: #243952;
}
.reading-guide-settings-tip {
  display: grid;
  justify-items: end;
  padding-inline: 12px 48px;
  font-size: 14px;
  text-align: end;
}
.reading-guide-settings-tip .v-icon {
  margin-inline-end: 10px;
}
.reading-guide-map {
  display: grid;
  flex: 1;
  min-height: 100px;
  padding: 0;
}
.reading-guide-map--horizontal {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.reading-guide-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 4px;
  border: 1px dashed rgb(255 255 255 / 45%);
  background: rgb(255 255 255 / 5%);
}
.reading-guide-zone + .reading-guide-zone {
  border-inline-start: 0;
}
.reading-guide-zone--menu {
  background: rgb(82 145 215 / 25%);
}
.reading-guide-zone strong {
  font-size: clamp(16px, 3vw, 22px);
}
.reading-guide-actions {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 12px 12px calc(12px + env(safe-area-inset-bottom));
}
</style>
