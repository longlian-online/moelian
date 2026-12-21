<script setup lang="ts">
const props = defineProps<{
  closable?: boolean;
  initialTab?: 'manga' | 'novel' | 'display';
}>();
const emit = defineEmits<{ close: [] }>();

const settingsStore = useSettingsStore();
const { isMobile } = useDevice();
const { pageLayout, scrollDirection, readingMode, showEndingTags } = storeToRefs(settingsStore);
const effectivePageLayout = computed({
  get: () => !isMobile.value && pageLayout.value,
  set: (value: boolean) => {
    pageLayout.value = value;
  },
});
const tab = ref(props.initialTab ?? 'manga');
const tabOrder = ['manga', 'novel', 'display'];
const tabTransition = ref('settings-slide-down');
watch(tab, (next, previous) => {
  tabTransition.value =
    tabOrder.indexOf(next) > tabOrder.indexOf(previous)
      ? 'settings-slide-down'
      : 'settings-slide-up';
});
</script>

<template>
  <VCard elevation="0" :class="{ 'reader-settings--dialog overflow-hidden': closable }">
    <VToolbar title="设置" color="surface">
      <template v-if="closable" #append>
        <VBtn icon="mdi:close" aria-label="关闭设置" @click="emit('close')" />
      </template>
      <template #prepend>
        <VIcon icon="mdi:cog" class="mx-2" />
      </template>
    </VToolbar>

    <div class="reader-settings-body">
      <VTabs v-model="tab" class="reader-settings-tabs" color="primary" direction="vertical">
        <VTab prepend-icon="mdi:image-multiple" text="漫画设置" value="manga" />
        <VTab prepend-icon="mdi:book" text="小说设置" value="novel" />
        <VTab prepend-icon="mdi:eye-outline" text="显示设置" value="display" />
      </VTabs>
      <VDivider vertical />
      <div class="reader-settings-content">
        <Transition :name="tabTransition" mode="out-in">
          <div :key="tab" class="reader-settings-panel" role="tabpanel">
            <template v-if="tab === 'manga'">
              <VCard flat>
                <VCardText>
                  <BooleanSettingTabs
                    v-model="effectivePageLayout"
                    title="页面设置"
                    :options="[
                      { value: false, label: '单页' },
                      { value: true, label: '双页', disabled: isMobile },
                    ]"
                  />
                  <BooleanSettingTabs
                    v-model="scrollDirection"
                    class="mt-3"
                    title="阅读模式"
                    :options="[
                      { value: false, label: '上下滚动', disabled: effectivePageLayout },
                      { value: true, label: '左右滚动' },
                    ]"
                  />
                  <BooleanSettingTabs
                    v-model="readingMode"
                    class="mt-3"
                    title="翻页方向"
                    :options="[
                      {
                        value: false,
                        label: '普通模式',
                        disabled: !effectivePageLayout && !scrollDirection,
                      },
                      {
                        value: true,
                        label: '日漫模式',
                        disabled: !effectivePageLayout && !scrollDirection,
                      },
                    ]"
                  />
                </VCardText>
              </VCard>
            </template>

            <template v-else-if="tab === 'novel'">
              <ThemeSetting embedded />
            </template>
            <template v-else>
              <VCard flat>
                <VCardText>
                  <BooleanSettingTabs
                    v-model="showEndingTags"
                    title="结局标签"
                    :options="[
                      { value: true, label: '显示' },
                      { value: false, label: '隐藏' },
                    ]"
                  />
                </VCardText>
              </VCard>
            </template>
          </div>
        </Transition>
      </div>
    </div>
  </VCard>
</template>

<style scoped>
:global(.v-dialog > .v-overlay__content.reader-settings-dialog) {
  height: min(448px, calc(100dvh - 48px));
}
@media (max-width: 959px) {
  :global(.v-dialog > .v-overlay__content.reader-settings-dialog) {
    height: min(592px, calc(100dvh - 48px));
  }
}
@media (max-width: 599px) {
  :global(.v-dialog > .v-overlay__content.reader-settings-dialog) {
    width: calc(100% - 32px);
    max-width: 420px;
    height: min(736px, calc(100dvh - 32px));
    margin: 16px;
  }
}
.reader-settings-body {
  display: flex;
}
@media (max-width: 599px) {
  .reader-settings--dialog .reader-settings-tabs :deep(.v-tab) {
    min-width: 0;
    padding-inline: 8px;
    font-size: 12px;
    letter-spacing: 0;
  }
  .reader-settings--dialog .reader-settings-tabs :deep(.v-btn__prepend) {
    margin-inline-end: 4px;
  }
}
.reader-settings--dialog {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.reader-settings--dialog .reader-settings-body {
  flex: 1;
  min-height: 0;
}
.reader-settings--dialog .reader-settings-panel {
  max-height: 100%;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}
.reader-settings-tabs :deep(.v-tab--selected) {
  background-color: rgba(var(--v-theme-primary), 0.14);
  font-weight: 700;
}
.reader-settings-tabs.v-tabs--vertical :deep(.v-tab__slider) {
  width: 3px;
}
.reader-settings-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
@media (prefers-reduced-motion: no-preference) {
  .settings-slide-down-enter-active,
  .settings-slide-down-leave-active,
  .settings-slide-up-enter-active,
  .settings-slide-up-leave-active {
    transition:
      transform 0.1s ease,
      opacity 0.1s ease;
  }
  .settings-slide-down-enter-from,
  .settings-slide-up-leave-to {
    transform: translateY(12px);
    opacity: 0;
  }
  .settings-slide-up-enter-from,
  .settings-slide-down-leave-to {
    transform: translateY(-12px);
    opacity: 0;
  }
}
</style>
