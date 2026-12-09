<script setup lang="ts">
defineOptions({ name: 'GlobalTip' });

const tipStore = useTipStore();
const { isVisible, message, color, timeout, location, icon } = storeToRefs(tipStore);
</script>

<template>
  <v-snackbar v-model="isVisible" class="global-tip-snackbar" :color :timeout :location>
    <div class="d-flex align-center w-100">
      <v-icon v-if="icon" :icon class="me-2" />
      <div>
        {{ message }}
      </div>
    </div>

    <template #actions>
      <v-btn icon="mdi-close" variant="text" @click="isVisible = false" />
    </template>
  </v-snackbar>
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
