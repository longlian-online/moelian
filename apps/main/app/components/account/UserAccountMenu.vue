<script setup lang="ts">
defineProps<{
  compact?: boolean;
  drawer?: boolean;
}>();

const { user, loading, logout } = useUserAuth();
const { openDialog } = useUserAccountDialog();
const { $tip } = useNuxtApp();
const drawerState = inject('drawer-state', ref(false));
const hoverWrap = useTemplateRef<HTMLElement>('hoverWrap');
const menuOpen = ref(false);
const popoverShift = ref(0);
const busy = ref(false);
const avatarInitial = computed(() => user.value?.username.slice(0, 1).toUpperCase() ?? '');
let closeTimer: ReturnType<typeof setTimeout> | undefined;

const updatePopoverShift = () => {
  const rect = hoverWrap.value?.getBoundingClientRect();
  if (!rect) return;
  const overflow = rect.left + rect.width / 2 + 120 - (window.innerWidth - 12);
  popoverShift.value = overflow > 0 ? -Math.ceil(overflow) : 0;
};

const openHoverMenu = () => {
  clearTimeout(closeTimer);
  closeTimer = undefined;
  updatePopoverShift();
  menuOpen.value = true;
};

const scheduleCloseHoverMenu = () => {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    menuOpen.value = false;
  }, 150);
};

const handleHoverFocusOut = (event: FocusEvent) => {
  const next = event.relatedTarget;
  if (next instanceof Node && hoverWrap.value?.contains(next)) return;
  menuOpen.value = false;
};

watch(hoverWrap, (el, _, onCleanup) => {
  if (!el) return;
  el.addEventListener('mouseenter', openHoverMenu);
  el.addEventListener('mouseleave', scheduleCloseHoverMenu);
  el.addEventListener('focusin', openHoverMenu);
  el.addEventListener('focusout', handleHoverFocusOut);
  onCleanup(() => {
    el.removeEventListener('mouseenter', openHoverMenu);
    el.removeEventListener('mouseleave', scheduleCloseHoverMenu);
    el.removeEventListener('focusin', openHoverMenu);
    el.removeEventListener('focusout', handleHoverFocusOut);
  });
});

onBeforeUnmount(() => {
  clearTimeout(closeTimer);
});

const openAccount = (view: 'login' | 'change') => {
  clearTimeout(closeTimer);
  menuOpen.value = false;
  drawerState.value = false;
  openDialog(view);
};

