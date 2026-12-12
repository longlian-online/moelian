<script setup lang="ts">
const { user, loading, logout } = useUserAuth();
const { $tip } = useNuxtApp();
const route = useRoute();
const busy = ref(false);
const accountTarget = computed(() => ({
  path: '/account',
  query: { redirect: userReturnPath(route.fullPath) },
}));
const signOut = async () => {
  if (busy.value) return;
  busy.value = true;
  try {
    await logout();
    $tip('已退出登录', { color: 'success' });
  } catch (error: unknown) {
    $tip(userErrorMessage(error), { color: 'error' });
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div class="user-account-menu">
    <v-menu v-if="user">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          variant="text"
          color="#996866"
          prepend-icon="mdi-account-circle-outline"
          :loading="busy"
          :title="user.username"
          :aria-label="'用户菜单：' + user.username"
          class="user-account-button"
        >
          <span class="user-account-name">{{ user.username }}</span>
        </v-btn>
      </template>
      <v-list rounded="lg" min-width="160">
        <v-list-item
          title="我的账号"
          prepend-icon="mdi-account-outline"
          :to="accountTarget"
          :disabled="busy"
        />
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
      class="user-account-button"
    >
      登录
    </v-btn>
  </div>
</template>

<style scoped>
.user-account-menu {
  flex-shrink: 0;
}
.user-account-button {
  min-height: 44px;
  max-width: 172px;
  text-transform: none;
}
.user-account-name {
  display: block;
  max-width: 108px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
