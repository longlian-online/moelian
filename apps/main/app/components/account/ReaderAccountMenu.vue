<script setup lang="ts">
const { reader, loading, logout } = useReaderAuth();
const { $tip } = useNuxtApp();
const route = useRoute();
const busy = ref(false);
const accountTarget = computed(() => ({
  path: '/account',
  query: { redirect: readerReturnPath(route.fullPath) },
}));
const signOut = async () => {
  if (busy.value) return;
  busy.value = true;
  try {
    await logout();
    $tip('已退出登录', { color: 'success' });
  } catch (error: unknown) {
    $tip(readerErrorMessage(error), { color: 'error' });
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div class="reader-account-menu">
    <v-menu v-if="reader">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          variant="text"
          color="#996866"
          prepend-icon="mdi-account-circle-outline"
          :loading="busy"
          :title="reader.username"
          :aria-label="'用户菜单：' + reader.username"
          class="reader-account-button"
        >
          <span class="reader-account-name">{{ reader.username }}</span>
        </v-btn>
      </template>
      <v-list rounded="lg" min-width="160">
        <v-list-item title="退出登录" prepend-icon="mdi-logout" :disabled="busy" @click="signOut" />
      </v-list>
    </v-menu>
    <v-btn
      v-else
      :to="accountTarget"
      variant="text"
      color="#996866"
      prepend-icon="mdi-account-circle-outline"
      :loading
      class="reader-account-button"
    >
      登录
    </v-btn>
  </div>
</template>

<style scoped>
.reader-account-menu {
  flex-shrink: 0;
}
.reader-account-button {
  min-height: 44px;
  max-width: 172px;
  text-transform: none;
}
.reader-account-name {
  display: block;
  max-width: 108px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
