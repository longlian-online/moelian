<script setup lang="ts">
import type { UserAccountDialogView } from '~/composables/useUserAccountDialog';

const props = defineProps<{ compact?: boolean }>();
const menuOpen = defineModel<boolean>('menuOpen', { default: false });

const { user, loading, logout } = useUserAuth();
const { openDialog } = useUserAccountDialog();
const { $tip } = useNuxtApp();

const signingOut = ref(false);
const triggerRef = useTemplateRef<{ $el?: HTMLElement } | HTMLElement>('triggerRef');

const avatarInitial = computed(() => (user.value ? getAccountAvatarInitial(user.value) : ''));

const resolveTriggerElement = (): HTMLElement | null => {
  const refVal = triggerRef.value;
  if (!refVal) return null;
  if (refVal instanceof HTMLElement) return refVal;
  return refVal.$el instanceof HTMLElement ? refVal.$el : null;
};

watch([() => props.compact, () => user.value?.id], () => {
  menuOpen.value = false;
});

const openAccountView = (nextView: UserAccountDialogView) => {
  const triggerEl = resolveTriggerElement();
  menuOpen.value = false;
  openDialog(nextView, triggerEl);
};

const closeAndRestoreFocus = () => {
  menuOpen.value = false;
  void nextTick(() => {
    resolveTriggerElement()?.focus();
  });
};