const signOut = async () => {
  if (busy.value) return;
  busy.value = true;
  try {
    await logout();
    clearTimeout(closeTimer);
    menuOpen.value = false;
    drawerState.value = false;
    $tip('已退出登录', { color: 'success' });
  } catch (error: unknown) {
    $tip(userErrorMessage(error), { color: 'error' });
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <div v-if="drawer" class="drawer-account-menu">
    <div v-if="user" class="drawer-account-signed">
      <div class="drawer-account-row drawer-account-user" :title="user.username">
        <span class="drawer-account-avatar" aria-hidden="true">{{ avatarInitial }}</span>
        <span class="drawer-account-name">{{ user.username }}</span>
      </div>
      <button
        type="button"
        class="drawer-account-row drawer-account-btn"
        :disabled="busy"
        @click="openAccount('change')"
      >
        <span class="drawer-account-slot" aria-hidden="true">
          <v-icon icon="mdi-lock-outline" size="20" />
        </span>
        <span>修改密码</span>
      </button>
      <button
        type="button"
        class="drawer-account-row drawer-account-btn"
        :disabled="busy"
        @click="signOut"
      >
        <span class="drawer-account-slot" aria-hidden="true">
          <v-icon icon="mdi-logout" size="20" />
        </span>
        <span>退出登录</span>
      </button>
    </div>
    <button
      v-else
      type="button"
      class="drawer-account-row drawer-account-btn drawer-account-login"
      :disabled="loading"
      @click="openAccount('login')"
    >
      <span class="drawer-account-slot" aria-hidden="true">
        <v-icon icon="mdi-login" size="20" />
      </span>
      <span>登录</span>
    </button>
  </div>
  <div v-else class="user-account-menu">
    <div
      v-if="user && !compact"
      ref="hoverWrap"
      class="account-hover-wrap"
      :class="{ 'account-hover-wrap--open': menuOpen }"
      :style="{ '--popover-shift': `${popoverShift}px` }"
    >
      <button
        type="button"
        class="account-hover-avatar"
        :aria-expanded="menuOpen"
        :aria-label="'用户菜单：' + user.username"
        @click="menuOpen ? (menuOpen = false) : openHoverMenu()"
        @keydown.esc="menuOpen = false"
      >
        {{ avatarInitial }}
      </button>
      <div class="account-hover-panel">
        <div class="account-popover account-popover--desktop">
          <div class="account-popover-head">
            <div class="account-popover-name" :title="user.username">{{ user.username }}</div>
          </div>
          <div class="account-popover-actions">
            <button
              type="button"
              class="account-popover-item"
              :disabled="busy"
              @click="openAccount('change')"
              @keydown.esc="menuOpen = false"
            >
              <v-icon icon="mdi-lock-outline" size="18" class="account-popover-icon" />
              <span class="account-popover-label">修改密码</span>
              <v-icon icon="mdi-chevron-right" size="18" class="account-popover-arrow" />
            </button>
          </div>
          <div class="account-popover-divider" />
          <div class="account-popover-actions">
            <button
              type="button"
              class="account-popover-item"
              :disabled="busy"
              @click="signOut"
              @keydown.esc="menuOpen = false"
            >
              <v-icon icon="mdi-logout" size="18" class="account-popover-icon" />
              <span class="account-popover-label">退出登录</span>
            </button>
          </div>
        </div>
      </div>
    </div>
    <v-menu v-else-if="user" v-model="menuOpen" :offset="10" location="bottom end">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          icon
          variant="flat"
          :loading="busy"
          :aria-label="'用户菜单：' + user.username"
          class="user-account-avatar user-account-avatar--signed"
        >
          {{ avatarInitial }}
        </v-btn>
      </template>
      <div class="account-popover account-popover--compact">
        <div class="account-popover-head">
          <div class="account-popover-avatar" aria-hidden="true">{{ avatarInitial }}</div>
          <div class="account-popover-name" :title="user.username">{{ user.username }}</div>
        </div>
        <div class="account-popover-actions">
          <button
            type="button"
            class="account-popover-item"
            :disabled="busy"
            @click="openAccount('change')"
          >
            <v-icon icon="mdi-lock-outline" size="18" class="account-popover-icon" />
            <span class="account-popover-label">修改密码</span>
            <v-icon icon="mdi-chevron-right" size="18" class="account-popover-arrow" />
          </button>
        </div>
        <div class="account-popover-divider" />
        <div class="account-popover-actions">
          <button type="button" class="account-popover-item" :disabled="busy" @click="signOut">
            <v-icon icon="mdi-logout" size="18" class="account-popover-icon" />
            <span class="account-popover-label">退出登录</span>
          </button>
        </div>
      </div>
    </v-menu>
    <v-btn
      v-else-if="compact"
      icon
      variant="flat"
      :loading
      aria-label="登录"
      class="user-account-avatar"
      @click="openAccount('login')"
    >
      登录
    </v-btn>
    <v-btn
      v-else
      variant="text"
      color="#996866"
      :loading
      class="user-account-button"
      @click="openAccount('login')"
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
.user-account-avatar {
  width: 34px;
  height: 34px;
  min-width: 34px;
  border-radius: 999px;
  background: #f5ebe0 !important;
  border: 1px solid #e4d2bf;
  color: #996866 !important;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
}
.user-account-avatar--signed {
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1) !important;
  border-color: #dfb99a;
  color: #7c4d38 !important;
  font-size: 13px;
  font-weight: 600;
}
.account-hover-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
}
.account-hover-avatar {
  position: relative;
  z-index: 2;
  width: 38px;
  height: 38px;
  border-radius: 999px;
  border: 2px solid #fff;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  box-shadow: 0 2px 6px rgb(140 90 68 / 14%);
  color: #7c4d38;
  font-size: 15px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transform: translate3d(0, 0, 0) scale(1);
  transform-origin: center center;
  will-change: transform;
  transition:
    transform 360ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 360ms cubic-bezier(0.22, 1, 0.36, 1);
}
.account-hover-avatar:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: 2px;
}
.account-hover-wrap--open .account-hover-avatar {
  transform: translate3d(var(--popover-shift, 0px), 24px, 0) scale(1.75);
  box-shadow: 0 6px 18px rgb(140 90 68 / 22%);
}
.account-hover-panel {
  position: absolute;
  top: 100%;
  left: 50%;
  z-index: 1;
  padding-top: 10px;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translate3d(calc(-50% + var(--popover-shift, 0px)), -10px, 0) scale(0.95);
  transform-origin: top center;
  transition:
    opacity 220ms ease,
    transform 240ms ease,
    visibility 220ms;
}
.account-hover-wrap--open .account-hover-panel {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate3d(calc(-50% + var(--popover-shift, 0px)), 0, 0) scale(1);
  transition:
    opacity 300ms cubic-bezier(0.22, 1, 0.36, 1) 60ms,
    transform 320ms cubic-bezier(0.22, 1, 0.36, 1) 60ms,
    visibility 0ms;
}
.account-popover {
  width: 240px;
  padding: 18px 14px 12px;
  border-radius: 16px;
  background: #fffcf6;
  border: 1px solid #e7d8c7;
  box-shadow: 0 12px 32px rgb(106 77 51 / 12%);
  color: #48392f;
}
.account-popover--desktop {
  padding-top: 44px;
}
.account-popover-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 0 8px 14px;
}
.account-popover-avatar {
  width: 52px;
  height: 52px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  border: 2px solid #fff;
  box-shadow: 0 4px 12px rgb(140 90 68 / 15%);
  color: #7c4d38;
  font-size: 20px;
  font-weight: 600;
}
.account-popover-name {
  max-width: 100%;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  color: #48392f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-popover-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.account-popover-item {
  width: 100%;
  min-height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #5c493d;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  transition: background-color 150ms;
}
.account-popover-item:hover:not(:disabled) {
  background: #f5ece1;
  color: #48392f;
}
.account-popover-item:disabled {
  opacity: 0.5;
  cursor: default;
}
.account-popover-item:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: -2px;
}
.account-popover-icon {
  color: #8b7561;
}
.account-popover-label {
  flex: 1;
  text-align: left;
}
.account-popover-arrow {
  color: #b49a83;
}
.account-popover-divider {
  height: 1px;
  margin: 8px 6px;
  background: #efe4d6;
}
.drawer-account-menu {
  width: 100%;
}
.drawer-account-signed {
  display: flex;
  flex-direction: column;
}
.drawer-account-row {
  width: 100%;
  min-height: 44px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}
.drawer-account-user {
  color: #48392f;
  font-weight: 600;
}
.drawer-account-avatar {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  border: 1px solid #dfb99a;
  color: #7c4d38;
  font-size: 12px;
  font-weight: 600;
}
.drawer-account-slot {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.drawer-account-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drawer-account-btn {
  border: 0;
  background: transparent;
  color: #88705e;
  cursor: pointer;
  transition: background-color 150ms;
}
.drawer-account-btn:hover:not(:disabled) {
  background: #f5ece1;
}
.drawer-account-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.drawer-account-btn:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: -2px;
}
.drawer-account-login {
  color: #996866;
}
</style>
