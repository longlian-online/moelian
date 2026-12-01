<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'AdminLayout' });

const { dialogState, handleGlobalConfirm } = useConfirm();
const authStore = useAuthStore();
const { isLoggedIn } = storeToRefs(authStore);
</script>

<template>
  <v-app id="app">
    <AdminBar />
    <template v-if="isLoggedIn">
      <AdminDrawer />
    </template>
    <v-main>
      <slot />
      <DesktopFooter class="admin-footer" />
    </v-main>
    <Tip />
    <ConfirmDialog
      v-model="dialogState.isVisible"
      :title="dialogState.title"
      :message="dialogState.message"
      :prepend-icon="dialogState.icon"
      :confirm-text="dialogState.confirmText"
      @confirm="handleGlobalConfirm"
    />
  </v-app>
</template>

<style scoped>
.admin-footer {
  background: #fff;
  border-top-color: #eee;
  color: #757575;
}
.admin-footer :deep(.v-divider) {
  color: #e0e0e0;
}
.admin-footer :deep(a:hover) {
  color: #424242 !important;
}
</style>
