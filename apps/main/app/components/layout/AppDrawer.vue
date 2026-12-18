<script setup lang="ts">
import { resolveShelfTabLocation } from '~/lib/shelf/format';
import type { ShelfTab } from '~/lib/shelf/format';
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

const route = useRoute();
const drawer = inject('drawer-state', ref(false));
const authStore = useUserAuthStore();
const { user, loading, signingOut } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const { $tip } = useNuxtApp();

const activeDrawerTab = computed<string | undefined>(() => {
  if (route.path === '/shelf') {
    return route.query.tab === 'history' ? 'history' : 'shelf';
  }
  if (route.path.startsWith('/manga')) return 'manga';
  if (route.path.startsWith('/novel')) return 'novel';
  if (route.path.startsWith('/classify')) return 'classify';
  if (route.path.startsWith('/setting')) return 'setting';
  if (route.path.startsWith('/contact')) return 'contact';
  return undefined;
});

const navigateShelfTab = (tab: ShelfTab) => {
  drawer.value = false;
  void navigateTo(resolveShelfTabLocation(tab));
};

const openAccountFromDrawer = (view: UserAccountDialogView) => {
  drawer.value = false;
  openDialog(view);
};

const handleSignOut = async () => {
  if (signingOut.value) return;
  drawer.value = false;
  try {
    await authStore.logout();
    $tip('已退出登录', { color: 'info' });
  } catch (error: unknown) {
    $tip(resolveOrpcErrorMessage(error, '退出失败，请重试'), { color: 'error' });
  }
};
</script>

<template>
  <v-navigation-drawer v-model="drawer" temporary location="left" color="#fffaf1" :width="210">
    <div class="drawer-brand"><NavBrand /></div>
    <v-divider />
    <v-tabs
      :model-value="activeDrawerTab"
      direction="vertical"
      color="#a8786f"
      slider-color="#a8786f"
      class="my-drawer-tabs"
    >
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
      <template v-if="user">
        <v-tab value="shelf" @click="navigateShelfTab('shelf')">
          <v-icon start icon="mdi-bookshelf" />
          书架
        </v-tab>
        <v-tab value="history" @click="navigateShelfTab('history')">
          <v-icon start icon="mdi-history" />
          历史
        </v-tab>
      </template>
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
              <UserAvatar :src="user.avatarUrl" :size="34" />
            </span>
            <div class="drawer-account-meta">
              <div class="drawer-account-nick" :title="user.nickname">{{ user.nickname }}</div>
            </div>
          </div>
          <div class="drawer-account-actions">
            <button
              type="button"
              class="drawer-account-btn"
              aria-label="更换头像"
              :disabled="signingOut"
              @click="openAccountFromDrawer('avatar')"
            >
              <v-icon icon="mdi-camera-outline" size="15" aria-hidden="true" />
              <span>头像</span>
            </button>
            <button
              type="button"
              class="drawer-account-btn"
              aria-label="修改昵称"
              :disabled="signingOut"
              @click="openAccountFromDrawer('profile')"
            >
              <v-icon icon="mdi-pencil-outline" size="15" aria-hidden="true" />
              <span>昵称</span>
            </button>
            <button
              type="button"
              class="drawer-account-btn"
              aria-label="修改密码"
              :disabled="signingOut"
              @click="openAccountFromDrawer('change')"
            >
              <v-icon icon="mdi-lock-outline" size="15" aria-hidden="true" />
              <span>密码</span>
            </button>
            <button
              type="button"
              class="drawer-account-btn drawer-account-btn--danger"
              aria-label="注销账号"
              :disabled="signingOut"
              @click="openAccountFromDrawer('delete')"
            >
              <v-icon icon="mdi-account-remove-outline" size="15" aria-hidden="true" />
              <span>注销</span>
            </button>
            <button
              type="button"
              class="drawer-account-btn drawer-account-btn--full"
              aria-label="退出登录"
              :disabled="signingOut"
              @click="handleSignOut"
            >
              <v-icon icon="mdi-logout" size="15" aria-hidden="true" />
              <span>退出登录</span>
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
          <v-icon start icon="mdi-account-circle-outline" size="18" />
          登录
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
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  color: #7c4d38;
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
.drawer-account-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.drawer-account-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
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
.drawer-account-btn--full {
  grid-column: 1 / -1;
}
.drawer-login-btn {
  color: #fff;
  text-transform: none;
}
</style>
