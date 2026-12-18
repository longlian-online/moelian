<script setup lang="ts">
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

interface DrawerLinkItem {
  to: string;
  label: string;
  icon: string;
  requiresAuth?: boolean;
}

const DRAWER_LINKS: ReadonlyArray<DrawerLinkItem> = [
  { to: '/shelf?tab=history', label: '阅读历史', icon: 'mdi-history', requiresAuth: true },
  { to: '/setting', label: '设置', icon: 'mdi-cog-outline' },
  { to: '/contact', label: '反馈', icon: 'mdi-message-text-outline' },
];

const route = useRoute();
const drawer = inject('drawer-state', ref(false));
const authStore = useUserAuthStore();
const { user, loading, signingOut } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const { $tip } = useNuxtApp();

const visibleLinks = computed(() =>
  DRAWER_LINKS.filter((item) => !item.requiresAuth || Boolean(user.value)),
);

const isLinkActive = (to: string) => isSiteSectionActive(route.path, to, route.query.tab ?? null);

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
  <v-navigation-drawer v-model="drawer" temporary location="left" color="#fffaf1" :width="252">
    <div class="drawer-body">
      <header v-if="user" class="drawer-profile">
        <button
          type="button"
          class="drawer-profile-avatar-btn"
          aria-label="更换头像"
          :disabled="signingOut"
          @click="openAccountFromDrawer('avatar')"
        >
          <UserAvatar :src="user.avatarUrl" :size="48" />
        </button>
        <div class="drawer-profile-meta">
          <div class="drawer-profile-nick" :title="user.nickname">{{ user.nickname }}</div>
        </div>
      </header>
      <div v-else class="drawer-brand"><NavBrand /></div>

      <div class="drawer-content">
        <nav class="drawer-group" aria-label="功能入口">
          <NuxtLink
            v-for="item in visibleLinks"
            :key="item.to"
            :to="item.to"
            class="drawer-menu-item"
            :aria-current="isLinkActive(item.to) ? 'page' : undefined"
            @click="drawer = false"
          >
            <v-icon :icon="item.icon" size="18" class="drawer-menu-icon" aria-hidden="true" />
            <span class="drawer-menu-label">{{ item.label }}</span>
            <v-icon
              icon="mdi-chevron-right"
              size="18"
              class="drawer-menu-arrow"
              aria-hidden="true"
            />
          </NuxtLink>
        </nav>

        <template v-if="user">
          <div class="drawer-divider" />
          <UserAccountMenuActions
            hide-shelf-links
            hide-sign-out
            :disabled="signingOut"
            @open-view="openAccountFromDrawer"
          />
        </template>
      </div>

      <footer class="drawer-footer">
        <div class="drawer-divider drawer-divider--footer" />
        <button
          v-if="user"
          type="button"
          class="drawer-menu-item drawer-menu-item--signout"
          :disabled="signingOut"
          @click="handleSignOut"
        >
          <v-icon icon="mdi-logout" size="18" class="drawer-menu-icon" aria-hidden="true" />
          <span class="drawer-menu-label">退出登录</span>
        </button>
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
      </footer>
    </div>
  </v-navigation-drawer>
</template>

<style scoped>
.drawer-body {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background: #fffaf1;
}
.drawer-profile {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: calc(20px + env(safe-area-inset-top, 0px)) 16px 18px;
  background: linear-gradient(180deg, #faf0e0 0%, #fffaf1 100%);
  border-bottom: 1px solid #efe4d6;
}
.drawer-profile-avatar-btn {
  flex: 0 0 52px;
  width: 52px;
  height: 52px;
  padding: 0;
  border: 2px solid #ffffff;
  border-radius: 999px;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  box-shadow: 0 3px 10px rgb(140 90 68 / 14%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.drawer-profile-avatar-btn:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: 2px;
}
.drawer-profile-meta {
  min-width: 0;
  flex: 1;
}
.drawer-profile-nick {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
  color: #48392f;
}
.drawer-brand {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 56px;
  padding: 0 16px;
  border-bottom: 1px solid #efe4d6;
  background: #fffaf1;
}
.drawer-brand :deep(.brand-moelian) {
  width: 96px;
  height: 32px;
}
.drawer-content {
  padding: 10px 10px 12px;
}
.drawer-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.drawer-menu-item {
  width: 100%;
  min-height: 42px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #5c493d;
  font-size: 14px;
  text-decoration: none;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  transition:
    background-color 150ms,
    color 150ms;
}
.drawer-menu-item:hover:not(:disabled) {
  background: #f5ece1;
  color: #48392f;
}
.drawer-menu-item[aria-current='page'] {
  background: #f5e7e2;
  color: var(--site-navigation-orange);
  font-weight: 600;
}
.drawer-menu-item[aria-current='page'] .drawer-menu-icon,
.drawer-menu-item[aria-current='page'] .drawer-menu-arrow {
  color: var(--site-navigation-orange);
}
.drawer-menu-item:disabled {
  opacity: 0.5;
  cursor: default;
}
.drawer-menu-item:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: -2px;
}
.drawer-menu-icon {
  color: #8b7561;
}
.drawer-menu-label {
  flex: 1;
  text-align: left;
}
.drawer-menu-arrow {
  color: #b49a83;
}
.drawer-divider {
  height: 1px;
  margin: 8px 6px;
  background: #efe4d6;
}
.drawer-footer {
  margin-top: auto;
  padding: 0 10px calc(12px + env(safe-area-inset-bottom, 0px));
}
.drawer-divider--footer {
  margin: 0 6px 8px;
}
.drawer-login-btn {
  color: #fff;
  text-transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .drawer-menu-item {
    transition: none;
  }
}
</style>
