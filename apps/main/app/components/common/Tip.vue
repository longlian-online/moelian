<script setup lang="ts">
import { TIP_CUSTOM_ICONS } from '#shared/constants/tip-icons';
import { VUETIFY_ICON_ALIASES } from '#shared/constants/vuetify-icons';

defineOptions({ name: 'GlobalTip' });

const tipStore = useTipStore();
const { isVisible, message, tone, timeout, icon: iconOverride } = storeToRefs(tipStore);
const icon = computed(() =>
  iconOverride.value !== undefined
    ? TIP_CUSTOM_ICONS[iconOverride.value]
    : VUETIFY_ICON_ALIASES[tone.value],
);
</script>

<template>
  <VSnackbar v-model="isVisible" class="global-tip-snackbar" :color="tone" :timeout location="top">
    <div class="d-flex align-center w-100">
      <VIcon :icon class="me-2" aria-hidden="true" />
      <div>
        {{ message }}
      </div>
    </div>

    <template #actions>
      <VBtn
        :icon="VUETIFY_ICON_ALIASES.close"
        variant="text"
        aria-label="关闭提示"
        @click="tipStore.hide()"
      />
    </template>
  </VSnackbar>
</template>

<style scoped>
/* 脱离顶栏高度并放行正文穿透，避免遮挡居中弹窗顶栏按钮或因悬停冻结倒计时。 */
:global(.global-tip-snackbar) {
  padding-top: 0 !important;
  pointer-events: none;
}

:global(.global-tip-snackbar .v-snackbar__wrapper) {
  pointer-events: none;
}

:global(.global-tip-snackbar .v-snackbar__actions),
:global(.global-tip-snackbar .v-snackbar__actions button) {
  pointer-events: auto;
}
</style>
