<script setup lang="ts">
import type { ShelfTab } from '~/lib/shelf/format';
import { resolveShelfTabLocation } from '~/lib/shelf/format';
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

const menuOpen = defineModel<boolean>('menuOpen', { default: false });

const POPOVER_WIDTH_PX = 240;
const VIEWPORT_EDGE_MARGIN_PX = 12;
const HOVER_CLOSE_DELAY_MS = 150;
const authStore = useUserAuthStore();
const { user, loading, signingOut } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const tip = useTip();

const triggerRef = useTemplateRef<{ $el?: HTMLElement } | HTMLElement>('triggerRef');
const hoverWrap = useTemplateRef<HTMLElement>('hoverWrap');
const popoverShift = ref(0);
const settingsOpen = ref(false);
const settingsMounted = ref(false);
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let settingsReturnFocusEl: HTMLElement | null = null;

const clearCloseTimer = () => {
  clearTimeout(closeTimer);
  closeTimer = undefined;
};

const resolveTriggerElement = (): HTMLElement | null => {
  const refVal = triggerRef.value;
  if (!refVal) return null;
  if (refVal instanceof HTMLElement) return refVal;
  return refVal.$el instanceof HTMLElement ? refVal.$el : null;
};

const updatePopoverShift = () => {
  const rect = hoverWrap.value?.getBoundingClientRect();
  if (!rect) return;
  const halfWidth = POPOVER_WIDTH_PX / 2;
  const viewportWidth = getLayoutViewportWidth();
  const overflow =
    rect.left + rect.width / 2 + halfWidth - (viewportWidth - VIEWPORT_EDGE_MARGIN_PX);
  popoverShift.value = overflow > 0 ? -Math.ceil(overflow) : 0;
};

const supportsHoverPointer = (): boolean =>
  import.meta.client && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

const openHoverMenu = () => {
  if (signingOut.value) return;
  clearCloseTimer();
  updatePopoverShift();
  menuOpen.value = true;
};

const handleHoverMouseEnter = () => {
  if (!supportsHoverPointer()) return;
  openHoverMenu();
};

const toggleHoverMenu = () => {
  if (signingOut.value) return;
  clearCloseTimer();
  if (menuOpen.value) {
    menuOpen.value = false;
    return;
  }
  updatePopoverShift();
  menuOpen.value = true;
};

const scheduleCloseHoverMenu = () => {
  clearCloseTimer();
  closeTimer = setTimeout(() => {
    menuOpen.value = false;
  }, HOVER_CLOSE_DELAY_MS);
};

const handleHoverMouseLeave = () => {
  if (!supportsHoverPointer()) return;
  scheduleCloseHoverMenu();
};

const handleHoverFocusOut = (event: FocusEvent) => {
  const next = event.relatedTarget;
  if (next instanceof Node && hoverWrap.value?.contains(next)) return;
  clearCloseTimer();
  menuOpen.value = false;
};

const navigateToShelf = (tab?: ShelfTab) => {
  clearCloseTimer();
  menuOpen.value = false;
  void navigateTo(resolveShelfTabLocation(tab ?? 'shelf'));
};

const openSettingsDialog = () => {
  clearCloseTimer();
  settingsReturnFocusEl = resolveTriggerElement();
  menuOpen.value = false;
  settingsMounted.value = true;
  settingsOpen.value = true;
};

const handleSettingsAfterLeave = () => {
  settingsMounted.value = false;
  if (settingsReturnFocusEl?.isConnected) {
    settingsReturnFocusEl.focus();
  }
  settingsReturnFocusEl = null;
};

const closeAndRestoreFocus = () => {
  clearCloseTimer();
  menuOpen.value = false;
  void nextTick(() => {
    resolveTriggerElement()?.focus();
  });
};

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (event.target instanceof Node && hoverWrap.value?.contains(event.target)) return;
  clearCloseTimer();
  menuOpen.value = false;
};

const handleDocumentKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  event.preventDefault();
  closeAndRestoreFocus();
};

watch(hoverWrap, (el) => {
  if (!el || !import.meta.client) return;
  updatePopoverShift();
  window.addEventListener('resize', updatePopoverShift, { passive: true });
  el.addEventListener('mouseenter', handleHoverMouseEnter);
  el.addEventListener('mouseleave', handleHoverMouseLeave);
  el.addEventListener('focusout', handleHoverFocusOut);
  onWatcherCleanup(() => {
    window.removeEventListener('resize', updatePopoverShift);
    el.removeEventListener('mouseenter', handleHoverMouseEnter);
    el.removeEventListener('mouseleave', handleHoverMouseLeave);
    el.removeEventListener('focusout', handleHoverFocusOut);
  });
});

