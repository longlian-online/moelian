<script setup lang="ts">
import type { ReaderThemeKey } from '~/utils/readerTheme';

defineProps<{ closable?: boolean; embedded?: boolean }>();
const emit = defineEmits<{ close: [] }>();

const route = useRoute();
const settingsStore = useSettingsStore();
const { themeChoice, applyReaderTheme, READER_THEME_PRESETS } = useReaderTheme();

const setReaderThemeChoice = (key: ReaderThemeKey) => {
  if (route.meta.readerTheme === 'novel' || route.meta.readerTheme === 'setting') {
    applyReaderTheme(key);
    return;
  }
  settingsStore.setReaderTheme(key);
};
</script>

<template>
  <VCard class="pa-4" :rounded="embedded ? 0 : 'xl'" :flat="embedded">
    <VCardTitle class="text-headline-small font-weight-black mb-4 d-flex align-center">
      <VIcon icon="mdi:theme-light-dark" color="primary" class="mr-3" />
      主题设置
      <VSpacer />
      <VBtn
        v-if="closable"
        icon="mdi:close"
        variant="text"
        aria-label="关闭主题设置"
        @click="emit('close')"
      />
    </VCardTitle>

    <VCardText>
      <VRow class="px-2">
        <VCol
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
            <span
              class="theme-circle rounded-circle elevation-4"
              :style="{ backgroundColor: config.background }"
            />
          </button>

          <span
            class="text-body-small mt-3 text-center font-weight-medium"
            :class="{
              'text-primary font-weight-bold': themeChoice === key,
            }"
          >
            {{ config.name }}
          </span>
        </VCol>
      </VRow>
    </VCardText>
  </VCard>
</template>

<style scoped>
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

.theme-circle {
  width: 100%;
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
}

.active-theme {
  border-color: rgb(var(--v-theme-primary));
  border: 4px solid rgb(var(--v-theme-primary));
  transform: scale(1.1);
}

.cursor-pointer {
  cursor: pointer;
}
</style>
