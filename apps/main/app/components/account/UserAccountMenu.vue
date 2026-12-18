<script setup lang="ts">
import { resolveShelfTabLocation } from '~/lib/shelf/format';
import type { ShelfTab } from '~/lib/shelf/format';
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

const props = defineProps<{ compact?: boolean }>();
const menuOpen = defineModel<boolean>('menuOpen', { default: false });

const POPOVER_WIDTH_PX = 240;
const VIEWPORT_EDGE_MARGIN_PX = 12;
const HOVER_CLOSE_DELAY_MS = 150;
const authStore = useUserAuthStore();
const { user, loading, signingOut } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const { $tip } = useNuxtApp();

const triggerRef = useTemplateRef<{ $el?: HTMLElement } | HTMLElement>('triggerRef');
const hoverWrap = useTemplateRef<HTMLElement>('hoverWrap');
const popoverShift = ref(0);
let closeTimer: ReturnType<typeof setTimeout> | undefined;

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
  const overflow =
    rect.left + rect.width / 2 + halfWidth - (window.innerWidth - VIEWPORT_EDGE_MARGIN_PX);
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

watch(hoverWrap, (el, _, onCleanup) => {
  if (!el || !import.meta.client) return;
  updatePopoverShift();
  window.addEventListener('resize', updatePopoverShift, { passive: true });
  el.addEventListener('mouseenter', handleHoverMouseEnter);
  el.addEventListener('mouseleave', handleHoverMouseLeave);
  el.addEventListener('focusout', handleHoverFocusOut);
  onCleanup(() => {
    window.removeEventListener('resize', updatePopoverShift);
    el.removeEventListener('mouseenter', handleHoverMouseEnter);
    el.removeEventListener('mouseleave', handleHoverMouseLeave);
    el.removeEventListener('focusout', handleHoverFocusOut);
  });
});

watch(
  () => menuOpen.value && !props.compact && Boolean(user.value),
  (active, _, onCleanup) => {
    if (!active || !import.meta.client) return;
    document.addEventListener('pointerdown', handleDocumentPointerDown);
    document.addEventListener('keydown', handleDocumentKeyDown);
    onCleanup(() => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    });
  },
);

onBeforeUnmount(clearCloseTimer);

watch([() => props.compact, () => user.value?.id, signingOut], () => {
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
    $tip('已退出登录', { color: 'info' });
  } catch (error: unknown) {
    $tip(resolveOrpcErrorMessage(error, '退出失败，请重试'), { color: 'error' });
  }
};
</script>

<template>
  <div class="user-account-menu">
    <div
      v-if="user && !compact"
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
            @open-view="openAccountView"
            @sign-out="handleSignOut"
          />
        </div>
      </div>
    </div>

    <v-menu
      v-else-if="user"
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
          class="user-account-trigger user-account-trigger--compact"
          :disabled="signingOut"
          :aria-label="`账号菜单：${user.nickname}`"
          :aria-expanded="menuOpen"
        >
          <span class="user-account-avatar" aria-hidden="true">
            <UserAvatar :src="user.avatarUrl" :size="32" />
          </span>
        </button>
      </template>

      <v-sheet
        class="account-popover"
        :style="{ '--popover-width': `${POPOVER_WIDTH_PX}px` }"
        theme="light"
        rounded="xl"
        :elevation="0"
        @keydown.esc.stop.prevent="closeAndRestoreFocus"
      >
        <div class="account-popover-head">
          <div class="account-popover-avatar" aria-hidden="true">
            <UserAvatar :src="user.avatarUrl" :size="48" />
          </div>
          <div class="account-popover-name" :title="user.nickname">{{ user.nickname }}</div>
        </div>

        <UserAccountMenuActions
          :disabled="signingOut"
          @navigate-shelf="navigateToShelf"
          @open-view="openAccountView"
          @sign-out="handleSignOut"
        />
      </v-sheet>
    </v-menu>

    <v-btn
      v-else
      ref="triggerRef"
      :variant="compact ? 'flat' : 'text'"
      :loading
      :disabled="loading"
      aria-label="登录"
      title="登录"
      :class="compact ? 'user-login-circle user-login-circle--compact' : 'user-login-text'"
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
.user-login-circle {
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  min-width: 40px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid #e7d8c7;
  background: #f9f2e7;
  color: #996866;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
  transition:
    background-color 150ms,
    border-color 150ms;
}
.user-login-circle:hover:not(:disabled) {
  background: #f3e6d6;
  border-color: #d9c2aa;
}
.user-login-circle--compact {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  min-width: 36px;
  font-size: 11px;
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
.user-account-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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
  outline: 2px solid #df9462;
  outline-offset: 2px;
}
.user-account-trigger--compact {
  width: 38px;
  height: 38px;
  padding: 0;
}
.user-account-avatar {
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  color: #7c4d38;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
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
@media (prefers-reduced-motion: reduce) {
  .user-login-text,
  .user-login-circle,
  .account-hover-avatar,
  .account-hover-panel,
  .account-hover-wrap--open .account-hover-panel,
  .user-account-trigger {
    transition: none;
  }
}
</style>
