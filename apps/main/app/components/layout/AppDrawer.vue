<script setup lang="ts">
import type { UserAccountDialogView } from '~/composables/useUserAccountDialog';

const drawer = inject('drawer-state', ref(false));
const { user, loading, logout } = useUserAuth();
const { openDialog } = useUserAccountDialog();
const { $tip } = useNuxtApp();
const signingOut = ref(false);

const openAccountFromDrawer = (view: UserAccountDialogView) => {
  drawer.value = false;
  openDialog(view);
};

const handleSignOut = async () => {
  if (signingOut.value) return;
  signingOut.value = true;
  drawer.value = false;
  try {
    await logout();
    $tip('已退出登录', { color: 'info' });
  } catch (error: unknown) {
    $tip(resolveUserErrorMessage(error, '退出登录失败，请稍后重试。'), { color: 'error' });
  } finally {
    signingOut.value = false;
  }
};
</script>

<template>
  <v-navigation-drawer v-model="drawer" temporary location="left" color="#fffaf1" :width="210">
    <div class="drawer-brand"><NavBrand /></div>
    <v-divider />
    <v-tabs direction="vertical" color="#a8786f" slider-color="#a8786f" class="my-drawer-tabs">
      <v-tab value="manga" to="/manga">
        <v-icon start icon="mdi-image-multiple" />
        漫画
      </v-tab>
      <v-tab value="novel" to="/novel">
        <v-icon start icon="mdi-book" />
        小说
      </v-tab>
      <v-tab value="classify" to="/classify">
        <v-icon start icon="mdi-tag" />
        分类
      </v-tab>
      <v-tab value="setting" to="/setting">
        <v-icon start icon="mdi-cog" />
        设置
      </v-tab>
      <v-tab value="contact" to="/contact">
        <v-icon start icon="mdi-help-circle" />
        反馈
      </v-tab>
    </v-tabs>
    <template #append>
      <v-divider />
      <div class="drawer-account">
        <template v-if="user">
          <div class="drawer-account-user">
            <span class="drawer-account-avatar" aria-hidden="true">
              {{ getAccountAvatarInitial(user) }}
            </span>
            <div class="drawer-account-meta">
              <div class="drawer-account-nick" :title="user.nickname">{{ user.nickname }}</div>
              <div class="drawer-account-id">@{{ user.username }}</div>
            </div>
          </div>
          <div class="drawer-account-actions">
            <button
              type="button"
              class="drawer-account-btn"
              :disabled="signingOut"
              @click="openAccountFromDrawer('profile')"
            >
              修改昵称
            </button>
            <button
              type="button"
              class="drawer-account-btn"
              :disabled="signingOut"
              @click="openAccountFromDrawer('change')"
            >
              修改密码
            </button>
            <button
              type="button"
              class="drawer-account-btn drawer-account-btn--danger"
              :disabled="signingOut"
              @click="openAccountFromDrawer('delete')"
            >
              注销账号
            </button>
            <button
              type="button"
              class="drawer-account-btn"
              :disabled="signingOut"
              @click="handleSignOut"
            >
              退出登录
            </button>
          </div>
        </template>
        <v-btn
          v-else
          block
          variant="flat"
          color="#df9462"
          rounded="lg"
          :elevation="0"
          :loading
          :disabled="loading"
          class="drawer-login-btn"
          @click="openAccountFromDrawer('login')"
        >
          登录 / 注册
        </v-btn>
      </div>
    </template>
  </v-navigation-drawer>
</template>

<style scoped>
.drawer-brand {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 56px;
  padding: 0 16px;
  background: #fffaf1;
}
.drawer-brand :deep(.brand-moelian) {
  width: 96px;
  height: 32px;
}
.drawer-account {
  padding: 14px 12px 16px;
  background: #fffaf1;
}
.drawer-account-user {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.drawer-account-avatar {
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  border-radius: 999px;
  background: #df9462;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
}
.drawer-account-meta {
  min-width: 0;
  flex: 1;
}
.drawer-account-nick {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: #48392f;
}
.drawer-account-id {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: #8b7561;
}
.drawer-account-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.drawer-account-btn {
  padding: 7px 6px;
  border: 1px solid #e7d8c7;
  border-radius: 8px;
  background: #fffcf6;
  color: #5a463d;
  font-size: 12px;
  cursor: pointer;
}
.drawer-account-btn--danger {
  color: #b42318;
  border-color: #f2ccc4;
  background: #fdf2f0;
}
.drawer-login-btn {
  color: #fff;
  text-transform: none;
}
</style>
