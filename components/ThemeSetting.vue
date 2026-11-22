<script setup lang="ts">
import { useReaderTheme } from '~/composables/useReaderTheme';

defineProps<{ closable?: boolean; embedded?: boolean }>();
const emit = defineEmits<{ close: [] }>();

const { themeChoice, applyReaderTheme, READER_THEME_PRESETS } = useReaderTheme();

const setReaderThemeChoice = (key: keyof typeof READER_THEME_PRESETS) => {
  applyReaderTheme(key);
};
</script>

<template>
  <v-card class="pa-4" :rounded="embedded ? 0 : 'xl'" :flat="embedded">
    <v-card-title class="text-headline-small font-weight-black mb-4 d-flex align-center">
      <v-icon icon="mdi-theme-light-dark" color="primary" class="mr-3" />
      主题设置
      <v-spacer />
      <v-btn
        v-if="closable"
        icon="mdi-close"
        variant="text"
        aria-label="关闭主题设置"
        @click="emit('close')"
      />
    </v-card-title>

    <!-- 主题选择区 -->
    <v-card-text>
      <v-row class="px-2">
        <!-- 循环遍历所有主题预设 -->
        <v-col
          v-for="(config, key) in READER_THEME_PRESETS"
          :key
          cols="6"
          sm="4"
          md="3"
          class="d-flex flex-column align-center pa-2"
        >
          <button
            v-ripple
            type="button"
            class="theme-option cursor-pointer pa-1"
            :class="{ 'active-theme': themeChoice === key }"
            :aria-label="config.name"
            :aria-pressed="themeChoice === key"
            @click="setReaderThemeChoice(key)"
          >
            <!-- 主题颜色圆形预览 -->
            <span
              class="theme-circle rounded-circle elevation-4"
              :style="{ backgroundColor: config.background }"
            />
          </button>

          <!-- 主题名称 -->
          <span
            class="text-body-small mt-3 text-center font-weight-medium"
            :class="{
              'text-primary font-weight-bold': themeChoice === key,
            }"
          >
            {{ config.name }}
          </span>
        </v-col>
      </v-row>
    </v-card-text>
  </v-card>
</template>

<style scoped>
/* 主题样式 */
.theme-option {
  transition: all 0.2s ease-in-out;
  width: 76px;
  height: 76px;
  border-radius: 50%;
  display: flex;
  justify-content: center;
  align-items: center;
  background: transparent;
  border: 0;
}

/* 实际的颜色预览圆形 */
.theme-circle {
  width: 100%;
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
}

/* 选中状态的样式 */
.active-theme {
  border-color: rgb(var(--v-theme-primary));
  border: 4px solid rgb(var(--v-theme-primary));
  transform: scale(1.1);
}

.cursor-pointer {
  cursor: pointer;
}
</style>