watch(
  () => menuOpen.value && Boolean(user.value),
  (active) => {
    if (!active || !import.meta.client) return;
    document.addEventListener('pointerdown', handleDocumentPointerDown);
    document.addEventListener('keydown', handleDocumentKeyDown);
    onWatcherCleanup(() => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    });
  },
);

onBeforeUnmount(clearCloseTimer);

watch([() => user.value?.id, signingOut], () => {
  clearCloseTimer();
  menuOpen.value = false;
});

const openAccountView = (nextView: UserAccountDialogView) => {
  clearCloseTimer();
  const triggerEl = resolveTriggerElement();
  menuOpen.value = false;
  openDialog(nextView, triggerEl);
};

const handleSignOut = async () => {
  if (signingOut.value) return;
  clearCloseTimer();
  menuOpen.value = false;
  try {
    await authStore.logout();
    tip.info('已退出登录');
  } catch (error: unknown) {
    tip.error(resolveOrpcErrorMessage(error, '退出失败，请重试'));
  }
};
</script>

<template>
  <div class="user-account-menu">
    <div
      v-if="user"
      ref="hoverWrap"
      class="account-hover-wrap"
      :class="{ 'account-hover-wrap--open': menuOpen }"
      :style="{
        '--popover-width': `${POPOVER_WIDTH_PX}px`,
        '--popover-shift': `${popoverShift}px`,
      }"
    >
      <button
        ref="triggerRef"
        type="button"
        class="account-hover-avatar"
        :disabled="signingOut"
        :aria-expanded="menuOpen"
        :aria-label="`账号菜单：${user.nickname}`"
        @click="toggleHoverMenu"
      >
        <UserAvatar :src="user.avatarUrl" :size="34" />
      </button>

      <div class="account-hover-panel">
        <div class="account-popover account-popover--desktop">
          <div class="account-popover-head">
            <div class="account-popover-name" :title="user.nickname">{{ user.nickname }}</div>
          </div>

          <UserAccountMenuActions
            :disabled="signingOut"
            @navigate-shelf="navigateToShelf"
            @open-setting="openSettingsDialog"
            @open-view="openAccountView"
            @sign-out="handleSignOut"
          />
        </div>
      </div>
    </div>

    <VBtn
      v-else
      ref="triggerRef"
      variant="text"
      :loading
      :disabled="loading"
      aria-label="登录"
      title="登录"
      class="user-login-text"
      @click="openAccountView('login')"
    >
      登录
    </VBtn>

    <VDialog
      v-model="settingsOpen"
      max-width="600"
      content-class="reader-settings-dialog"
      aria-label="设置"
      @after-leave="handleSettingsAfterLeave"
    >
      <LazyReaderSettings v-if="settingsMounted" closable @close="settingsOpen = false" />
    </VDialog>
  </div>
</template>

<style scoped>
.user-account-menu {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}
.user-login-text {
  height: 36px;
  min-width: auto;
  padding: 0 12px;
  border-radius: 7px;
  color: #88705e;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
  transition:
    background-color 150ms,
    color 150ms;
}
.user-login-text:hover:not(:disabled) {
  background: #f5ece1;
  color: #654a3a;
}
.account-hover-wrap {
  position: relative;
  z-index: 20;
  display: inline-flex;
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
  transition: transform 380ms cubic-bezier(0.22, 1, 0.36, 1);
}
.account-hover-wrap:hover .account-hover-avatar,
.account-hover-wrap--open .account-hover-avatar {
  will-change: transform;
}
.account-hover-avatar:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: 2px;
}
.account-hover-wrap--open .account-hover-avatar {
  transform: translate3d(0, 24px, 0) scale(1.75);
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
    opacity 260ms ease,
    transform 280ms ease,
    visibility 260ms;
}
.account-hover-wrap--open .account-hover-panel {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translate3d(calc(-50% + var(--popover-shift, 0px)), 0, 0) scale(1);
  transition:
    opacity 340ms cubic-bezier(0.22, 1, 0.36, 1) 60ms,
    transform 360ms cubic-bezier(0.22, 1, 0.36, 1) 60ms,
    visibility 0ms;
}
.account-popover {
  width: var(--popover-width, 240px);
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
@media (prefers-reduced-motion: reduce) {
  .user-login-text,
  .account-hover-avatar,
  .account-hover-panel,
  .account-hover-wrap--open .account-hover-panel {
    transition: none;
  }
}
</style>
