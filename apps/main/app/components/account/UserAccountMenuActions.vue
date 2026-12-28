<script setup lang="ts">
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

interface AccountMenuLinkItem {
  to: string;
  label: string;
  icon: string;
  active?: boolean;
}

defineProps<{
  disabled?: boolean;
  topLinks?: ReadonlyArray<AccountMenuLinkItem>;
}>();

const emit = defineEmits<{
  navigateLink: [];
  navigateShelf: [tab?: 'history'];
  openView: [view: UserAccountDialogView];
  signOut: [];
}>();
const route = useRoute();
const auth = useUserAuthStore();
</script>

<template>
  <nav v-if="topLinks?.length" class="account-popover-actions" aria-label="功能入口">
    <NuxtLink
      v-for="item in topLinks"
      :key="item.to"
      :to="item.to"
      class="account-popover-item"
      :aria-current="item.active ? 'page' : undefined"
      @click="emit('navigateLink')"
    >
      <VIcon :icon="item.icon" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">{{ item.label }}</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </NuxtLink>
  </nav>
  <div v-else class="account-popover-actions">
    <button type="button" class="account-popover-item" :disabled @click="emit('navigateShelf')">
      <VIcon icon="mdi:bookshelf" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">我的书架</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="account-popover-item"
      :disabled
      @click="emit('navigateShelf', 'history')"
    >
      <VIcon icon="mdi:history" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">阅读历史</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
  </div>

  <NuxtLink
    v-if="auth.user?.canSubmit"
    class="account-popover-item"
    to="/submissions/mine"
    :aria-current="route.path === '/submissions/mine' ? 'page' : undefined"
    @click="emit('navigateLink')"
  >
    <VIcon
      icon="mdi:file-document-edit-outline"
      size="18"
      class="account-popover-icon"
      aria-hidden="true"
    />
    <span class="account-popover-label">投稿中心</span>
    <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
  </NuxtLink>
  <div class="account-popover-divider" />

  <div class="account-popover-actions">
    <button
      type="button"
      class="account-popover-item"
      :disabled
      @click="emit('openView', 'avatar')"
    >
      <VIcon icon="mdi:camera-outline" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">更换头像</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="account-popover-item"
      :disabled
      @click="emit('openView', 'profile')"
    >
      <VIcon icon="mdi:pencil-outline" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">修改昵称</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="account-popover-item"
      :disabled
      @click="emit('openView', 'change')"
    >
      <VIcon icon="mdi:lock-outline" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">修改密码</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="account-popover-item account-popover-item--danger"
      :disabled
      @click="emit('openView', 'delete')"
    >
      <VIcon
        icon="mdi:account-remove-outline"
        size="18"
        class="account-popover-icon"
        aria-hidden="true"
      />
      <span class="account-popover-label">注销账号</span>
      <VIcon icon="mdi:chevron-right" size="18" class="account-popover-arrow" aria-hidden="true" />
    </button>
  </div>

  <div class="account-popover-divider" />

  <div class="account-popover-actions">
    <button type="button" class="account-popover-item" :disabled @click="emit('signOut')">
      <VIcon icon="mdi:logout" size="18" class="account-popover-icon" aria-hidden="true" />
      <span class="account-popover-label">退出登录</span>
    </button>
  </div>
</template>

<style scoped>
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
  text-decoration: none;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  transition:
    background-color 150ms,
    color 150ms;
}
.account-popover-item:hover:not(:disabled) {
  background: #f5ece1;
  color: #48392f;
}
.account-popover-item[aria-current='page'] {
  background: #f5e7e2;
  color: var(--site-navigation-orange);
  font-weight: 600;
}
.account-popover-item[aria-current='page'] .account-popover-icon,
.account-popover-item[aria-current='page'] .account-popover-arrow {
  color: var(--site-navigation-orange);
}
.account-popover-item:disabled {
  opacity: 0.5;
  cursor: default;
}
.account-popover-item:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: -2px;
}
.account-popover-item--danger {
  color: #b42318;
}
.account-popover-item--danger:hover:not(:disabled) {
  background: #fdf2f0;
  color: #9c1f15;
}
.account-popover-icon {
  color: #8b7561;
}
.account-popover-item--danger .account-popover-icon {
  color: #b42318;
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
@media (prefers-reduced-motion: reduce) {
  .account-popover-item {
    transition: none;
  }
}
</style>
