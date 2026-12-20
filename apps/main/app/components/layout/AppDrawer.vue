<script setup lang="ts">
import { getDocumentScrollLockController } from '~/lib/scroll-lock';
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

const DRAWER_LINKS = [
  { to: '/shelf?tab=history', label: '阅读历史', icon: 'mdi:history' },
  { to: '/setting', label: '设置', icon: 'mdi:cog-outline' },
  { to: '/contact', label: '反馈', icon: 'mdi:message-text-outline' },
] as const;

const route = useRoute();
const { drawer } = useAppDrawer();
const authStore = useUserAuthStore();
const { user, signingOut } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const showTip = useTip();

const drawerLinks = computed(() =>
  DRAWER_LINKS.map((item) => ({
    to: item.to,
    label: item.label,
    icon: item.icon,
    active: isSiteSectionActive(route.path, item.to, { queryTab: route.query.tab }),
  })),
);

watch(user, (next) => {
  if (!next) drawer.value = false;
});

if (import.meta.client) {
  let releaseDrawerLock: (() => void) | null = null;
  const unlockDrawer = () => {
    releaseDrawerLock?.();
    releaseDrawerLock = null;
  };
  watch(
    drawer,
    (open) => {
      if (open) {
        releaseDrawerLock ??= getDocumentScrollLockController().acquire({ hasScrim: true });
      } else {
        unlockDrawer();
      }
    },
    { immediate: true },
  );
  onScopeDispose(unlockDrawer);
}

const openAccountFromDrawer = (view: UserAccountDialogView) => {
  drawer.value = false;
  openDialog(view);
};

const handleSignOut = async () => {
  if (signingOut.value) return;
  drawer.value = false;
  try {
    await authStore.logout();
    showTip('已退出登录', { color: 'info' });
  } catch (error: unknown) {
    showTip(resolveOrpcErrorMessage(error, '退出失败，请重试'), { color: 'error' });
  }
};
</script>

<template>
  <VNavigationDrawer v-model="drawer" temporary location="left" color="#fffaf1" :width="252">
    <div v-if="user" class="drawer-body">
      <header class="drawer-profile">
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

      <div class="drawer-content">
        <UserAccountMenuActions
          :top-links="drawerLinks"
          :disabled="signingOut"
          @navigate-link="drawer = false"
          @open-view="openAccountFromDrawer"
          @sign-out="handleSignOut"
        />
      </div>
    </div>
    <EmptyState
      v-else
      class="drawer-guest"
      title="请先登录"
      description="登录后管理账号与阅读历史"
      action-label="立即登录"
      @action="openAccountFromDrawer('login')"
    />
  </VNavigationDrawer>
</template>

<style scoped>
.drawer-body {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background: #fffaf1;
}
.drawer-guest {
  min-height: 100%;
  height: 100%;
  padding: 24px 20px;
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
.drawer-content {
  padding: 10px 10px calc(14px + env(safe-area-inset-bottom, 0px));
}
</style>
