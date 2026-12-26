export type UserAccountDialogView =
  | 'login'
  | 'register'
  | 'reset'
  | 'profile'
  | 'avatar'
  | 'change'
  | 'delete';

export const useUserAccountDialogStore = defineStore('user-account-dialog', () => {
  const open = ref(false);
  const view = ref<UserAccountDialogView>('login');
  const hasOpened = ref(false);
  // 触发焦点元素仅保存在客户端闭包，避免暴露为响应式状态或写入 SSR payload。
  let returnFocusEl: HTMLElement | null = null;

  const openDialog = (
    nextView: UserAccountDialogView = 'login',
    triggerEl?: HTMLElement | null,
  ) => {
    if (import.meta.client) {
      returnFocusEl =
        triggerEl ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    view.value = nextView;
    hasOpened.value = true;
    open.value = true;
  };

  const closeDialog = () => {
    open.value = false;
  };

  const restoreFocus = () => {
    if (!import.meta.client) return;
    const target = returnFocusEl;
    returnFocusEl = null;
    if (target?.isConnected) {
      target.focus();
    }
  };

  return {
    open,
    view,
    hasOpened,
    openDialog,
    closeDialog,
    restoreFocus,
  };
});