const handleSignOut = async () => {
  if (signingOut.value) return;
  signingOut.value = true;
  menuOpen.value = false;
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
  <div class="user-account-menu">
    <v-menu
      v-if="user"
      v-model="menuOpen"
      location="bottom end"
      :offset="10"
      theme="light"
      :close-on-content-click="false"
    >
      <template #activator="{ props: activatorProps }">
        <button
          ref="triggerRef"
          v-bind="activatorProps"
          type="button"
          class="user-account-trigger"
          :class="{ 'user-account-trigger--compact': compact }"
          :disabled="signingOut"
          :aria-label="`账号菜单：${user.nickname}`"
          :aria-expanded="menuOpen"
        >
          <span class="user-account-avatar" aria-hidden="true">{{ avatarInitial }}</span>
          <span v-if="!compact" class="user-account-name" :title="user.nickname">
            {{ user.nickname }}
          </span>
          <v-icon
            v-if="!compact"
            icon="mdi-chevron-down"
            size="16"
            class="user-account-caret"
            :class="{ 'user-account-caret--open': menuOpen }"
            aria-hidden="true"
          />
        </button>
      </template>

      <v-sheet
        class="account-popover"
        theme="light"
        rounded="xl"
        :elevation="0"
        @keydown.esc.stop.prevent="closeAndRestoreFocus"
      >
        <div class="account-popover-head">
          <div class="account-popover-avatar" aria-hidden="true">{{ avatarInitial }}</div>
          <div class="account-popover-identity">
            <div class="account-popover-name" :title="user.nickname">{{ user.nickname }}</div>
            <div class="account-popover-username" :title="`@${user.username}`">
              @{{ user.username }}
            </div>
          </div>
        </div>

        <div class="account-popover-actions">
          <button
            type="button"
            class="account-popover-item"
            :disabled="signingOut"
            @click="openAccountView('profile')"
          >
            <v-icon icon="mdi-pencil-outline" size="18" class="account-popover-icon" />
            <span class="account-popover-label">修改昵称</span>
            <v-icon icon="mdi-chevron-right" size="18" class="account-popover-arrow" />
          </button>
          <button
            type="button"
            class="account-popover-item"
            :disabled="signingOut"
            @click="openAccountView('change')"
          >
            <v-icon icon="mdi-lock-outline" size="18" class="account-popover-icon" />
            <span class="account-popover-label">修改密码</span>
            <v-icon icon="mdi-chevron-right" size="18" class="account-popover-arrow" />
          </button>
          <button
            type="button"
            class="account-popover-item account-popover-item--danger"
            :disabled="signingOut"
            @click="openAccountView('delete')"
          >
            <v-icon icon="mdi-account-remove-outline" size="18" class="account-popover-icon" />
            <span class="account-popover-label">注销账号</span>
            <v-icon icon="mdi-chevron-right" size="18" class="account-popover-arrow" />
          </button>
        </div>

        <div class="account-popover-divider" />

        <div class="account-popover-actions">
          <button
            type="button"
            class="account-popover-item"
            :disabled="signingOut"
            @click="handleSignOut"
          >
            <v-icon icon="mdi-logout" size="18" class="account-popover-icon" />
            <span class="account-popover-label">退出登录</span>
          </button>
        </div>
      </v-sheet>
    </v-menu>

    <v-btn
      v-else-if="compact"
      ref="triggerRef"
      variant="flat"
      rounded="pill"
      size="small"
      :loading
      :disabled="loading"
      class="user-login-pill"
      @click="openAccountView('login')"
    >
      登录
    </v-btn>

    <v-btn
      v-else
      ref="triggerRef"
      variant="text"
      color="#996866"
      :loading
      :disabled="loading"
      class="user-login-button"
      @click="openAccountView('login')"
    >
      登录
    </v-btn>
  </div>
</template>

<style scoped>
.user-account-menu {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}
.user-login-button {
  min-height: 40px;
  text-transform: none;
  font-weight: 500;
}
.user-login-pill {
  min-height: 36px;
  min-width: 56px;
  padding-inline: 12px;
  background: #f5ebe0;
  border: 1px solid #e4d2bf;
  color: #8c5c52;
  font-size: 13px;
  font-weight: 500;
  text-transform: none;
}
.user-account-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  max-width: 176px;
  padding: 3px 10px 3px 4px;
  border-radius: 999px;
  border: 1px solid #e7d8c7;
  background: #f9f2e7;
  color: #5a463d;
  cursor: pointer;
  transition:
    background-color 150ms,
    border-color 150ms;
}
.user-account-trigger:hover:not(:disabled) {
  background: #f3e6d6;
  border-color: #d9c2aa;
}
.user-account-trigger:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}
.user-account-trigger--compact {
  width: 38px;
  height: 38px;
  padding: 0;
  justify-content: center;
}
.user-account-avatar {
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  border-radius: 999px;
  background: #df9462;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
}
.user-account-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}
.user-account-caret {
  flex-shrink: 0;
  color: #8b7561;
  transition: transform 150ms;
}
.user-account-caret--open {
  transform: rotate(180deg);
}
.account-popover {
  width: 232px;
  padding: 12px;
  background: #fffcf6;
  border: 1px solid #e7d8c7;
  box-shadow: 0 12px 28px rgb(106 77 51 / 12%);
  color: #48392f;
}
.account-popover-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 6px 12px;
}
.account-popover-avatar {
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  border-radius: 999px;
  background: #df9462;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  font-weight: 600;
}
.account-popover-identity {
  min-width: 0;
  flex: 1;
}
.account-popover-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: #48392f;
}
.account-popover-username {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: #8b7561;
}
.account-popover-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.account-popover-divider {
  height: 1px;
  margin: 8px 4px;
  background: #efe4d6;
}
.account-popover-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #5a463d;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms;
}
.account-popover-item:hover:not(:disabled) {
  background: #f5ece1;
}
.account-popover-item:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: -2px;
}
.account-popover-item--danger {
  color: #b42318;
}
.account-popover-item--danger:hover:not(:disabled) {
  background: #fdf2f0;
}
.account-popover-icon {
  flex-shrink: 0;
}
.account-popover-label {
  flex: 1;
}
.account-popover-arrow {
  flex-shrink: 0;
  color: #b49a83;
}
@media (prefers-reduced-motion: reduce) {
  .user-account-trigger,
  .user-account-caret,
  .account-popover-item {
    transition: none;
  }
}
</style>
